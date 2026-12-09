import { productPath, routeFromPath } from './storefront/routes';
import { SellerContact } from './storefront/CommercePages';
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import Lenis from 'lenis';
import {CookieControls,CookieSettingsLink,measure} from './privacy/Controls';
import { CartCheckoutDrawer } from './components/CartCheckoutDrawer';
import { CollectionGrid } from './components/CollectionGrid';
import { ErrorBoundary } from './components/ErrorBoundary';
import { IntroCurtain } from './components/IntroCurtain';
import { Navbar } from './components/Navbar';
import { OrdersView } from './components/OrdersView';
import { WardrobeRail } from './components/WardrobeRail';
import { StoreProvider, useStore } from './context/StoreContext';
import type { GarmentCategory } from './data/catalog';
import type { ActiveView } from './types';

const InventoryAdminView = lazy(() => import('./components/InventoryAdminView').then(m => ({ default: m.InventoryAdminView })));

function SoraiaShell() {
  const {authReady,isAdmin,products,catalogLoading}=useStore();
  const canOpenInventory = authReady && isAdmin;
  const [requestedView, setActiveView] = useState<ActiveView>(()=>routeFromPath(window.location.pathname).view);
  const activeView = requestedView === 'inventory' && !canOpenInventory ? 'storefront' : requestedView;
  const [selectedProductId, setSelectedProductId] = useState<string | null>(()=>routeFromPath(window.location.pathname).product);
  const [categoryFilter, setCategoryFilter] = useState<'All' | GarmentCategory>('All');
  const [bagOpen, setBagOpen] = useState(()=>new URLSearchParams(location.search).has('checkout'));
  const [introDone, setIntroDone] = useState(()=>window.location.pathname!=='/'||new URLSearchParams(location.search).has('checkout'));
  const [introRevealStarted, setIntroRevealStarted] = useState(()=>window.location.pathname!=='/'||new URLSearchParams(location.search).has('checkout'));
  const lenisRef = useRef<Lenis | null>(null);

  const inspection = products.find(p => p.id===selectedProductId);
  useEffect(() => {
    if (authReady && !canOpenInventory && requestedView==='inventory') {
      setActiveView('storefront');
      history.replaceState(null,'','/');
    }
  }, [authReady,canOpenInventory,requestedView]);
  useEffect(() => {
    function restoreLocation() {
      const route=routeFromPath(window.location.pathname);
      setCategoryFilter('All');setActiveView(route.view);setSelectedProductId(route.product);setBagOpen(false);
    }
    window.addEventListener('popstate',restoreLocation);
    return ()=>window.removeEventListener('popstate',restoreLocation);
  },[]);
  useEffect(() => {
    document.title = inspection ? inspection.name+' | Soraia' : activeView==='orders' ? 'Your orders | Soraia' : 'Soraia | Knitwear and permanent basics';
  },[inspection?.name,activeView]);
  const setPublicLocation = useCallback((path:string) => {
    if(window.location.pathname !== path || window.location.search || window.location.hash)
      history.pushState(null,'',path);
  },[]);

  const handleRevealStart = useCallback(() => {
    setIntroRevealStarted(true);
  }, []);

  const handleIntroComplete = useCallback(() => {
    setIntroDone(true);
  }, []);

  useEffect(() => {
    const lenis = new Lenis({
      autoRaf: true,
      lerp: 0.08,
      smoothWheel: true,
      wheelMultiplier: 0.92,
    });
    lenisRef.current = lenis;

    return () => {
      lenis.destroy();
      lenisRef.current = null;
    };
  }, []);

  useEffect(() => {
    const lenis = lenisRef.current;
    if (!lenis) return;
    if (bagOpen || !introDone) lenis.stop();
    else lenis.start();
  }, [bagOpen, introDone]);

  const scrollToTarget = (target: number | string) => {
    const lenis = lenisRef.current;
    if (lenis) {
      if (typeof target === 'number') {
        lenis.scrollTo(target, { duration: 1.05 });
      } else {
        const el = document.getElementById(target);
        if (el) lenis.scrollTo(el, { offset: -64, duration: 1.05 });
      }
      return;
    }

    if (typeof target === 'number') {
      window.scrollTo({ top: target, behavior: 'smooth' });
    } else {
      document.getElementById(target)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const handleNavigate = (view: ActiveView, sectionId?: string) => {
    if (view === 'inventory' && !canOpenInventory) return;
    setActiveView(view);
    setSelectedProductId(null);
    setPublicLocation(view==='storefront' ? '/' : '/'+view);
    if (view === 'storefront') {
      if (sectionId === 'wardrobe-rail') {
        setSelectedProductId(null);
      }
      if (sectionId) {
        setTimeout(() => scrollToTarget(sectionId), 40);
      } else {
        scrollToTarget(0);
      }
    } else {
      scrollToTarget(0);
    }
  };

  const selectFromRail = useCallback((id:string|null)=>{
    if(id!==null)measure('garment_inspection');
    setPublicLocation(id ? productPath(id) : '/');
    setSelectedProductId(id);
  },[setPublicLocation]);

  const handleInspectFromGrid = (id: string) => {
    selectFromRail(id);
    scrollToTarget('wardrobe-rail');
  };
  const missingProduct = selectedProductId !== null && !catalogLoading && !inspection;

  return (
    <div className="min-h-screen flex flex-col bg-white text-[#0D0D0D]">
      {!introDone && (
        <IntroCurtain
          onRevealStart={handleRevealStart}
          onComplete={handleIntroComplete}
        />
      )}

      <Navbar
        activeView={activeView}
        onNavigate={handleNavigate}
        onOpenBag={() => setBagOpen(true)}
      />

      <main className="relative z-0 flex-1">
        {activeView==='storefront' && missingProduct && <section className="max-w-2xl mx-auto py-24 px-6">
          <h1 className="font-serif text-4xl">Garment unavailable</h1>
          <p className="my-4">This garment is not in the current collection.</p>
          <a className="underline" href="/">Back to the showroom</a></section>}
        {activeView === 'storefront' && !missingProduct && (
          <>
            <WardrobeRail
              selectedProductId={selectedProductId}
              onSelectProduct={selectFromRail}
              onOpenBag={() => setBagOpen(true)}
              categoryFilter={categoryFilter}
              onCategoryFilterChange={setCategoryFilter}
              introReady={introRevealStarted}
            />
            <CollectionGrid
              categoryFilter={categoryFilter}
              onInspectProduct={handleInspectFromGrid}
            />
          </>
        )}

        {activeView === 'orders' && (
          <OrdersView onBackToShop={() => handleNavigate('storefront', 'wardrobe-rail')} />
        )}

        {canOpenInventory && activeView === 'inventory' && (
          <Suspense fallback={<p role="status" className="p-6">Loading inventory…</p>}>
            <InventoryAdminView />
          </Suspense>
        )}
      </main>

      <footer className="border-t border-[#E6E6E2] bg-[#F7F7F5]">
        <div className="max-w-[1440px] mx-auto px-6 md:px-10 py-10 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-[#6E6E6A]">
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-serif text-xl tracking-[0.06em] text-[#0D0D0D]">SORAIA</span>
            <span aria-hidden="true">/</span>
            <span>Minimalist Knitwear &amp; Permanent Basics</span>
          </div>
          <div className="flex flex-wrap items-center gap-6">
            <button
              type="button"
              onClick={() => handleNavigate('storefront', 'wardrobe-rail')}
              className="hover:text-[#0D0D0D] transition-colors cursor-pointer"
            >
              Showroom
            </button>
            <button
              type="button"
              onClick={() => handleNavigate('orders')}
              className="hover:text-[#0D0D0D] transition-colors cursor-pointer"
            >
              Orders
            </button>
            {canOpenInventory && <button
              type="button"
              onClick={() => handleNavigate('inventory')}
              className="hover:text-[#0D0D0D] transition-colors cursor-pointer"
            >
              Inventory
            </button>}
            <a href="/terms">Terms of sale</a><a href="/shipping-and-returns">Shipping and returns</a><a href="/contact">Contact</a>
            <a href="/privacy-policy">Privacy policy</a><a href="/cookie-policy">Cookie policy</a><CookieSettingsLink />
            <span className="font-mono">© {new Date().getFullYear()} SORAIA</span>
          </div>
        </div>
        <div className="max-w-[1440px] mx-auto px-6 md:px-10 pb-8 text-xs text-stone-700"><SellerContact compact /></div>
      </footer>

      <CookieControls showroom={activeView==='storefront'} />
      <CartCheckoutDrawer
        open={bagOpen}
        onClose={() => setBagOpen(false)}
        onViewOrders={() => handleNavigate('orders')}
      />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <StoreProvider>
        <SoraiaShell />
      </StoreProvider>
    </ErrorBoundary>
  );
}
