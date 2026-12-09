# Rehearse a free cart without charging a card

Use **SORAIA-TEST-100** in the checkout's optional promo field. This is a **loopback-only Stripe sandbox fixture**, not a customer coupon or a way to test a real bank card. It discounts every merchandise line in the local catalog by 100%, bypasses shipping/tax because no order exists, and sends a separate USD 1.00 manual authorization to Stripe's **test** Hosted Checkout. After a completed test authorization the server cancels it without capture. No refund is needed. It neither reserves stock nor creates a customer order, receipt, or fulfillment task.

## Local setup

1. Use the project's supported Node 24 runtime. Select a Stripe **sandbox/test** account in the Stripe CLI. Open a separate terminal and forward only the two test events (never use `--live`):
   ```powershell
   stripe listen --events checkout.session.completed,checkout.session.expired --forward-to http://127.0.0.1:3000/api/webhooks/stripe-card-test
   ```
2. In the app terminal set `$env:NODE_ENV='development'`, `$env:PORT='3000'`, `$env:SORAIA_PAYMENT_MODE='test'`, `$env:SORAIA_CHECKOUT_ORIGIN='http://127.0.0.1:3000'`, and `$env:SORAIA_TEST_PROMO_ENABLED='1'`. Supply `SORAIA_TEST_PROMO_STRIPE_KEY` (the same sandbox's **secret test key**; starts with sk_test_) and `SORAIA_TEST_PROMO_WEBHOOK_SECRET` (that listener's signing secret) through your local secret manager or protected environment. Do not paste credentials in chat, commit them, or use VITE_ variables. These dedicated variables do not open Soraia's ordinary customer checkout. Keep regular payments off.
3. Run `npm run dev:studio` and open **http://127.0.0.1:3000** on the same computer. This uses the same local catalog for storefront and discount validation, including privately added local garments. The ordinary dev launcher uses Soraia's bundled catalog for local rehearsals. No cloud admin credentials or real store stock are needed.
4. Add one or more garments to the bag. Choose **Proceed to checkout**, enter **SORAIA-TEST-100**, then **Apply code**. Check the zero merchandise total. Click **Test $1 authorization with Stripe**. Enter Stripe's standard **test card** `4242 4242 4242 4242`, a future expiry, and any valid-length test CVC on the hosted test page. **Never enter a real card.** The hosted page shows the separate simulated authorization, not a merchandise bill.
5. On return, look for **Test complete: $1 authorization released**. Confirm the PaymentIntent is **canceled**, not captured, in your sandbox Dashboard. Merely visiting the return URL does not mark the test successful. The original shopping bag remains intact. A closed/declined or incomplete session is not a successful card test.

The signed webhook releases the completed authorization even if you close the tab; the return path also rechecks Stripe. Keep both the dev server and listener running. If the listener or app was interrupted, restart it with the same sandbox and local account, then run `node --import tsx scripts/reconcile-card-tests.ts` in the configured app terminal to recheck pending records. An unpaid session closes after 45 minutes. Test sessions and authorized/voided state are held in a local SQLite ledger separate from customer records. Limit: 12 new rehearsals per rolling hour. Disable the feature afterwards by clearing `SORAIA_TEST_PROMO_ENABLED` and restarting the server. Production, hosted proxies and live merchant keys cannot enable this code.

## Offline verification

```powershell
node --import tsx --test tests/promo-sandbox.test.ts tests/checkout.test.ts
python tests/checkout-browser.py
```

These tests exercise the server/state machine, SQLite ledger, signature verification and checkout drawer with isolated fixtures. They do not prove your own Stripe sandbox or webhook credentials have been configured. Official references: [Stripe testing](https://docs.stripe.com/testing), [manual capture](https://docs.stripe.com/payments/place-a-hold-on-a-payment-method), [canceling a Checkout Session's PaymentIntent in requires_capture](https://docs.stripe.com/api/payment_intents/cancel), and [local webhooks](https://docs.stripe.com/webhooks/test).
