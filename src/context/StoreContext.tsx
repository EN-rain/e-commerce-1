import { BAG_KEY, MAX_QTY, MAX_LINES, savedLines, restoreBag, bagPayload } from '../storefront/cart-storage';
import { readVariantStock } from '../data/variantStock';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {measure} from '../privacy/Controls';
import { onIdTokenChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  BASELINE_FX_RATES,
  GARMENT_SIZES,
  INITIAL_CATALOG,
  SUPPORTED_CURRENCIES,
  type CurrencyCode,
  type GarmentSize,
  type Product,
} from '../data/catalog';
import {firebaseSettings} from '../firebaseClientConfig';
import { getStorefrontProofHeaders, OperationType, auth, db, googleProvider, handleFirestoreError } from '../firebase';
import type {
  CartItem,
  InventoryLogRecord,
  OrderRecord,
  OrderStatus,
  PaymentConfig,
  ShippingAddress,
} from '../types';

interface StoreContextValue {
  user: User | null;
  authReady: boolean;
  isAdmin: boolean;
  signInWithGoogle: () => Promise<User | null>;
  signOutUser: () => Promise<void>;

  products: Product[];
  isFirestoreSynced: boolean;
  catalogLoading: boolean;
  adjustStock: (productId: string, colorwayId:string, size: GarmentSize, delta: number) => Promise<void>;
  allocateStock: (productId:string, counts:Record<string,Record<GarmentSize,number>>) => Promise<void>;

  currency: CurrencyCode;
  setCurrency: (code: CurrencyCode) => void;
  fxRates: Record<CurrencyCode, number>;
  fxSource: 'live' | 'baseline';
  convertUsd: (usd: number) => number;
  formatMoney: (localAmount: number, currencyOverride?: CurrencyCode) => string;
  formatUsd: (usd: number) => string;
  paymentConfig: PaymentConfig;

  cart: CartItem[];
  cartCount: number;
  cartSubtotalUsd: number;
  addToCart: (product: Product, size: GarmentSize, colorwayId: string) => { ok: boolean; error?: string };
  updateCartQuantity: (productId: string, size: GarmentSize, colorwayId: string, delta: number) => void;
  removeFromCart: (productId: string, size: GarmentSize, colorwayId: string) => void;
  clearCart: () => void;

  orders: OrderRecord[];
  ordersLoading: boolean;
  inventoryLogs: InventoryLogRecord[];
  updateOrderStatus: (orderId: string, status: OrderStatus, trackingCode?: string) => Promise<void>;
}

const StoreContext = createContext<StoreContextValue | null>(null);
const NO_ORDERS: OrderRecord[] = [];
const NO_INVENTORY_LOGS: InventoryLogRecord[] = [];

