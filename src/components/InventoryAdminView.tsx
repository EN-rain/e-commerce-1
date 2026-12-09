import {FulfillmentOperations} from './FulfillmentOperations';
import { useMemo, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { GARMENT_SIZES } from '../data/catalog';
import { useStore } from '../context/StoreContext';
import {VariantInventory} from './VariantInventory';
import type { OrderStatus } from '../types';

export function InventoryAdminView() {
  const { authReady, isAdmin } = useStore();
  if (!authReady || !isAdmin) return null;
  return <AuthorizedInventory />;
}

function AuthorizedInventory() {
  const {
    isAdmin,
    products,
    isFirestoreSynced,
    orders,
    updateOrderStatus,
    inventoryLogs,
    user,
    formatMoney,
  } = useStore();

  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [dispatchTracking,setDispatchTracking] = useState<Record<string,string>>({});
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
          {!isFirestoreSynced && <span>Initialize stock in the catalog desk first.</span>}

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

        {products.map(p=><VariantInventory key={p.id} product={p}/>)}
      </div>

      {user && <FulfillmentOperations key={user.uid} uid={user.uid}/> }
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
                No confirmed orders are waiting for fulfillment.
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
                      <span className="text-xs">{order.paymentReview?'Payment review: dispatch on hold':order.status}</span>
                      {!order.paymentReview && order.status==='packed' && <label className="text-xs">Carrier tracking
                        <input aria-label="Carrier tracking" maxLength={70} value={dispatchTracking[order.id]||''} onChange={e=>setDispatchTracking(t=>({...t,[order.id]:e.target.value}))} className="border w-36 block px-2 py-1"/>
                      </label>}
                      {!order.paymentReview && ['confirmed','packed','shipped'].includes(order.status) && <button type="button" disabled={busyKey===`ord-${order.id}`||(order.status==='packed'&&!dispatchTracking[order.id]?.trim())}
                        onClick={()=>{const next:OrderStatus=order.status==='confirmed'?'packed':order.status==='packed'?'shipped':'delivered';void handleAction(`ord-${order.id}`,()=>updateOrderStatus(order.id,next,dispatchTracking[order.id]),`Order marked ${next}.`);}}
                        className="border px-3 py-2 text-xs disabled:opacity-40">{order.status==='confirmed'?'Mark packed':order.status==='packed'?'Confirm carrier handoff':'Confirm delivery'}</button>}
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
                      <p className="text-[11px] text-[#63605B]">{log.reason === 'allocate_colors' ? 'Allocation' : 'Bal: '+log.newStock}</p>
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
