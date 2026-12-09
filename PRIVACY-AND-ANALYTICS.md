# Public notices and optional store metrics

The shop footer links to `/privacy-policy`, `/cookie-policy`, and Cookie settings. Policy pages open directly without initializing store authentication, payment, or stock listeners.

## Before publishing

Have the operator confirm the actual controller identity, contact channel, retention schedule, hosting and payment vendors, data locations/transfers, applicable privacy law, rights handling and legal bases for each use. The public notice is marked as a preview until these **public build-time** fields are supplied: `VITE_PRIVACY_OPERATOR`, `VITE_PRIVACY_EMAIL`, `VITE_PRIVACY_RETENTION_NOTICE`. The last field is plain text, not HTML. Do not put secrets or an unapproved personal address here. Supplying the fields does not by itself establish legal compliance. Update the policy if features, data flows or practices change. The policy describes web font requests, Google/Firebase sign-in and Firestore, orders and shipping data, payment providers, and the staff session.

Background references: [NPC: right to be informed](https://privacy.gov.ph/the-right-to-be-informed/); [ICO: managing consent](https://ico.org.uk/for-organisations/direct-marketing-and-privacy-and-electronic-communications/guidance-on-the-use-of-storage-and-access-technologies/how-do-we-manage-consent-in-practice/); [Firebase Authentication persistence](https://firebase.google.com/docs/auth/web/auth-state-persistence). Jurisdiction is not inferred from these references.

## Opt in to first-party aggregate analytics

Set **both** `VITE_SORAIA_ANALYTICS=1` at frontend build/dev startup and `SORAIA_ANALYTICS=1` in the server environment. A configured catalog desk (`STUDIO_ORIGIN` in production or the existing `npm run dev:studio` for local development) is required. If disabled, ignore events; the site never starts a vendor analytics SDK. Production uses the same named Firestore database and server credentials as the desk, and stores at most 30 documents in the server-only `studioMetrics` collection. Keep client Firestore rules default-deny for this collection. The local desk uses a separate SQLite database in its existing private per-user directory. No Firebase Analytics/GA property is needed.

Only after the visitor chooses Allow, on the root storefront with no query string/fragment, the app sends one of three fixed labels to `/api/metrics/event` (first party; cookies omitted; no referrer). The local consent choice expires after 180 days; users may reject, withdraw, or clear it. An active GPC/DNT signal blocks collection. Counts are based on actions, not unique users: an item-added count is a successful add action, not a sum of item quantities or paid orders. Metrics are independent of checkout and fail silently from the shopper's perspective. An owner with rotated credentials can see the latest 30 UTC dates at **Admin → Settings → Analytics**. Old slots are overwritten on reuse; inactivity does not schedule a physical purge. No deletion of existing data or provider configuration is performed by this change.

The ingestion route accepts only same-origin browser opt-in JSON, a small allowlisted schema, and limits writes via a per-instance 600 requests/minute budget. It is not fraud-proof: public traffic can be imitated, distributed replicas do not share that budget, and infrastructure logs are separate. Use an edge quota/billing alerts before broad rollout. In particular, never use this dashboard for billing, stock, attribution, or financial settlement.

## Local verification

`node --import tsx --test tests/analytics.test.ts` runs offline unit/HTTP tests. `python tests/privacy-browser.py` exercises both pages, settings and consent in headless Chromium (requires installed Playwright); it starts an isolated local Vite process with public analytics enabled, intercepts analytics POSTs and blocks all off-origin requests. No live Firebase service or account is used.
