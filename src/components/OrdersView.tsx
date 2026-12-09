import { Package, Truck } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import type { OrderStatus } from '../types';

const STATUS_STEPS: { key: OrderStatus; label: string }[] = [
  { key: 'confirmed', label: 'Confirmed' },
  { key: 'packed', label: 'Packed' },
  { key: 'shipped', label: 'In Transit' },
  { key: 'delivered', label: 'Delivered' },
];

export function OrdersView({ onBackToShop }: { onBackToShop: () => void }) {
  const { user, isAdmin, signInWithGoogle, orders, ordersLoading, formatMoney } = useStore();

  return (
    <section className="max-w-[1120px] mx-auto px-6 md:px-10 py-12 min-h-[70vh]">
      <div className="flex flex-wrap items-end justify-between gap-4 pb-8 border-b border-[#E2DED5]">
        <div>
          <p className="text-xs text-[#63605B]">
            {isAdmin ? 'Studio Dispatch · All Customer Orders' : 'Account History · Live Tracking'}
          </p>
          <h1 className="font-serif text-4xl text-[#18181A] mt-1">
            Orders &amp; Shipments
          </h1>
        </div>
        <button
          type="button"
          onClick={onBackToShop}
          className="px-4 py-2 text-xs font-medium border border-[#D8D4CB] bg-white text-[#18181A] hover:border-[#18181A] transition-colors cursor-pointer"
        >
          Back to wardrobe rail
        </button>
      </div>

      {!user ? (
        <div className="mt-12 bg-white border border-[#E2DED5] p-10 max-w-lg mx-auto text-center space-y-4">
          <Package className="w-7 h-7 text-[#63605B] mx-auto" strokeWidth={1.5} />
          <h2 className="font-serif text-3xl text-[#18181A]">Sign in to view orders</h2>
          <p className="text-sm text-[#63605B] leading-relaxed">
            Your order receipts, shipping addresses, and carrier tracking numbers are privately scoped to your verified Google account.
          </p>
          <button
            type="button"
            onClick={() => void signInWithGoogle()}
            className="px-6 py-3 text-xs font-medium bg-[#18181A] text-white hover:bg-[#2F2F33] transition-colors cursor-pointer"
          >
            Sign in with Google
          </button>
        </div>
      ) : ordersLoading ? (
        <div className="py-16 text-center text-sm text-[#63605B]">Loading your orders...</div>
      ) : orders.length === 0 ? (
        <div className="mt-12 bg-white border border-[#E2DED5] p-10 max-w-lg mx-auto text-center space-y-4">
          <Truck className="w-7 h-7 text-[#63605B] mx-auto" strokeWidth={1.5} />
          <h2 className="font-serif text-3xl text-[#18181A]">No orders placed yet</h2>
          <p className="text-sm text-[#63605B]">
            Your confirmed orders will appear here. Tracking is added after dispatch.
          </p>
          <button
            type="button"
            onClick={onBackToShop}
            className="px-6 py-3 text-xs font-medium bg-[#18181A] text-white hover:bg-[#2F2F33] transition-colors cursor-pointer"
          >
            Explore wardrobe rail
          </button>
        </div>
      ) : (
        <div className="mt-8 space-y-6">
          {orders.map((order) => {
            const currentIdx = STATUS_STEPS.findIndex((s) => s.key === order.status);
            return (
              <article
                key={order.id}
                className="bg-white border border-[#E2DED5] p-6 sm:p-8 space-y-6"
              >
                <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-[#EFECE5]">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-[#63605B]">
                      <span className="font-mono text-[#18181A] font-medium">
                        {order.orderNumber}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{order.carrierName}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">{order.trackingCode || (order.status==='refunded'?'No tracking':order.paymentReview?'Dispatch on hold':'Tracking pending dispatch')}</span>
                    </div>
                    <p className="text-xs text-[#63605B] mt-1">
                      Ship to {order.customerName} · {order.shippingAddress.line1},{' '}
                      {order.shippingAddress.city}, {order.shippingAddress.countryName}
                    </p>
                  </div>

                  <div className="text-left sm:text-right">
                    <p className="font-mono text-lg text-[#18181A] tabular-nums">
                      {formatMoney(order.totalLocal, order.currency)}{' '}
                      <span className="text-xs text-[#63605B]">{order.currency}</span>
                    </p>
                    <p className="font-mono text-[11px] text-[#63605B] mt-0.5">
                      {order.paymentProvider.toUpperCase()} ({order.paymentMode}) ·{' '}
                      {order.paymentReference}
                    </p>
                  </div>
                </div>

                {order.status==='refunded' ? <p role="status" className="text-sm">Your payment was refunded. See your payment provider for the credit.</p> : order.paymentReview && <p role="status" className="text-sm">Your payment is under review. Further dispatch updates are on hold.</p>}
                {/* Shipment Progress Stepper */}
                <div className={order.status==='refunded'?'hidden':'grid grid-cols-4 gap-2'}>
                  {STATUS_STEPS.map((st, idx) => {
                    const reached = idx <= currentIdx;
                    return (
                      <div key={st.key} className="space-y-1.5">
                        <div
                          className={`h-1 transition-colors ${
                            reached ? 'bg-[#18181A]' : 'bg-[#EAE7DF]'
                          }`}
                        />
                        <p
                          className={`text-xs ${
                            reached ? 'text-[#18181A] font-medium' : 'text-[#A29E96]'
                          }`}
                        >
                          {st.label}
                        </p>
                      </div>
                    );
                  })}
                </div>

                {/* Itemized Lines */}
                <div className="divide-y divide-[#F0EDE6] pt-2">
                  {order.items.map((item, idx) => (
                    <div
                      key={`${order.id}-${item.productId}-${item.size}-${idx}`}
                      className="py-3 flex items-center justify-between gap-4 text-sm"
                    >
                      <div className="flex items-center gap-3.5 min-w-0">
                        <div className="w-11 h-14 bg-[#F4F2EC] border border-[#EAE7DF] shrink-0 flex items-center justify-center p-1">
                          <img
                            src={item.imageUrl}
                            alt={item.name}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-contain mix-blend-multiply"
                          />
                        </div>
                        <div className="min-w-0">
                          <p className="font-serif text-lg text-[#18181A] truncate">{item.name}</p>
                          <p className="text-xs text-[#63605B]">
                            {item.colorwayName} · Size {item.size} · Qty {item.quantity}
                          </p>
                        </div>
                      </div>
                      <span className="font-mono text-xs text-[#18181A] tabular-nums shrink-0">
                        {formatMoney(item.unitPriceLocal * item.quantity, order.currency)}
                      </span>
                    </div>
                  ))}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
