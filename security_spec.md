# NEXUS AI — Firestore Security Specification (Phase 0)

## 1. Data Invariants

1. **Identity & Privilege Invariant (`/users/{userId}`, `/admins/{adminUid}`)**
   - Users can never self-assign `role == "admin"` during profile creation or update unless already verified as an authoritative admin.
   - `uid` and `createdAt` are immutable after document creation.
   - All writes require `request.auth != null` and `request.auth.token.email_verified == true`.
   - `admins/{adminUid}` can only be read by the subject user or an admin, and modified only by an existing verified admin or bootstrapped admin (`manojreddy8022@gmail.com` with `email_verified == true`).

2. **PII Isolation Invariant (`/users/{userId}/private/info`)**
   - Email addresses are strictly isolated from `/users/{userId}` using the Split Collection strategy.
   - Only `docId == "info"` is permitted under `/users/{userId}/private/{docId}`.
   - Only the owning verified user (`request.auth.uid == userId`) or an admin can `get` `/users/{userId}/private/info`.
   - The stored `email` must match `request.auth.token.email` for owner writes.

3. **Workspace Ownership & Terminal Lock Invariant (`/workspaces/{workspaceId}`)**
   - A workspace can only be created with `ownerUid == request.auth.uid`, `id == workspaceId`, `status == "ACTIVE"`, and server-generated `createdAt == request.time` / `updatedAt == request.time`.
   - `pinnedServices` is bounded to at most 10 entries; if non-empty, element 0 must be a non-empty string `<= 64` chars.
   - Once `status` transitions to `"ARCHIVED"`, non-admin updates are permanently rejected (Terminal State Locking).

4. **Master Gate Watchlist Invariant (`/workspaces/{workspaceId}/watchlist/{itemId}`)**
   - A watchlist note cannot exist without an existing parent workspace `/workspaces/{workspaceId}` whose `ownerUid == request.auth.uid` and `status == "ACTIVE"`.
   - Note reads (`get`) and writes synchronously verify parent workspace ownership via `get(/databases/$(database)/documents/workspaces/$(workspaceId))`.
   - List queries enforce `resource.data.ownerUid == request.auth.uid` (or bootstrapped admin claim) directly on `resource.data` with zero `get()` or `exists()` lookups inside `allow list`.
   - Once `status` reaches `"RESOLVED"`, non-admin updates are rejected.

5. **Schema, Key & Temporal Integrity Invariant (All Collections)**
   - Every create validates exact required and allowed keys via `hasAll(...) && hasOnly(...)`.
   - Every update wraps the entire rule in `isValid[Entity](incoming())`, validates `incoming().diff(existing()).affectedKeys().hasOnly(...)` per action, preserves immutable IDs/`createdAt`, and enforces `updatedAt == request.time`.
   - Every document ID path variable passes `isValidId()` (`^[a-zA-Z0-9_\-]+$`, `1..128` chars), and every string/list field enforces strict `.size()` bounds.

---

## 2. The "Dirty Dozen" Adversarial Payloads

| # | Attack Vector | Target Path | Malicious Payload / Context | Expected Result |
|---|---|---|---|---|
| 1 | **Privilege Escalation (Self-Admin)** | `/users/u1` (`create`) | `{ uid: "u1", displayName: "Attacker", role: "admin", createdAt: serverTime, updatedAt: serverTime }` as non-admin `u1` | `PERMISSION_DENIED` |
| 2 | **Shadow / Ghost Field Injection** | `/users/u1` (`create`) | `{ uid: "u1", displayName: "User", role: "operator", isVerified: true, createdAt: serverTime, updatedAt: serverTime }` | `PERMISSION_DENIED` |
| 3 | **Unverified Email Spoof** | `/workspaces/ws-1` (`create`) | `auth = { uid: "admin1", token: { email: "manojreddy8022@gmail.com", email_verified: false } }` | `PERMISSION_DENIED` |
| 4 | **PII Blanket Read** | `/users/victim/private/info` (`get`) | Authenticated `attacker` (`uid != "victim"`, not admin) reads `/users/victim/private/info` | `PERMISSION_DENIED` |
| 5 | **Identity Spoofing on Watchlist** | `/workspaces/ws-victim/watchlist/n1` (`create`) | Authenticated `attacker` tries to create note under `victim`'s workspace or with `ownerUid: "victim"` | `PERMISSION_DENIED` |
| 6 | **Orphan Subcollection Creation** | `/workspaces/missing-ws/watchlist/n1` (`create`) | Valid payload referencing nonexistent `missing-ws` | `PERMISSION_DENIED` |
| 7 | **Document ID Poisoning** | `/workspaces/../../etc/passwd` or 300-char ID (`create`) | Oversized or non-alphanumeric ID violating `isValidId()` | `PERMISSION_DENIED` |
| 8 | **Value Poisoning (Type/Size Mismatch)** | `/workspaces/ws-1/watchlist/n1` (`update`) | Action updates `title` with a boolean `true` or 5,000-character string | `PERMISSION_DENIED` |
| 9 | **Temporal Integrity Spoof** | `/workspaces/ws-1` (`create`) | Payload sets `createdAt` / `updatedAt` to backdated `2020-01-01T00:00:00Z` instead of `request.time` | `PERMISSION_DENIED` |
| 10 | **Immortal Field Mutation** | `/workspaces/ws-1` (`update`) | Owner attempts to alter `ownerUid` or `createdAt` | `PERMISSION_DENIED` |
| 11 | **Terminal State Bypass** | `/workspaces/ws-1/watchlist/n1` (`update`) | Owner tries to edit `note` or revert `status` from `"RESOLVED"` back to `"OPEN"` | `PERMISSION_DENIED` |
| 12 | **Unscoped List Scraping & Array Exhaustion** | `/workspaces` (`list`) / `pinnedServices` (`update`) | Unfiltered collection list or `pinnedServices` list with 11 items | `PERMISSION_DENIED` |
