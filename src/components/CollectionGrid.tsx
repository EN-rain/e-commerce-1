import { readVariantStock } from '../data/variantStock';
import { productPath } from '../storefront/routes';
import { useState } from 'react';
import {
  GARMENT_SIZES,
  type GarmentCategory,
  type Product,
} from '../data/catalog';
import { useStore } from '../context/StoreContext';
import { GarmentRenderer } from './GarmentRenderer';

interface CollectionGridProps {
  categoryFilter: 'All' | GarmentCategory;
  onInspectProduct: (productId: string) => void;
}

function totalStock(product: Product, color: string): number {
  return GARMENT_SIZES.reduce((sum, s) => sum + readVariantStock(product,color,s), 0);
}

export function CollectionGrid({ categoryFilter, onInspectProduct }: CollectionGridProps) {
  const { products, formatUsd } = useStore();
  const [cardColorways, setCardColorways] = useState<Record<string, string>>({});

  const visible =
    categoryFilter === 'All'
      ? products
      : products.filter((p) => p.category === categoryFilter);

  return (
    <section
      id="collection-grid"
      className="relative isolate z-0 bg-white max-w-[1440px] mx-auto px-6 md:px-10 py-20 md:py-24"
    >
      {/* Editorial Section Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-8 mb-12 border-b border-[#E6E6E2]">
        <div>
          <h2 className="font-serif text-[34px] sm:text-[44px] font-normal text-[#0D0D0D] leading-none tracking-[-0.02em]">
            Collection Index
          </h2>
          <p className="text-xs text-[#6E6E6A] mt-2">
            Permanent silhouettes in Italian merino, Wakayama loopwheel cotton, and Scottish cashmere.
          </p>
        </div>
        <span className="font-mono text-xs text-[#6E6E6A] tabular-nums">
          {String(visible.length).padStart(2, '0')} {visible.length === 1 ? 'silhouette' : 'silhouettes'}
        </span>
      </div>

      {/* Architectural 3-Column Monochrome Gallery Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-8 gap-y-14">
        {visible.map((product, index) => {

          const chosenId = cardColorways[product.id];
          const activeColor =
            product.colorways.find((c) => c.id === chosenId) ?? product.colorways[0];
          const units = totalStock(product,activeColor.id);

          return (
            <article
              key={product.id}
              onClick={(e) => { if (!(e.target as Element).closest('a,button')) onInspectProduct(product.id); }}
              className="group cursor-pointer flex flex-col"
            >
              {/* Uniform 3:4 Alabaster Studio Plate with Slow Weighted Hover Scale */}
              <div className="aspect-[3/4] bg-[#F5F5F2] relative overflow-hidden flex items-center justify-center p-9 transition-colors duration-300 group-hover:bg-[#EFEFEC]">
                <span className="absolute top-4 left-4 font-mono text-[11px] text-[#8E8E89] tabular-nums">
                  {String(index + 1).padStart(2, '0')}
                </span>
                <div className="w-full h-full transition-transform duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] group-hover:scale-[1.045]">
                  <GarmentRenderer product={product} colorway={activeColor} />
                </div>
              </div>

              {/* Clean Minimalist Garment Details */}
              <div className="pt-4 flex-1 flex flex-col justify-between gap-3">
                <div>
                  <div className="flex items-baseline justify-between gap-4">
                    <h3 className="font-serif text-[24px] font-normal text-[#0D0D0D] leading-snug group-hover:underline underline-offset-4 decoration-[#0D0D0D]/30">
                      <a href={productPath(product.id)} onClick={e=>{
                        if(e.button===0&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey&&!e.altKey){e.preventDefault();onInspectProduct(product.id)}
                      }}>{product.name}</a>
                    </h3>
                    <span className="font-mono text-sm text-[#0D0D0D] tabular-nums shrink-0">
                      {formatUsd(product.priceUsd)}
                    </span>
                  </div>

                  <p className="text-xs text-[#6E6E6A] mt-1">
                    {product.category} · {product.gsm} GSM ·{' '}
                    {units <= 0
                      ? 'Sold out'
                      : units <= 8
                        ? `${units} left`
                        : `${units} in stock`}
                  </p>
                </div>

                {/* Live Interactive Colorway Dots */}
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="flex items-center justify-between pt-3 border-t border-[#EFEFEC] text-xs"
                >
                  <div className="flex items-center gap-2.5 py-1 px-1">
                    {product.colorways.map((cw) => {
                      const active = cw.id === activeColor.id;
                      return (
                        <button
                          key={cw.id}
                          type="button"
                          title={cw.name}
                          aria-label={`Preview ${cw.name} for ${product.name}`}
                          onClick={() =>
                            setCardColorways((prev) => ({ ...prev, [product.id]: cw.id }))
                          }
                          className={`w-4 h-4 rounded-full shrink-0 transition-transform cursor-pointer ${
                            active
                              ? 'ring-2 ring-[#0D0D0D] ring-offset-2 ring-offset-white scale-110'
                              : 'ring-1 ring-[#D6D6D2] hover:scale-110'
                          }`}
                          style={{ backgroundColor: cw.hex }}
                        />
                      );
                    })}
                  </div>
                  <span className="text-[11px] text-[#6E6E6A] truncate max-w-[140px]">
                    {activeColor.name}
                  </span>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
