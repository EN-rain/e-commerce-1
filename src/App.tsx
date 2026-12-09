import { useCallback, useEffect, useRef, useState } from 'react';
import Lenis from 'lenis';
import {CookieControls,CookieSettingsLink,measure} from './privacy/Controls';
import { CartCheckoutDrawer } from './components/CartCheckoutDrawer';
import { CollectionGrid } from './components/CollectionGrid';
import { ErrorBoundary } from './components/ErrorBoundary';
import { IntroCurtain } from './components/IntroCurtain';
import { InventoryAdminView } from './components/InventoryAdminView';
import { Navbar } from './components/Navbar';
import { OrdersView } from './components/OrdersView';
import { WardrobeRail } from './components/WardrobeRail';
import { StoreProvider, useStore } from './context/StoreContext';
import type { GarmentCategory } from './data/catalog';
import type { ActiveView } from './types';

function SoraiaShell() {
  const {isAdmin}=useStore();
  const [activeView, setActiveView] = useState<ActiveView>('storefront');
  const [selectedProductId, setSelectedProductId] = useState<string | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<'All' | GarmentCategory>('All');
  const [bagOpen, setBagOpen] = useState(false);
  const [introDone, setIntroDone] = useState(false);
  const [introRevealStarted, setIntroRevealStarted] = useState(false);
  const lenisRef = useRef<Lenis | null>(null);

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
    setActiveView(view);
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
    setSelectedProductId(id);
  },[]);

  const inspectTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (inspectTimerRef.current !== null) window.clearTimeout(inspectTimerRef.current);
    };
  }, []);

  const handleInspectFromGrid = (id: string) => {
    measure('garment_inspection');
    if (inspectTimerRef.current !== null) {
      window.clearTimeout(inspectTimerRef.current);
      inspectTimerRef.current = null;
    }
    const isScrolledDown = typeof window !== 'undefined' && window.scrollY > 140;
    scrollToTarget('wardrobe-rail');
    if (isScrolledDown) {
      inspectTimerRef.current = window.setTimeout(() => {
        setSelectedProductId(id);
        inspectTimerRef.current = null;
      }, 420);
    } else {
      setSelectedProductId(id);
    }
  };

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
        {activeView === 'storefront' && (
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

        {isAdmin && activeView === 'inventory' && <InventoryAdminView />}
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
            {isAdmin && <button
              type="button"
              onClick={() => handleNavigate('inventory')}
              className="hover:text-[#0D0D0D] transition-colors cursor-pointer"
            >
              Inventory
            </button>}
            <a href="/privacy-policy">Privacy policy</a><a href="/cookie-policy">Cookie policy</a><CookieSettingsLink />
            <span className="font-mono">© {new Date().getFullYear()} SORAIA</span>
          </div>
        </div>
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
