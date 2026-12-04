# NEXUS AI — Autonomous IT Incident Intelligence & Recovery System

**Tagline:** Detect. Investigate. Resolve. Prevent.

NEXUS AI is an enterprise IT operations prototype that investigates IT incidents, analyzes diagnostic logs, identifies evidence-backed root-cause hypotheses, generates risk-gated recovery plans, enforces server-side human approval, simulates recovery execution, and verifies recovery outcomes before closing incidents.

---

## Key Modules

1. **Overview Command Center**: Real-time KPIs and 5 charts calculated directly from stored incident, approval, and execution records.
2. **Incident Management**: Full CRUD (`INC-1001+`), multi-facet filtering, sorting, investigation notes, attached diagnostic evidence, and timeline.
3. **Log Intelligence Engine**: Paste or upload `.log`/`.txt`/`.json` files, line-by-line severity/timestamp parsing, pattern clustering, missing diagnostic detection, and prompt-injection neutralization (logs are strictly treated as untrusted data).
4. **AI Investigation & Root-Cause Intelligence**: 9-stage Gemini investigation workflow (`gemini-4-hydrogen` via `@google/genai`), separating observed facts from ranked hypotheses, plus an interactive `User → Application → API → Database → Infrastructure` dependency topology map.
5. **Recovery Center & Verification**: Generates structured recovery plans with SHA-256 plan hashes, pre/post checks, rollback guidance, simulated execution logs, and independent before/after verification (`HTTP 503 → HTTP 200`).
6. **Human Approval Center**: Pending, Approved, and Rejected queues with server-side enforcement preventing unapproved, rejected, expired, mismatched, or duplicate execution.
7. **Analytics & Reporting**: MTTA, MTTR, recovery outcomes, recurring services, date filtering, and CSV export.
8. **Audit Logs**: Append-only immutable audit history across all operational and security events.
9. **System Health**: Live checks for `/api/v1`, persistence adapter (`DEMO_ADAPTER` vs `FIRESTORE`), Gemini configuration (`CONFIGURED` vs `NOT CONFIGURED`), and Worker runtime.
10. **Settings & Demo Controls**: Guided demonstration workflow and confirmed `Reset Demo Data` action.

---

## Architecture & Environments

- **Google AI Studio Preview (`server.ts`)**: Runs an Express server on port `3000` with Vite middleware. Routes `/api/v1/*` directly into the Cloudflare Worker-compatible router (`worker/router.ts`) backed by `DemoStorageAdapter` (or `FirestoreStorageAdapter` when `STORAGE_MODE=firestore`).
- **Cloudflare Workers + Firebase Cloud Firestore (`worker/index.ts`, `wrangler.jsonc`, `firestore.rules`)**: Zero Node-only dependencies inside `worker/`. Deployable directly to Cloudflare Workers using Google Cloud Firestore (named database `ai-studio-nexus-73f06e1c-b98d-46f6-97bb-34881026e5c2`) as the sole production database, with static SPA assets.

---

## Local Development & Testing

```bash
npm install
npm run dev        # Starts Express + Vite preview server on port 3000
npm run lint       # TypeScript typechecking
npm test           # Runs automated backend & guardrail test suite
npm run build      # Builds production frontend into dist/
```

---

## Cloudflare Workers + Cloud Firestore Deployment

1. Deploy `firestore.rules` to the NEXUS named Firestore database (`ai-studio-nexus-73f06e1c-b98d-46f6-97bb-34881026e5c2`).
2. Build the static frontend: `npm run build`.
3. Configure server-side secrets in Cloudflare Dashboard (**Workers & Pages → Settings → Variables and Secrets**) or CLI:
   - `npx wrangler secret put GEMINI_API_KEY`
   - (Optional on Blaze/IAM upgrades for server-to-server HMAC telemetry ingestion & pre-auth rate limiting): `NEXUS_FIREBASE_CLIENT_EMAIL`, `NEXUS_FIREBASE_PRIVATE_KEY`, `QBITE_EVENT_INGEST_SECRET`, `NEXUS_OPS_TOKEN`
4. Deploy:
   `npx wrangler deploy`

