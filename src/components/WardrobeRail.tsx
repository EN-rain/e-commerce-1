import { readVariantStock } from '../data/variantStock';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  Globe,
  RotateCw,
  User as UserIcon,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  GARMENT_SIZES,
  SUPPORTED_CURRENCIES,
  type CurrencyCode,
  type GarmentCategory,
  type GarmentSize,
  type Product,
  type SizeMeasurement,
} from '../data/catalog';
import { useStore } from '../context/StoreContext';
import { FlyToBagOverlay, type FlyingGarmentItem } from './FlyToBagOverlay';
import { GarmentRenderer } from './GarmentRenderer';

interface WardrobeRailProps {
  selectedProductId: string | null;
  onSelectProduct: (productId: string | null) => void;
  onOpenBag: () => void;
  categoryFilter: 'All' | GarmentCategory;
  onCategoryFilterChange: (cat: 'All' | GarmentCategory) => void;
  introReady?: boolean;
}

interface GarmentPhysicsNode {
  x: number;
  y: number;
  scale: number;
  opacity: number;
  angle: number;
  vAngle: number;
  initialized: boolean;
}

function getTotalStock(product: Product, color: string): number {
  return GARMENT_SIZES.reduce((sum, s) => sum + readVariantStock(product,color,s), 0);
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

/**
 * Silky balanced ease-in-out (cubic + sine) for slow, unmistakable zoom into dead center:
 * smooth visible ramp-up right from click, lush mid-zoom glide, velvety deceleration.
 */
function easeInOutSilk(t: number): number {
  const u = clamp(t, 0, 1);
  const cubic = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
  const sine = -(Math.cos(Math.PI * u) - 1) / 2;
  return cubic * 0.55 + sine * 0.45;
}

interface GarmentSnapshot {
  x: number;
  y: number;
  scale: number;
  opacity: number;
}

/**
 * Computes proportional horizontal (chest) and vertical (length) scale ratios from a
 * garment's actual XS to XL measurements relative to size M so picking a size visibly
 * resizes the shirt's drape on the hanger.
 */
function getGarmentSizeScale(
  product: Product | null | undefined,
  size: GarmentSize,
): { sx: number; sy: number } {
  if (!product) return { sx: 1, sy: 1 };
  const base = product.measurements.M;
  const cur = product.measurements[size];
  if (!base || !cur) return { sx: 1, sy: 1 };
  const sx = clamp(1 + ((cur.chestCm - base.chestCm) / base.chestCm) * 1.75, 0.84, 1.18);
  const sy = clamp(1 + ((cur.lengthCm - base.lengthCm) / base.lengthCm) * 1.75, 0.87, 1.15);
  return { sx, sy };
}

/**
 * Architectural tailoring measurement lines anchored directly around the active garment.
 * Dynamically expands and contracts in lockstep with XS to XL size changes.
 */
function GarmentDimensionLines({
  renderW,
  renderH,
  sizeScale,
  size,
  measurements,
  visible,
  compact,
}: {
  renderW: number;
  renderH: number;
  sizeScale: { sx: number; sy: number };
  size: GarmentSize;
  measurements: SizeMeasurement;
  visible: boolean;
  compact: boolean;
}) {
  const ox = renderW * 0.5;
  const oy = renderH * 0.1;

  const yTop = Math.round(oy + (renderH * 0.19 - oy) * sizeScale.sy);
  const yBot = Math.round(oy + (renderH * (compact ? 0.875 : 0.925) - oy) * sizeScale.sy);
  const halfChest = Math.round(renderW * 0.255 * sizeScale.sx);
  const halfSleeve = Math.round(renderW * (compact ? 0.405 : 0.425) * sizeScale.sx);

  const lengthHeight = Math.max(40, yBot - yTop);
  const chestWidth = Math.max(60, halfChest * 2);
  const rightLineX = Math.round(ox + halfSleeve + (compact ? 8 : 18));
  const lengthMidY = Math.round(yTop + lengthHeight / 2);

  const transitionSpec =
    'left 460ms cubic-bezier(0.22, 1, 0.36, 1), top 460ms cubic-bezier(0.22, 1, 0.36, 1), width 460ms cubic-bezier(0.22, 1, 0.36, 1), height 460ms cubic-bezier(0.22, 1, 0.36, 1)';

  return (
    <div
      aria-hidden="true"
      className="absolute inset-0 pointer-events-none select-none z-30"
      style={{
        opacity: visible ? 1 : 0,
        transition: 'opacity 420ms cubic-bezier(0.65, 0, 0.35, 1)',
      }}
    >
      {/* Right-side vertical garment Length caliper line */}
      <div
        className="absolute w-px bg-[#0D0D0D]/55"
        style={{
          left: `${rightLineX}px`,
          top: `${yTop}px`,
          height: `${lengthHeight}px`,
          transition: transitionSpec,
        }}
      >
        {/* Top & bottom caliper end ticks */}
        <span className="absolute top-0 -left-1 w-[9px] h-px bg-[#0D0D0D]/70" />
        <span className="absolute bottom-0 -left-1 w-[9px] h-px bg-[#0D0D0D]/70" />
        {/* Faint witness ticks pointing cleanly toward shoulder & hem */}
        <span className="absolute top-0 right-1 w-3.5 border-t border-dashed border-[#0D0D0D]/20" />
        <span className="absolute bottom-0 right-1 w-3.5 border-t border-dashed border-[#0D0D0D]/20" />
      </div>

      {/* Clean unboxed architectural size & length readout strictly to the right of the caliper line (never overlapping the sleeve!) */}
      <div
        className="absolute -translate-y-1/2 flex flex-col gap-0.5 whitespace-nowrap"
        style={{
          left: `${rightLineX + (compact ? 7 : 13)}px`,
          top: `${lengthMidY}px`,
          transition: transitionSpec,
        }}
      >
        <span className="font-mono text-[10px] sm:text-[11px] font-medium tracking-[0.04em] text-[#0D0D0D]">
          Size {size}
        </span>
        <span className="font-mono text-[10px] sm:text-[11px] text-[#0D0D0D] tabular-nums">
          {compact ? `${measurements.lengthCm} cm L` : `Length ${measurements.lengthCm} cm`}
        </span>
        <span className="font-mono text-[9px] sm:text-[10px] text-[#6E6E6A] tabular-nums">
          {compact ? `${measurements.shoulderCm} cm Sh` : `Shoulder ${measurements.shoulderCm} cm`}
        </span>
      </div>

      {/* Bottom horizontal garment Chest caliper line directly beneath hem */}
      <div
        className="absolute h-px bg-[#0D0D0D]/55"
        style={{
          top: `${yBot + (compact ? 8 : 13)}px`,
          left: `${Math.round(ox - halfChest)}px`,
          width: `${chestWidth}px`,
          transition: transitionSpec,
        }}
      >
        <span className="absolute -top-1 left-0 w-px h-[9px] bg-[#0D0D0D]/70" />
        <span className="absolute -top-1 right-0 w-px h-[9px] bg-[#0D0D0D]/70" />
      </div>

      {/* Centered unboxed Chest width readout beneath the bottom caliper line */}
      <div
        className="absolute -translate-x-1/2 whitespace-nowrap font-mono text-[10px] sm:text-[11px] text-[#0D0D0D] tabular-nums"
        style={{
          left: `${Math.round(ox)}px`,
          top: `${yBot + (compact ? 14 : 21)}px`,
          transition: transitionSpec,
        }}
      >
        Chest · {measurements.chestCm} cm
      </div>
    </div>
  );
}

export function WardrobeRail({
  selectedProductId,
  onSelectProduct,
  onOpenBag,
  categoryFilter,
  onCategoryFilterChange,
  introReady = true,
}: WardrobeRailProps) {
  const {
    products,
    currency,
    setCurrency,
    formatUsd,
    addToCart,
    user,
    signInWithGoogle,
    signOutUser,

  } = useStore();

  const filteredProducts = useMemo(() => {
    if (categoryFilter === 'All') return products;
    return products.filter((p) => p.category === categoryFilter);
  }, [products, categoryFilter]);

  const [focusedIndex, setFocusedIndex] = useState(2);
  const [stageWidth, setStageWidth] = useState(1280);
  const [isDraggingUI, setIsDraggingUI] = useState(false);

  // Per-garment colorway selection
  const [chosenColorways, setChosenColorways] = useState<Record<string, string>>({});

  // Detail inspection controls
  const [selectedSize, setSelectedSize] = useState<GarmentSize>('M');
  const [showBackView, setShowBackView] = useState(false);
  const [isMacroZoomed, setIsMacroZoomed] = useState(false);
  const [addPhase, setAddPhase] = useState<'idle' | 'adding' | 'added'>('idle');
  const [stockNotice, setStockNotice] = useState<string | null>(null);
  const [flyingItems, setFlyingItems] = useState<FlyingGarmentItem[]>([]);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const railThumbRef = useRef<HTMLDivElement | null>(null);
  const isScrubbingBarRef = useRef<boolean>(false);
  const itemElsRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const swingElsRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const macroBoxRef = useRef<HTMLDivElement | null>(null);
  const sizeWrapRef = useRef<HTMLDivElement | null>(null);

  const selectedProduct = useMemo(
    () => products.find((p) => p.id === selectedProductId) ?? null,
    [products, selectedProductId],
  );

  // Smoothly choreographed mount/exit state for the detail specification card & swatch rail
  // so clicking a shirt NEVER abruptly pops UI in or snaps it out.
  const [renderedDetailProduct, setRenderedDetailProduct] = useState<Product | null>(selectedProduct);
  const [detailPanelVisible, setDetailPanelVisible] = useState<boolean>(Boolean(selectedProduct));

  useEffect(() => {
    if (selectedProduct) {
      setRenderedDetailProduct(selectedProduct);
      const timer = window.setTimeout(() => {
        setDetailPanelVisible(true);
      }, 480);
      return () => window.clearTimeout(timer);
    }

    setDetailPanelVisible(false);
    const unmountTimer = window.setTimeout(() => {
      setRenderedDetailProduct(null);
    }, 520);
    return () => window.clearTimeout(unmountTimer);
  }, [selectedProduct]);

  const isDesktop = stageWidth >= 1080;
  const isCompact = stageWidth < 640;

  // Generous showroom proportions: commanding garments on the rail (trimmed 896x1000 zero-bottom-void aspect ratio)
  // that slowly zoom into dead center when clicked.
  const layout = useMemo(() => {
    const n = Math.max(1, filteredProducts.length);
    if (isCompact) {
      // Keep full, unshrunk showroom garment dimensions on the mobile rail so the rack
      // spans wide and overlaps across the mobile screen edges!
      const itemW = 340;
      const itemH = Math.round((itemW * 1000) / 896);
      const detailScale = 1.0;
      return {
        itemW,
        itemH,
        renderW: itemW,
        renderH: itemH,
        baseStep: 106,
        partRadius: 54,
        cameraFollow: 0.72,
        detailScale,
      };
    }
    const itemW = clamp(Math.round(stageWidth * 0.315), 356, 424);
    const itemH = Math.round((itemW * 1000) / 896);
    const baseStep = n <= 1 ? 0 : clamp(Math.round(itemW * 0.34), 108, 138);
    const partRadius = clamp(Math.round(itemW * 0.24), 72, 96);
    const detailScale = isDesktop
      ? clamp(516 / itemW, 1.22, 1.42)
      : clamp(468 / itemW, 1.2, 1.36);

    return {
      itemW,
      itemH,
      renderW: Math.round(itemW * detailScale),
      renderH: Math.round(itemH * detailScale),
      baseStep,
      partRadius,
      cameraFollow: n <= 1 ? 0 : 0.28,
      detailScale,
    };
  }, [filteredProducts.length, stageWidth, isCompact, isDesktop]);

  // Direct-DOM 120fps physics state (zero React re-renders during drag/glide/sway)
  const physRef = useRef({
    focusPos: 2,
    targetFocusPos: 2,
    focusVel: 0,
    isPointerDown: false,
    isDraggingRail: false,
    dragStartX: 0,
    lastPointerX: 0,
    lastPointerTime: 0,
    dragMovedPx: 0,
    hoverCooldownUntil: 0,
    isDetailDown: false,
    detailDragStartX: 0,
    detailDragDx: 0,
    detailMovedPx: 0,
    lastSelectedId: null as string | null,
    zoomTransition: {
      active: false,
      mode: 'in' as 'in' | 'out' | 'switch',
      startTime: 0,
      durationMs: 1150,
      snapshots: {} as Record<string, GarmentSnapshot>,
    },
    garments: {} as Record<string, GarmentPhysicsNode>,
  });

  const liveRef = useRef({
    filteredProducts,
    selectedProduct,
    layout,
    stageWidth,
    isDesktop,
    isCompact,
    focusedIndex,
    introReady,
  });
  liveRef.current.filteredProducts = filteredProducts;
  liveRef.current.selectedProduct = selectedProduct;
  liveRef.current.layout = layout;
  liveRef.current.stageWidth = stageWidth;
  liveRef.current.isDesktop = isDesktop;
  liveRef.current.isCompact = isCompact;
  liveRef.current.focusedIndex = focusedIndex;
  liveRef.current.introReady = introReady;

  const rafIdRef = useRef<number | null>(null);
  const lastFrameTimeRef = useRef<number>(0);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const update = () => {
      if (el.clientWidth > 0) setStageWidth(el.clientWidth);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const stepPhysics = useCallback((now: number) => {
    const prev = lastFrameTimeRef.current || now - 16;
    lastFrameTimeRef.current = now;
    const dt = Math.min(0.032, Math.max(0.004, (now - prev) / 1000));

    const phys = physRef.current;
    const {
      filteredProducts: items,
      selectedProduct: sel,
      layout: lay,
      isCompact: compact,
    } = liveRef.current;

    const n = items.length;
    if (n === 0) {
      rafIdRef.current = null;
      return;
    }

    const maxIdx = Math.max(0, n - 1);
    const currentSelId = sel?.id ?? null;

    // Detect selection change on the exact first frame and snapshot every garment's live state
    // so zoom-in, zoom-out, and piece-to-piece switches glide slowly with true ease-in-out easing.
    if (currentSelId !== phys.lastSelectedId) {
      const prevSelId = phys.lastSelectedId;
      phys.lastSelectedId = currentSelId;

      if (liveRef.current.introReady) {
        const snapshots: Record<string, GarmentSnapshot> = {};
        for (let i = 0; i < n; i++) {
          const id = items[i].id;
          const node = phys.garments[id];
          if (node && node.initialized) {
            snapshots[id] = {
              x: node.x,
              y: node.y,
              scale: node.scale,
              opacity: node.opacity,
            };
          }
        }
        const mode: 'in' | 'out' | 'switch' =
          prevSelId === null && currentSelId !== null
            ? 'in'
            : prevSelId !== null && currentSelId === null
              ? 'out'
              : 'switch';
        phys.zoomTransition = {
          active: true,
          mode,
          startTime: now,
          durationMs: mode === 'in' ? 1150 : mode === 'out' ? 880 : 760,
          snapshots,
        };
      } else {
        phys.zoomTransition.active = false;
      }
    }

    if (!phys.isDraggingRail) {
      const clampedTarget = clamp(phys.targetFocusPos, 0, maxIdx);
      phys.targetFocusPos = clampedTarget;
      const diff = clampedTarget - phys.focusPos;
      phys.focusVel = (phys.focusVel + diff * 138 * dt) * Math.exp(-16 * dt);
      phys.focusPos += phys.focusVel * dt;
      if (Math.abs(diff) < 0.002 && Math.abs(phys.focusVel) < 0.005) {
        phys.focusPos = clampedTarget;
        phys.focusVel = 0;
      }
    } else {
      phys.focusVel *= Math.exp(-10 * dt);
    }

    const nearestIdx = clamp(Math.round(phys.focusPos), 0, maxIdx);
    if (!sel && nearestIdx !== liveRef.current.focusedIndex) {
      liveRef.current.focusedIndex = nearestIdx;
      setFocusedIndex(nearestIdx);
    }

    const zt = phys.zoomTransition;
    const isTransitionFrame = zt.active;
    const zoomRawT = isTransitionFrame ? clamp((now - zt.startTime) / zt.durationMs, 0, 1) : 1;

    let maxActivity =
      (isTransitionFrame ? 10 : 0) +
      Math.abs(phys.targetFocusPos - phys.focusPos) * 20 +
      Math.abs(phys.focusVel) * 10;
    const posLerp = 1 - Math.exp(-13.5 * dt);

    for (let i = 0; i < n; i++) {
      const product = items[i];
      let g = phys.garments[product.id];
      if (!g) {
        g = { x: 0, y: 0, scale: 1, opacity: 1, angle: 0, vAngle: 0, initialized: false };
        phys.garments[product.id] = g;
      }

      const isSelected = sel?.id === product.id;
      const anySelected = Boolean(sel);
      const isIntroPending = !liveRef.current.introReady;

      let tx = 0;
      let ty = 0;
      let tScale = 1;
      let tOpacity = 1;
      let zIndex = 12;

      if (isIntroPending) {
        tx = (i - (n - 1) / 2) * 18;
        ty = -26;
        tScale = 0.84;
        tOpacity = 0;
        zIndex = 12 + i;
      } else if (anySelected) {
        if (isSelected) {
          // On desktop/tablet zoom into dead center (tx = 0); on compact mobile nudge slightly left (-24px)
          // and fit comfortably inside the 355px detail stage so the right-side caliper labels and bottom
          // Colorway + Size deck fit on a single screen without overlap!
          tx = compact ? -24 : 0;
          ty = compact ? -8 : 8;
          tScale = compact ? lay.detailScale * 0.76 : lay.detailScale;
          tOpacity = 1;
          zIndex = 24;
        } else {
          const selIdx = items.findIndex((p) => p.id === sel?.id);
          const refIdx = selIdx >= 0 ? selIdx : nearestIdx;
          const dir = i < refIdx ? -1 : 1;
          const baseX = (i - (n - 1) / 2) * lay.baseStep;
          tx = baseX + dir * 320;
          ty = 0;
          tScale = 0.8;
          tOpacity = 0;
          zIndex = 8;
        }
      } else if (compact) {
        const d = i - phys.focusPos;
        const absD = Math.abs(d);
        const rackPan = -(phys.focusPos - (n - 1) / 2) * (lay.baseStep * lay.cameraFollow);
        const baseX = (i - (n - 1) / 2) * lay.baseStep + rackPan;
        const partShift = Math.tanh(d * 1.55) * lay.partRadius;
        tx = baseX + partShift;
        // Keep ty = 0 on the rail so every metal hook stays physically seated on the steel rod!
        ty = 0;
        // Keep garments full-sized and 100% opaque on mobile so the overlapping rack never shrinks
        // and bleeds cleanly across the edges of the mobile screen!
        tScale =
          absD < 1
            ? 1.03 - absD * 0.05
            : Math.max(0.94, 0.98 - (absD - 1) * 0.015);
        tOpacity = 1;
        zIndex = Math.round(22 - absD * 3);
      } else {
        const d = i - phys.focusPos;
        const absD = Math.abs(d);
        const rackPan = -(phys.focusPos - (n - 1) / 2) * (lay.baseStep * lay.cameraFollow);
        const baseX = (i - (n - 1) / 2) * lay.baseStep + rackPan;
        const partShift = Math.tanh(d * 1.65) * lay.partRadius;
        tx = baseX + partShift;
        // Keep ty = 0 on the rail so every metal hook stays physically seated on the steel rod!
        ty = 0;
        tScale =
          absD < 1
            ? 1.05 - absD * 0.07
            : Math.max(0.93, 0.98 - (absD - 1) * 0.016);
        tOpacity = 1;
        zIndex = Math.round(22 - absD * 3);
      }

      if (!g.initialized) {
        g.x = tx;
        g.y = ty;
        g.scale = tScale;
        g.opacity = tOpacity;
        g.angle = 0;
        g.vAngle = 0;
        g.initialized = true;
      } else {
        const prevX = g.x;
        const snap = isTransitionFrame ? zt.snapshots[product.id] : undefined;

        if (isTransitionFrame && snap) {
          // Choreographed ease-in-out timing:
          // - On zoom-in: neighbors part & fade smoothly while active shirt slowly eases & zooms into dead center
          // - On zoom-out: active shirt glides smoothly back onto the rail as neighbors softly return
          let itemRawT = zoomRawT;
          if (zt.mode === 'in' && !isSelected) {
            itemRawT = clamp(zoomRawT / 0.62, 0, 1);
          } else if (zt.mode === 'out' && snap.opacity < 0.2) {
            itemRawT = clamp((zoomRawT - 0.14) / 0.86, 0, 1);
          }
          const eased = easeInOutSilk(itemRawT);
          const liftArc =
            (zt.mode === 'in' && isSelected) || (zt.mode === 'out' && snap.opacity > 0.5)
              ? Math.sin(eased * Math.PI) * -10
              : 0;

          g.x = snap.x + (tx - snap.x) * eased;
          g.y = snap.y + (ty - snap.y) * eased + liftArc;
          g.scale = snap.scale + (tScale - snap.scale) * eased;
          g.opacity = snap.opacity + (tOpacity - snap.opacity) * eased;
        } else {
          g.x += (tx - g.x) * posLerp;
          g.y += (ty - g.y) * posLerp;
          g.scale += (tScale - g.scale) * posLerp;
          g.opacity += (tOpacity - g.opacity) * posLerp;
        }

        const slideVel = (g.x - prevX) / dt;
        const weightRatio = clamp(product.gsm / 360, 0.82, 1.25);
        const stiffness = 128 / weightRatio;
        const damping = 7.4 / Math.sqrt(weightRatio);
        const torqueGain = isTransitionFrame ? 0.055 : 0.135;
        const inertialTorque = clamp(-slideVel * torqueGain, -135, 135);

        g.vAngle += (-stiffness * g.angle - damping * g.vAngle + inertialTorque) * dt;
        g.angle += g.vAngle * dt;
        g.angle = clamp(g.angle, -10.5, 10.5);
        if (Math.abs(g.angle) < 0.015 && Math.abs(g.vAngle) < 0.04) {
          g.angle = 0;
          g.vAngle = 0;
        }
      }

      maxActivity = Math.max(
        maxActivity,
        Math.abs(tx - g.x),
        Math.abs(ty - g.y),
        Math.abs(tScale - g.scale) * 80,
        Math.abs(tOpacity - g.opacity) * 40,
        Math.abs(g.angle) * 4,
        Math.abs(g.vAngle) * 0.8,
      );

      const itemEl = itemElsRef.current.get(product.id);
      if (itemEl) {
        // Normalize against detailScale so DOM box renders at full Retina size and never scales > 1.0!
        const normalizedScale = g.scale / lay.detailScale;
        const isSettled =
          (!isTransitionFrame || zoomRawT >= 1) &&
          Math.abs(tx - g.x) < 0.25 &&
          Math.abs(ty - g.y) < 0.25 &&
          Math.abs(tScale - g.scale) < 0.004;
        const drawX = isSettled ? Math.round(g.x) : Number(g.x.toFixed(2));
        const drawY = isSettled ? Math.round(g.y) : Number(g.y.toFixed(2));
        itemEl.style.transform =
          Math.abs(normalizedScale - 1) < 0.002 && isSettled
            ? `translate3d(${drawX}px, ${drawY}px, 0)`
            : `translate3d(${drawX}px, ${drawY}px, 0) scale(${normalizedScale.toFixed(4)})`;
        itemEl.style.opacity = g.opacity.toFixed(3);
        itemEl.style.zIndex = String(zIndex);
      }

      const swingEl = swingElsRef.current.get(product.id);
      if (swingEl) {
        swingEl.style.transform =
          Math.abs(g.angle) < 0.02 ? 'none' : `rotate(${g.angle.toFixed(2)}deg)`;
      }
    }

    if (railThumbRef.current && n > 1) {
      const progress = clamp(phys.focusPos / Math.max(1, n - 1), 0, 1);
      railThumbRef.current.style.transform = `translate3d(${(progress * (n - 1) * 100).toFixed(2)}%, 0, 0)`;
    }

    if (isTransitionFrame && zoomRawT >= 1) {
      zt.active = false;
    }

    if (zt.active || maxActivity > 0.08 || phys.isDraggingRail) {
      rafIdRef.current = requestAnimationFrame(stepPhysics);
    } else {
      rafIdRef.current = null;
    }
  }, []);

  const wakePhysics = useCallback(() => {
    if (rafIdRef.current === null) {
      lastFrameTimeRef.current = performance.now();
      rafIdRef.current = requestAnimationFrame(stepPhysics);
    }
  }, [stepPhysics]);

  useEffect(() => {
    const maxIdx = Math.max(0, filteredProducts.length - 1);
    if (physRef.current.targetFocusPos > maxIdx) {
      physRef.current.targetFocusPos = maxIdx;
      physRef.current.focusPos = Math.min(physRef.current.focusPos, maxIdx);
      setFocusedIndex(maxIdx);
    }
    wakePhysics();
  }, [filteredProducts, stageWidth, selectedProductId, introReady, wakePhysics]);

  // Trigger a graceful cascading pendulum sweep across the hangers right as the curtain lifts
  useEffect(() => {
    if (!introReady) return;
    const timers: number[] = [];
    filteredProducts.forEach((product, idx) => {
      const timer = window.setTimeout(() => {
        const node = physRef.current.garments[product.id];
        if (node) {
          node.vAngle += (idx % 2 === 0 ? 1 : -1) * 18 + 10;
          wakePhysics();
        }
      }, idx * 55);
      timers.push(timer);
    });
    wakePhysics();
    return () => {
      timers.forEach((t) => window.clearTimeout(t));
    };
  }, [introReady, filteredProducts, wakePhysics]);

  useEffect(() => {
    return () => {
      if (rafIdRef.current !== null) cancelAnimationFrame(rafIdRef.current);
    };
  }, []);

  useEffect(() => {
    if (!selectedProduct) {
      setIsMacroZoomed(false);
      setShowBackView(false);
      wakePhysics();
      return;
    }
    const idx = filteredProducts.findIndex((p) => p.id === selectedProduct.id);
    if (idx >= 0) {
      physRef.current.targetFocusPos = idx;
      setFocusedIndex(idx);
    }

    const node = physRef.current.garments[selectedProduct.id];
    if (node) {
      node.vAngle += 6;
    }

    setShowBackView(false);
    setIsMacroZoomed(false);
    if (macroBoxRef.current) {
      macroBoxRef.current.style.transformOrigin = '50% 42%';
      macroBoxRef.current.style.transform = 'none';
    }
    setAddPhase('idle');
    setStockNotice(null);

    if (readVariantStock(selectedProduct,getProductColorway(selectedProduct).id,'M') > 0) {
      setSelectedSize('M');
    } else {
      const firstAvail = GARMENT_SIZES.find((s) => readVariantStock(selectedProduct,getProductColorway(selectedProduct).id,s) > 0);
      setSelectedSize(firstAvail ?? 'M');
    }
    wakePhysics();
  }, [selectedProduct?.id, filteredProducts, chosenColorways, wakePhysics]);

  // Horizontal trackpad/wheel glide across tightly clustered garments
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;

    const handleWheel = (e: WheelEvent) => {
      if (liveRef.current.selectedProduct) return;
      if (Math.abs(e.deltaX) <= Math.abs(e.deltaY) || Math.abs(e.deltaX) < 3) return;
      e.preventDefault();

      const phys = physRef.current;
      const items = liveRef.current.filteredProducts;
      const maxIdx = Math.max(0, items.length - 1);
      phys.hoverCooldownUntil = performance.now() + 450;
      phys.targetFocusPos = clamp(phys.targetFocusPos + e.deltaX * 0.0048, 0, maxIdx);

      const impulse = clamp(-e.deltaX * 0.22, -24, 24);
      for (const item of items) {
        const g = phys.garments[item.id];
        if (g) g.vAngle += impulse * 0.35;
      }
      wakePhysics();
    };

    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => el.removeEventListener('wheel', handleWheel);
  }, [wakePhysics]);

  // Keyboard navigation + Escape
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (e.key === 'Escape') {
        if (isMacroZoomed) setIsMacroZoomed(false);
        else if (selectedProduct) onSelectProduct(null);
        return;
      }
      if (selectedProduct) {
        if (e.key === 'ArrowRight') {
          const idx = products.findIndex((p) => p.id === selectedProduct.id);
          if (idx >= 0) onSelectProduct(products[(idx + 1) % products.length].id);
        } else if (e.key === 'ArrowLeft') {
          const idx = products.findIndex((p) => p.id === selectedProduct.id);
          if (idx >= 0) onSelectProduct(products[(idx - 1 + products.length) % products.length].id);
        }
        return;
      }
      if (e.key === 'ArrowRight') {
        const next = Math.min(filteredProducts.length - 1, Math.round(physRef.current.targetFocusPos) + 1);
        physRef.current.targetFocusPos = next;
        physRef.current.hoverCooldownUntil = performance.now() + 500;
        setFocusedIndex(next);
        wakePhysics();
      } else if (e.key === 'ArrowLeft') {
        const prev = Math.max(0, Math.round(physRef.current.targetFocusPos) - 1);
        physRef.current.targetFocusPos = prev;
        physRef.current.hoverCooldownUntil = performance.now() + 500;
        setFocusedIndex(prev);
        wakePhysics();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [filteredProducts.length, products, selectedProduct, isMacroZoomed, onSelectProduct, wakePhysics]);

  const activeRailProduct = filteredProducts[focusedIndex] ?? filteredProducts[0];

  const getProductColorway = (product: Product) => {
    const chosenId = chosenColorways[product.id];
    return product.colorways.find((c) => c.id === chosenId) ?? product.colorways[0];
  };

  const setProductColorway = (productId: string, colorwayId: string) => {
    setChosenColorways((prev) => ({ ...prev, [productId]: colorwayId }));
    const node = physRef.current.garments[productId];
    if (node) {
      node.vAngle += 22;
      wakePhysics();
    }
  };

  const focusGarmentByIndex = (idx: number) => {
    const safeIdx = clamp(idx, 0, Math.max(0, filteredProducts.length - 1));
    physRef.current.targetFocusPos = safeIdx;
    physRef.current.hoverCooldownUntil = performance.now() + 520;
    setFocusedIndex(safeIdx);
    wakePhysics();
  };

  // --- RAIL POINTER HANDLERS (Tight Cluster Glide, Brush, Grab-Drag & Click-to-Zoom) ---
  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (selectedProduct) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;

    const phys = physRef.current;
    phys.isPointerDown = true;
    phys.isDraggingRail = false;
    phys.dragStartX = e.clientX;
    phys.lastPointerX = e.clientX;
    phys.lastPointerTime = performance.now();
    phys.dragMovedPx = 0;

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic events
    }
  };

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const stageEl = stageRef.current;
    if (!stageEl) return;
    const rect = stageEl.getBoundingClientRect();
    const relX = e.clientX - rect.left - rect.width / 2;

    if (selectedProduct) {
      if (isMacroZoomed && macroBoxRef.current) {
        const px = clamp(((e.clientX - rect.left) / rect.width) * 100, 14, 86);
        const py = clamp(((e.clientY - rect.top) / rect.height) * 100, 14, 86);
        macroBoxRef.current.style.transformOrigin = `${px.toFixed(1)}% ${py.toFixed(1)}%`;
        return;
      }

      const phys = physRef.current;
      const dx = phys.lastPointerX ? e.clientX - phys.lastPointerX : 0;
      phys.lastPointerX = e.clientX;
      if (Math.abs(dx) > 0.5 && Math.abs(dx) < 80) {
        const node = phys.garments[selectedProduct.id];
        if (node && Math.abs(relX - node.x) < layout.itemW * 0.9) {
          node.vAngle += clamp(-dx * 0.13, -12, 12);
          wakePhysics();
        }
      }
      return;
    }

    const phys = physRef.current;
    const now = performance.now();
    const dx = phys.lastPointerX ? e.clientX - phys.lastPointerX : 0;
    const dtMs = Math.max(4, now - (phys.lastPointerTime || now - 16));
    phys.lastPointerX = e.clientX;
    phys.lastPointerTime = now;

    const items = filteredProducts;
    const n = items.length;
    if (n === 0) return;

    if (phys.isPointerDown) {
      phys.dragMovedPx += Math.abs(dx);
      const netTravel = Math.abs(e.clientX - phys.dragStartX);
      if (!phys.isDraggingRail && (netTravel > 12 || phys.dragMovedPx > 16)) {
        phys.isDraggingRail = true;
        setIsDraggingUI(true);
      }

      if (phys.isDraggingRail) {
        const dragDivisor = isCompact ? layout.baseStep * 0.95 : Math.max(84, layout.baseStep * 1.15);
        const nextRaw = phys.focusPos - dx / dragDivisor;
        const maxIdx = Math.max(0, n - 1);

        if (nextRaw < 0) {
          phys.focusPos = nextRaw * 0.35;
        } else if (nextRaw > maxIdx) {
          phys.focusPos = maxIdx + (nextRaw - maxIdx) * 0.35;
        } else {
          phys.focusPos = nextRaw;
        }
        phys.targetFocusPos = clamp(phys.focusPos, 0, maxIdx);

        const instVel = (-dx / dragDivisor) / (dtMs / 1000);
        phys.focusVel = phys.focusVel * 0.65 + clamp(instVel, -14, 14) * 0.35;

        const swingKick = clamp(-dx * 0.36, -24, 24);
        for (const item of items) {
          const g = phys.garments[item.id];
          if (g) g.vAngle += swingKick * 0.65;
        }
        wakePhysics();
      }
      return;
    }

    if (isCompact || e.pointerType === 'touch') return;
    if (now < phys.hoverCooldownUntil) return;

    // Map hover strictly across the tight showroom cluster width so cursor lands directly on each garment
    const clusterHalfSpan = Math.min(
      rect.width * 0.4,
      Math.max(220, ((n - 1) * layout.baseStep) / 2 + layout.partRadius + 70),
    );
    const normX = clamp((relX + clusterHalfSpan) / (clusterHalfSpan * 2), 0, 1);
    const maxIdx = Math.max(0, n - 1);
    phys.targetFocusPos = normX * maxIdx;

    if (Math.abs(dx) > 0.6 && Math.abs(dx) < 120) {
      for (const item of items) {
        const g = phys.garments[item.id];
        if (!g) continue;
        const dist = Math.abs(relX - g.x);
        const reach = layout.itemW * 0.56;
        if (dist < reach) {
          const proximity = 1 - dist / reach;
          g.vAngle += clamp(-dx * 0.48 * proximity, -26, 26);
        }
      }
    }

    wakePhysics();
  };

  const handleStagePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (selectedProduct) return;
    const phys = physRef.current;
    if (!phys.isPointerDown) return;

    phys.isPointerDown = false;
    const netTravel = Math.abs(e.clientX - phys.dragStartX);
    const wasDrag = phys.isDraggingRail || netTravel >= 14 || phys.dragMovedPx >= 18;
    phys.isDraggingRail = false;
    setIsDraggingUI(false);

    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore
    }

    const items = filteredProducts;
    const n = items.length;
    if (n === 0) return;

    if (!wasDrag) {
      const rect = e.currentTarget.getBoundingClientRect();
      const clickRelX = e.clientX - rect.left - rect.width / 2;
      let bestItem: Product | null = null;
      let bestDist = Infinity;
      let bestIdx = focusedIndex;

      for (let i = 0; i < n; i++) {
        const item = items[i];
        const g = phys.garments[item.id];
        if (!g || g.opacity < 0.25) continue;
        const dist = Math.abs(clickRelX - g.x);
        if (dist < bestDist) {
          bestDist = dist;
          bestItem = item;
          bestIdx = i;
        }
      }

      if (bestItem && bestDist <= layout.itemW * 0.72) {
        phys.targetFocusPos = bestIdx;
        setFocusedIndex(bestIdx);
        onSelectProduct(bestItem.id);
        wakePhysics();
      }
      return;
    }

    const maxIdx = Math.max(0, n - 1);
    const projected = phys.focusPos + phys.focusVel * 0.16;
    const snapIdx = clamp(Math.round(projected), 0, maxIdx);
    phys.targetFocusPos = snapIdx;
    phys.hoverCooldownUntil = performance.now() + 480;
    setFocusedIndex(snapIdx);
    wakePhysics();
  };

  // --- DETAIL VIEW DRAG-TO-FLIP & CLICK-TO-ZOOM ---
  const handleDetailGarmentPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!selectedProduct) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.stopPropagation();

    if (isMacroZoomed) {
      if (macroBoxRef.current) {
        macroBoxRef.current.style.transformOrigin = '50% 42%';
      }
      setIsMacroZoomed(false);
      return;
    }

    const phys = physRef.current;
    phys.isDetailDown = true;
    phys.detailDragStartX = e.clientX;
    phys.detailDragDx = 0;
    phys.detailMovedPx = 0;

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
  };

  const handleDetailGarmentPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const phys = physRef.current;
    if (!selectedProduct || !phys.isDetailDown || isMacroZoomed) return;
    e.stopPropagation();

    const dx = e.clientX - phys.detailDragStartX;
    phys.detailMovedPx = Math.max(phys.detailMovedPx, Math.abs(dx));
    phys.detailDragDx = dx;

    if (macroBoxRef.current && phys.detailMovedPx > 5) {
      const baseDeg = showBackView ? 180 : 0;
      const dragDeg = clamp(dx * 0.72, -165, 165);
      macroBoxRef.current.style.transition = 'none';
      macroBoxRef.current.style.transformStyle = 'preserve-3d';
      macroBoxRef.current.style.transform = `perspective(1200px) rotateY(${(baseDeg + dragDeg).toFixed(1)}deg)`;
    }
  };

  const handleDetailGarmentPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const phys = physRef.current;
    if (!selectedProduct || !phys.isDetailDown) return;
    e.stopPropagation();
    phys.isDetailDown = false;

    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore
    }

    if (macroBoxRef.current) {
      macroBoxRef.current.style.transition = 'transform 520ms cubic-bezier(0.65, 0, 0.35, 1)';
    }

    if (phys.detailMovedPx >= 58) {
      setShowBackView((prev) => !prev);
      const node = phys.garments[selectedProduct.id];
      if (node) {
        node.vAngle += phys.detailDragDx > 0 ? 18 : -18;
        wakePhysics();
      }
      return;
    }

    if (phys.detailMovedPx > 8) {
      if (macroBoxRef.current) {
        macroBoxRef.current.style.transform = showBackView ? 'rotateY(180deg)' : 'none';
      }
      return;
    }

    if (showBackView) {
      setShowBackView(false);
    } else {
      setIsMacroZoomed((z) => {
        if (z && macroBoxRef.current) {
          macroBoxRef.current.style.transformOrigin = '50% 42%';
        }
        return !z;
      });
    }
  };

  const handleFlightComplete = useCallback((flightId: string) => {
    setFlyingItems((prev) => prev.filter((item) => item.flightId !== flightId));
  }, []);

  const handleSelectSize = (size: GarmentSize) => {
    if (size === selectedSize) return;
    const prevIdx = GARMENT_SIZES.indexOf(selectedSize);
    const nextIdx = GARMENT_SIZES.indexOf(size);
    setSelectedSize(size);
    setStockNotice(null);
    if (selectedProduct) {
      const node = physRef.current.garments[selectedProduct.id];
      if (node) {
        node.vAngle += nextIdx > prevIdx ? 11 : -11;
        wakePhysics();
      }
    }
  };

  const handleAddToBag = () => {
    if (!selectedProduct || addPhase === 'adding') return;
    setStockNotice(null);
    const activeColor = getProductColorway(selectedProduct);
    const result = addToCart(selectedProduct, selectedSize, activeColor.id);
    if (!result.ok) {
      setStockNotice(result.error ?? 'Unable to add item.');
      return;
    }

    // Launch popup -> shrink -> arc-into-top-right-bag flight animation
    const sourceRect =
      sizeWrapRef.current?.getBoundingClientRect() ??
      macroBoxRef.current?.getBoundingClientRect();
    const bagRect = document.getElementById('navbar-bag-button')?.getBoundingClientRect();
    if (sourceRect && bagRect) {
      const flightId = `${selectedProduct.id}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setFlyingItems((prev) => [
        ...prev,
        {
          flightId,
          product: selectedProduct,
          colorway: activeColor,
          startX: sourceRect.left + sourceRect.width / 2,
          startY: sourceRect.top + sourceRect.height / 2,
          width: sourceRect.width,
          height: sourceRect.height,
          targetX: bagRect.left + bagRect.width / 2,
          targetY: bagRect.top + bagRect.height / 2,
        },
      ]);
    }

    setAddPhase('adding');
    setTimeout(() => {
      setAddPhase('added');
      setTimeout(() => setAddPhase('idle'), 1400);
    }, 240);
  };

  const stepDetailProduct = (dir: -1 | 1) => {
    if (!selectedProduct) return;
    const idx = products.findIndex((p) => p.id === selectedProduct.id);
    if (idx < 0) return;
    const nextIdx = (idx + dir + products.length) % products.length;
    onSelectProduct(products[nextIdx].id);
  };

  const activeRailColorway = activeRailProduct ? getProductColorway(activeRailProduct) : undefined;
  const selectedMeasurements = selectedProduct?.measurements[selectedSize];
  const activeSizeScale = useMemo(
    () => getGarmentSizeScale(selectedProduct, selectedSize),
    [selectedProduct, selectedSize],
  );

  return (
    <section
      id="wardrobe-rail"
      className="relative isolate z-0 w-full border-b border-[#E6E6E2] bg-[#F7F7F5]"
    >
      {/* Slim Full-Bleed Architectural Filter & Utility Bar (Text-Only Restraint, Zero Mobile Overlap) */}
      <div className="bg-white border-b border-[#E6E6E2]">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 md:px-10 h-11 sm:h-12 flex items-center justify-between gap-2.5 sm:gap-6">
          <div className="min-w-0 flex-1 flex items-center gap-3.5 sm:gap-6 overflow-x-auto no-scrollbar">
            {(['All', 'Knitwear', 'Jersey', 'Outerwear'] as const).map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => {
                  onCategoryFilterChange(cat);
                  onSelectProduct(null);
                }}
                className={`text-xs transition-colors whitespace-nowrap shrink-0 py-3 border-b cursor-pointer ${
                  categoryFilter === cat
                    ? 'text-[#0D0D0D] font-medium border-[#0D0D0D]'
                    : 'text-[#6E6E6A] border-transparent hover:text-[#0D0D0D]'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2.5 sm:gap-4 text-xs text-[#6E6E6A] shrink-0">
            <div className="flex items-center gap-1">
              <Globe className="w-3.5 h-3.5 text-[#6E6E6A] hidden sm:inline" strokeWidth={1.5} aria-hidden="true" />
              <label htmlFor="studio-currency" className="sr-only">
                Select Currency
              </label>
              <select
                id="studio-currency"
                value={currency}
                onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
                className="bg-transparent font-mono text-xs text-[#0D0D0D] cursor-pointer focus:outline-none"
              >
                {SUPPORTED_CURRENCIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.code} ({c.symbol})
                  </option>
                ))}
              </select>
            </div>

            <span aria-hidden="true" className="hidden md:inline text-[#D6D6D2]">
              /
            </span>

            <span className="hidden md:inline whitespace-nowrap">
              See delivery availability at checkout.
            </span>

            <span aria-hidden="true" className="text-[#D6D6D2]">
              /
            </span>

            {user ? (
              <div className="flex items-center gap-2">
                <span className="hidden sm:inline text-[#0D0D0D] truncate max-w-[110px]">
                  {user.displayName?.split(' ')[0] || user.email}
                </span>
                <button
                  type="button"
                  onClick={() => void signOutUser()}
                  className="hover:text-[#0D0D0D] underline underline-offset-4 cursor-pointer whitespace-nowrap"
                >
                  Sign out
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => void signInWithGoogle()}
                className="inline-flex items-center gap-1 text-[#0D0D0D] hover:opacity-70 transition-opacity cursor-pointer whitespace-nowrap"
              >
                <UserIcon className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
                <span>Sign in</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Full-Bleed Architectural Showroom Stage (tightly proportioned, zero dead void below rail) */}
      <div className="max-w-[1440px] mx-auto relative flex flex-col">
        {/* Minimal Editorial Showroom Header with smooth ease-in-out crossfade (single-line on mobile so text never wraps or overlaps) */}
        <div
          className={`relative z-20 px-4 sm:px-6 md:px-10 transition-all duration-700 ease-[cubic-bezier(0.16,1,0.3,1)] ${
            selectedProduct
              ? 'h-[44px] sm:h-[56px] min-[1080px]:h-[70px] pt-2 min-[1080px]:pt-5'
              : 'h-[52px] sm:h-[70px] pt-2.5 sm:pt-5'
          }`}
          style={{
            opacity: introReady ? 1 : 0,
            transform: introReady ? 'translate3d(0, 0, 0)' : 'translate3d(0, 14px, 0)',
          }}
        >
          {/* Rail Mode Header */}
          <div
            aria-hidden={Boolean(selectedProduct)}
            className="absolute inset-x-4 sm:inset-x-6 md:inset-x-10 bottom-0 flex items-center justify-between gap-2 sm:gap-4 transition-all duration-[560ms] showroom-ease"
            style={{
              opacity: selectedProduct ? 0 : 1,
              transform: selectedProduct ? 'translate3d(0, -10px, 0)' : 'translate3d(0, 0, 0)',
              pointerEvents: selectedProduct ? 'none' : 'auto',
            }}
          >
            <div className="flex items-baseline gap-x-4 min-w-0">
              <h1 className="font-serif text-[24px] sm:text-[34px] md:text-[42px] font-normal leading-none tracking-[-0.02em] text-[#0D0D0D] whitespace-nowrap">
                Permanent Wardrobe
              </h1>
              <span className="hidden md:inline text-xs text-[#6E6E6A] whitespace-nowrap">
                Autumn / Winter 26 · Click any piece to inspect
              </span>
            </div>

            <div className="flex items-center gap-2.5 sm:gap-4 shrink-0">
              <span className="font-mono text-xs text-[#6E6E6A] tabular-nums whitespace-nowrap">
                {String(focusedIndex + 1).padStart(2, '0')} / {String(filteredProducts.length).padStart(2, '0')}
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  aria-label="Previous garment on rail"
                  disabled={focusedIndex <= 0}
                  onClick={() => focusGarmentByIndex(focusedIndex - 1)}
                  className="w-8 h-8 sm:w-9 sm:h-9 flex items-center justify-center border border-[#DDDCD7] bg-white text-[#0D0D0D] hover:border-[#0D0D0D] disabled:opacity-30 transition-colors cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" strokeWidth={1.5} />
                </button>
                <button
                  type="button"
                  aria-label="Next garment on rail"
                  disabled={focusedIndex >= filteredProducts.length - 1}
                  onClick={() => focusGarmentByIndex(focusedIndex + 1)}
                  className="w-8 h-8 sm:w-9 sm:h-9 flex items-center justify-center border border-[#DDDCD7] bg-white text-[#0D0D0D] hover:border-[#0D0D0D] disabled:opacity-30 transition-colors cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" strokeWidth={1.5} />
                </button>
              </div>
            </div>
          </div>

          {/* Detail Mode Header */}
          <div
            aria-hidden={!selectedProduct}
            className="absolute inset-x-4 sm:inset-x-6 md:inset-x-10 bottom-1 flex items-center justify-between gap-2 sm:gap-4 transition-all duration-[560ms] showroom-ease"
            style={{
              opacity: selectedProduct ? 1 : 0,
              transform: selectedProduct ? 'translate3d(0, 0, 0)' : 'translate3d(0, 10px, 0)',
              pointerEvents: selectedProduct ? 'auto' : 'none',
            }}
          >
            <button
              type="button"
              onClick={() => {
                setIsMacroZoomed(false);
                setShowBackView(false);
                onSelectProduct(null);
              }}
              className="inline-flex items-center gap-1.5 sm:gap-2 text-xs font-medium text-[#0D0D0D] hover:opacity-65 transition-opacity whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" strokeWidth={1.6} />
              <span>
                Back<span className="hidden sm:inline"> to showroom rail</span>
              </span>
            </button>

            <div className="flex items-center gap-3 sm:gap-5 text-xs shrink-0">
              <button
                type="button"
                onClick={() => {
                  setShowBackView(false);
                  setIsMacroZoomed((z) => {
                    if (z && macroBoxRef.current) {
                      macroBoxRef.current.style.transformOrigin = '50% 42%';
                    }
                    return !z;
                  });
                }}
                className={`inline-flex items-center gap-1 sm:gap-1.5 transition-opacity whitespace-nowrap shrink-0 cursor-pointer ${
                  isMacroZoomed
                    ? 'text-[#0D0D0D] font-medium underline underline-offset-4'
                    : 'text-[#6E6E6A] hover:text-[#0D0D0D]'
                }`}
              >
                {isMacroZoomed ? (
                  <>
                    <ZoomOut className="w-3.5 h-3.5" strokeWidth={1.5} />
                    <span>
                      Reset<span className="hidden sm:inline"> zoom</span>
                    </span>
                  </>
                ) : (
                  <>
                    <ZoomIn className="w-3.5 h-3.5" strokeWidth={1.5} />
                    <span>
                      Zoom<span className="hidden sm:inline"> fabric</span>
                    </span>
                  </>
                )}
              </button>

              <span aria-hidden="true" className="text-[#D6D6D2]">
                /
              </span>

              <button
                type="button"
                onClick={() => {
                  setIsMacroZoomed(false);
                  setShowBackView((v) => !v);
                }}
                className={`inline-flex items-center gap-1 sm:gap-1.5 transition-opacity whitespace-nowrap shrink-0 cursor-pointer ${
                  showBackView
                    ? 'text-[#0D0D0D] font-medium underline underline-offset-4'
                    : 'text-[#6E6E6A] hover:text-[#0D0D0D]'
                }`}
              >
                <RotateCw className="w-3.5 h-3.5" strokeWidth={1.5} />
                <span>
                  {showBackView ? 'Front' : 'Back'}
                  <span className="hidden sm:inline">
                    {showBackView ? ' silhouette' : ' construction'}
                  </span>
                </span>
              </button>
            </div>
          </div>
        </div>

        {/* Continuous Brushed-Steel Closet Rod + Tightly Clustered Interactive Garments */}
        <div className="relative w-full flex flex-col min-[1080px]:block mt-2">
          {/* Precision Brushed-Steel Showroom Rod: full-bleed edge-to-edge on mobile so rail width never shrinks! */}
          <div
            aria-hidden="true"
            className="absolute left-0 right-0 sm:left-6 sm:right-6 md:left-10 md:right-10 z-10 pointer-events-none"
            style={{
              top: `${14 + Math.round(layout.renderH * 0.035) - 3}px`,
              opacity: selectedProduct || !introReady ? 0 : 1,
              transform: introReady ? 'scaleX(1)' : 'scaleX(0.15)',
              transformOrigin: 'center center',
              transition:
                'transform 820ms cubic-bezier(0.16, 1, 0.3, 1), opacity 580ms cubic-bezier(0.65, 0, 0.35, 1)',
            }}
          >
            <div className="hidden sm:block absolute -top-2.5 left-0 w-2.5 h-6 bg-gradient-to-b from-[#66666B] via-[#343438] to-[#141416]" />
            <div className="hidden sm:block absolute -top-2.5 right-0 w-2.5 h-6 bg-gradient-to-b from-[#66666B] via-[#343438] to-[#141416]" />
            <div className="mx-0 sm:mx-1.5 h-[7px] sm:rounded-full studio-steel-bar" />
          </div>

          <div
            ref={stageRef}
            onPointerDown={handleStagePointerDown}
            onPointerMove={handleStagePointerMove}
            onPointerUp={handleStagePointerUp}
            onPointerCancel={handleStagePointerUp}
            onPointerLeave={() => {
              physRef.current.lastPointerX = 0;
            }}
            style={{
              height: selectedProduct
                ? isCompact
                  ? '355px'
                  : isDesktop
                    ? '640px'
                    : '435px'
                : isCompact
                  ? '425px'
                  : '525px',
              transition: 'height 1150ms cubic-bezier(0.65, 0, 0.35, 1)',
            }}
            className={`relative w-full select-none overflow-hidden touch-pan-y ${
              !selectedProduct
                ? isDraggingUI
                  ? 'cursor-grabbing'
                  : 'cursor-pointer'
                : ''
            }`}
          >
            {/* Permanently Mounted Garments Driven by Direct-DOM 120fps Physics */}
            {filteredProducts.map((product) => {
              const isSelected = selectedProduct?.id === product.id;
              const productColor = getProductColorway(product);
              const garmentSizeScale = isSelected ? activeSizeScale : { sx: 1, sy: 1 };
              const hookSeatY = Math.round(layout.renderH * 0.035);

              return (
                <div
                  key={product.id}
                  ref={(el) => {
                    if (el) itemElsRef.current.set(product.id, el);
                    else itemElsRef.current.delete(product.id);
                  }}
                  style={{
                    position: 'absolute',
                    top: '14px',
                    left: '50%',
                    width: `${layout.renderW}px`,
                    height: `${layout.renderH}px`,
                    marginLeft: `${-Math.round(layout.renderW / 2)}px`,
                    transformOrigin: `50% ${hookSeatY}px`,
                    pointerEvents: isSelected ? 'auto' : 'none',
                  }}
                >
                  {/* 3D Topological Interlock Cap: passes the brushed-steel rod IN FRONT OF the back stem of the hook while the front hook arch & tip loop OVER the front of the rod */}
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute z-20 studio-steel-bar rounded-[1px]"
                    style={{
                      top: `${hookSeatY - 3}px`,
                      left: 'calc(50% - 1px)',
                      width: '16px',
                      height: '7px',
                      opacity: selectedProduct || !introReady ? 0 : 1,
                      transition: 'opacity 420ms cubic-bezier(0.65, 0, 0.35, 1)',
                    }}
                  />
                  {/* Live Architectural Tailoring Dimension Lines Synced to Selected Size */}
                  {isSelected && selectedMeasurements && (
                    <GarmentDimensionLines
                      renderW={layout.renderW}
                      renderH={layout.renderH}
                      sizeScale={garmentSizeScale}
                      size={selectedSize}
                      measurements={selectedMeasurements}
                      visible={detailPanelVisible && !showBackView && !isMacroZoomed}
                      compact={isCompact}
                    />
                  )}

                  <div
                    ref={(el) => {
                      if (el) swingElsRef.current.set(product.id, el);
                      else swingElsRef.current.delete(product.id);
                    }}
                    className="relative w-full h-full"
                    style={{ transformOrigin: `50% ${hookSeatY}px` }}
                  >
                    <div
                      ref={isSelected ? macroBoxRef : undefined}
                      onPointerDown={isSelected ? handleDetailGarmentPointerDown : undefined}
                      onPointerMove={isSelected ? handleDetailGarmentPointerMove : undefined}
                      onPointerUp={isSelected ? handleDetailGarmentPointerUp : undefined}
                      onPointerCancel={isSelected ? handleDetailGarmentPointerUp : undefined}
                      style={{
                        transform:
                          isSelected && showBackView
                            ? 'rotateY(180deg)'
                            : isSelected && isMacroZoomed
                              ? 'scale(1.5)'
                              : 'none',
                        transformStyle: isSelected && showBackView ? 'preserve-3d' : 'flat',
                        transformOrigin: '50% 42%',
                        transition: 'transform 620ms cubic-bezier(0.65, 0, 0.35, 1)',
                      }}
                      className={`relative w-full h-full ${
                        isSelected
                          ? isMacroZoomed
                            ? 'cursor-zoom-out'
                            : 'cursor-grab active:cursor-grabbing'
                          : ''
                      }`}
                    >
                      {/* Size-responsive wrapper: expands/contracts garment width & length from the collar apex */}
                      <div
                        ref={isSelected ? sizeWrapRef : undefined}
                        className="absolute inset-0"
                        style={{
                          ...(isSelected && showBackView ? { backfaceVisibility: 'hidden' } : {}),
                          transform: isSelected
                            ? `scale(${garmentSizeScale.sx.toFixed(4)}, ${garmentSizeScale.sy.toFixed(4)})`
                            : 'none',
                          transformOrigin: '50% 13%',
                          transition: 'transform 460ms cubic-bezier(0.22, 1, 0.36, 1)',
                        }}
                      >
                        <GarmentRenderer product={product} colorway={productColor} />
                      </div>

                      {isSelected && (
                        <div
                          className="absolute inset-0 flex items-center justify-center p-2"
                          style={{
                            backfaceVisibility: 'hidden',
                            transform: 'rotateY(180deg)',
                          }}
                        >
                          <div className="w-full h-[84%] bg-white border border-[#E6E6E2] p-3 sm:p-4 flex flex-col justify-between overflow-hidden">
                            <div className="border border-[#0D0D0D] px-2 py-0.5 self-center text-center shrink-0">
                              <p className="font-serif text-[10px] tracking-[0.14em] text-[#0D0D0D]">
                                SORAIA
                              </p>
                              <p className="font-mono text-[7px] text-[#6E6E6A]">
                                {product.sku} · {selectedSize} · {product.gsm} GSM
                              </p>
                            </div>

                            <div className="space-y-1 text-center my-1 overflow-hidden">
                              <h3 className="font-serif text-xs sm:text-sm text-[#0D0D0D] leading-tight">
                                {product.backDetailTitle}
                              </h3>
                              <p className="text-[8px] text-[#6E6E6A] leading-relaxed line-clamp-3 sm:line-clamp-none">
                                {product.backDetailNotes}
                              </p>
                            </div>

                            {selectedMeasurements && (
                              <div className="grid grid-cols-3 gap-1 border-t border-[#E6E6E2] pt-2 text-center">
                                <div>
                                  <p className="text-[7px] text-[#6E6E6A]">Chest</p>
                                  <p className="font-mono text-[9px] text-[#0D0D0D] tabular-nums">
                                    {selectedMeasurements.chestCm} cm
                                  </p>
                                </div>
                                <div>
                                  <p className="text-[7px] text-[#6E6E6A]">Length</p>
                                  <p className="font-mono text-[9px] text-[#0D0D0D] tabular-nums">
                                    {selectedMeasurements.lengthCm} cm
                                  </p>
                                </div>
                                <div>
                                  <p className="text-[7px] text-[#6E6E6A]">Shoulder</p>
                                  <p className="font-mono text-[9px] text-[#0D0D0D] tabular-nums">
                                    {selectedMeasurements.shoulderCm} cm
                                  </p>
                                </div>
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Interactive 120fps Architectural Horizontal Rail Scrollbar */}
          {filteredProducts.length > 1 && (
            <div
              aria-hidden={Boolean(selectedProduct)}
              className="px-4 sm:px-6 md:px-10 transition-all duration-[520ms] showroom-ease overflow-hidden"
              style={{
                maxHeight: selectedProduct ? '0px' : '32px',
                opacity: selectedProduct || !introReady ? 0 : 1,
                pointerEvents: selectedProduct ? 'none' : 'auto',
              }}
            >
              <div
                role="slider"
                tabIndex={selectedProduct ? -1 : 0}
                aria-label="Scroll across wardrobe rail"
                aria-valuemin={1}
                aria-valuemax={filteredProducts.length}
                aria-valuenow={focusedIndex + 1}
                onPointerDown={(e) => {
                  if (selectedProduct) return;
                  isScrubbingBarRef.current = true;
                  try {
                    e.currentTarget.setPointerCapture(e.pointerId);
                  } catch {
                    // Ignore
                  }
                  const rect = e.currentTarget.getBoundingClientRect();
                  const norm = clamp((e.clientX - rect.left) / Math.max(1, rect.width), 0, 1);
                  const maxIdx = Math.max(0, filteredProducts.length - 1);
                  const prevTarget = physRef.current.targetFocusPos;
                  const nextTarget = norm * maxIdx;
                  physRef.current.targetFocusPos = nextTarget;
                  physRef.current.hoverCooldownUntil = performance.now() + 500;
                  const impulse = clamp((prevTarget - nextTarget) * 14, -22, 22);
                  for (const item of filteredProducts) {
                    const g = physRef.current.garments[item.id];
                    if (g) g.vAngle += impulse;
                  }
                  wakePhysics();
                }}
                onPointerMove={(e) => {
                  if (!isScrubbingBarRef.current || selectedProduct) return;
                  const rect = e.currentTarget.getBoundingClientRect();
                  const norm = clamp((e.clientX - rect.left) / Math.max(1, rect.width), 0, 1);
                  const maxIdx = Math.max(0, filteredProducts.length - 1);
                  const prevTarget = physRef.current.targetFocusPos;
                  const nextTarget = norm * maxIdx;
                  physRef.current.targetFocusPos = nextTarget;
                  physRef.current.hoverCooldownUntil = performance.now() + 500;
                  const impulse = clamp((prevTarget - nextTarget) * 9, -18, 18);
                  for (const item of filteredProducts) {
                    const g = physRef.current.garments[item.id];
                    if (g) g.vAngle += impulse;
                  }
                  wakePhysics();
                }}
                onPointerUp={(e) => {
                  if (!isScrubbingBarRef.current) return;
                  isScrubbingBarRef.current = false;
                  try {
                    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                      e.currentTarget.releasePointerCapture(e.pointerId);
                    }
                  } catch {
                    // Ignore
                  }
                  const maxIdx = Math.max(0, filteredProducts.length - 1);
                  const snapIdx = clamp(Math.round(physRef.current.targetFocusPos), 0, maxIdx);
                  physRef.current.targetFocusPos = snapIdx;
                  setFocusedIndex(snapIdx);
                  wakePhysics();
                }}
                onPointerCancel={() => {
                  isScrubbingBarRef.current = false;
                }}
                className="group py-3 cursor-ew-resize select-none touch-none flex items-center"
              >
                <div className="relative w-full h-[3px] group-hover:h-[4px] bg-[#E2E1DC] rounded-full overflow-hidden transition-[height] duration-200">
                  <div
                    ref={railThumbRef}
                    className="absolute top-0 bottom-0 left-0 rounded-full studio-steel-bar will-change-transform"
                    style={{
                      width: `${(100 / Math.max(1, filteredProducts.length)).toFixed(4)}%`,
                      transform: `translate3d(${(
                        clamp(
                          focusedIndex / Math.max(1, filteredProducts.length - 1),
                          0,
                          1,
                        ) *
                        Math.max(0, filteredProducts.length - 1) *
                        100
                      ).toFixed(2)}%, 0, 0)`,
                    }}
                  />
                </div>
              </div>
            </div>
          )}

          {/* Sleek Architectural Split PDP Panel:
              - On Desktop (>=1080px): sits cleanly in left margin so zoomed shirt owns dead center.
              - On Mobile/Tablet (<1080px): docks directly under the 350px shirt stage with Colorway & Size controls
                at the very top (order-1) so users can tap colors and sizes while seeing the full shirt with zero scrolling! */}
          {renderedDetailProduct && (
            <div
              className="relative min-[1080px]:absolute min-[1080px]:left-6 xl:left-10 min-[1080px]:top-3 min-[1080px]:bottom-3 z-20 w-full min-[1080px]:w-[320px] xl:w-[350px] bg-white border-t min-[1080px]:border border-[#E6E6E2] px-4 py-4 sm:px-6 sm:py-4 min-[1080px]:p-5 xl:p-6 flex flex-col justify-between transition-all duration-[640ms] showroom-ease"
              style={{
                opacity: detailPanelVisible ? 1 : 0,
                transform: detailPanelVisible
                  ? 'translate3d(0, 0, 0) scale(1)'
                  : 'translate3d(-32px, 0, 0) scale(0.985)',
                pointerEvents: detailPanelVisible ? 'auto' : 'none',
              }}
            >
              <div className="flex flex-col gap-3.5 min-[1080px]:gap-4">
                {/* Interactive Colorway & Size Deck: First on mobile (<1080px) right under the shirt hem! */}
                <div className="order-1 min-[1080px]:order-3 flex flex-col gap-3 min-[1080px]:gap-4 pb-3 min-[1080px]:pb-0 border-b border-[#EFEFEC] min-[1080px]:border-b-0">
                  {/* In-Place Colorway Dye Selector (full-width swatch row with ring-offset padding so swatches never clip!) */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="text-[#6E6E6A]">Colorway</span>
                      <span className="text-[#0D0D0D] font-medium min-[1080px]:font-normal truncate">
                        {getProductColorway(renderedDetailProduct).name}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 py-1 px-1">
                      {renderedDetailProduct.colorways.map((cw) => {
                        const isActive = cw.id === getProductColorway(renderedDetailProduct).id;
                        return (
                          <button
                            key={cw.id}
                            type="button"
                            onClick={() => setProductColorway(renderedDetailProduct.id, cw.id)}
                            aria-label={`Select colorway ${cw.name}`}
                            className={`w-6 h-6 rounded-full shrink-0 transition-transform duration-150 cursor-pointer ${
                              isActive
                                ? 'ring-2 ring-[#0D0D0D] ring-offset-2 ring-offset-white scale-105'
                                : 'ring-1 ring-[#D6D6D2] hover:scale-105'
                            }`}
                            style={{ backgroundColor: cw.hex }}
                          />
                        );
                      })}
                    </div>
                  </div>

                  {/* Size Grid + Live Measurements + Real-Time Firestore Stock */}
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="text-[#6E6E6A]">Size</span>
                      {renderedDetailProduct.measurements[selectedSize] && (
                        <span className="font-mono text-[11px] text-[#6E6E6A] tabular-nums">
                          Chest {renderedDetailProduct.measurements[selectedSize].chestCm} cm · Length{' '}
                          {renderedDetailProduct.measurements[selectedSize].lengthCm} cm
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-5 gap-1.5">
                      {GARMENT_SIZES.map((size) => {
                        const qty = readVariantStock(renderedDetailProduct,getProductColorway(renderedDetailProduct).id,size);
                        const isSelectedSize = selectedSize === size;
                        const soldOut = qty <= 0;
                        return (
                          <button
                            key={size}
                            type="button"
                            onClick={() => handleSelectSize(size)}
                            className={`h-9 min-[1080px]:h-10 text-xs font-mono border transition-colors cursor-pointer ${
                              isSelectedSize
                                ? 'bg-[#0D0D0D] text-white border-[#0D0D0D]'
                                : soldOut
                                  ? 'bg-[#F7F7F5] text-[#AEAEA9] border-[#E6E6E2] line-through'
                                  : 'bg-white text-[#0D0D0D] border-[#DDDCD7] hover:border-[#0D0D0D]'
                            }`}
                          >
                            {size}
                          </button>
                        );
                      })}
                    </div>

                    {(() => {
                      const qty = readVariantStock(renderedDetailProduct,getProductColorway(renderedDetailProduct).id,selectedSize);
                      return (
                        <div className="flex items-center justify-between text-xs pt-0.5">
                          {qty <= 0 ? (
                            <span className="text-[#B42318]">Sold out in {selectedSize}</span>
                          ) : qty <= 3 ? (
                            <span className="text-[#9A5B13] tabular-nums">
                              Low stock · {qty} left in {selectedSize}
                            </span>
                          ) : (
                            <span className="text-[#1F6E4A] tabular-nums">
                              In stock · {qty} available in {selectedSize}
                            </span>
                          )}
                          <span className="font-mono text-[#6E6E6A] tabular-nums">
                            {renderedDetailProduct.weightGrams}g
                          </span>
                        </div>
                      );
                    })()}
                  </div>
                </div>

                {/* Garment Title & Price Header */}
                <div className="order-2 min-[1080px]:order-1 flex items-baseline justify-between gap-3 min-[1080px]:block">
                  <div>
                    <div className="flex items-center gap-3 min-[1080px]:justify-between text-xs text-[#6E6E6A]">
                      <span>
                        {renderedDetailProduct.category} · {renderedDetailProduct.gsm} GSM
                      </span>
                      <span className="font-mono">{renderedDetailProduct.sku}</span>
                    </div>
                    <h2 className="font-serif text-[24px] sm:text-[28px] min-[1080px]:text-[32px] font-normal text-[#0D0D0D] leading-[1.1] tracking-[-0.015em] mt-1 min-[1080px]:mt-1.5">
                      {renderedDetailProduct.name}
                    </h2>
                  </div>
                  <p className="font-mono text-sm sm:text-base text-[#0D0D0D] tabular-nums shrink-0 min-[1080px]:mt-2">
                    {formatUsd(renderedDetailProduct.priceUsd)}
                  </p>
                </div>

                {/* Fit & Origin Notes */}
                <div className="order-4 min-[1080px]:order-2 space-y-1 text-xs text-[#6E6E6A] leading-relaxed border-t border-[#EFEFEC] pt-3 min-[1080px]:pt-4">
                  <p>{renderedDetailProduct.fitNotes}</p>
                  <p>
                    {renderedDetailProduct.fabric} · {renderedDetailProduct.origin}.
                  </p>
                </div>

                {/* Primary Add to Bag Action (order-3 on mobile so it sits above fold right under Title!) */}
                <div className="order-3 min-[1080px]:order-4 pt-1 min-[1080px]:pt-4 space-y-2.5">
                  {stockNotice && (
                    <p className="text-xs text-[#B42318]" role="alert">
                      {stockNotice}
                    </p>
                  )}

                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={
                        (readVariantStock(renderedDetailProduct,getProductColorway(renderedDetailProduct).id,selectedSize)) <= 0 ||
                        addPhase === 'adding'
                      }
                      onClick={handleAddToBag}
                      className="flex-1 h-10 min-[1080px]:h-11 px-5 text-xs font-medium tracking-[0.02em] bg-[#0D0D0D] text-white hover:bg-[#2A2A2D] disabled:bg-[#CCCCC7] disabled:cursor-not-allowed transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
                    >
                      {addPhase === 'adding' ? (
                        <span>Adding...</span>
                      ) : addPhase === 'added' ? (
                        <>
                          <Check className="w-4 h-4" />
                          <span>Added to bag</span>
                        </>
                      ) : (readVariantStock(renderedDetailProduct,getProductColorway(renderedDetailProduct).id,selectedSize)) <= 0 ? (
                        <span>Sold out</span>
                      ) : (
                        <span>Add to bag · {formatUsd(renderedDetailProduct.priceUsd)}</span>
                      )}
                    </button>

                    {addPhase === 'added' && (
                      <button
                        type="button"
                        onClick={onOpenBag}
                        className="h-10 min-[1080px]:h-11 px-4 text-xs font-medium border border-[#0D0D0D] text-[#0D0D0D] hover:bg-[#F7F7F5] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        View bag
                      </button>
                    )}
                  </div>

                  <div className="flex items-center justify-between pt-2 border-t border-[#EFEFEC] text-xs text-[#6E6E6A]">
                    <button
                      type="button"
                      onClick={() => stepDetailProduct(-1)}
                      className="inline-flex items-center gap-1 hover:text-[#0D0D0D] whitespace-nowrap cursor-pointer"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" strokeWidth={1.5} />
                      <span>Previous</span>
                    </button>
                    <span className="truncate px-2">Drag to turn · Click to zoom</span>
                    <button
                      type="button"
                      onClick={() => stepDetailProduct(1)}
                      className="inline-flex items-center gap-1 hover:text-[#0D0D0D] whitespace-nowrap cursor-pointer"
                    >
                      <span>Next</span>
                      <ChevronRight className="w-3.5 h-3.5" strokeWidth={1.5} />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Full-Bleed Architectural Active Garment Footer Strip (Smooth Ease-In-Out Collapse) */}
      {activeRailProduct && (
        <div
          aria-hidden={Boolean(selectedProduct)}
          className="bg-white overflow-hidden transition-all duration-[560ms] showroom-ease"
          style={{
            maxHeight: selectedProduct ? '0px' : '220px',
            opacity: selectedProduct ? 0 : 1,
            borderTopWidth: selectedProduct ? '0px' : '1px',
            borderTopColor: '#E6E6E2',
            pointerEvents: selectedProduct ? 'none' : 'auto',
          }}
        >
          <div className="max-w-[1440px] mx-auto px-4 sm:px-6 md:px-10 py-3.5 sm:py-5 flex flex-row items-center justify-between gap-3 sm:gap-4">
            <div className="min-w-0 flex-1 overflow-hidden flex flex-col sm:flex-row sm:flex-wrap sm:items-baseline gap-x-4 gap-y-0.5">
              <div className="flex items-baseline gap-2.5 min-w-0">
                <h2 className="font-serif text-[20px] sm:text-[28px] md:text-[30px] font-normal text-[#0D0D0D] leading-tight truncate">
                  {activeRailProduct.name}
                </h2>
                <span className="font-mono text-xs sm:text-base text-[#0D0D0D] tabular-nums shrink-0">
                  {formatUsd(activeRailProduct.priceUsd)}
                </span>
              </div>
              <span className="text-[11px] sm:text-xs text-[#6E6E6A] truncate">
                {activeRailColorway?.name} · {activeRailProduct.gsm} GSM · {activeRailProduct.origin}
              </span>
            </div>

            <div className="flex items-center gap-4 shrink-0">
              {/* Quiet Numbered Index Scrubber */}
              {filteredProducts.length > 1 && (
                <div className="hidden xl:flex items-center gap-1 pr-4 border-r border-[#E6E6E2]">
                  {filteredProducts.map((p, idx) => (
                    <button
                      key={`scrubber-${p.id}`}
                      type="button"
                      onClick={() => focusGarmentByIndex(idx)}
                      className={`px-1.5 py-1 font-mono text-[11px] tabular-nums transition-colors cursor-pointer ${
                        idx === focusedIndex
                          ? 'text-[#0D0D0D] font-medium underline underline-offset-4'
                          : 'text-[#A0A09B] hover:text-[#0D0D0D]'
                      }`}
                    >
                      {String(idx + 1).padStart(2, '0')}
                    </button>
                  ))}
                </div>
              )}

              <span className="hidden sm:inline font-mono text-xs text-[#6E6E6A] tabular-nums">
                {getTotalStock(activeRailProduct, getProductColorway(activeRailProduct).id) > 0
                  ? `${getTotalStock(activeRailProduct, getProductColorway(activeRailProduct).id)} available`
                  : 'Sold out'}
              </span>

              <button
                type="button"
                onClick={() => onSelectProduct(activeRailProduct.id)}
                className="px-4 sm:px-5 py-2 sm:py-2.5 text-xs font-medium tracking-[0.02em] bg-[#0D0D0D] text-white hover:bg-[#2A2A2D] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Inspect piece
              </button>
            </div>
          </div>
        </div>
      )}
      <FlyToBagOverlay items={flyingItems} onComplete={handleFlightComplete} />
    </section>
  );
}
