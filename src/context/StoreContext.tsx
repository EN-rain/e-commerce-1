import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  collection,
  doc,
  getDocs,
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
import { ADMIN_EMAIL, OperationType, auth, db, googleProvider, handleFirestoreError } from '../firebase';
import type {
  CartItem,
  InventoryLogRecord,
  OrderRecord,
  OrderStatus,
  PaymentConfig,
  ShippingAddress,
} from '../types';

interface PlaceOrderPayload {
  customerName: string;
  customerEmail: string;
  shippingAddress: ShippingAddress;
  carrierName: string;
  trackingCode: string;
  currency: CurrencyCode;
  subtotalLocal: number;
  shippingLocal: number;
  dutyLocal: number;
  totalLocal: number;
  paymentProvider: 'stripe' | 'paypal';
  paymentMode: 'live' | 'sandbox';
  paymentReference: string;
}

interface StoreContextValue {
  user: User | null;
  authReady: boolean;
  isAdmin: boolean;
  signInWithGoogle: () => Promise<User | null>;
  signOutUser: () => Promise<void>;

  products: Product[];
  isFirestoreSynced: boolean;
  catalogLoading: boolean;
  seedCatalogToFirestore: () => Promise<void>;
  adjustStock: (productId: string, size: GarmentSize, delta: number) => Promise<void>;
  restockAllCatalog: () => Promise<void>;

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
  placeOrderAndDecrementStock: (payload: PlaceOrderPayload) => Promise<OrderRecord>;
  updateOrderStatus: (orderId: string, status: OrderStatus) => Promise<void>;
}

const StoreContext = createContext<StoreContextValue | null>(null);

