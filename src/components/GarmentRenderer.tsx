import React, { useEffect, useRef, useState } from 'react';
import type { GarmentColorway, Product } from '../data/catalog';

interface GarmentRendererProps {
  product: Product;
  colorway?: GarmentColorway;
  className?: string;
  alt?: string;
  dropShadow?: boolean;
}

export function getFabricMaskUrl(imageUrl: string): string {
  return imageUrl.replace(/\.(webp|png|jpg|jpeg)(\?.*)?$/i, '_mask.png');
}

/**
 * Computes neutral luminance lift so GPU `multiply` dyeing works cleanly on light, mid,
 * and dark garments alike while keeping 100% of fabric folds, ribs, and knit texture sharp.
 */
function getNeutralShadeFilter(baseClothLum: number): string {
  if (baseClothLum >= 210) {
    return 'grayscale(1) brightness(0.98) contrast(1.12)';
  }
  if (baseClothLum >= 135) {
    const b = Math.min(1.48, Math.max(1.14, 212 / Math.max(85, baseClothLum)));
    return `grayscale(1) brightness(${b.toFixed(2)}) contrast(1.06)`;
  }
  const b = Math.min(2.85, Math.max(1.85, 195 / Math.max(58, baseClothLum)));
  return `grayscale(1) brightness(${b.toFixed(2)}) contrast(0.96)`;
}

function isColorOriginal(cw?: GarmentColorway): boolean {
  return !cw || cw.isOriginal === true || !cw.dyeHex;
}

const preloadedMasks = new Set<string>();
function preloadMaskImage(url: string) {
  if ( typeof window === 'undefined' || preloadedMasks.has(url)) return;
  preloadedMasks.add(url);
  const img = new Image();
  img.decoding = 'async';
  img.src = url;
}

/**
 * High-resolution single-image garment renderer with zero-latency GPU fabric recoloring
 * and a slow, silky dye transition (~920ms) across the fabric.
 * - Keeps the PNG32 fabric mask and grayscale luminance cloth layer permanently mounted and
 *   GPU-warmed from initial render so the very first colorway click has zero decode or raster lag.
 */
export const GarmentRenderer = React.memo(function GarmentRenderer({
  product,
  colorway,
  className = '',
  alt,
}: GarmentRendererProps) {
  const [failed, setFailed] = useState(false);
  const activeColor = colorway ?? product.colorways[0];

  const imgSrc = `${product.imageUrl}?v=12`;
  const maskUrl = `${getFabricMaskUrl(product.imageUrl)}?v=12`;
  const shadeFilter = getNeutralShadeFilter(product.baseClothLum);

  // Eagerly warm the mask texture in browser memory on mount
  useEffect(() => {
    preloadMaskImage(maskUrl);
  }, [maskUrl]);

  // Remember the most recent non-original dye hex so fading back to the original studio colorway
  // smoothly dissolves the previous pigment instead of snapping to transparent.
  const firstFallbackDye =
    product.colorways.find((c) => !isColorOriginal(c) && c.dyeHex)?.dyeHex ?? '#1B1B1D';
  const lastDyeHexRef = useRef<string>(activeColor.dyeHex ?? firstFallbackDye);
  if (!isColorOriginal(activeColor) && activeColor.dyeHex) {
    lastDyeHexRef.current = activeColor.dyeHex;
  }

  const isOriginal = isColorOriginal(activeColor);
  const activeDyeHex = isOriginal ? lastDyeHexRef.current : (activeColor.dyeHex ?? lastDyeHexRef.current);

  if (failed) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center bg-[#EAE7DF]/70 border border-[#D8D4CB] p-6 text-center">
        <span className="font-serif text-xl text-[#18181A]">{product.name}</span>
        <span className="font-mono text-xs text-[#63605B] mt-1">{product.sku}</span>
      </div>
    );
  }

  const fabricMaskStyle: React.CSSProperties = {
    WebkitMaskImage: `url(${maskUrl})`,
    maskImage: `url(${maskUrl})`,
    maskMode: 'alpha',
    WebkitMaskSize: 'contain',
    maskSize: 'contain',
    WebkitMaskRepeat: 'no-repeat',
    maskRepeat: 'no-repeat',
    WebkitMaskPosition: 'center',
    maskPosition: 'center',
    opacity: isOriginal ? 0 : 1,
    willChange: 'opacity',
    transform: 'translateZ(0)',
    transition: 'opacity 920ms cubic-bezier(0.22, 1, 0.36, 1)',
  };

  return (
    <div className={`relative w-full h-full select-none ${className}`}>
      {/* Permanent crisp studio garment photograph (wooden hanger + steel hook stay untouched) */}
      <img
        src={imgSrc}
        alt={alt ?? `${product.name} in ${activeColor?.name ?? 'studio'} colorway`}
        decoding="async"
        draggable={false}
        onError={() => setFailed(true)}
        className="w-full h-full object-contain pointer-events-none"
      />

      {/* Permanently mounted, GPU-promoted fabric dye stage (zero first-click mount/decode lag) */}
      <div
        aria-hidden="true"
        className="absolute inset-0 pointer-events-none"
        style={fabricMaskStyle}
      >
        <div className="absolute inset-0 pointer-events-none" style={{ isolation: 'isolate' }}>
          <img
            src={imgSrc}
            alt=""
            decoding="async"
            draggable={false}
            className="absolute inset-0 w-full h-full object-contain pointer-events-none"
            style={{
              filter: shadeFilter,
              transform: 'translateZ(0)',
            }}
          />
          <div
            className="absolute inset-0 pointer-events-none"
            style={{
              backgroundColor: activeDyeHex,
              mixBlendMode: 'multiply',
              willChange: 'background-color',
              transition: 'background-color 920ms cubic-bezier(0.22, 1, 0.36, 1)',
            }}
          />
        </div>
      </div>
    </div>
  );
});
