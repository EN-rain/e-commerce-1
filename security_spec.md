# Firestore boundaries and environment setup

Local source changes only: these rules are not deployed, no staff grant was made, and no production project or App Check site was registered.

## Data access

- Products are public catalog records: never put supplier costs, contact details or private notes in them. Store private metadata in separate server-only collections.
- A buyer may read **only their own orders** (query by authenticated UID). Merely knowing an order number does not confer access. Checkout creates orders through verified server logic, never a browser write.
- Verified stock/fulfillment staff can read orders to fulfill them and can read stock logs. The dashboard and trusted API agree on the authorization source: a protected document at `admins/{Firebase UID}` on the configured database. Access is not inferred from an email address or a catalog-desk grant.
- Browsers cannot write products, orders, inventory audits, roles, payments or settlement state. The server authenticates staff, checks current role in the inventory transaction and records the stock change and audit together. Catalog-desk email grants remain scoped to the catalog desk.
- Legacy size-only counts are **unallocated**, not multiplied across colorways. In staff Inventory, count the physical products, distribute counts over the color/size grid, then confirm. Totals must exactly match, concurrent allocations conflict, and only then are those variants available to order. Old docs with inconsistent mappings require operator review. No database migration runs automatically.

## Configure a separate target (operator step)

1. Choose a dedicated Firebase production project and Firestore database. Explicitly provision each real garment and reconcile physical quantities. New hosted catalogs do not auto-seed the sample products. Enable the chosen Auth provider(s) and authorize only intended domains. Test in a distinct staging target first. Use least-privilege deployment IAM / workload credentials; never ship a service account key in the client or repository.
2. Use these **public, build-time** Vite variables: `VITE_SORAIA_FIREBASE_PROJECT_ID`, `VITE_SORAIA_FIREBASE_API_KEY`, `VITE_SORAIA_FIREBASE_APP_ID`, `VITE_SORAIA_FIREBASE_AUTH_DOMAIN`, `VITE_SORAIA_FIRESTORE_DATABASE_ID`, and the reCAPTCHA Enterprise **site key** `VITE_SORAIA_APPCHECK_SITE_KEY`. Register the exact web app/domain with Firebase App Check. The web API key/project ID identify the app and are not Admin credentials. Protect against misuse with API restrictions, App Check, IAM and rules.
3. Set matching private runtime settings: `SORAIA_FIREBASE_PROJECT_ID`, `SORAIA_FIRESTORE_DATABASE_ID`, `SORAIA_FIREBASE_WEB_APP_ID` (the Firebase web app ID, not site key). Credentials come from Application Default Credentials. Hosted servers reject emulator targets, and no code silently chooses the old checked-in project.
4. A trusted owner verifies the intended person's UID in Firebase Auth, then provisions a minimal marker **only** for authorized inventory staff (for example, `{provisioned: true}` at `admins/{uid}`). Delete that marker to remove the role. Markers must not contain private details. There is no first-signer/automatic/email-based bootstrap. Staff use a verified email identity.
5. Deploy the new trusted backend, rules for the **correct named database**, and matching storefront as a coordinated release in staging. Review rules against the complete product lifecycle and validate real provider integrations in their sandbox. Enable native Firebase App Check enforcement for supported services after verifying metrics/staging. A web site key in source does **not** enable platform enforcement. Protected custom stock endpoints verify App Check and ID tokens server-side. Don't roll back to rules that let shoppers write stock or orders.
6. Keep payment acceptance disabled until staging, migration, settlement and refund paths are approved. Retire old app deployments, restrict old API keys to intended apps/services, and review legacy staff markers before launch.

## Local development

Start the local emulators with `npx firebase-tools emulators:start --only auth,firestore --project demo-soraia --config firebase.development.json`. In another terminal run the app's development command. With no Vite Firebase variables, the Vite **development** server uses project `demo-soraia` and loopback Auth (9099) and Firestore (8080), never the old demo cloud project. A production build without required settings shows the generic unavailable screen for Firebase-backed views; public legal pages are independent. For a full local stack set `SORAIA_FIREBASE_PROJECT_ID=demo-soraia`, `SORAIA_FIRESTORE_DATABASE_ID=(default)`, `FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099`, `FIRESTORE_EMULATOR_HOST=127.0.0.1:8080`. Only in this explicit local demo environment may `SORAIA_ALLOW_EMULATOR_APPCHECK=1` skip attestation. Never configure a global App Check debug token in hosted frontend code.

- Variant and route tests: `node --import tsx --test tests/inventory-stock.test.ts`.
- Independent local rules fixture (dedicated port 8787; no live permissions): `npx firebase-tools emulators:exec --project demo-soraia --only firestore --config firebase.emulator.json "node tests/inventory-rules.emulator.mjs"`.
- Independent allocation/replay/hold/revocation transaction fixture: use the same emulator command and replace its quoted test command with `node --import tsx --test tests/inventory-transactions.emulator.ts`.
- Offline browser role/UI matrix: `python tests/inventory-access-browser.py`.

[App Check for web](https://firebase.google.com/docs/app-check/web/recaptcha-enterprise-provider) · [Verify custom backend requests](https://firebase.google.com/docs/app-check/custom-resource-backend) · [Test Firestore rules locally](https://firebase.google.com/docs/firestore/security/test-rules-emulator)