function makeValidId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  const ts = Date.now().toString(36);
  return `${prefix}_${ts}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [products, setProducts] = useState<Product[]>(INITIAL_CATALOG);
  const [isFirestoreSynced, setIsFirestoreSynced] = useState(false);
  const [catalogLoading, setCatalogLoading] = useState(true);

  const [currency, setCurrency] = useState<CurrencyCode>('USD');
  const [fxRates, setFxRates] = useState<Record<CurrencyCode, number>>(BASELINE_FX_RATES);
  const [fxSource, setFxSource] = useState<'live' | 'baseline'>('baseline');
  const [paymentConfig, setPaymentConfig] = useState<PaymentConfig>({
    stripeMode: 'sandbox',
    paypalMode: 'sandbox',
    freeShippingThresholdUsd: 280,
  });

  const [cart, setCart] = useState<CartItem[]>([]);
  const [orders, setOrders] = useState<OrderRecord[]>([]);
  const [ordersLoading, setOrdersLoading] = useState(false);
  const [inventoryLogs, setInventoryLogs] = useState<InventoryLogRecord[]>([]);

  const isAdmin = useMemo(
    () => Boolean(user?.emailVerified && user.email?.toLowerCase() === ADMIN_EMAIL.toLowerCase()),
    [user],
  );

  // 1. Auth state subscription
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
    });
    return unsub;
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
        setPaymentConfig({
          stripeMode: data.stripeMode === 'live' ? 'live' : 'sandbox',
          paypalMode: data.paypalMode === 'live' ? 'live' : 'sandbox',
          freeShippingThresholdUsd: Number(data.freeShippingThresholdUsd) || 280,
        });
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, []);

  // Helper to strip client-only canvas rendering hints before Firestore writes (matches firestore.rules hasOnly)
  const toFirestoreProductDoc = (item: Product) => {
    const { hangerEndY: _h, baseClothLum: _b, ...rest } = item;
    return rest;
  };

  // 3. Live real-time inventory sync from Firestore /products (bounded query, zero PII)
  useEffect(() => {
    if (!authReady) return;
    const productsPath = 'products';
    const q = query(collection(db, productsPath), orderBy('sortOrder', 'asc'), limit(24));

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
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
              colorways: localSpec?.colorways ?? data.colorways,
              hangerEndY: localSpec?.hangerEndY ?? 0.16,
              baseClothLum: localSpec?.baseClothLum ?? 145,
            };
          });
          setProducts(liveProducts);
          setIsFirestoreSynced(true);
        } else {
          setProducts(INITIAL_CATALOG);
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
  }, [authReady]);

  // 4. Owner-scoped (or Admin-scoped) real-time /orders listener
  const uid = user?.uid ?? null;
  useEffect(() => {
    if (!authReady || !uid) {
      setOrders([]);
      setOrdersLoading(false);
      return;
    }

    setOrdersLoading(true);
    const ordersPath = 'orders';
    const q = isAdmin
      ? query(collection(db, ordersPath), orderBy('createdAt', 'desc'), limit(40))
      : query(collection(db, ordersPath), where('userId', '==', uid), limit(30));

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const nextOrders = snapshot.docs.map((d) => ({
          ...(d.data() as OrderRecord),
          id: d.id,
        }));
        nextOrders.sort((a, b) => {
          const aMs = (a.createdAt as { toMillis?: () => number } | undefined)?.toMillis?.() ?? 0;
          const bMs = (b.createdAt as { toMillis?: () => number } | undefined)?.toMillis?.() ?? 0;
          return bMs - aMs;
        });
        setOrders(nextOrders);
        setOrdersLoading(false);
      },
      (error) => {
        setOrdersLoading(false);
        handleFirestoreError(error, OperationType.LIST, ordersPath);
      },
    );

    return unsubscribe;
  }, [authReady, uid, isAdmin]);

  // 5. Admin-scoped real-time /inventoryLogs listener
  useEffect(() => {
    if (!authReady || !uid || !isAdmin) {
      setInventoryLogs([]);
      return;
    }

    const logsPath = 'inventoryLogs';
    const q = query(collection(db, logsPath), orderBy('createdAt', 'desc'), limit(30));
    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const nextLogs = snapshot.docs.map((d) => ({
          ...(d.data() as Omit<InventoryLogRecord, 'id'>),
          id: d.id,
        }));
        setInventoryLogs(nextLogs);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, logsPath);
      },
    );

    return unsubscribe;
  }, [authReady, uid, isAdmin]);

  const seedCatalogToFirestore = useCallback(async () => {
    if (!auth.currentUser) {
      throw new Error('Sign in as the studio administrator to sync catalog to Firestore.');
    }
    const productsPath = 'products';
    try {
      const batch = writeBatch(db);
      for (const item of INITIAL_CATALOG) {
        const ref = doc(db, productsPath, item.id);
        batch.set(ref, {
          ...toFirestoreProductDoc(item),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      setIsFirestoreSynced(true);
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, productsPath);
    }
  }, []);

  const signInWithGoogle = useCallback(async () => {
    const result = await signInWithPopup(auth, googleProvider);
    const signedUser = result.user;

    // Guarded one-time catalog seed triggered strictly by explicit Admin Sign-In action
    if (
      signedUser?.emailVerified &&
      signedUser.email?.toLowerCase() === ADMIN_EMAIL.toLowerCase()
    ) {
      try {
        const existingSnap = await getDocs(query(collection(db, 'products'), limit(1)));
        if (existingSnap.empty) {
          const batch = writeBatch(db);
          for (const item of INITIAL_CATALOG) {
            batch.set(doc(db, 'products', item.id), {
              ...toFirestoreProductDoc(item),
              updatedAt: serverTimestamp(),
            });
          }
          await batch.commit();
        }
      } catch {
        // Non-blocking; admin can also trigger sync manually from Inventory view
      }
    }
    return signedUser;
  }, []);

  const signOutUser = useCallback(async () => {
    await signOut(auth);
  }, []);

  const adjustStock = useCallback(
    async (productId: string, size: GarmentSize, delta: number) => {
      if (!auth.currentUser || !isAdmin) {
        throw new Error('Admin authentication required to adjust studio stock.');
      }
      if (!Number.isInteger(delta) || delta === 0) return;

      const productRef = doc(db, 'products', productId);
      const target = products.find((p) => p.id === productId);
      if (!target) return;

      try {
        // Ensure Firestore catalog exists before updating
        if (!isFirestoreSynced) {
          await seedCatalogToFirestore();
        }

        const nextStockVal = Math.max(0, Math.min(9999, (target.stockBySize[size] ?? 0) + delta));
        const actualDelta = nextStockVal - (target.stockBySize[size] ?? 0);
        if (actualDelta === 0) return;

        const nextStockMap = {
          ...target.stockBySize,
          [size]: nextStockVal,
        };

        await updateDoc(productRef, {
          stockBySize: nextStockMap,
          updatedAt: serverTimestamp(),
        });

        const logId = makeValidId('inv');
        await setDoc(doc(db, 'inventoryLogs', logId), {
          productId: target.id,
          productName: target.name,
          size,
          delta: actualDelta,
          newStock: nextStockVal,
          reason: actualDelta > 0 ? 'admin_restock' : 'admin_adjust',
          actorUid: auth.currentUser.uid,
          actorEmail: auth.currentUser.email ?? ADMIN_EMAIL,
          createdAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, `products/${productId}`);
      }
    },
    [isAdmin, isFirestoreSynced, products, seedCatalogToFirestore],
  );

  const restockAllCatalog = useCallback(async () => {
    if (!auth.currentUser || !isAdmin) {
      throw new Error('Admin authentication required to restock catalog.');
    }
    try {
      const batch = writeBatch(db);
      for (const item of INITIAL_CATALOG) {
        const current = products.find((p) => p.id === item.id) ?? item;
        const replenished: Record<GarmentSize, number> = {
          XS: Math.max(current.stockBySize.XS, 8),
          S: Math.max(current.stockBySize.S, 12),
          M: Math.max(current.stockBySize.M, 12),
          L: Math.max(current.stockBySize.L, 10),
          XL: Math.max(current.stockBySize.XL, 6),
        };
        batch.set(doc(db, 'products', item.id), {
          ...toFirestoreProductDoc(item),
          stockBySize: replenished,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      setIsFirestoreSynced(true);
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'products');
    }
  }, [isAdmin, products]);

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
      const available = product.stockBySize[size] ?? 0;
      if (available <= 0) {
        return { ok: false, error: `Size ${size} is currently sold out.` };
      }
      const existingQty = cart
        .filter((item) => item.productId === product.id && item.size === size)
        .reduce((sum, item) => sum + item.quantity, 0);

      if (existingQty >= available) {
        return { ok: false, error: `Only ${available} left in stock for size ${size}.` };
      }

      const colorway =
        product.colorways.find((c) => c.id === colorwayId) ?? product.colorways[0];

      setCart((prev) => {
        const idx = prev.findIndex(
          (i) => i.productId === product.id && i.size === size && i.colorwayId === colorway.id,
        );
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = { ...next[idx], quantity: next[idx].quantity + 1 };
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
      return { ok: true };
    },
    [cart],
  );

  const updateCartQuantity = useCallback(
    (productId: string, size: GarmentSize, colorwayId: string, delta: number) => {
      const liveProduct = products.find((p) => p.id === productId);
      const maxStock = liveProduct?.stockBySize[size] ?? 20;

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

  // Atomic checkout commit: decrement live Firestore stock + record owner-scoped order + write audit logs
  const placeOrderAndDecrementStock = useCallback(
    async (payload: PlaceOrderPayload): Promise<OrderRecord> => {
      const currentUser = auth.currentUser;
      if (!currentUser || !currentUser.emailVerified) {
        throw new Error('Please sign in with a verified Google account to complete checkout.');
      }
      if (cart.length === 0) {
        throw new Error('Your shopping bag is empty.');
      }

      const orderId = makeValidId('ord');
      const orderNumber = `SOR-${Math.floor(100000 + Math.random() * 900000)}`;

      // Group cart quantities by productId -> size
      const deductionsByProduct = new Map<string, Partial<Record<GarmentSize, number>>>();
      for (const line of cart) {
        const currentMap = deductionsByProduct.get(line.productId) ?? {};
        currentMap[line.size] = (currentMap[line.size] ?? 0) + line.quantity;
        deductionsByProduct.set(line.productId, currentMap);
      }

      // 1. Atomic stock deduction transaction for synced Firestore products
      const logEntries: {
        productId: string;
        productName: string;
        size: GarmentSize;
        delta: number;
        newStock: number;
      }[] = [];

      if (isFirestoreSynced) {
        try {
          await runTransaction(db, async (tx) => {
            const reads: {
              ref: ReturnType<typeof doc>;
              productId: string;
              data: Product;
              deductions: Partial<Record<GarmentSize, number>>;
            }[] = [];

            for (const [productId, deductions] of deductionsByProduct.entries()) {
              const ref = doc(db, 'products', productId);
              const snap = await tx.get(ref);
              if (!snap.exists()) continue;
              const data = snap.data() as Product;
              for (const size of GARMENT_SIZES) {
                const qty = deductions[size] ?? 0;
                if (qty > 0 && (data.stockBySize[size] ?? 0) < qty) {
                  throw new Error(
                    `Insufficient stock for ${data.name} (${size}). Only ${data.stockBySize[size] ?? 0} remaining.`,
                  );
                }
              }
              reads.push({ ref, productId, data, deductions });
            }

            for (const item of reads) {
              const nextStock: Record<GarmentSize, number> = { ...item.data.stockBySize };
              for (const size of GARMENT_SIZES) {
                const qty = item.deductions[size] ?? 0;
                if (qty > 0) {
                  nextStock[size] = Math.max(0, nextStock[size] - qty);
                  logEntries.push({
                    productId: item.productId,
                    productName: item.data.name,
                    size,
                    delta: -qty,
                    newStock: nextStock[size],
                  });
                }
              }
              tx.update(item.ref, {
                stockBySize: nextStock,
                updatedAt: serverTimestamp(),
              });
            }
          });
        } catch (error) {
          if (error instanceof Error && error.message.startsWith('Insufficient stock')) {
            throw error;
          }
          handleFirestoreError(error, OperationType.UPDATE, 'products');
        }
      } else {
        // Fallback local stock decrement if admin hasn't synced initial catalog yet
        setProducts((prev) =>
          prev.map((p) => {
            const deductions = deductionsByProduct.get(p.id);
            if (!deductions) return p;
            const nextStock = { ...p.stockBySize };
            for (const size of GARMENT_SIZES) {
              const qty = deductions[size] ?? 0;
              if (qty > 0) {
                nextStock[size] = Math.max(0, nextStock[size] - qty);
              }
            }
            return { ...p, stockBySize: nextStock };
          }),
        );
      }

      // 2. Write owner-scoped order document
      const orderRecord: OrderRecord = {
        id: orderId,
        orderNumber,
        userId: currentUser.uid,
        customerEmail: payload.customerEmail.trim().slice(0, 160),
        customerName: payload.customerName.trim().slice(0, 120),
        shippingAddress: {
          line1: payload.shippingAddress.line1.trim().slice(0, 160),
          city: payload.shippingAddress.city.trim().slice(0, 80),
          postalCode: payload.shippingAddress.postalCode.trim().slice(0, 24),
          countryCode: payload.shippingAddress.countryCode.slice(0, 2),
          countryName: payload.shippingAddress.countryName.slice(0, 80),
        },
        carrierName: payload.carrierName.slice(0, 80),
        trackingCode: payload.trackingCode.slice(0, 64),
        currency: payload.currency,
        subtotalLocal: payload.subtotalLocal,
        shippingLocal: payload.shippingLocal,
        dutyLocal: payload.dutyLocal,
        totalLocal: payload.totalLocal,
        paymentProvider: payload.paymentProvider,
        paymentMode: payload.paymentMode,
        paymentReference: payload.paymentReference.slice(0, 128),
        status: 'confirmed',
        items: cart.map((item) => ({
          productId: item.productId,
          sku: item.sku,
          name: item.name,
          size: item.size,
          colorwayName: item.colorwayName,
          quantity: item.quantity,
          unitPriceLocal: convertUsd(item.unitPriceUsd),
          imageUrl: item.imageUrl,
        })),
      };

      try {
        await setDoc(doc(db, 'orders', orderId), {
          ...orderRecord,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, `orders/${orderId}`);
      }

      // 3. Append purchase inventory logs (best-effort batch)
      if (logEntries.length > 0) {
        try {
          const logBatch = writeBatch(db);
          for (const entry of logEntries) {
            const logId = makeValidId('ordlog');
            logBatch.set(doc(db, 'inventoryLogs', logId), {
              ...entry,
              reason: 'order_purchase',
              actorUid: currentUser.uid,
              actorEmail: currentUser.email ?? payload.customerEmail,
              createdAt: serverTimestamp(),
            });
          }
          await logBatch.commit();
        } catch {
          // Non-blocking audit log
        }
      }

      clearCart();
      return orderRecord;
    },
    [cart, clearCart, convertUsd, isFirestoreSynced],
  );

  const updateOrderStatus = useCallback(
    async (orderId: string, status: OrderStatus) => {
      if (!auth.currentUser || !isAdmin) {
        throw new Error('Admin privileges required to update fulfillment status.');
      }
      try {
        await updateDoc(doc(db, 'orders', orderId), {
          status,
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, `orders/${orderId}`);
      }
    },
    [isAdmin],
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
      seedCatalogToFirestore,
      adjustStock,
      restockAllCatalog,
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
      placeOrderAndDecrementStock,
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
      seedCatalogToFirestore,
      adjustStock,
      restockAllCatalog,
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
      placeOrderAndDecrementStock,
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
