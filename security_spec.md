# Z-Test Firestore Security Specification (Phase 0)

## Data Invariants

1. **Identity & PII Isolation**: Every user profile at `/users/{userId}` contains email PII and is strictly readable and writable only by `request.auth.uid == userId`. Role is hardcoded to `'user'`; users cannot self-assign elevated roles.
2. **Project Ownership**: Every project document at `/projects/{projectId}` has an immutable `ownerId == request.auth.uid`. Non-owners cannot `get`, `list`, `create`, `update`, or `delete`.
3. **Master Gate Relational Sync**: Documents in `/environments`, `/discoveryConfigs`, `/testSuites`, `/testCases`, and `/defects` MUST reference an existing parent document in `/projects/{projectId}` owned by `request.auth.uid`.
4. **Suite Integrity**: Creating a `/testCases/{caseId}` document MUST verify that the referenced `/testSuites/{suiteId}` exists, belongs to the same `ownerId`, and matches `projectId`.
5. **Verified Identity**: All write operations require `request.auth.token.email_verified == true`.
6. **Temporal & Immutable Integrity**: `createdAt == request.time` on create; `updatedAt == request.time` on create and update; `ownerId`, `projectId`, `suiteId` (where immutable), and `createdAt` cannot change during updates.
7. **System-Only Execution Collections**: `/testRuns`, `/testResults`, `/artifacts`, and `/integrations` are strictly read-only to client SDKs (`allow write: if false`). Only future authorized worker/server integrations may write execution outcomes.
8. **Append-Only Audit Trail**: `/auditLogs/{logId}` allows `create` only with `ownerId == request.auth.uid` and `createdAt == request.time`; `update` and `delete` are denied.
9. **Strict Key & Size Bounds**: Every `create` verifies `keys().hasAll(...) && keys().hasOnly(...)`; every `update` uses `affectedKeys().hasOnly(...)` inside the validation wrapper; every string and list enforces `.size()` limits; document IDs match `^[a-zA-Z0-9_-]+$` and `size() <= 128`.
10. **Secure List Queries**: Every `allow list` rule evaluates `resource.data.ownerId == request.auth.uid` (or `false` where listing is unnecessary).

## Dirty Dozen Adversarial Payloads (Must All Yield `PERMISSION_DENIED`)

1. **Identity Spoofing on Project Create**: Authenticated user `alice` creates `/projects/p1` with `ownerId: "bob"`.
2. **Shadow Field Injection**: User creates `/projects/p1` with valid fields plus `"isAdmin": true`.
3. **Role Self-Escalation**: User creates `/users/alice` with `role: "admin"`.
4. **Cross-User PII Read**: Authenticated user `alice` reads `/users/bob`.
5. **Unverified Email Write**: Authenticated user with `email_verified: false` creates `/projects/p1`.
6. **Orphaned Test Suite**: User creates `/testSuites/s1` referencing non-existent `projectId: "missing_proj"`.
7. **Cross-Tenant Suite Create**: User `alice` creates `/testSuites/s1` referencing `bob`'s `projectId`.
8. **Mismatched Suite/Project Test Case**: User creates `/testCases/c1` where `suite.projectId != incoming.projectId`.
9. **Client Timestamp Forgery**: User creates `/projects/p1` with `createdAt` set to a historical timestamp instead of `request.time`.
10. **Forged Test Run Result**: Client SDK attempts to create `/testRuns/r1` or `/testResults/res1` with `status: "passed"`.
11. **Audit Log Tampering**: User attempts to `update` or `delete` an existing `/auditLogs/l1` entry.
12. **Resource / ID Poisoning**: User attempts to create a project with a 500-character ID or a `description` exceeding `2000` characters, or a `steps` list exceeding `50` items.
