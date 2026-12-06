import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { GarmentColorway, Product } from '../data/catalog';
import { GarmentRenderer } from './GarmentRenderer';

export interface FlyingGarmentItem {
  flightId: string;
  product: Product;
  colorway: GarmentColorway;
  startX: number;
  startY: number;
  width: number;
  height: number;
  targetX: number;
  targetY: number;
}

function easeOutBackSoft(t: number): number {
  const c1 = 1.35;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function FlyingGarmentClone({
  item,
  onDone,
}: {
  item: FlyingGarmentItem;
  onDone: (flightId: string) => void;
}) {
  const elRef = useRef<HTMLDivElement | null>(null);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  useEffect(() => {
    const el = elRef.current;
    if (!el) return;

    const popDuration = 280;
    const flyDuration = 720;
    const totalDuration = popDuration + flyDuration;
    const startTime = performance.now();

    // Elevated mid-flight control point so the garment rises gracefully in a curved arc into the top-right bag
    const popY = item.startY - 34;
    const ctrlX = item.startX + (item.targetX - item.startX) * 0.42;
    const ctrlY = Math.min(popY, item.targetY) - 70;

    let rafId = 0;

    const tick = (now: number) => {
      const elapsed = now - startTime;

      if (elapsed < popDuration) {
        // Phase 1: Crisp pop-up & scale lift right off the hanger
        const p = Math.min(1, elapsed / popDuration);
        const eased = easeOutBackSoft(p);
        const cx = item.startX;
        const cy = item.startY + (popY - item.startY) * eased;
        const scale = 1 + 0.14 * eased;
        const rot = -3.5 * eased;

        el.style.transform = `translate3d(${(cx - item.width / 2).toFixed(2)}px, ${(cy - item.height / 2).toFixed(2)}px, 0) scale(${scale.toFixed(4)}) rotate(${rot.toFixed(2)}deg)`;
        el.style.opacity = '1';
      } else {
        // Phase 2: Shrink smoothly while gliding on a quadratic Bezier arc into the top-right Bag button
        const f = Math.min(1, (elapsed - popDuration) / flyDuration);
        const u = easeInOutCubic(f);
        const oneMinusU = 1 - u;

        const cx =
          oneMinusU * oneMinusU * item.startX +
          2 * oneMinusU * u * ctrlX +
          u * u * item.targetX;
        const cy =
          oneMinusU * oneMinusU * popY +
          2 * oneMinusU * u * ctrlY +
          u * u * item.targetY;

        const scale = 1.14 + (0.07 - 1.14) * Math.pow(u, 0.88);
        const rot = -3.5 + 18 * u;
        const opacity = f > 0.82 ? Math.max(0, 1 - (f - 0.82) / 0.18) : 1;

        el.style.transform = `translate3d(${(cx - item.width / 2).toFixed(2)}px, ${(cy - item.height / 2).toFixed(2)}px, 0) scale(${scale.toFixed(4)}) rotate(${rot.toFixed(2)}deg)`;
        el.style.opacity = opacity.toFixed(3);
      }

      if (elapsed < totalDuration) {
        rafId = requestAnimationFrame(tick);
      } else {
        window.dispatchEvent(new CustomEvent('soraia:bag-receive'));
        doneRef.current(item.flightId);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [item]);

  return (
    <div
      ref={elRef}
      aria-hidden="true"
      className="fixed top-0 left-0 pointer-events-none z-[95] will-change-transform"
      style={{
        width: `${item.width}px`,
        height: `${item.height}px`,
        transformOrigin: 'center center',
        transform: `translate3d(${(item.startX - item.width / 2).toFixed(2)}px, ${(item.startY - item.height / 2).toFixed(2)}px, 0) scale(1)`,
        filter: 'drop-shadow(0 18px 28px rgba(13, 13, 13, 0.14))',
      }}
    >
      <GarmentRenderer product={item.product} colorway={item.colorway} />
    </div>
  );
}

export function FlyToBagOverlay({
  items,
  onComplete,
}: {
  items: FlyingGarmentItem[];
  onComplete: (flightId: string) => void;
}) {
  if (items.length === 0 || typeof document === 'undefined') return null;

  return createPortal(
    <>
      {items.map((item) => (
        <FlyingGarmentClone key={item.flightId} item={item} onDone={onComplete} />
      ))}
    </>,
    document.body,
  );
}
