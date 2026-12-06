import { useMemo, useState } from 'react';
import { Loader2, Minus, Plus, RefreshCw, ShieldCheck } from 'lucide-react';
import { GARMENT_SIZES, type GarmentSize } from '../data/catalog';
import { ADMIN_EMAIL } from '../firebase';
import { useStore } from '../context/StoreContext';
import type { OrderStatus } from '../types';

export function InventoryAdminView() {
  const {
    user,
    isAdmin,
    signInWithGoogle,
    products,
    isFirestoreSynced,
    seedCatalogToFirestore,
    adjustStock,
    restockAllCatalog,
    orders,
    updateOrderStatus,
    inventoryLogs,
    formatMoney,
    formatUsd,
  } = useStore();

  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const metrics = useMemo(() => {
    let totalUnits = 0;
    let lowStockSkus = 0;
    let soldOutSkus = 0;

    for (const p of products) {
      for (const s of GARMENT_SIZES) {
        const qty = p.stockBySize[s] ?? 0;
        totalUnits += qty;
        if (qty === 0) soldOutSkus += 1;
        else if (qty <= 3) lowStockSkus += 1;
      }
    }
    return {
      totalGarments: products.length,
      totalUnits,
      lowStockSkus,
      soldOutSkus,
    };
  }, [products]);

  const handleAction = async (key: string, fn: () => Promise<void>, successMessage: string) => {
    setNotice(null);
    setBusyKey(key);
    try {
      await fn();
      setNotice(successMessage);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <section className="max-w-[1360px] mx-auto px-6 md:px-10 py-12 space-y-10 min-h-[75vh]">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-6 border-b border-[#E2DED5]">
        <div>
          <p className="text-xs text-[#63605B]">
            Real-Time Inventory Control ·{' '}
            {isFirestoreSynced ? 'Connected to Firestore live stream' : 'Awaiting initial Firestore sync'}
          </p>
          <h1 className="font-serif text-4xl text-[#18181A] mt-1">
            Studio Stock &amp; Fulfillment
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {!user ? (
            <button
              type="button"
              onClick={() => void signInWithGoogle()}
              className="px-5 py-2.5 text-xs font-medium bg-[#18181A] text-white hover:bg-[#2F2F33] transition-colors cursor-pointer"
            >
              Sign in as Studio Admin
            </button>
          ) : isAdmin ? (
            <>
              {!isFirestoreSynced && (
                <button
                  type="button"
                  disabled={busyKey !== null}
                  onClick={() =>
                    void handleAction(
                      'seed',
                      seedCatalogToFirestore,
                      'Studio catalog synced to Firebase Firestore.',
                    )
                  }
                  className="px-4 py-2.5 text-xs font-medium bg-[#18181A] text-white hover:bg-[#2F2F33] disabled:opacity-50 inline-flex items-center gap-2 cursor-pointer"
                >
                  {busyKey === 'seed' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5" />
                  )}
                  <span>Sync catalog to Firestore</span>
                </button>
              )}
              <button
                type="button"
                disabled={busyKey !== null}
                onClick={() =>
                  void handleAction(
                    'restock',
                    restockAllCatalog,
                    'Replenished all low and sold-out sizes across the studio rail.',
                  )
                }
                className="px-4 py-2.5 text-xs font-medium border border-[#18181A] bg-white text-[#18181A] hover:bg-[#F4F2EC] disabled:opacity-50 inline-flex items-center gap-2 cursor-pointer"
              >
                {busyKey === 'restock' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                <span>Restock low sizes</span>
              </button>
            </>
          ) : (
            <span className="text-xs text-[#63605B]">
              Read-only preview · Sign in as {ADMIN_EMAIL} to modify stock
            </span>
          )}
        </div>
      </div>

      {notice && (
        <div className="bg-white border border-[#18181A] px-4 py-3 text-xs text-[#18181A] flex items-center justify-between">
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-[#63605B] hover:text-[#18181A] cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* 4-Column Tabular Inventory Metrics Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-[#E2DED5] p-5">
          <p className="text-xs text-[#63605B]">Active Rail Pieces</p>
          <p className="font-mono text-2xl text-[#18181A] tabular-nums mt-2">
            {metrics.totalGarments}
          </p>
        </div>
        <div className="bg-white border border-[#E2DED5] p-5">
          <p className="text-xs text-[#63605B]">Total Units on Hand</p>
          <p className="font-mono text-2xl text-[#18181A] tabular-nums mt-2">
            {metrics.totalUnits}
          </p>
        </div>
        <div className="bg-white border border-[#E2DED5] p-5">
          <p className="text-xs text-[#63605B]">Low Stock Sizes (1 to 3)</p>
          <p className="font-mono text-2xl text-[#9A5B13] tabular-nums mt-2">
            {metrics.lowStockSkus}
          </p>
        </div>
        <div className="bg-white border border-[#E2DED5] p-5">
          <p className="text-xs text-[#63605B]">Sold Out Sizes</p>
          <p className="font-mono text-2xl text-[#B42318] tabular-nums mt-2">
            {metrics.soldOutSkus}
          </p>
        </div>
      </div>

      {/* Live Per-Size SKU Stock Matrix */}
      <div className="bg-white border border-[#E2DED5] overflow-hidden">
        <div className="px-6 py-4 border-b border-[#E2DED5] flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-serif text-2xl text-[#18181A]">Real-Time SKU Stock Matrix</h2>
          <span className="text-xs text-[#63605B] inline-flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Changes push instantaneously to all storefront shoppers</span>
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E2DED5] bg-[#FAF9F5] text-xs text-[#63605B]">
                <th className="py-3.5 px-6 font-medium">Garment &amp; SKU</th>
                <th className="py-3.5 px-4 font-medium">Unit Price</th>
                {GARMENT_SIZES.map((s) => (
                  <th key={s} className="py-3.5 px-3 font-medium text-center font-mono">
                    {s}
                  </th>
                ))}
                <th className="py-3.5 px-6 font-medium text-right">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFECE5] text-sm">
              {products.map((product) => {
                const rowTotal = GARMENT_SIZES.reduce(
                  (sum, s) => sum + (product.stockBySize[s] ?? 0),
                  0,
                );
                return (
                  <tr key={product.id} className="hover:bg-[#FAF9F5]/70">
                    <td className="py-4 px-6">
                      <div className="flex items-center gap-3.5">
                        <div className="w-10 h-12 bg-[#F4F2EC] border border-[#E8E4DC] shrink-0 flex items-center justify-center p-0.5">
                          <img
                            src={product.imageUrl}
                            alt={product.name}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-contain mix-blend-multiply"
                          />
                        </div>
                        <div>
                          <p className="font-serif text-lg text-[#18181A] leading-tight">
                            {product.name}
                          </p>
                          <p className="font-mono text-[11px] text-[#63605B] mt-0.5">
                            {product.sku} · {product.category}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="py-4 px-4 font-mono text-xs text-[#18181A] tabular-nums whitespace-nowrap">
                      {formatUsd(product.priceUsd)}
                    </td>
                    {GARMENT_SIZES.map((size: GarmentSize) => {
                      const qty = product.stockBySize[size] ?? 0;
                      const cellKey = `${product.id}-${size}`;
                      const tone =
                        qty === 0
                          ? 'text-[#B42318]'
                          : qty <= 3
                            ? 'text-[#9A5B13]'
                            : 'text-[#18181A]';
                      return (
                        <td key={size} className="py-4 px-2 text-center">
                          <div className="inline-flex items-center border border-[#E2DED5] bg-white">
                            {isAdmin && (
                              <button
                                type="button"
                                disabled={qty <= 0 || busyKey === cellKey}
                                aria-label={`Decrease ${product.name} size ${size}`}
                                onClick={() =>
                                  void handleAction(
                                    cellKey,
                                    () => adjustStock(product.id, size, -1),
                                    `Updated ${product.name} (${size}) stock.`,
                                  )
                                }
                                className="w-7 h-8 flex items-center justify-center text-[#63605B] hover:text-[#18181A] hover:bg-[#F4F2EC] disabled:opacity-30 cursor-pointer"
                              >
                                <Minus className="w-3 h-3" />
                              </button>
                            )}
                            <span
                              className={`w-8 text-center font-mono text-xs font-medium tabular-nums ${tone}`}
                            >
                              {qty}
                            </span>
                            {isAdmin && (
                              <button
                                type="button"
                                disabled={busyKey === cellKey}
                                aria-label={`Increase ${product.name} size ${size}`}
                                onClick={() =>
                                  void handleAction(
                                    cellKey,
                                    () => adjustStock(product.id, size, 1),
                                    `Updated ${product.name} (${size}) stock.`,
                                  )
                                }
                                className="w-7 h-8 flex items-center justify-center text-[#63605B] hover:text-[#18181A] hover:bg-[#F4F2EC] disabled:opacity-30 cursor-pointer"
                              >
                                <Plus className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        </td>
                      );
                    })}
                    <td className="py-4 px-6 text-right font-mono text-sm font-medium text-[#18181A] tabular-nums">
                      {rowTotal}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Admin Fulfillment Queue & Stock Audit Trail */}
      {isAdmin && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-7">
          {/* Fulfillment Queue */}
          <div className="lg:col-span-7 bg-white border border-[#E2DED5]">
            <div className="px-6 py-4 border-b border-[#E2DED5]">
              <h2 className="font-serif text-2xl text-[#18181A]">Order Fulfillment Queue</h2>
            </div>

            {orders.length === 0 ? (
              <p className="p-6 text-sm text-[#63605B]">
                No customer orders yet. Place a sandbox Stripe or PayPal order to test fulfillment updates.
              </p>
            ) : (
              <div className="divide-y divide-[#EFECE5]">
                {orders.map((order) => (
                  <div
                    key={order.id}
                    className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div>
                      <p className="font-mono text-xs font-medium text-[#18181A]">
                        {order.orderNumber} · {order.carrierName}
                      </p>
                      <p className="text-xs text-[#63605B] mt-0.5">
                        {order.customerName} ({order.shippingAddress.countryName}) ·{' '}
                        {formatMoney(order.totalLocal, order.currency)} {order.currency}
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      <label htmlFor={`status-${order.id}`} className="sr-only">
                        Order status
                      </label>
                      <select
                        id={`status-${order.id}`}
                        value={order.status}
                        disabled={busyKey === `ord-${order.id}`}
                        onChange={(e) =>
                          void handleAction(
                            `ord-${order.id}`,
                            () => updateOrderStatus(order.id, e.target.value as OrderStatus),
                            `Order ${order.orderNumber} marked as ${e.target.value}.`,
                          )
                        }
                        className="h-9 px-3 bg-[#FAF9F5] border border-[#D8D4CB] text-xs font-medium text-[#18181A] cursor-pointer"
                      >
                        <option value="confirmed">Confirmed</option>
                        <option value="packed">Packed</option>
                        <option value="shipped">In Transit</option>
                        <option value="delivered">Delivered</option>
                      </select>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Real-Time Stock Audit Log */}
          <div className="lg:col-span-5 bg-white border border-[#E2DED5]">
            <div className="px-6 py-4 border-b border-[#E2DED5]">
              <h2 className="font-serif text-2xl text-[#18181A]">Inventory Audit Log</h2>
            </div>

            {inventoryLogs.length === 0 ? (
              <p className="p-6 text-sm text-[#63605B]">
                Stock adjustments and checkout deductions will stream here automatically.
              </p>
            ) : (
              <ul className="divide-y divide-[#EFECE5] max-h-[380px] overflow-y-auto">
                {inventoryLogs.map((log) => (
                  <li key={log.id} className="px-6 py-3.5 flex items-center justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <p className="text-[#18181A] font-medium truncate">
                        {log.productName} · {log.size}
                      </p>
                      <p className="text-[#63605B] mt-0.5">
                        {log.reason.replace('_', ' ')} · {log.actorEmail}
                      </p>
                    </div>
                    <div className="text-right font-mono tabular-nums shrink-0">
                      <span
                        className={log.delta > 0 ? 'text-[#1F6E4A] font-medium' : 'text-[#9A5B13] font-medium'}
                      >
                        {log.delta > 0 ? `+${log.delta}` : log.delta}
                      </span>
                      <p className="text-[11px] text-[#63605B]">Bal: {log.newStock}</p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
