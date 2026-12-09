import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowLeft,
  CheckCircle2,
  CreditCard,
  Loader2,
  Lock,
  Minus,
  Package,
  Plus,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import {
  FREE_SHIPPING_THRESHOLD_USD,
  SHIPPING_COUNTRIES,
  SUPPORTED_CURRENCIES,
  type CurrencyCode,
} from '../data/catalog';
import { useStore } from '../context/StoreContext';
import type { CarrierRate, OrderRecord, ShippingQuoteResponse } from '../types';
import { GarmentRenderer } from './GarmentRenderer';

interface CartCheckoutDrawerProps {
  open: boolean;
  onClose: () => void;
  onViewOrders: () => void;
}

type DrawerStep = 'bag' | 'checkout' | 'confirmed';
type PaymentMethod = 'stripe' | 'paypal';

export function CartCheckoutDrawer({ open, onClose, onViewOrders }: CartCheckoutDrawerProps) {
  const {
    user,
    signInWithGoogle,
    products,
    cart,
    cartCount,
    cartSubtotalUsd,
    updateCartQuantity,
    removeFromCart,
    currency,
    setCurrency,
    formatMoney,
    formatUsd,
    paymentConfig,
    placeOrderAndDecrementStock,
  } = useStore();

  const [step, setStep] = useState<DrawerStep>('bag');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('stripe');

  // Shipping form
  const [customerName, setCustomerName] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [addressLine1, setAddressLine1] = useState('42 Mercer Street, Apt 4B');
  const [city, setCity] = useState('New York');
  const [postalCode, setPostalCode] = useState('10013');
  const [countryCode, setCountryCode] = useState('US');

  // Carrier quotes
  const [quote, setQuote] = useState<ShippingQuoteResponse | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [selectedCarrierId, setSelectedCarrierId] = useState<CarrierRate['id']>('ups_expedited');

  // Stripe sandbox card fields
  const [cardNumber, setCardNumber] = useState('4242 4242 4242 4242');
  const [cardExpiry, setCardExpiry] = useState('09 / 28');
  const [cardCvc, setCardCvc] = useState('424');

  // PayPal flow state
  const [paypalEmail, setPaypalEmail] = useState('');
  const [pendingPaypalOrderId, setPendingPaypalOrderId] = useState<string | null>(null);

  // Processing & receipt
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmedOrder, setConfirmedOrder] = useState<OrderRecord | null>(null);

  // Populate name/email from signed-in Google user
  useEffect(() => {
    if (user) {
      if (!customerName && user.displayName) setCustomerName(user.displayName);
      if (!customerEmail && user.email) setCustomerEmail(user.email);
      if (!paypalEmail && user.email) setPaypalEmail(user.email);
    }
  }, [user]);

  // Reset to bag when drawer closes after confirmation
  useEffect(() => {
    if (!open && step === 'confirmed') {
      setStep('bag');
      setConfirmedOrder(null);
      setPendingPaypalOrderId(null);
    }
  }, [open, step]);

  // Fetch live carrier shipping quotes from Express server whenever checkout inputs change
  useEffect(() => {
    if (!open || step !== 'checkout' || cart.length === 0) return;

    let active = true;
    setQuoteLoading(true);
    setErrorMsg(null);
    setPendingPaypalOrderId(null);

    const payload = {
      countryCode,
      postalCode,
      currency,
      items: cart.map((item) => ({
        productId: item.productId,
        expectedPriceCents: Math.round(item.unitPriceUsd * 100),
        size: item.size,
        colorwayId: item.colorwayId,
        quantity: item.quantity,
      })),
    };

    fetch('/api/shipping/rates', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data?.error || 'Could not calculate shipping rates.');
        return data as ShippingQuoteResponse;
      })
      .then((data) => {
        if (!active) return;
        setQuote(data);
        setQuoteLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        setQuoteLoading(false);
        setErrorMsg(err instanceof Error ? err.message : 'Unable to fetch shipping rates.');
      });

    return () => {
      active = false;
    };
  }, [open, step, countryCode, postalCode, currency, cart]);

  const selectedCarrier =
    quote?.rates.find((r) => r.id === selectedCarrierId) ?? quote?.rates[0] ?? null;

  const subtotalLocal = quote?.subtotalLocal ?? 0;
  const shippingLocal = selectedCarrier?.priceLocal ?? 0;
  const dutyLocal = selectedCarrier?.dutyLocal ?? 0;
  const grandTotalLocal =
    currency === 'JPY'
      ? Math.round(subtotalLocal + shippingLocal + dutyLocal)
      : Math.round((subtotalLocal + shippingLocal + dutyLocal) * 100) / 100;

  const remainingForFreeShippingUsd = Math.max(0, FREE_SHIPPING_THRESHOLD_USD - cartSubtotalUsd);

  const validateShippingForm = (): string | null => {
    if (customerName.trim().length < 2) return 'Please enter your full name.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail.trim())) {
      return 'Please enter a valid email address for your receipt.';
    }
    if (addressLine1.trim().length < 3) return 'Please enter your shipping street address.';
    if (city.trim().length < 1) return 'Please enter your city.';
    if (postalCode.trim().length < 2) return 'Please enter your postal or ZIP code.';
    return null;
  };

  const handleStripeCheckout = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!user) {
      setErrorMsg('Please sign in with Google above to reserve live stock and complete checkout.');
      return;
    }

    const formErr = validateShippingForm();
    if (formErr) {
      setErrorMsg(formErr);
      return;
    }

    const digits = cardNumber.replace(/\D/g, '');
    if (digits.length < 13 || digits.length > 19) {
      setErrorMsg('Please enter a valid card number (e.g. 4242 4242 4242 4242 in sandbox).');
      return;
    }
    if (cardCvc.replace(/\D/g, '').length < 3) {
      setErrorMsg('Please enter a valid 3 or 4 digit security code.');
      return;
    }

    setSubmitting(true);
    try {
      // 1. Create server-verified Stripe PaymentIntent
      const intentRes = await fetch('/api/payments/stripe/create-intent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currency,
          countryCode,
          carrierId: selectedCarrierId,
          items: cart.map((i) => ({
            productId: i.productId,
            expectedPriceCents: Math.round(i.unitPriceUsd * 100),
            size: i.size,
            colorwayId: i.colorwayId,
            quantity: i.quantity,
          })),
        }),
      });
      const intentData = await intentRes.json();
      if (!intentRes.ok) {
        throw new Error(intentData?.error || 'Could not initialize Stripe payment.');
      }

      // 2. Confirm Stripe payment on server
      const confirmRes = await fetch('/api/payments/stripe/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          intentId: intentData.intentId,
          cardLast4: digits.slice(-4),
          cardholderName: customerName.trim(),
        }),
      });
      const confirmData = await confirmRes.json();
      if (!confirmRes.ok) {
        throw new Error(confirmData?.error || 'Stripe card authorization failed.');
      }

      // 3. Atomically decrement Firestore stock and store verified order
      const countryObj =
        SHIPPING_COUNTRIES.find((c) => c.code === countryCode) ?? SHIPPING_COUNTRIES[0];
      const order = await placeOrderAndDecrementStock({
        customerName: customerName.trim(),
        customerEmail: customerEmail.trim(),
        shippingAddress: {
          line1: addressLine1.trim(),
          city: city.trim(),
          postalCode: postalCode.trim(),
          countryCode: countryObj.code,
          countryName: countryObj.name,
        },
        carrierName: confirmData.carrierName,
        trackingCode: confirmData.trackingCode,
        currency: confirmData.currency,
        subtotalLocal: confirmData.subtotalLocal,
        shippingLocal: confirmData.shippingLocal,
        dutyLocal: confirmData.dutyLocal,
        totalLocal: confirmData.totalLocal,
        paymentProvider: 'stripe',
        paymentMode: confirmData.mode,
        paymentReference: confirmData.paymentReference,
      });

      setConfirmedOrder(order);
      setStep('confirmed');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Payment could not be completed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handlePayPalInit = async () => {
    setErrorMsg(null);
    if (!user) {
      setErrorMsg('Please sign in with Google above to reserve live stock and complete checkout.');
      return;
    }
    const formErr = validateShippingForm();
    if (formErr) {
      setErrorMsg(formErr);
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/payments/paypal/create-order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currency,
          countryCode,
          carrierId: selectedCarrierId,
          items: cart.map((i) => ({
            productId: i.productId,
            expectedPriceCents: Math.round(i.unitPriceUsd * 100),
            size: i.size,
            colorwayId: i.colorwayId,
            quantity: i.quantity,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || 'Could not create PayPal order.');
      }
      setPendingPaypalOrderId(data.orderId);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to start PayPal checkout.');
    } finally {
      setSubmitting(false);
    }
  };

  const handlePayPalCapture = async () => {
    if (!pendingPaypalOrderId) return;
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/payments/paypal/capture-order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderId: pendingPaypalOrderId,
          payerEmail: paypalEmail.trim() || customerEmail.trim(),
        }),
      });
      const captureData = await res.json();
      if (!res.ok) {
        throw new Error(captureData?.error || 'PayPal capture failed.');
      }

      const countryObj =
        SHIPPING_COUNTRIES.find((c) => c.code === countryCode) ?? SHIPPING_COUNTRIES[0];
      const order = await placeOrderAndDecrementStock({
        customerName: customerName.trim(),
        customerEmail: customerEmail.trim(),
        shippingAddress: {
          line1: addressLine1.trim(),
          city: city.trim(),
          postalCode: postalCode.trim(),
          countryCode: countryObj.code,
          countryName: countryObj.name,
        },
        carrierName: captureData.carrierName,
        trackingCode: captureData.trackingCode,
        currency: captureData.currency,
        subtotalLocal: captureData.subtotalLocal,
        shippingLocal: captureData.shippingLocal,
        dutyLocal: captureData.dutyLocal,
        totalLocal: captureData.totalLocal,
        paymentProvider: 'paypal',
        paymentMode: captureData.mode,
        paymentReference: captureData.paymentReference,
      });

      setConfirmedOrder(order);
      setPendingPaypalOrderId(null);
      setStep('confirmed');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to capture PayPal payment.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[60] flex justify-end">
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 bg-[#18181A]/35 backdrop-blur-[2px]"
          />

          {/* Slide-over Panel */}
          <motion.aside
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', stiffness: 320, damping: 32 }}
            aria-label="Shopping Bag and Global Checkout"
            className="relative z-10 w-full max-w-[540px] bg-[#FAF9F5] border-l border-[#E2DED5] h-full flex flex-col shadow-2xl"
          >
            {/* Header */}
            <div className="px-6 py-5 border-b border-[#E2DED5] bg-white flex items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                {step === 'checkout' && (
                  <button
                    type="button"
                    onClick={() => {
                      setStep('bag');
                      setErrorMsg(null);
                    }}
                    aria-label="Back to shopping bag"
                    className="p-1.5 text-[#63605B] hover:text-[#18181A] cursor-pointer"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                )}
                <h2 className="font-serif text-2xl text-[#18181A]">
                  {step === 'bag'
                    ? `Shopping Bag (${cartCount})`
                    : step === 'checkout'
                      ? 'Global Checkout'
                      : 'Order Confirmed'}
                </h2>
              </div>

              <div className="flex items-center gap-3">
                {step !== 'confirmed' && (
                  <select
                    aria-label="Checkout currency"
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
                    className="bg-[#F4F2EC] border border-[#DDD9CF] px-2 py-1 text-xs font-mono text-[#18181A] cursor-pointer"
                  >
                    {SUPPORTED_CURRENCIES.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.code}
                      </option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close drawer"
                  className="w-9 h-9 flex items-center justify-center text-[#63605B] hover:text-[#18181A] cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Body */}
            <div data-lenis-prevent className="flex-1 overflow-y-auto px-6 py-6">
              {step === 'bag' && (
                <>
                  {cart.length === 0 ? (
                    <div className="h-full min-h-[340px] flex flex-col items-center justify-center text-center px-6 space-y-4">
                      <Package className="w-8 h-8 text-[#A29E96]" strokeWidth={1.5} />
                      <div>
                        <h3 className="font-serif text-2xl text-[#18181A]">Your bag is empty</h3>
                        <p className="text-sm text-[#63605B] mt-1">
                          Explore the wardrobe rail and select a garment to add to your bag.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={onClose}
                        className="px-5 py-2.5 text-xs font-medium bg-[#18181A] text-white hover:bg-[#2F2F33] cursor-pointer"
                      >
                        Return to wardrobe rail
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-6">
                      {/* Free Shipping Threshold Note */}
                      <div className="bg-white border border-[#E2DED5] p-4 space-y-2">
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-[#18181A] font-medium">
                            {remainingForFreeShippingUsd <= 0
                              ? 'Complimentary UPS Worldwide Expedited unlocked'
                              : `Add ${formatUsd(remainingForFreeShippingUsd)} for free UPS Worldwide Expedited`}
                          </span>
                          <span className="font-mono text-[#63605B] tabular-nums">
                            {Math.min(
                              100,
                              Math.round((cartSubtotalUsd / FREE_SHIPPING_THRESHOLD_USD) * 100),
                            )}
                            %
                          </span>
                        </div>
                        <div className="h-1 bg-[#EAE7DF] overflow-hidden">
                          <div
                            className="h-full bg-[#18181A] transition-all duration-300"
                            style={{
                              width: `${Math.min(
                                100,
                                (cartSubtotalUsd / FREE_SHIPPING_THRESHOLD_USD) * 100,
                              )}%`,
                            }}
                          />
                        </div>
                      </div>

                      {/* Itemized Cart Lines */}
                      <ul className="divide-y divide-[#E2DED5] border-y border-[#E2DED5]">
                        {cart.map((item) => {
                          const liveProd = products.find((p) => p.id === item.productId);
                          const liveColorway = liveProd?.colorways.find((c) => c.id === item.colorwayId);
                          return (
                          <li
                            key={`${item.productId}-${item.size}-${item.colorwayId}`}
                            className="py-4 flex gap-4"
                          >
                            <div className="w-20 h-24 bg-[#F4F2EC] border border-[#E8E4DC] shrink-0 flex items-center justify-center p-1.5">
                              {liveProd ? (
                                <GarmentRenderer
                                  product={liveProd}
                                  colorway={liveColorway}
                                  dropShadow={false}
                                />
                              ) : (
                                <img
                                  src={item.imageUrl}
                                  alt={item.name}
                                  referrerPolicy="no-referrer"
                                  className="w-full h-full object-contain"
                                />
                              )}
                            </div>

                            <div className="flex-1 min-w-0 flex flex-col justify-between">
                              <div className="flex items-start justify-between gap-2">
                                <div>
                                  <h4 className="font-serif text-lg text-[#18181A] leading-snug">
                                    {item.name}
                                  </h4>
                                  <p className="text-xs text-[#63605B] mt-0.5">
                                    {item.colorwayName} · Size {item.size}
                                  </p>
                                </div>
                                <span className="font-mono text-sm text-[#18181A] tabular-nums shrink-0">
                                  {formatUsd(item.unitPriceUsd * item.quantity)}
                                </span>
                              </div>

                              <div className="flex items-center justify-between pt-3">
                                <div className="inline-flex items-center border border-[#D8D4CB] bg-white">
                                  <button
                                    type="button"
                                    aria-label="Decrease quantity"
                                    onClick={() =>
                                      updateCartQuantity(
                                        item.productId,
                                        item.size,
                                        item.colorwayId,
                                        -1,
                                      )
                                    }
                                    className="w-8 h-8 flex items-center justify-center text-[#18181A] hover:bg-[#F4F2EC] cursor-pointer"
                                  >
                                    <Minus className="w-3 h-3" />
                                  </button>
                                  <span className="w-8 text-center font-mono text-xs tabular-nums">
                                    {item.quantity}
                                  </span>
                                  <button
                                    type="button"
                                    aria-label="Increase quantity"
                                    onClick={() =>
                                      updateCartQuantity(
                                        item.productId,
                                        item.size,
                                        item.colorwayId,
                                        1,
                                      )
                                    }
                                    className="w-8 h-8 flex items-center justify-center text-[#18181A] hover:bg-[#F4F2EC] cursor-pointer"
                                  >
                                    <Plus className="w-3 h-3" />
                                  </button>
                                </div>

                                <button
                                  type="button"
                                  onClick={() =>
                                    removeFromCart(item.productId, item.size, item.colorwayId)
                                  }
                                  aria-label={`Remove ${item.name}`}
                                  className="text-xs text-[#63605B] hover:text-[#B42318] inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>Remove</span>
                                </button>
                              </div>
                            </div>
                          </li>
                          );
                        })}
                      </ul>
                    </div>
                  )}
                </>
              )}

              {step === 'checkout' && (
                <div className="space-y-6">
                  {/* Account Authentication Gate */}
                  {!user ? (
                    <div className="bg-white border border-[#18181A] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <p className="text-xs font-medium text-[#18181A]">
                          Sign in to reserve live inventory
                        </p>
                        <p className="text-xs text-[#63605B] mt-0.5">
                          Required to commit atomic Firestore stock deduction and save your order receipt.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void signInWithGoogle()}
                        className="px-4 py-2 text-xs font-medium bg-[#18181A] text-white hover:bg-[#2F2F33] whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Sign in with Google
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between text-xs text-[#63605B] bg-white border border-[#E2DED5] px-4 py-2.5">
                      <span>Signed in as {user.email}</span>
                      <span className="text-[#1F6E4A] font-medium">Verified</span>
                    </div>
                  )}

                  {/* 1. Shipping Destination */}
                  <div className="space-y-3">
                    <h3 className="text-xs font-medium text-[#18181A] uppercase tracking-wider">
                      1. Global Shipping Destination
                    </h3>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs text-[#63605B] mb-1">Full name</label>
                        <input
                          type="text"
                          value={customerName}
                          onChange={(e) => setCustomerName(e.target.value)}
                          placeholder="Clara Lindqvist"
                          className="w-full h-10 px-3 bg-white border border-[#D8D4CB] text-sm text-[#18181A] focus:outline-none focus:border-[#18181A]"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-[#63605B] mb-1">Receipt email</label>
                        <input
                          type="email"
                          value={customerEmail}
                          onChange={(e) => setCustomerEmail(e.target.value)}
                          placeholder="clara@studio.com"
                          className="w-full h-10 px-3 bg-white border border-[#D8D4CB] text-sm text-[#18181A] focus:outline-none focus:border-[#18181A]"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs text-[#63605B] mb-1">Street address</label>
                      <input
                        type="text"
                        value={addressLine1}
                        onChange={(e) => setAddressLine1(e.target.value)}
                        className="w-full h-10 px-3 bg-white border border-[#D8D4CB] text-sm text-[#18181A] focus:outline-none focus:border-[#18181A]"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-xs text-[#63605B] mb-1">Country</label>
                        <select
                          value={countryCode}
                          onChange={(e) => setCountryCode(e.target.value)}
                          className="w-full h-10 px-2.5 bg-white border border-[#D8D4CB] text-sm text-[#18181A] focus:outline-none focus:border-[#18181A] cursor-pointer"
                        >
                          {SHIPPING_COUNTRIES.map((c) => (
                            <option key={c.code} value={c.code}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs text-[#63605B] mb-1">City</label>
                        <input
                          type="text"
                          value={city}
                          onChange={(e) => setCity(e.target.value)}
                          className="w-full h-10 px-3 bg-white border border-[#D8D4CB] text-sm text-[#18181A] focus:outline-none focus:border-[#18181A]"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-[#63605B] mb-1">Postal code</label>
                        <input
                          type="text"
                          value={postalCode}
                          onChange={(e) => setPostalCode(e.target.value)}
                          className="w-full h-10 px-3 bg-white border border-[#D8D4CB] text-sm font-mono text-[#18181A] focus:outline-none focus:border-[#18181A]"
                        />
                      </div>
                    </div>
                  </div>

                  {/* 2. Global Carrier Quotes (DHL / FedEx / UPS) */}
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-medium text-[#18181A] uppercase tracking-wider flex items-center gap-1.5">
                        <Truck className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>2. Global Carrier Rate</span>
                      </h3>
                      {quote && (
                        <span className="font-mono text-[11px] text-[#63605B] tabular-nums">
                          Parcel {(quote.totalWeightGrams / 1000).toFixed(2)} kg
                        </span>
                      )}
                    </div>

                    {quoteLoading ? (
                      <div className="bg-white border border-[#E2DED5] p-4 flex items-center gap-2 text-xs text-[#63605B]">
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Calculating DHL, FedEx &amp; UPS rates...</span>
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {quote?.rates.map((rate) => {
                          const active = selectedCarrierId === rate.id;
                          return (
                            <button
                              key={rate.id}
                              type="button"
                              onClick={() => {
                                setSelectedCarrierId(rate.id);
                                setPendingPaypalOrderId(null);
                              }}
                              className={`w-full text-left p-3.5 border transition-colors flex items-center justify-between gap-3 cursor-pointer ${
                                active
                                  ? 'bg-white border-[#18181A]'
                                  : 'bg-white/60 border-[#E2DED5] hover:border-[#ABA69D]'
                              }`}
                            >
                              <div>
                                <p className="text-sm font-medium text-[#18181A]">
                                  {rate.serviceName}
                                </p>
                                <p className="text-xs text-[#63605B] mt-0.5">
                                  {rate.etaDays} · Tracked international dispatch
                                </p>
                              </div>
                              <div className="text-right shrink-0">
                                <p className="font-mono text-sm text-[#18181A] tabular-nums">
                                  {rate.freeApplied ? 'Free' : formatMoney(rate.priceLocal)}
                                </p>
                                {rate.dutyLocal > 0 && (
                                  <p className="font-mono text-[11px] text-[#63605B] tabular-nums">
                                    +{formatMoney(rate.dutyLocal)} est. duty
                                  </p>
                                )}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* 3. Payment Gateway (Stripe / PayPal) */}
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-medium text-[#18181A] uppercase tracking-wider flex items-center gap-1.5">
                        <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>3. Secure Payment Gateway</span>
                      </h3>
                      <span className="font-mono text-[11px] text-[#63605B]">
                        {paymentMethod === 'stripe'
                          ? paymentConfig.stripeMode === 'live'
                            ? 'Stripe Live'
                            : 'Stripe Sandbox'
                          : paymentConfig.paypalMode === 'live'
                            ? 'PayPal Live'
                            : 'PayPal Sandbox'}
                      </span>
                    </div>

                    {/* Segmented Provider Tabs */}
                    <div className="grid grid-cols-2 gap-1 p-1 bg-[#EAE7DF] border border-[#E2DED5]">
                      <button
                        type="button"
                        onClick={() => {
                          setPaymentMethod('stripe');
                          setErrorMsg(null);
                        }}
                        className={`py-2 text-xs font-medium transition-colors inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                          paymentMethod === 'stripe'
                            ? 'bg-white text-[#18181A] shadow-xs'
                            : 'text-[#63605B] hover:text-[#18181A]'
                        }`}
                      >
                        <CreditCard className="w-3.5 h-3.5" />
                        <span>Stripe Card</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPaymentMethod('paypal');
                          setErrorMsg(null);
                        }}
                        className={`py-2 text-xs font-medium transition-colors inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                          paymentMethod === 'paypal'
                            ? 'bg-white text-[#18181A] shadow-xs'
                            : 'text-[#63605B] hover:text-[#18181A]'
                        }`}
                      >
                        <span>PayPal Express</span>
                      </button>
                    </div>

                    {/* Order Summary Box */}
                    {quote && selectedCarrier && (
                      <div className="bg-white border border-[#E2DED5] p-4 space-y-2 text-xs">
                        <div className="flex justify-between text-[#63605B]">
                          <span>Garments subtotal</span>
                          <span className="font-mono tabular-nums text-[#18181A]">
                            {formatMoney(subtotalLocal)}
                          </span>
                        </div>
                        <div className="flex justify-between text-[#63605B]">
                          <span>{selectedCarrier.serviceName}</span>
                          <span className="font-mono tabular-nums text-[#18181A]">
                            {selectedCarrier.freeApplied
                              ? 'Free'
                              : formatMoney(shippingLocal)}
                          </span>
                        </div>
                        <div className="flex justify-between text-[#63605B]">
                          <span>Estimated customs duties &amp; tax ({quote.countryName})</span>
                          <span className="font-mono tabular-nums text-[#18181A]">
                            {dutyLocal > 0 ? formatMoney(dutyLocal) : formatMoney(0)}
                          </span>
                        </div>
                        <div className="flex justify-between pt-2.5 border-t border-[#E2DED5] text-sm font-medium text-[#18181A]">
                          <span>Total due ({currency})</span>
                          <span className="font-mono tabular-nums">
                            {formatMoney(grandTotalLocal)}
                          </span>
                        </div>
                      </div>
                    )}

                    {errorMsg && (
                      <p
                        role="alert"
                        className="text-xs text-[#B42318] bg-[#FDF2F2] border border-[#F5C6C6] px-3.5 py-2.5"
                      >
                        {errorMsg}
                      </p>
                    )}

                    {paymentMethod === 'stripe' ? (
                      <form onSubmit={handleStripeCheckout} className="space-y-3 bg-white border border-[#E2DED5] p-4">
                        <p className="text-[11px] text-[#63605B]">
                          {paymentConfig.stripeMode === 'sandbox'
                            ? 'Sandbox test mode active: use 4242 4242 4242 4242 to approve, or end in 0002 to simulate a decline.'
                            : 'Live Stripe PaymentIntent authorization active.'}
                        </p>
                        <div>
                          <label className="block text-xs text-[#63605B] mb-1">Card number</label>
                          <input
                            type="text"
                            inputMode="numeric"
                            value={cardNumber}
                            onChange={(e) => setCardNumber(e.target.value)}
                            maxLength={23}
                            className="w-full h-10 px-3 bg-[#FAF9F5] border border-[#D8D4CB] font-mono text-sm text-[#18181A] focus:outline-none focus:border-[#18181A]"
                          />
                        </div>
                        <div className="grid grid-cols-2 gap-3">
                          <div>
                            <label className="block text-xs text-[#63605B] mb-1">Expiry</label>
                            <input
                              type="text"
                              value={cardExpiry}
                              onChange={(e) => setCardExpiry(e.target.value)}
                              maxLength={9}
                              className="w-full h-10 px-3 bg-[#FAF9F5] border border-[#D8D4CB] font-mono text-sm text-[#18181A] focus:outline-none focus:border-[#18181A]"
                            />
                          </div>
                          <div>
                            <label className="block text-xs text-[#63605B] mb-1">CVC</label>
                            <input
                              type="text"
                              inputMode="numeric"
                              value={cardCvc}
                              onChange={(e) => setCardCvc(e.target.value)}
                              maxLength={4}
                              className="w-full h-10 px-3 bg-[#FAF9F5] border border-[#D8D4CB] font-mono text-sm text-[#18181A] focus:outline-none focus:border-[#18181A]"
                            />
                          </div>
                        </div>

                        <button
                          type="submit"
                          disabled={submitting || quoteLoading || !selectedCarrier}
                          className="w-full h-12 mt-2 bg-[#18181A] text-white text-sm font-medium hover:bg-[#2F2F33] disabled:bg-[#C6C2B9] transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
                        >
                          {submitting ? (
                            <>
                              <Loader2 className="w-4 h-4 animate-spin" />
                              <span>Authorizing with Stripe...</span>
                            </>
                          ) : (
                            <span>
                              Pay {formatMoney(grandTotalLocal)} via Stripe
                            </span>
                          )}
                        </button>
                      </form>
                    ) : (
                      <div className="space-y-3 bg-white border border-[#E2DED5] p-4">
                        <p className="text-[11px] text-[#63605B]">
                          {paymentConfig.paypalMode === 'sandbox'
                            ? 'PayPal Sandbox Express flow active: create an order and approve capture directly.'
                            : 'Live PayPal REST v2 Express checkout active.'}
                        </p>

                        <div>
                          <label className="block text-xs text-[#63605B] mb-1">
                            PayPal account email
                          </label>
                          <input
                            type="email"
                            value={paypalEmail}
                            onChange={(e) => setPaypalEmail(e.target.value)}
                            placeholder="buyer@sandbox.paypal.com"
                            className="w-full h-10 px-3 bg-[#FAF9F5] border border-[#D8D4CB] text-sm text-[#18181A] focus:outline-none focus:border-[#18181A]"
                          />
                        </div>

                        {!pendingPaypalOrderId ? (
                          <button
                            type="button"
                            disabled={submitting || quoteLoading || !selectedCarrier}
                            onClick={() => void handlePayPalInit()}
                            className="w-full h-12 bg-[#18181A] text-white text-sm font-medium hover:bg-[#2F2F33] disabled:bg-[#C6C2B9] transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
                          >
                            {submitting ? (
                              <>
                                <Loader2 className="w-4 h-4 animate-spin" />
                                <span>Creating PayPal Order...</span>
                              </>
                            ) : (
                              <span>Continue with PayPal ({formatMoney(grandTotalLocal)})</span>
                            )}
                          </button>
                        ) : (
                          <div className="space-y-3 border border-[#D8D4CB] bg-[#FAF9F5] p-3.5">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-medium text-[#18181A]">
                                PayPal Order Ready
                              </span>
                              <span className="font-mono text-[#63605B]">
                                {pendingPaypalOrderId}
                              </span>
                            </div>
                            <p className="text-xs text-[#63605B]">
                              Approve capture of{' '}
                              <span className="font-mono text-[#18181A] font-medium">
                                {formatMoney(grandTotalLocal)} {currency}
                              </span>{' '}
                              and deduct reserved items from studio stock.
                            </p>
                            <button
                              type="button"
                              disabled={submitting}
                              onClick={() => void handlePayPalCapture()}
                              className="w-full h-11 bg-[#18181A] text-white text-xs font-medium hover:bg-[#2F2F33] disabled:bg-[#C6C2B9] transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
                            >
                              {submitting ? (
                                <>
                                  <Loader2 className="w-4 h-4 animate-spin" />
                                  <span>Capturing PayPal Payment...</span>
                                </>
                              ) : (
                                <span>Approve &amp; Complete PayPal Payment</span>
                              )}
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {step === 'confirmed' && confirmedOrder && (
                <div className="space-y-6">
                  <div className="bg-white border border-[#E2DED5] p-6 space-y-3">
                    <div className="flex items-center gap-2.5 text-[#1F6E4A]">
                      <CheckCircle2 className="w-5 h-5" />
                      <span className="text-xs font-medium uppercase tracking-wider">
                        Payment Authorized &amp; Stock Reserved
                      </span>
                    </div>
                    <h3 className="font-serif text-3xl text-[#18181A]">
                      Order {confirmedOrder.orderNumber}
                    </h3>
                    <p className="text-sm text-[#63605B]">
                      Thank you, {confirmedOrder.customerName}. Your garments have been deducted from real-time studio stock and queued for international dispatch.
                    </p>
                  </div>

                  <div className="bg-white border border-[#E2DED5] p-5 space-y-3 text-xs">
                    <div className="flex justify-between">
                      <span className="text-[#63605B]">Carrier &amp; Tracking</span>
                      <span className="font-mono text-[#18181A]">
                        {confirmedOrder.carrierName} · {confirmedOrder.trackingCode}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#63605B]">Payment Method</span>
                      <span className="font-mono text-[#18181A]">
                        {confirmedOrder.paymentProvider.toUpperCase()} ({confirmedOrder.paymentMode})
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#63605B]">Payment Reference</span>
                      <span className="font-mono text-[#18181A] truncate max-w-[230px]">
                        {confirmedOrder.paymentReference}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#63605B]">Destination</span>
                      <span className="text-[#18181A] text-right">
                        {confirmedOrder.shippingAddress.city}, {confirmedOrder.shippingAddress.countryName}
                      </span>
                    </div>
                    <div className="flex justify-between pt-3 border-t border-[#E2DED5] text-sm font-medium text-[#18181A]">
                      <span>Total Paid ({confirmedOrder.currency})</span>
                      <span className="font-mono tabular-nums">
                        {formatMoney(confirmedOrder.totalLocal, confirmedOrder.currency)}
                      </span>
                    </div>
                  </div>

                  <div className="flex gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onViewOrders();
                      }}
                      className="flex-1 h-11 bg-[#18181A] text-white text-xs font-medium hover:bg-[#2F2F33] cursor-pointer"
                    >
                      Track in My Orders
                    </button>
                    <button
                      type="button"
                      onClick={onClose}
                      className="h-11 px-4 border border-[#D8D4CB] bg-white text-xs font-medium text-[#18181A] hover:bg-[#F4F2EC] cursor-pointer"
                    >
                      Continue browsing
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Footer for Bag Step */}
            {step === 'bag' && cart.length > 0 && (
              <div className="px-6 py-5 border-t border-[#E2DED5] bg-white space-y-4">
                <div className="flex items-baseline justify-between">
                  <span className="text-sm text-[#63605B]">Estimated subtotal ({currency})</span>
                  <span className="font-mono text-lg text-[#18181A] tabular-nums">
                    {formatUsd(cartSubtotalUsd)}
                  </span>
                </div>
                <p className="text-xs text-[#63605B]">
                  Live DHL Express, FedEx, UPS rates and customs duties calculated in the next step.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setErrorMsg(null);
                    setStep('checkout');
                  }}
                  className="w-full h-12 bg-[#18181A] text-white text-sm font-medium hover:bg-[#2F2F33] transition-colors cursor-pointer"
                >
                  Proceed to global checkout
                </button>
              </div>
            )}
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
}
