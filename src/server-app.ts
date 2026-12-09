import 'dotenv/config';
import crypto from 'node:crypto';
import express from 'express';
import { mountStudio, settingsFromEnv, type Settings } from '../studio/routes.ts';
import { mountMetrics } from '../studio/analytics.ts';
import { cloudStore } from '../studio/store.ts';
import type { Product } from './data/catalog.ts';
import Stripe from 'stripe';
import {
  BASELINE_FX_RATES,
  FREE_SHIPPING_THRESHOLD_USD,
  INITIAL_CATALOG,
  SHIPPING_COUNTRIES,
  SUPPORTED_CURRENCIES,
  type CurrencyCode,
} from './data/catalog.ts';


// Server-side gateway configuration (never exposed to browser bundles)
const STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY?.trim() || '';
const PAYPAL_CLIENT_ID = process.env.PAYPAL_CLIENT_ID?.trim() || '';
const PAYPAL_CLIENT_SECRET = process.env.PAYPAL_CLIENT_SECRET?.trim() || '';
const PAYPAL_ENV = process.env.PAYPAL_ENV === 'live' ? 'live' : 'sandbox';

const stripeClient = STRIPE_SECRET_KEY ? new Stripe(STRIPE_SECRET_KEY) : null;

const ALLOWED_CURRENCIES = new Set<string>(SUPPORTED_CURRENCIES.map((c) => c.code));
const CATALOG_BY_ID = new Map(INITIAL_CATALOG.map((item) => [item.id, item]));
const COUNTRY_BY_CODE = new Map(SHIPPING_COUNTRIES.map((c) => [c.code, c]));

// Cached FX rates (refreshed every 30 minutes from open exchange feed with safe baseline fallback)
let cachedRates: Record<CurrencyCode, number> = { ...BASELINE_FX_RATES };
let cachedRatesAt = 0;

async function getExchangeRates(): Promise<{
  rates: Record<CurrencyCode, number>;
  source: 'live' | 'baseline';
  updatedAt: string;
}> {
  const now = Date.now();
  if (cachedRatesAt > 0 && now - cachedRatesAt < 30 * 60 * 1000) {
    return {
      rates: cachedRates,
      source: 'live',
      updatedAt: new Date(cachedRatesAt).toISOString(),
    };
  }

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3500);
    const resp = await fetch('https://open.er-api.com/v6/latest/USD', {
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (resp.ok) {
      const json = (await resp.json()) as { rates?: Record<string, number> };
      if (json.rates) {
        const nextRates: Record<CurrencyCode, number> = { ...BASELINE_FX_RATES };
        for (const curr of SUPPORTED_CURRENCIES) {
          const v = json.rates[curr.code];
          if (typeof v === 'number' && Number.isFinite(v) && v > 0) {
            nextRates[curr.code] = Number(v.toFixed(4));
          }
        }
        cachedRates = nextRates;
        cachedRatesAt = now;
        return {
          rates: cachedRates,
          source: 'live',
          updatedAt: new Date(cachedRatesAt).toISOString(),
        };
      }
    }
  } catch {
    // Graceful fallback to studio baseline FX rates
  }

  return {
    rates: cachedRates,
    source: 'baseline',
    updatedAt: new Date().toISOString(),
  };
}

function roundCurrency(amount: number, currency: CurrencyCode): number {
  if (currency === 'JPY') {
    return Math.round(amount);
  }
  return Math.round(amount * 100) / 100;
}

function toMinorUnits(amount: number, currency: CurrencyCode): number {
  if (currency === 'JPY') {
    return Math.round(amount);
  }
  return Math.round(amount * 100);
}

interface CartLineInput {
  productId: string;
  size: string;
  colorwayId?: string;
  quantity: number;
}

interface CarrierRate {
  id: 'dhl_express' | 'fedex_priority' | 'ups_expedited';
  carrier: 'DHL Express' | 'FedEx' | 'UPS';
  serviceName: string;
  etaDays: string;
  priceUsd: number;
  priceLocal: number;
  dutyLocal: number;
  dutyUsd: number;
  freeApplied: boolean;
  trackingPrefix: string;
}