function makeValidId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  const ts = Date.now().toString(36);
  return `${prefix}_${ts}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isAdmin, setAdmin] = useState(false);

  const [products, setProducts] = useState<Product[]>(firebaseSettings.emulator ? INITIAL_CATALOG : []);
  const [isFirestoreSynced, setIsFirestoreSynced] = useState(false);
  const [catalogLoading, setCatalogLoading] = useState(true);

  const [currency, setCurrency] = useState<CurrencyCode>('USD');
  const [fxRates, setFxRates] = useState<Record<CurrencyCode, number>>(BASELINE_FX_RATES);
  const [fxSource, setFxSource] = useState<'live' | 'baseline'>('baseline');
  const [paymentConfig,setPaymentConfig]=useState<PaymentConfig>({enabled:false,providers:{stripe:false,paypal:false},mode:'test'});
  const [cart, setCart] = useState<CartItem[]>([]);
  const [bagReady, setBagReady] = useState(false);
  const [catalogRead, setCatalogRead] = useState(false);
  const pendingBag = React.useRef<ReturnType<typeof savedLines> | null>(null);
  const [orderResult, setOrderResult] = useState<{ scope: string; rows: OrderRecord[]; loading: boolean }>({
    scope: '', rows: NO_ORDERS, loading: false,
  });
  const [logResult, setLogResult] = useState<{ uid: string; rows: InventoryLogRecord[] } | null>(null);
  const uid = user?.uid ?? null;
  const orderScope = uid ? JSON.stringify([uid, isAdmin]) : '';
  // Do not display a prior account's or a prior staff role's cached results even
  // briefly while the newly scoped listeners are loading.
  const orders = orderScope && orderResult.scope === orderScope ? orderResult.rows : NO_ORDERS;
  const ordersLoading = Boolean(orderScope && (orderResult.scope !== orderScope || orderResult.loading));
  const inventoryLogs = isAdmin && uid && logResult?.uid === uid ? logResult.rows : NO_INVENTORY_LOGS;

  // 1. Auth state subscription
  useEffect(() => {
    let roleStop:(()=>void)|undefined, epoch=0;
    const unsub=onIdTokenChanged(auth,nextUser=>{
      const generation=++epoch;roleStop?.();roleStop=undefined;
      setAdmin(false);setOrderResult({scope:'',rows:NO_ORDERS,loading:false});setLogResult(null);
      setUser(nextUser);setAuthReady(true);
      if(nextUser?.uid&&nextUser.emailVerified){
        roleStop=onSnapshot(doc(db,'admins',nextUser.uid),{includeMetadataChanges:true},snapshot=>{
          if(generation===epoch)setAdmin(snapshot.exists()&&!snapshot.metadata.fromCache&&!snapshot.metadata.hasPendingWrites);
        },()=>{if(generation===epoch)setAdmin(false)});
      }
    });
    return ()=>{++epoch;roleStop?.();unsub();};
  }, []);

  // 2. Fetch FX rates and payment gateway mode from Express backend
  useEffect(() => {
    let active = true;
    fetch('/api/currency/rates')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active || !data?.rates) return;
        setFxRates(data.rates);
        setFxSource(data.source === 'live' ? 'live' : 'baseline');
      })
      .catch(() => {});

    fetch('/api/payments/config')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active || !data) return;
        setPaymentConfig({sandboxPromo:data.sandboxPromo===true,countryCode:typeof data.countryCode==='string'?data.countryCode:undefined,enabled:data.enabled===true,providers:{stripe:data.providers?.stripe===true,paypal:data.providers?.paypal===true},mode:data.mode==='live'?'live':'test'});
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, []);

  // Helper to strip client-only canvas rendering hints before Firestore writes (matches firestore.rules hasOnly)
  const [catalogSource,setCatalogSource]=useState<'pending'|'legacy'|'local'|'firestore'>('pending');
  useEffect(()=>{
    let alive=true;
    fetch('/api/catalog/mode').then(r=>r.json()).then(d=>{if(alive)setCatalogSource(['local','firestore'].includes(d.source)?d.source:'legacy')}).catch(()=>{if(alive)setCatalogSource('legacy')});
    return ()=>{alive=false};
  },[]);
  useEffect(()=>{
    if(catalogSource!=='local')return;
    let alive=true;
    const refresh=()=>{void fetch('/api/catalog/products',{cache:'no-store'}).then(r=>{if(!r.ok)throw Error();return r.json()}).then(d=>{
      if(alive&&Array.isArray(d.products)){setProducts(d.products);setCatalogRead(true);setIsFirestoreSynced(false);setCatalogLoading(false)}
    }).catch(()=>{if(alive)setCatalogLoading(false)})};
    refresh();window.addEventListener('focus',refresh);
    return ()=>{alive=false;window.removeEventListener('focus',refresh)};
  },[catalogSource]);
  // Read only after a confirmed catalog response; transient failures must not erase a saved bag.
  useEffect(() => {
    if (!catalogRead) return;
    if (pendingBag.current === null) {
      try { pendingBag.current = savedLines(window.localStorage.getItem(BAG_KEY)); }
      catch { pendingBag.current = []; }
      setCart(restoreBag(pendingBag.current, products));
      setBagReady(true);
    } else {
      setCart(prev => restoreBag(prev, products));
    }
  }, [catalogRead, products]);
  useEffect(() => {
    if (!bagReady) return;
    try {
      if (cart.length) window.localStorage.setItem(BAG_KEY, bagPayload(cart));
      else window.localStorage.removeItem(BAG_KEY);
    } catch { /* Storage disabled/full: the in-memory bag remains usable. */ }
  }, [bagReady, cart]);

  // 3. Live real-time inventory sync from Firestore /products (bounded query, zero PII)
  useEffect(() => {
    if (!authReady || catalogSource==='pending' || catalogSource==='local') return;
    const productsPath = 'products';
    const q = query(collection(db, productsPath), orderBy('sortOrder', 'asc'), limit(500));

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        setCatalogRead(true);
        if (!snapshot.empty) {
          const catalogById = new Map(INITIAL_CATALOG.map((p) => [p.id, p]));
          const liveProducts: Product[] = snapshot.docs.map((d) => {
            const data = d.data() as Product;
            const localSpec = catalogById.get(d.id);
            return {
              ...data,
              id: d.id,
              // Always keep latest transparent PNG cutouts & studio dye palettes synced
              imageUrl: localSpec?.imageUrl ?? data.imageUrl,
              colorways: data.colorways,
              hangerEndY: localSpec?.hangerEndY ?? 0.16,
              baseClothLum: localSpec?.baseClothLum ?? 145,
            };
          });
          setProducts(liveProducts);
          setIsFirestoreSynced(true);
        } else {
          setProducts(firebaseSettings.emulator ? INITIAL_CATALOG : []);
          setIsFirestoreSynced(false);
        }
        setCatalogLoading(false);
      },
      (error) => {
        setCatalogLoading(false);
        handleFirestoreError(error, OperationType.LIST, productsPath);
      },
    );

    return unsubscribe;
  }, [authReady,catalogSource]);

  // 4. Owner-scoped (or Admin-scoped) real-time /orders listener
  useEffect(() => {
    if (!authReady || !uid) return;
    let active = true;
    setOrderResult({ scope: orderScope, rows: NO_ORDERS, loading: true });
    const ordersPath = 'orders';
    const q = isAdmin
      ? query(collection(db, ordersPath), orderBy('createdAt', 'desc'), limit(40))
      : query(collection(db, ordersPath), where('userId', '==', uid), limit(30));

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        if (!active) return;
        const nextOrders = snapshot.docs.map((d) => ({
          ...(d.data() as OrderRecord),
          id: d.id,
        })).filter((order) => isAdmin || order.userId === uid);
        nextOrders.sort((a, b) => {
          const aMs = (a.createdAt as { toMillis?: () => number } | undefined)?.toMillis?.() ?? 0;
          const bMs = (b.createdAt as { toMillis?: () => number } | undefined)?.toMillis?.() ?? 0;
          return bMs - aMs;
        });
        setOrderResult({ scope: orderScope, rows: nextOrders, loading: false });
      },
      (error) => {
        if (!active) return;
        setOrderResult({ scope: orderScope, rows: NO_ORDERS, loading: false });
        handleFirestoreError(error, OperationType.LIST, ordersPath);
      },
    );

    return () => { active = false; unsubscribe(); };
  }, [authReady, uid, isAdmin, orderScope]);

  // 5. Admin-scoped real-time /inventoryLogs listener
  useEffect(() => {
    if (!authReady || !uid || !isAdmin) {
      setLogResult(null);
      return;
    }

    let active = true;
    const logsPath = 'inventoryLogs';
    const q = query(collection(db, logsPath), orderBy('createdAt', 'desc'), limit(30));
    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        if (!active) return;
        const nextLogs = snapshot.docs.map((d) => ({
          ...(d.data() as Omit<InventoryLogRecord, 'id'>),
          id: d.id,
        }));
        setLogResult({ uid, rows: nextLogs });
      },
      (error) => {
        if (!active) return;
        setLogResult(null);
        handleFirestoreError(error, OperationType.LIST, logsPath);
      },
    );

    return () => { active = false; unsubscribe(); };
  }, [authReady, uid, isAdmin]);

  const signInWithGoogle = useCallback(async () => (await signInWithPopup(auth, googleProvider)).user, []);

  const signOutUser = useCallback(async () => {
    await signOut(auth);
  }, []);

  const staffStockMutation=useCallback(async (productId:string,action:'allocate'|'adjust',values:object)=>{
    if(!auth.currentUser||!isAdmin||!isFirestoreSynced)throw Error('A current staff session and live catalog are required.');
    const response=await fetch('/api/inventory/products/'+encodeURIComponent(productId)+'/'+action,{
      method:'POST',headers:{'Content-Type':'application/json',...await getStorefrontProofHeaders()},
      body:JSON.stringify({...values,operationId:crypto.randomUUID()}),
    });
    if(!response.ok){
      const body=await response.json().catch(()=>({}));
      throw Error(typeof body.error==='string'?body.error:'Stock change was not saved.');
    }
  },[isAdmin,isFirestoreSynced]);
  const adjustStock=useCallback((productId:string,colorwayId:string,size:GarmentSize,delta:number)=>
    staffStockMutation(productId,'adjust',{colorwayId,size,delta}),[staffStockMutation]);
  const allocateStock=useCallback((productId:string,counts:Record<string,Record<GarmentSize,number>>)=>
    staffStockMutation(productId,'allocate',{counts}),[staffStockMutation]);

  // Currency formatting helpers
  const convertUsd = useCallback(
    (usd: number) => {
      const rate = fxRates[currency] ?? 1;
      const converted = usd * rate;
      return currency === 'JPY' ? Math.round(converted) : Math.round(converted * 100) / 100;
    },
    [currency, fxRates],
  );

  const formatMoney = useCallback(
    (localAmount: number, currencyOverride?: CurrencyCode) => {
      const code = currencyOverride ?? currency;
      const meta = SUPPORTED_CURRENCIES.find((c) => c.code === code) ?? SUPPORTED_CURRENCIES[0];
      const formatted = new Intl.NumberFormat('en-US', {
        minimumFractionDigits: meta.zeroDecimal ? 0 : 2,
        maximumFractionDigits: meta.zeroDecimal ? 0 : 2,
      }).format(localAmount);
      return `${meta.symbol}${formatted}`;
    },
    [currency],
  );

  const formatUsd = useCallback(
    (usd: number) => formatMoney(convertUsd(usd), currency),
    [convertUsd, currency, formatMoney],
  );

  // Cart actions validated against live product stock
  const addToCart = useCallback(
    (product: Product, size: GarmentSize, colorwayId: string): { ok: boolean; error?: string } => {
      if (!bagReady) return {ok:false,error:'The live catalog is not ready yet. Please try again.'};
      const available = Math.min(MAX_QTY,readVariantStock(product,colorwayId,size));
      if (available <= 0) {
        return { ok: false, error: `Size ${size} is currently sold out.` };
      }
      const existingQty = cart
        .filter((item) => item.productId === product.id && item.size === size && item.colorwayId === colorwayId)
        .reduce((sum, item) => sum + item.quantity, 0);

      if (!existingQty && cart.length >= MAX_LINES) return {ok:false,error:'The bag can hold up to 25 different variants.'};
      if (existingQty >= available) {
        return { ok: false, error: `Only ${available} left in stock for size ${size}.` };
      }

      const colorway =
        product.colorways.find((c) => c.id === colorwayId) ?? product.colorways[0];

      setCart((prev) => {
        const idx = prev.findIndex(
          (i) => i.productId === product.id && i.size === size && i.colorwayId === colorway.id,
        );
        if (idx < 0 && prev.length >= MAX_LINES) return prev;
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = { ...next[idx], quantity: Math.min(available, next[idx].quantity + 1) };
          return next;
        }
        return [
          ...prev,
          {
            productId: product.id,
            sku: product.sku,
            name: product.name,
            imageUrl: product.imageUrl,
            size,
            colorwayId: colorway.id,
            colorwayName: colorway.name,
            colorwayHex: colorway.hex,
            colorwayFilter: colorway.filter,
            unitPriceUsd: product.priceUsd,
            weightGrams: product.weightGrams,
            quantity: 1,
          },
        ];
      });
      measure('item_added');
      return { ok: true };
    },
    [cart,bagReady],
  );

  const updateCartQuantity = useCallback(
    (productId: string, size: GarmentSize, colorwayId: string, delta: number) => {
      const liveProduct = products.find((p) => p.id === productId);
      const maxStock = liveProduct ? Math.min(MAX_QTY, readVariantStock(liveProduct,colorwayId,size)) : 0;

      setCart((prev) =>
        prev
          .map((item) => {
            if (
              item.productId === productId &&
              item.size === size &&
              item.colorwayId === colorwayId
            ) {
              const nextQty = Math.min(maxStock, item.quantity + delta);
              return nextQty <= 0 ? null : { ...item, quantity: nextQty };
            }
            return item;
          })
          .filter((x): x is CartItem => x !== null),
      );
    },
    [products],
  );

  const removeFromCart = useCallback(
    (productId: string, size: GarmentSize, colorwayId: string) => {
      setCart((prev) =>
        prev.filter(
          (item) =>
            !(
              item.productId === productId &&
              item.size === size &&
              item.colorwayId === colorwayId
            ),
        ),
      );
    },
    [],
  );

  const clearCart = useCallback(() => setCart([]), []);

  const cartCount = useMemo(() => cart.reduce((sum, item) => sum + item.quantity, 0), [cart]);
  const cartSubtotalUsd = useMemo(
    () => cart.reduce((sum, item) => sum + item.unitPriceUsd * item.quantity, 0),
    [cart],
  );

  const updateOrderStatus = useCallback(
    async (orderId: string, status: OrderStatus, trackingCode?: string) => {
      if (!auth.currentUser || !isAdmin) throw new Error('Staff access required.');
      const {getStorefrontProofHeaders} = await import('../firebase');
      const res = await fetch('/api/fulfillment/orders/'+encodeURIComponent(orderId)+'/status',{
        method:'POST', headers:{'Content-Type':'application/json', ...await getStorefrontProofHeaders()},
        body:JSON.stringify({status,trackingCode}),
      });
      if(!res.ok){const body=await res.json().catch(()=>({}));throw new Error(body.error||'Could not update shipment.');}
    },[isAdmin],
  );
  const value = useMemo<StoreContextValue>(
    () => ({
      user,
      authReady,
      isAdmin,
      signInWithGoogle,
      signOutUser,
      products,
      isFirestoreSynced,
      catalogLoading,
      adjustStock,
      allocateStock,
      currency,
      setCurrency,
      fxRates,
      fxSource,
      convertUsd,
      formatMoney,
      formatUsd,
      paymentConfig,
      cart,
      cartCount,
      cartSubtotalUsd,
      addToCart,
      updateCartQuantity,
      removeFromCart,
      clearCart,
      orders,
      ordersLoading,
      inventoryLogs,
      updateOrderStatus,
    }),
    [
      user,
      authReady,
      isAdmin,
      signInWithGoogle,
      signOutUser,
      products,
      isFirestoreSynced,
      catalogLoading,
      adjustStock,
      allocateStock,
      currency,
      fxRates,
      fxSource,
      convertUsd,
      formatMoney,
      formatUsd,
      paymentConfig,
      cart,
      cartCount,
      cartSubtotalUsd,
      addToCart,
      updateCartQuantity,
      removeFromCart,
      clearCart,
      orders,
      ordersLoading,
      inventoryLogs,
      updateOrderStatus,
    ],
  );

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore() {
  const ctx = useContext(StoreContext);
  if (!ctx) {
    throw new Error('useStore must be used inside StoreProvider');
  }
  return ctx;
}
