# MarquePress Studio — Firestore Security Specification (Phase 0)

## 1. Data Invariants

1. **Verified Owner Isolation**: Every document across `/brandProfiles/{userId}`, `/wpConnections/{userId}`, `/vendors/{vendorId}`, and `/productPages/{pageId}` belongs exclusively to a single email-verified Firebase user (`request.auth.uid == ownerUid` and `request.auth.token.email_verified == true`).
2. **Zero Blanket Listing**: `/brandProfiles` and `/wpConnections` forbid `list` queries entirely (direct `get` by `userId == request.auth.uid` only). `/vendors` and `/productPages` enforce `resource.data.ownerUid == request.auth.uid` inside `allow list`.
3. **Referential Integrity**: When creating a `productPages` document with a non-empty `vendorId`, the referenced `/vendors/{vendorId}` document MUST exist and belong to `request.auth.uid`.
4. **Immutable Ownership & Timestamps**: `ownerUid` and `createdAt` are immutable after creation; `createdAt == request.time` on create and `updatedAt == request.time` on create and update.
5. **Terminal State Locking**: Once a `productPages` document transitions to `status == 'archived'`, no further updates are permitted.
6. **Strict Payload Boundaries**: Every string and array is strictly size-bounded and type-checked, and `keys().hasOnly(...)` / `affectedKeys().hasOnly(...)` blocks all shadow fields.

## 2. The "Dirty Dozen" Adversarial Payloads

| # | Target Collection | Attack Vector | Expected Result |
|---|-------------------|---------------|-----------------|
| 1 | `brandProfiles/{otherUid}` | Cross-tenant read/write (`ownerUid` mismatch) | `PERMISSION_DENIED` |
| 2 | `wpConnections/{uid}` | Unverified email token (`email_verified: false`) | `PERMISSION_DENIED` |
| 3 | `wpConnections` | Blanket `list` query to scrape WordPress credentials | `PERMISSION_DENIED` |
| 4 | `brandProfiles/{uid}` | Shadow update injecting ghost field `isAdmin: true` | `PERMISSION_DENIED` |
| 5 | `brandProfiles/{uid}` | Invalid hex color (`primaryColor: "blue"`) | `PERMISSION_DENIED` |
| 6 | `vendors/{poisonId}` | Path ID poisoning (`1.5KB` or invalid chars in doc ID) | `PERMISSION_DENIED` |
| 7 | `vendors/{id}` | Array overflow (`defaultStripTerms` with 26 items) | `PERMISSION_DENIED` |
| 8 | `productPages/{id}` | Orphan reference (`vendorId: "nonexistent_vendor"`) | `PERMISSION_DENIED` |
| 9 | `productPages/{id}` | Cross-owner vendor reference (`vendorId` owned by User B) | `PERMISSION_DENIED` |
| 10 | `productPages/{id}` | Client-forged `createdAt` timestamp (not `request.time`) | `PERMISSION_DENIED` |
| 11 | `productPages/{id}` | Mutating `ownerUid` or `createdAt` during update | `PERMISSION_DENIED` |
| 12 | `productPages/{id}` | Updating an already `archived` page (terminal state bypass) | `PERMISSION_DENIED` |