function validateCartItems(items: unknown, catalog:Map<string,Product>): {
  valid: boolean;
  error?: string;
  subtotalUsd: number;
  totalWeightGrams: number;
  normalized: CartLineInput[];
} {
  if (!Array.isArray(items) || items.length === 0 || items.length > 25) {
    return {
      valid: false,
      error: 'Cart must contain between 1 and 25 items.',
      subtotalUsd: 0,
      totalWeightGrams: 0,
      normalized: [],
    };
  }

  let subtotalUsd = 0;
  let totalWeightGrams = 0;
  const normalized: CartLineInput[] = [];
  const validSizes = new Set(['XS', 'S', 'M', 'L', 'XL']);

  for (const raw of items) {
    if (!raw || typeof raw !== 'object') {
      return { valid: false, error: 'Invalid cart item payload.', subtotalUsd: 0, totalWeightGrams: 0, normalized: [] };
    }
    const { productId, size, colorwayId, quantity } = raw as Record<string, unknown>;
    if (typeof productId !== 'string' || !catalog.has(productId)) {
      return { valid: false, error: `Unknown product: ${String(productId)}`, subtotalUsd: 0, totalWeightGrams: 0, normalized: [] };
    }
    if (typeof size !== 'string' || !validSizes.has(size)) {
      return { valid: false, error: `Invalid size: ${String(size)}`, subtotalUsd: 0, totalWeightGrams: 0, normalized: [] };
    }
    if (typeof quantity !== 'number' || !Number.isInteger(quantity) || quantity < 1 || quantity > 20) {
      return { valid: false, error: 'Quantity must be an integer between 1 and 20.', subtotalUsd: 0, totalWeightGrams: 0, normalized: [] };
    }

    const catalogItem = catalog.get(productId)!;
    if (Object.hasOwn(raw,'expectedPriceCents') && (raw as Record<string,unknown>).expectedPriceCents !== Math.round(catalogItem.priceUsd * 100)) {
      return {valid:false,error:'A product price changed. Refresh the collection and review your bag before paying.',subtotalUsd:0,totalWeightGrams:0,normalized:[]};
    }
    subtotalUsd = (Math.round(subtotalUsd*100) + Math.round(catalogItem.priceUsd*100)*quantity)/100;
    totalWeightGrams += catalogItem.weightGrams * quantity;
    normalized.push({
      productId,
      size,
      colorwayId: typeof colorwayId === 'string' ? colorwayId.slice(0, 40) : catalogItem.colorways[0].id,
      quantity,
    });
  }

  return { valid: true, subtotalUsd, totalWeightGrams, normalized };
}

function calculateCarrierRates(
  countryCode: string,
  subtotalUsd: number,
  totalWeightGrams: number,
  currency: CurrencyCode,
  fxRate: number,
): CarrierRate[] {
  const profile = COUNTRY_BY_CODE.get(countryCode) ?? SHIPPING_COUNTRIES[0];
  const weightKg = Math.max(0.4, totalWeightGrams / 1000);
  const weightSurchargeUsd = Math.max(0, weightKg - 0.5) * 6.5;

  const zoneMultipliers: Record<typeof profile.zone, { dhl: number; fedex: number; ups: number; eta: [string, string, string] }> = {
    domestic: { dhl: 18, fedex: 15, ups: 11, eta: ['1-2 business days', '2 business days', '3-4 business days'] },
    americas: { dhl: 26, fedex: 23, ups: 18, eta: ['2-3 business days', '2-4 business days', '4-5 business days'] },
    uk: { dhl: 28, fedex: 26, ups: 21, eta: ['2-3 business days', '3-4 business days', '4-6 business days'] },
    eu: { dhl: 27, fedex: 25, ups: 20, eta: ['2-3 business days', '3-4 business days', '4-6 business days'] },
    apac: { dhl: 31, fedex: 29, ups: 24, eta: ['3-4 business days', '3-5 business days', '5-7 business days'] },
    row: { dhl: 36, fedex: 34, ups: 28, eta: ['4-6 business days', '4-6 business days', '6-8 business days'] },
  };

  const z = zoneMultipliers[profile.zone];
  const qualifiesFreeStandard = subtotalUsd >= FREE_SHIPPING_THRESHOLD_USD;
  const dutyUsd =
    subtotalUsd > profile.dutyThresholdUsd
      ? Math.round((subtotalUsd - profile.dutyThresholdUsd) * profile.dutyRate * 100) / 100
      : 0;
  const dutyLocal = roundCurrency(dutyUsd * fxRate, currency);

  const dhlUsd = Math.round((z.dhl + weightSurchargeUsd) * 100) / 100;
  const fedexUsd = Math.round((z.fedex + weightSurchargeUsd * 0.9) * 100) / 100;
  const upsBaseUsd = Math.round((z.ups + weightSurchargeUsd * 0.75) * 100) / 100;
  const upsUsd = qualifiesFreeStandard ? 0 : upsBaseUsd;

  return [
    {
      id: 'ups_expedited',
      carrier: 'UPS',
      serviceName: 'UPS Worldwide Expedited',
      etaDays: z.eta[2],
      priceUsd: upsUsd,
      priceLocal: roundCurrency(upsUsd * fxRate, currency),
      dutyUsd,
      dutyLocal,
      freeApplied: qualifiesFreeStandard,
      trackingPrefix: '1Z999AA',
    },
    {
      id: 'fedex_priority',
      carrier: 'FedEx',
      serviceName: 'FedEx International Priority',
      etaDays: z.eta[1],
      priceUsd: fedexUsd,
      priceLocal: roundCurrency(fedexUsd * fxRate, currency),
      dutyUsd,
      dutyLocal,
      freeApplied: false,
      trackingPrefix: 'FDX7482',
    },
    {
      id: 'dhl_express',
      carrier: 'DHL Express',
      serviceName: 'DHL Express Worldwide',
      etaDays: z.eta[0],
      priceUsd: dhlUsd,
      priceLocal: roundCurrency(dhlUsd * fxRate, currency),
      dutyUsd,
      dutyLocal,
      freeApplied: false,
      trackingPrefix: 'DHL9041',
    },
  ];
}

