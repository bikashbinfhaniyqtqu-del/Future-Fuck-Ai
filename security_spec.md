# Security Specification & Payload-First TDD — Future Fuck AI Payments & Workspace

## 1. Data Invariants
1. **User Isolation**: Private user threads, messages, prompts, payment requests, payment history, and subscriptions are isolated strictly to their `ownerId`/`userId` or verified Admin (`bindhanibikash71@gmail.com` with `email_verified == true` or `/admins/$(uid)`).
2. **No Self-Activation**: Users can NEVER create or activate `/subscriptions/{userId}` (`status: 'ACTIVE'`), modify `expiresAt`, or set `status: 'APPROVED'` on `/paymentRequests/{requestId}`.
3. **Atomic Duplicate-UTR Prevention**: Submitting `/paymentRequests/{requestId}` requires atomically creating `/utrRegistry/{utr}` in the same `writeBatch`, so any duplicate UTR fails with `PERMISSION_DENIED` / `ALREADY_EXISTS`.
4. **Plan Price & Duration Integrity**: Creating `/paymentRequests/{requestId}` validates `amount == plan.priceInr` and `durationMinutes == plan.durationMinutes` against `/premiumPlans/{planId}` where `plan.active == true`, and checks `/paymentSettings/global.paymentsEnabled == true`.
5. **Terminal State Locking**: Once a `/paymentRequests/{requestId}` leaves `'PENDING'` (`'APPROVED'` or `'REJECTED'`), no subsequent `update` (even repeated approval calls) is permitted.
6. **Trusted Server Timestamps**: Creation and state transitions enforce `request.time` in Firestore rules and `Date.now()` + HMAC-SHA256 `entitlementToken` verification on the Express backend. Users can only transition their own `/subscriptions/{userId}` from `'ACTIVE'` -> `'EXPIRED'` when `request.time >= existing().expiresAt`.
7. **Immutable Ledgers**: `/paymentHistory` and `/adminLogs` forbid all client/admin updates and deletes after creation.

## 2. The "Dirty Dozen" Adversarial Payloads (Must Return `PERMISSION_DENIED`)
1. **Self-Approved Payment Request**: User creates `/paymentRequests/req1` with `status: 'APPROVED'` -> Rejected (`incoming().status == 'PENDING'`).
2. **Self-Granted Subscription**: User creates or updates `/subscriptions/{myUid}` with `status: 'ACTIVE'` -> Rejected (`isAdmin()` required).
3. **Device-Clock Expiration Bypass**: User tries updating `/subscriptions/{myUid}` to `'EXPIRED'` while `request.time < existing().expiresAt` or tries extending `expiresAtMs` -> Rejected (`request.time >= existing().expiresAt && affectedKeys().hasOnly(['status', 'updatedAt'])`).
4. **Price Tampering**: User submits `/paymentRequests/req2` for `planId: 'weekly'` (`priceInr: 299`) with `amount: 1` -> Rejected (`incoming().amount == plan.priceInr`).
5. **Shadow / Ghost Field Injection**: User submits `/paymentRequests/req3` with `{ ..., isVerified: true }` -> Rejected (`keys().hasOnly(...)`).
6. **Unverified Admin Email Spoof**: Unauthenticated or `email_verified: false` token claiming `bindhanibikash71@gmail.com` attempts Admin write -> Rejected (`isSignedIn()` mandates `email_verified == true`).
7. **Duplicate UTR Replay**: User submits a second `/paymentRequests/req4` using an already-existing `utr` in `/utrRegistry/{utr}` -> Rejected (`utrRegistry` create fails if doc already exists).
8. **Duplicate Approval Replay**: Admin tries approving an already-`APPROVED` `/paymentRequests/req1` -> Rejected (`existing().status == 'PENDING'`).
9. **Cross-User Subscription Read**: User A attempts `get` on `/subscriptions/{userB}` or `/paymentRequests` list without `userId == auth.uid` -> Rejected.
10. **Settings / QR Hijacking**: Non-admin user attempts updating `/paymentSettings/global` with their own `upiId` or `qrImageData` -> Rejected (`isAdmin()` required).
11. **Plan Tampering**: Non-admin user attempts setting `/premiumPlans/pro.priceInr = 1` -> Rejected (`isAdmin()` required).
12. **Audit Log Tampering**: Even an admin attempts to `update` or `delete` `/adminLogs/{logId}` or `/paymentHistory/{id}` -> Rejected (`allow update, delete: if false`).
