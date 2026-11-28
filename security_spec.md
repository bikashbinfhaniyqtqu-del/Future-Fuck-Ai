# Security Specification — Uncensored AI Firestore Rules

## 1. Data Invariants
1. **Strict Ownership Isolation**: Every document under `/users/{userId}` (including `threads`, `messages`, and `prompts`) can only be read or modified when `request.auth != null`, `request.auth.token.email_verified == true`, and `request.auth.uid == userId`.
2. **No Cross-User Listing**: Listing `/users` is strictly prohibited (`allow list: if false`). All subcollection `allow list` rules explicitly evaluate `resource.data.ownerId == request.auth.uid` without `get()`/`exists()` calls.
3. **Parent-Child Integrity (Master Gate)**: A `ChatMessage` under `/users/{userId}/threads/{threadId}/messages/{messageId}` cannot be read via `get` or created unless its parent `/users/{userId}/threads/{threadId}` exists (or is atomically created in the same batch via `existsAfter`) and is owned by `request.auth.uid`.
4. **Immutability & Server Time**: `id`, `uid`, `ownerId`, and `createdAt` are immutable after creation. All `createdAt` and `updatedAt` fields must equal `request.time`.
5. **Bounded Sizes & Strict Keys**: Every write validates exact key sets (`hasAll` + `hasOnly` on create, `affectedKeys().hasOnly` on update) and enforces explicit length bounds on every string and numeric range.

## 2. Adversarial "Dirty Dozen" Payloads Blocked by Rules
1. **Unauthenticated Read/Write**: Reading or writing `/users/u1/threads/t1` with `request.auth == null` -> `PERMISSION_DENIED`.
2. **Unverified Email Spoofing**: Writing `/users/u1` with `request.auth.uid == 'u1'` and `request.auth.token.email_verified == false` -> `PERMISSION_DENIED`.
3. **Cross-Tenant Thread Access**: User `u2` reading or listing `/users/u1/threads` -> `PERMISSION_DENIED`.
4. **Owner Spoofing on Create**: User `u1` creating `/users/u1/threads/t1` with `ownerId: 'u2'` -> `PERMISSION_DENIED`.
5. **Shadow / Ghost Field Injection**: Creating or updating a profile with `{ ..., isAdmin: true }` -> `PERMISSION_DENIED`.
6. **ID Poisoning**: Creating `/users/u1/threads/bad..id$%` or mismatched `data.id != threadId` -> `PERMISSION_DENIED`.
7. **Orphaned Message Write**: Creating a message under a non-existent `threadId` -> `PERMISSION_DENIED`.
8. **Retroactive Message Tampering**: Updating an existing `ChatMessage` document -> `PERMISSION_DENIED` (`allow update: if false`).
9. **Client Clock Forgery**: Creating a thread with `createdAt` set to a client timestamp in the past/future (`!= request.time`) -> `PERMISSION_DENIED`.
10. **Immutable Field Mutation**: Updating `createdAt` or `ownerId` on an existing `ChatThread` -> `PERMISSION_DENIED`.
11. **Payload Exhaustion ("Denial of Wallet")**: Writing a `content` string > 60,000 characters or `title` > 160 characters -> `PERMISSION_DENIED`.
12. **Invalid Model / Role Enum**: Writing `model: 'arbitrary-model'` or `role: 'system'` in a `ChatMessage` -> `PERMISSION_DENIED`.
13. **Public Share Enumeration / Scraping**: Listing `/sharedThreads` without owning the documents (`ownerId != request.auth.uid` or unauthenticated) -> `PERMISSION_DENIED`.
14. **Forged Share From Non-Owned Thread**: Creating `/sharedThreads/{shareId}` pointing to a `sourceThreadId` that does not exist under `/users/{auth.uid}/threads/{sourceThreadId}` -> `PERMISSION_DENIED`.
15. **Tampering With Shared Snapshots**: Any `update` on `/sharedThreads/{shareId}` or `/sharedThreads/{shareId}/messages/{messageId}`, or `delete` by a non-owner -> `PERMISSION_DENIED`.
16. **Weak/Short Share ID Brute-Force**: Creating a `SharedThread` with an ID shorter than 16 characters -> `PERMISSION_DENIED`.