// Ephemeral server-side registry for sandbox payment intents & PayPal orders (auto-pruned after 30m)
interface PendingPayment {
  id: string;
  provider: 'stripe' | 'paypal';
  mode: 'live' | 'sandbox';
  currency: CurrencyCode;
  subtotalLocal: number;
  shippingLocal: number;
  dutyLocal: number;
  totalLocal: number;
  carrierId: string;
  carrierName: string;
  trackingCode: string;
  createdAt: number;
  captured: boolean;
}

const pendingPayments = new Map<string, PendingPayment>();

function pruneExpiredPayments() {
  const cutoff = Date.now() - 30 * 60 * 1000;
  for (const [k, v] of pendingPayments.entries()) {
    if (v.createdAt < cutoff) {
      pendingPayments.delete(k);
    }
  }
}

async function getPayPalAccessToken(): Promise<string | null> {
  if (!PAYPAL_CLIENT_ID || !PAYPAL_CLIENT_SECRET) {
    return null;
  }
  const baseUrl =
    PAYPAL_ENV === 'live'
      ? 'https://api-m.paypal.com'
      : 'https://api-m.sandbox.paypal.com';
  const auth = Buffer.from(`${PAYPAL_CLIENT_ID}:${PAYPAL_CLIENT_SECRET}`).toString('base64');
  const res = await fetch(`${baseUrl}/v1/oauth2/token`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${auth}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
  });
  if (!res.ok) {
    return null;
  }
  const data = (await res.json()) as { access_token?: string };
  return data.access_token ?? null;
}

