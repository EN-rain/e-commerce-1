import 'dotenv/config';
import express from 'express';
import {mountPlatform,platformErrors} from './server/platform.ts';
import {mountMetrics} from '../studio/analytics.ts';
import {cloudStore} from '../studio/store.ts';
import {mountStudio,settingsFromEnv,type Settings} from '../studio/routes.ts';
import {BASELINE_FX_RATES,INITIAL_CATALOG,SUPPORTED_CURRENCIES,type CurrencyCode} from './data/catalog.ts';
import {mountPromoRoutes,mountPromoWebhook} from './checkout/promoRoutes.ts';
import {mountCheckout,mountWebhooks} from './checkout/routes.ts';
import {mountFulfillment} from './fulfillment/routes.ts';
import {mountStockRoutes} from '../studio/stockRoutes.ts';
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

export function createApp(settings: Settings | undefined = settingsFromEnv()) {
  const app = express();
  mountPlatform(app);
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
  mountPromoWebhook(app);
  mountWebhooks(app);
  app.use(express.json({limit:'100kb'}));
  mountCheckout(app);
  mountPromoRoutes(app,{catalog:catalogStore?.kind==='local'?()=>catalogStore.catalog():undefined});
  mountStockRoutes(app);
  mountFulfillment(app);
  app.get('/api/health', (_req,res)=>res.json({ok:true}));
  app.get('/api/currency/rates', async(_req,res)=>res.json(await getExchangeRates()));
  app.use(platformErrors);
  return app;
}
