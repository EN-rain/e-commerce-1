# Soraia Firestore Security Specification

## 1. Data Invariants

1. **Public Catalog, Strict Stock Integrity**: `/products/{productId}` contains zero PII and is readable by all visitors. Only verified admins can create, delete, or edit product metadata/prices or increase stock. Verified shoppers may only decrement `stockBySize` within `[0, existingStock]` during checkout.
2. **Strict PII & Order Isolation**: `/orders/{orderId}` contains customer shipping address and email PII. Reads (`get` and `list`) are strictly restricted to the owning user (`resource.data.userId == request.auth.uid`) or a verified studio admin.
3. **Immutable Order History & Terminal State Locking**: Orders cannot be deleted. Once an order reaches terminal status `delivered`, non-admin writes are always forbidden and admins may only update fulfillment fields (`status`, `trackingCode`, `updatedAt`) with server timestamps.
4. **Immutable Audit Logs**: `/inventoryLogs/{logId}` is append-only; only studio admins may read audit logs, and non-admins can only append `order_purchase` entries signed with their own `actorUid`.
5. **Verified Admin Boundary**: Admin checks require either an `/admins/{uid}` record or `request.auth.token.email == 'charmingpinkelf@gmail.com' && request.auth.token.email_verified == true`.

## 2. The "Dirty Dozen" Adversarial Payloads (All Must Fail with PERMISSION_DENIED)

1. **Identity Spoofing on Order Create**: Authenticated user `uidA` creates `/orders/ord1` with `userId: "uidB"`.
2. **Shadow Field Injection on Order Create**: User `uidA` creates `/orders/ord1` with extra ghost field `isRefunded: true`.
3. **PII Blanket Read Attack**: Authenticated user `uidB` calls `get` or `list` on `/orders/ord1` owned by `uidA`.
4. **Stock Inflation Attack**: Non-admin user attempts to update `/products/merino-ribbed-crew` raising `stockBySize.M` from `7` to `999`.
5. **Price Tampering Attack**: Non-admin user attempts to update `/products/merino-ribbed-crew` changing `priceUsd` from `185` to `1`.
6. **Negative Stock Underflow Attack**: Non-admin user attempts to update `/products/merino-ribbed-crew` setting `stockBySize.XS` to `-5`.
7. **Status Shortcutting on Order Create**: User creates `/orders/ord2` with initial `status: "delivered"` instead of `"confirmed"`.
8. **Client Timestamp Forgery**: User creates `/orders/ord3` with backdated client `createdAt` instead of `request.time`.
9. **Admin Self-Escalation**: Non-admin user attempts to write `/admins/{theirUid}`.
10. **Email Spoofing Without Verification**: Token has `email: "charmingpinkelf@gmail.com"` with `email_verified: false`.
11. **Resource Poisoning via Oversized ID**: Caller attempts to write `/orders/<200-char-invalid-id>` containing spaces or symbols.
12. **Audit Log Tampering**: Non-admin attempts to delete or update an existing `/inventoryLogs/{logId}` document or log `reason: "admin_restock"`.