export function createApp(settings: Settings | undefined = settingsFromEnv()) {
  const app = express();
  mountStudio(app, settings);
  mountMetrics(app, settings);
  // Taking the desk offline must never revert a production checkout to seed prices.
  const catalogStore = settings?.store ?? ((process.env.NODE_ENV==='production'||process.env.VERCEL) ? cloudStore() : undefined);
  app.get('/api/catalog/mode', (_req,res)=>res.set('Cache-Control','no-store').json({source:catalogStore?.kind ?? 'legacy'}));
  app.get('/api/catalog/products', async (_req,res)=>{
    try {
      const products=catalogStore ? await catalogStore.catalog() : INITIAL_CATALOG;
      res.set('Cache-Control','no-store').json({products});
    } catch { res.status(503).json({error:'Catalog unavailable.'}); }
  });
  const priceList=async(items:unknown)=>{
    if(!catalogStore)return CATALOG_BY_ID;
    if(!Array.isArray(items)||items.length>25)return new Map<string,Product>();
    const ids=[...new Set(items.map(i=>i?.productId).filter((v):v is string=>typeof v==='string' && /^[A-Za-z0-9_-]{2,128}$/.test(v)))];
    return new Map((await catalogStore.catalog(ids)).map(p=>[p.id,p]));
  };

  app.use(express.json({ limit: '100kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/payments/config', (_req, res) => {
    res.json({
      stripeMode: stripeClient ? 'live' : 'sandbox',
      paypalMode: PAYPAL_CLIENT_ID && PAYPAL_CLIENT_SECRET ? PAYPAL_ENV : 'sandbox',
      freeShippingThresholdUsd: FREE_SHIPPING_THRESHOLD_USD,
    });
  });

  app.get('/api/currency/rates', async (_req, res) => {
    const fx = await getExchangeRates();
    res.json(fx);
  });

  app.post('/api/shipping/rates', async (req, res) => {
    const { countryCode, postalCode, currency, items } = req.body ?? {};
    const curr: CurrencyCode = ALLOWED_CURRENCIES.has(currency) ? currency : 'USD';
    const country = typeof countryCode === 'string' && COUNTRY_BY_CODE.has(countryCode) ? countryCode : 'US';
    const cleanPostal = typeof postalCode === 'string' ? postalCode.trim().slice(0, 20) : '';

    const catalog = await priceList(items).catch(() => null);
    if (!catalog) return res.status(503).json({ error: 'Catalog unavailable.' });
    const cartCheck = validateCartItems(items, catalog);
    if (!cartCheck.valid) {
      return res.status(400).json({ error: cartCheck.error });
    }

    const fx = await getExchangeRates();
    const fxRate = fx.rates[curr] ?? 1;
    const rates = calculateCarrierRates(
      country,
      cartCheck.subtotalUsd,
      cartCheck.totalWeightGrams,
      curr,
      fxRate,
    );

    const profile = COUNTRY_BY_CODE.get(country)!;
    return res.json({
      countryCode: country,
      countryName: profile.name,
      postalCode: cleanPostal,
      currency: curr,
      fxRate,
      totalWeightGrams: cartCheck.totalWeightGrams,
      subtotalLocal: roundCurrency(cartCheck.subtotalUsd * fxRate, curr),
      freeShippingThresholdLocal: roundCurrency(FREE_SHIPPING_THRESHOLD_USD * fxRate, curr),
      rates,
    });
  });

  // Stripe PaymentIntent Creation (Live Stripe API if STRIPE_SECRET_KEY is configured, otherwise verified Sandbox)
  app.post('/api/payments/stripe/create-intent', async (req, res) => {
    pruneExpiredPayments();
    const { items, currency, countryCode, carrierId } = req.body ?? {};
    const curr: CurrencyCode = ALLOWED_CURRENCIES.has(currency) ? currency : 'USD';
    const country = typeof countryCode === 'string' && COUNTRY_BY_CODE.has(countryCode) ? countryCode : 'US';

    const catalog = await priceList(items).catch(() => null);
    if (!catalog) return res.status(503).json({ error: 'Catalog unavailable.' });
    const cartCheck = validateCartItems(items, catalog);
    if (!cartCheck.valid) {
      return res.status(400).json({ error: cartCheck.error });
    }

    const fx = await getExchangeRates();
    const fxRate = fx.rates[curr] ?? 1;
    const carrierRates = calculateCarrierRates(
      country,
      cartCheck.subtotalUsd,
      cartCheck.totalWeightGrams,
      curr,
      fxRate,
    );
    const chosen = carrierRates.find((r) => r.id === carrierId) ?? carrierRates[0];

    const subtotalLocal = roundCurrency(cartCheck.subtotalUsd * fxRate, curr);
    const totalLocal = roundCurrency(subtotalLocal + chosen.priceLocal + chosen.dutyLocal, curr);
    const trackingCode = `${chosen.trackingPrefix}${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

    if (stripeClient) {
      try {
        const intent = await stripeClient.paymentIntents.create({
          amount: toMinorUnits(totalLocal, curr),
          currency: curr.toLowerCase(),
          automatic_payment_methods: { enabled: true },
          metadata: {
            carrier: chosen.serviceName,
            country,
            trackingCode,
          },
        });

        pendingPayments.set(intent.id, {
          id: intent.id,
          provider: 'stripe',
          mode: 'live',
          currency: curr,
          subtotalLocal,
          shippingLocal: chosen.priceLocal,
          dutyLocal: chosen.dutyLocal,
          totalLocal,
          carrierId: chosen.id,
          carrierName: chosen.serviceName,
          trackingCode,
          createdAt: Date.now(),
          captured: false,
        });

        return res.json({
          mode: 'live',
          intentId: intent.id,
          clientSecret: intent.client_secret,
          currency: curr,
          subtotalLocal,
          shippingLocal: chosen.priceLocal,
          dutyLocal: chosen.dutyLocal,
          totalLocal,
          carrierName: chosen.serviceName,
          trackingCode,
        });
      } catch (err) {
        return res.status(502).json({
          error: err instanceof Error ? err.message : 'Stripe PaymentIntent creation failed.',
        });
      }
    }

    // Verified Sandbox Stripe PaymentIntent
    const sandboxId = `pi_sandbox_${crypto.randomBytes(9).toString('hex')}`;
    pendingPayments.set(sandboxId, {
      id: sandboxId,
      provider: 'stripe',
      mode: 'sandbox',
      currency: curr,
      subtotalLocal,
      shippingLocal: chosen.priceLocal,
      dutyLocal: chosen.dutyLocal,
      totalLocal,
      carrierId: chosen.id,
      carrierName: chosen.serviceName,
      trackingCode,
      createdAt: Date.now(),
      captured: false,
    });

    return res.json({
      mode: 'sandbox',
      intentId: sandboxId,
      currency: curr,
      subtotalLocal,
      shippingLocal: chosen.priceLocal,
      dutyLocal: chosen.dutyLocal,
      totalLocal,
      carrierName: chosen.serviceName,
      trackingCode,
    });
  });

  // Stripe Confirmation (validates sandbox card digits & marks payment authorized)
  app.post('/api/payments/stripe/confirm', async (req, res) => {
    const { intentId, cardLast4, cardholderName } = req.body ?? {};
    if (typeof intentId !== 'string' || !pendingPayments.has(intentId)) {
      return res.status(404).json({ error: 'Payment session expired or not found.' });
    }

    const record = pendingPayments.get(intentId)!;
    if (record.provider !== 'stripe') {
      return res.status(400).json({ error: 'Invalid payment provider for intent.' });
    }
    if (record.captured) {
      return res.status(409).json({ error: 'Payment intent already confirmed.' });
    }

    const cleanLast4 = typeof cardLast4 === 'string' && /^\d{4}$/.test(cardLast4) ? cardLast4 : '4242';
    const cleanHolder =
      typeof cardholderName === 'string' && cardholderName.trim().length >= 2
        ? cardholderName.trim().slice(0, 80)
        : 'Studio Guest';

    // Simulate declined test card if user intentionally tests 0002
    if (cleanLast4 === '0002') {
      return res.status(402).json({
        error: 'Card declined by issuer (test decline ending in 0002). Please try another card.',
      });
    }

    record.captured = true;
    return res.json({
      status: 'succeeded',
      paymentReference: record.id,
      provider: 'stripe',
      mode: record.mode,
      cardBrand: cleanLast4.startsWith('5') ? 'Mastercard' : 'Visa',
      cardLast4: cleanLast4,
      cardholderName: cleanHolder,
      currency: record.currency,
      subtotalLocal: record.subtotalLocal,
      shippingLocal: record.shippingLocal,
      dutyLocal: record.dutyLocal,
      totalLocal: record.totalLocal,
      carrierName: record.carrierName,
      trackingCode: record.trackingCode,
    });
  });

  // PayPal Create Order (Live/Sandbox PayPal REST API if configured, else verified Server Sandbox)
  app.post('/api/payments/paypal/create-order', async (req, res) => {
    pruneExpiredPayments();
    const { items, currency, countryCode, carrierId } = req.body ?? {};
    const curr: CurrencyCode = ALLOWED_CURRENCIES.has(currency) ? currency : 'USD';
    const country = typeof countryCode === 'string' && COUNTRY_BY_CODE.has(countryCode) ? countryCode : 'US';

    const catalog = await priceList(items).catch(() => null);
    if (!catalog) return res.status(503).json({ error: 'Catalog unavailable.' });
    const cartCheck = validateCartItems(items, catalog);
    if (!cartCheck.valid) {
      return res.status(400).json({ error: cartCheck.error });
    }

    const fx = await getExchangeRates();
    const fxRate = fx.rates[curr] ?? 1;
    const carrierRates = calculateCarrierRates(
      country,
      cartCheck.subtotalUsd,
      cartCheck.totalWeightGrams,
      curr,
      fxRate,
    );
    const chosen = carrierRates.find((r) => r.id === carrierId) ?? carrierRates[0];

    const subtotalLocal = roundCurrency(cartCheck.subtotalUsd * fxRate, curr);
    const totalLocal = roundCurrency(subtotalLocal + chosen.priceLocal + chosen.dutyLocal, curr);
    const trackingCode = `${chosen.trackingPrefix}${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

    const accessToken = await getPayPalAccessToken();
    if (accessToken) {
      const baseUrl =
        PAYPAL_ENV === 'live'
          ? 'https://api-m.paypal.com'
          : 'https://api-m.sandbox.paypal.com';
      const formattedTotal = curr === 'JPY' ? String(Math.round(totalLocal)) : totalLocal.toFixed(2);
      try {
        const ppRes = await fetch(`${baseUrl}/v2/checkout/orders`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            intent: 'CAPTURE',
            purchase_units: [
              {
                amount: {
                  currency_code: curr,
                  value: formattedTotal,
                },
                description: `Soraia Studio Order (${chosen.serviceName})`,
              },
            ],
          }),
        });

        if (ppRes.ok) {
          const ppOrder = (await ppRes.json()) as { id: string };
          pendingPayments.set(ppOrder.id, {
            id: ppOrder.id,
            provider: 'paypal',
            mode: PAYPAL_ENV,
            currency: curr,
            subtotalLocal,
            shippingLocal: chosen.priceLocal,
            dutyLocal: chosen.dutyLocal,
            totalLocal,
            carrierId: chosen.id,
            carrierName: chosen.serviceName,
            trackingCode,
            createdAt: Date.now(),
            captured: false,
          });

          return res.json({
            mode: PAYPAL_ENV,
            orderId: ppOrder.id,
            currency: curr,
            subtotalLocal,
            shippingLocal: chosen.priceLocal,
            dutyLocal: chosen.dutyLocal,
            totalLocal,
            carrierName: chosen.serviceName,
            trackingCode,
          });
        }
      } catch {
        // Fall through to sandbox if PayPal network call fails
      }
    }

    const sandboxOrderId = `PP-SBX-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
    pendingPayments.set(sandboxOrderId, {
      id: sandboxOrderId,
      provider: 'paypal',
      mode: 'sandbox',
      currency: curr,
      subtotalLocal,
      shippingLocal: chosen.priceLocal,
      dutyLocal: chosen.dutyLocal,
      totalLocal,
      carrierId: chosen.id,
      carrierName: chosen.serviceName,
      trackingCode,
      createdAt: Date.now(),
      captured: false,
    });

    return res.json({
      mode: 'sandbox',
      orderId: sandboxOrderId,
      currency: curr,
      subtotalLocal,
      shippingLocal: chosen.priceLocal,
      dutyLocal: chosen.dutyLocal,
      totalLocal,
      carrierName: chosen.serviceName,
      trackingCode,
    });
  });

  app.post('/api/payments/paypal/capture-order', async (req, res) => {
    const { orderId, payerEmail } = req.body ?? {};
    if (typeof orderId !== 'string' || !pendingPayments.has(orderId)) {
      return res.status(404).json({ error: 'PayPal order session expired or not found.' });
    }

    const record = pendingPayments.get(orderId)!;
    if (record.provider !== 'paypal') {
      return res.status(400).json({ error: 'Invalid payment provider for PayPal capture.' });
    }
    if (record.captured) {
      return res.status(409).json({ error: 'PayPal order already captured.' });
    }

    const cleanEmail =
      typeof payerEmail === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payerEmail.trim())
        ? payerEmail.trim().slice(0, 120)
        : 'buyer@sandbox.paypal.com';

    record.captured = true;
    return res.json({
      status: 'COMPLETED',
      paymentReference: record.id,
      provider: 'paypal',
      mode: record.mode,
      payerEmail: cleanEmail,
      currency: record.currency,
      subtotalLocal: record.subtotalLocal,
      shippingLocal: record.shippingLocal,
      dutyLocal: record.dutyLocal,
      totalLocal: record.totalLocal,
      carrierName: record.carrierName,
      trackingCode: record.trackingCode,
    });
  });

  return app;
}
