# Customer storefront launch notes

Before turning on payment providers, configure the following approved public facts at **Vite build time and server runtime**. Publish only business information intended for customers. Do not use private home details, credentials, fabricated registration numbers or example legal terms.

- `VITE_PRIVACY_OPERATOR`, `VITE_PRIVACY_EMAIL`, `VITE_PRIVACY_RETENTION_NOTICE`: verified seller name, privacy contact, actual retention policy.
- `VITE_STORE_SUPPORT_EMAIL`, `VITE_STORE_ADDRESS`, `VITE_STORE_PHONE`: monitored public business contact and physical business address.
- `VITE_STORE_SHIPPING_NOTICE`: supported countries, dispatch and transit estimates, pricing method, tracking, taxes/import duties and failed deliveries.
- `VITE_STORE_RETURNS_NOTICE`: who to contact, return authorization/address, eligibility, deadlines and charges, refund method and timeframe, complaint escalation. Do not exclude mandatory statutory remedies.
- `VITE_COMMERCE_POLICIES_REVIEWED=1`: set only after the business operator has approved the current policies for the markets actually served. This is separate from payment/provider/auth/registration readiness.
- Optional `VITE_PUBLIC_SITE_URL`: actual HTTPS origin of a deployed public store, to emit canonical URLs and absolute social image URLs. Never use preview or localhost as the shop canonical.

The public footer exposes contact details, terms, shipping/returns and privacy information. Until configured, the policies explicitly remain drafts. Review local requirements for your business and destinations; [Philippine Internet Transactions Act, especially sections 20 and 23](https://lawphil.net/statutes/repacts/ra2023/ra_11967_2023.html). These pages do not register a business, confirm tax treatment, decide refund windows, or independently establish compliance.

Bags store only selected product/size/color IDs and quantities in this browser; selections expire after 30 days without a save. Rehydration validates the live catalog and color allocation. Prices and personal/payment data are not persisted to the bag. The customer sees updated prices and quantities after reload. Fulfillment/payment endpoints must validate independently.

Each live product links to `/products/<id>`. The built-in six photo garments include static, JS-independent metadata and links without prices or stock promises. Newly added database products have client-rendered shareable links; metadata for social crawlers may remain generic until server prerendering is implemented. Rebuild when changing the seeded photography or descriptions. The build includes garment cutouts plus required dye masks and the approved public icon/social photo; original source photos and prior unused studio/media files remain unmodified and excluded from deployable output.
