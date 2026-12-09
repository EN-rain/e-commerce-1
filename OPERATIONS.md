# Soraia production runtime

**No deployment is performed by these instructions.** The catalog UI and its staff desk are separate from payment/fulfillment readiness.

## Build and run

Use Node **24.12 or newer within 24.x** (Firebase web SDK dependency requirement). From the project root run `npm ci`, `npm run lint`, `npm run build`, then `npm start`. The build emits the Vite frontend in `dist/` and a bundled Node ESM entry point in `build/server.mjs`; keep both, package.json and production dependencies. Never put the server bundle in the public static folder. `npm start` sets production mode itself. Vite, tsx and esbuild are not required to serve the built site. Vercel uses `api/index.ts` instead of starting a persistent process. Choose the 24.x Node runtime there too.

On a self-hosted production server, terminate TLS at a maintained reverse proxy that overwrites forwarded headers, restrict the Node port to that proxy, and configure:

- `SORAIA_PUBLIC_ORIGIN`: the exact public HTTPS origin (for example `https://shop.example`); no trailing slash or path. The API is intentionally same-origin. Exact configured studio/deployment origins are accepted for their own hosts. Never allow arbitrary/unrelated origins.
- `SORAIA_TRUSTED_PROXIES`: explicit immediate trusted proxy IPs or CIDRs, for example `127.0.0.1` for a proxy on the same host. The default trusts no proxy; never set this to the public internet. The proxy must set `Host` to the public host, set `X-Forwarded-Proto` from actual downstream TLS, and write the client address it observed to `X-Forwarded-For`. Configure the HTTP-to-HTTPS redirect at the edge. Direct HTTP to the production Node app is rejected, not redirected. On Vercel the function uses the platform-provided protocol and client-IP headers; **do not** set VERCEL yourself elsewhere.
- `PORT` defaults to 3000; `SORAIA_BIND_HOST` defaults to loopback in production. If a container ingress requires `0.0.0.0`, restrict the port at the network layer.
- Keep credentials only in the runtime secret store. All `VITE_*` values are public build-time inputs. Read the checkout, provider, Firebase and privacy docs before enabling any production functionality. No automatic credentials, orders, payments or labels are provisioned by the runtime.

## Controls and boundaries

Helmet protects Express responses; static CDN responses receive equivalent baseline headers via `vercel.json`. HTML allows only required provider script/frame hosts; inline styles support React/Tailwind. The private desk sets a separate stricter policy. Client-side Auth popups need a compatible opener policy. Firebase project-default `*.firebaseapp.com` or same-origin custom handlers work with the default policy. For a dedicated custom Firebase Auth domain, set `VITE_SORAIA_FIREBASE_AUTH_DOMAIN` and review/add that exact origin to `frame-src` and `connect-src` in the CDN CSP using `node --import tsx scripts/platform-config.mjs` before review. Never substitute a broad wildcard. Also allowlist the intended app domains at each provider before enabling checkout. CSP does not replace App Check, Auth, CSRF controls, or webhook signatures.

Each Express instance applies bounded per-client, per-minute request budgets before parsing bodies: **45 checkout/payment/shipping, 600 callbacks, 240 catalog, 90 metrics and 150 other API calls**. Return is HTTP 429 with Retry-After. Webhooks have a separate bucket so ordinary shopper traffic doesn't consume callback capacity. IPv6 buckets cover a /64. In-memory counters **do not span workers, cold starts or regions**. Configure a global edge/WAF limit and monitoring before launch, including separate callback, admin, and checkout rules; retain endpoint-specific durable auth/settlement protections. Budget selection and proxy chain should be load tested for the provider traffic you expect. All API calls require role/identity checks appropriate to the route independently of Origin. Never treat per-IP limits or browser CORS as authorization.

Production API logs contain a generated request ID, fixed route group, method, status and duration; no raw paths, query strings, bodies, emails, cookies, registration details, IPs or payment tokens. The API error handler returns generic messages and request IDs. Configure collection, access controls and a retention period appropriate for hosting logs (including the edge's own, which this middleware cannot redact). Review public-facing error messages and snapshots for sensitive content whenever adding endpoints.

## Offline verification

Run `npm run test:platform` and `node tests/production-runtime.mjs` after building. The latter starts the actual production launcher on a temporary loopback port without inheriting provider credentials. It verifies HTTP is rejected, a trusted TLS proxy succeeds, the compiled shop loads, health returns JSON and unknown API URLs never fall through to HTML or disclose queries. A local smoke cannot verify external TLS certificates, custom domains, edge policies or third-party SDK origin settings; verify those in your actual staging infrastructure before enabling live sales.

[Express proxy guidance](https://expressjs.com/en/guide/behind-proxies/) · [Vercel proxy headers](https://vercel.com/docs/headers/request-headers) · [Helmet](https://helmetjs.github.io/)
