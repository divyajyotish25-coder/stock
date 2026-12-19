# Security Specification — NiftyPulse Desk Firestore Rules

## 1. Data Invariants
1. **Strict Owner Isolation**: Every document under `/users/{userId}`, `/users/{userId}/trades/{tradeId}`, and `/users/{userId}/modelProfiles/{profileId}` can only be read or written by the verified owner (`request.auth.uid == userId` and `request.auth.token.email_verified == true`).
2. **Parent Existence (Master Gate)**: A trade or model profile under `/users/{userId}` can only be created or accessed if `/users/{userId}` exists and `get(...).data.ownerId == request.auth.uid`.
3. **Immutable Audit Trail**: `TradeRecord` documents have terminal `status == 'closed'`, cannot be updated after creation, and require `createdAt == request.time`.
4. **Immutable Ownership & Timestamps**: `ownerId` and `createdAt` can never change on update; `updatedAt` must equal `request.time`.
5. **Bounded Payloads & Keys**: Exact `hasAll` + `hasOnly` key allowlists prevent shadow fields; every string has explicit `.size()` bounds; `signals` array is bounded (`size() >= 1 && size() <= 8`, first element validated as string); `weights` map is strictly bounded to the 8 strategy keys with numeric range `[0, 2.5]`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated Read/Write**: `auth == null` attempting to read `/users/u1/trades/t1` -> DENIED.
2. **Unverified Email Spoof**: `auth.uid == 'u1'` with `email_verified: false` writing `/users/u1` -> DENIED.
3. **Cross-User Access (PII / Portfolio Theft)**: `auth.uid == 'u2'` reading `/users/u1` or `/users/u1/trades/t1` -> DENIED.
4. **OwnerId Spoofing on Create**: `auth.uid == 'u1'` creating `/users/u1/trades/t1` with `ownerId: 'u2'` -> DENIED.
5. **Shadow Field Injection**: Creating `/users/u1` with extra ghost field `isAdmin: true` -> DENIED.
6. **ID Poisoning**: Creating `/users/u1/trades/bad$id!with*invalid` or >128 chars -> DENIED.
7. **Terminal State Tampering**: Attempting `update` on a closed `TradeRecord` to inflate `netPnl` -> DENIED.
8. **Client-Forged Timestamp**: Creating `/users/u1/trades/t1` with backdated `createdAt` != `request.time` -> DENIED.
9. **Immutable Field Mutation**: Updating `/users/u1` to modify `ownerId` or `createdAt` -> DENIED.
10. **Array Exhaustion (DoW)**: Creating a `TradeRecord` with 50 strings in `signals` (> 8 max) -> DENIED.
11. **Value Poisoning on Update**: Updating `/users/u1` with `tradingMode: 'invalid_mode'` or `cashBalance: 'not_a_number'` -> DENIED.
12. **Orphaned Subcollection Write**: Creating `/users/u1/trades/t1` when parent `/users/u1` does not exist -> DENIED.
