import { useEffect, useState } from 'react';
import { ShoppingBag } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import type { ActiveView } from '../types';

interface NavbarProps {
  activeView: ActiveView;
  onNavigate: (view: ActiveView, sectionId?: string) => void;
  onOpenBag: () => void;
}

export function Navbar({ activeView, onNavigate, onOpenBag }: NavbarProps) {
  const { authReady, cartCount, isAdmin } = useStore();
  const canOpenInventory = authReady && isAdmin;
  const [bagPulse, setBagPulse] = useState(false);

  useEffect(() => {
    let timer: number | null = null;
    const handleReceive = () => {
      setBagPulse(false);
      window.requestAnimationFrame(() => {
        setBagPulse(true);
      });
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        setBagPulse(false);
        timer = null;
      }, 460);
    };
    window.addEventListener('soraia:bag-receive', handleReceive);
    return () => {
      window.removeEventListener('soraia:bag-receive', handleReceive);
      if (timer !== null) window.clearTimeout(timer);
    };
  }, []);

  return (
    <header className="sticky top-0 z-50 bg-white/95 backdrop-blur-md border-b border-[#E6E6E2]">
      <div className="max-w-[1440px] mx-auto px-6 md:px-10 h-16 flex items-center justify-between gap-8">
        {/* Zone 1: Single-element luxury wordmark */}
        <button
          type="button"
          onClick={() => onNavigate('storefront', 'wardrobe-rail')}
          className="font-serif text-[26px] leading-none tracking-[0.06em] text-[#0D0D0D] whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#0D0D0D]"
        >
          SORAIA
        </button>

        {/* Zone 2: 4 restrained single-line text navigation links */}
        <nav
          aria-label="Primary"
          className="hidden md:flex items-center gap-8 text-[13px] font-normal tracking-[0.01em] text-[#6E6E6A]"
        >
          <button
            type="button"
            onClick={() => onNavigate('storefront', 'wardrobe-rail')}
            className={`whitespace-nowrap shrink-0 py-1 transition-colors cursor-pointer border-b ${
              activeView === 'storefront'
                ? 'text-[#0D0D0D] border-[#0D0D0D]'
                : 'border-transparent hover:text-[#0D0D0D]'
            }`}
          >
            Showroom
          </button>
          <button
            type="button"
            onClick={() => onNavigate('storefront', 'collection-grid')}
            className="whitespace-nowrap shrink-0 py-1 transition-colors cursor-pointer border-b border-transparent hover:text-[#0D0D0D]"
          >
            Collection
          </button>
          <button
            type="button"
            onClick={() => onNavigate('orders')}
            className={`whitespace-nowrap shrink-0 py-1 transition-colors cursor-pointer border-b ${
              activeView === 'orders'
                ? 'text-[#0D0D0D] border-[#0D0D0D]'
                : 'border-transparent hover:text-[#0D0D0D]'
            }`}
          >
            Orders
          </button>
           {canOpenInventory && <button
            type="button"
            onClick={() => onNavigate('inventory')}
            className={`whitespace-nowrap shrink-0 py-1 transition-colors cursor-pointer border-b ${
              activeView === 'inventory'
                ? 'text-[#0D0D0D] border-[#0D0D0D]'
                : 'border-transparent hover:text-[#0D0D0D]'
            }`}
          >
            Inventory
          </button>}
        </nav>

        {/* Zone 3: Single crisp monochrome primary action */}
        <button
          id="navbar-bag-button"
          type="button"
          onClick={onOpenBag}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-medium tracking-[0.02em] bg-[#0D0D0D] text-white hover:bg-[#2A2A2D] transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#0D0D0D] focus-visible:ring-offset-2 ${
            bagPulse ? 'bag-receive-pop' : ''
          }`}
        >
          <ShoppingBag className="w-3.5 h-3.5" strokeWidth={1.6} aria-hidden="true" />
          <span className="tabular-nums">Bag ({cartCount})</span>
        </button>
      </div>

      {/* Compact mobile navigation row */}
      <nav
        aria-label="Mobile navigation"
        className="flex md:hidden items-center justify-around border-t border-[#E6E6E2] px-4 py-2 text-xs text-[#6E6E6A]"
      >
        <button
          type="button"
          onClick={() => onNavigate('storefront', 'wardrobe-rail')}
          className={`whitespace-nowrap shrink-0 ${activeView === 'storefront' ? 'text-[#0D0D0D] font-medium' : ''}`}
        >
          Showroom
        </button>
        <button
          type="button"
          onClick={() => onNavigate('storefront', 'collection-grid')}
          className="whitespace-nowrap shrink-0"
        >
          Collection
        </button>
        <button
          type="button"
          onClick={() => onNavigate('orders')}
          className={`whitespace-nowrap shrink-0 ${activeView === 'orders' ? 'text-[#0D0D0D] font-medium' : ''}`}
        >
          Orders
        </button>
         {canOpenInventory && <button
          type="button"
          onClick={() => onNavigate('inventory')}
          className={`whitespace-nowrap shrink-0 ${activeView === 'inventory' ? 'text-[#0D0D0D] font-medium' : ''}`}
        >
          Inventory
        </button>}
      </nav>
    </header>
  );
}
