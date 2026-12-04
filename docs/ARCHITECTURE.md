# NEXUS AI Architecture Overview

## Layer Boundaries

1. **Frontend (`src/`)**: React 19 + TypeScript + Vite + Tailwind CSS v4 + Recharts. Never imports `@google/genai` or reads `GEMINI_API_KEY`. Communicates strictly via `/api/v1/*`.
2. **Worker API Router (`worker/`)**: Web-Standard `Request -> Response` handlers (`worker/router.ts`, `worker/handlers/api.ts`) with zero Node-only imports (`fs`, `path`, `express`).
3. **Persistence Abstraction (`worker/services/storage.ts`)**:
   - `FirestoreStorageAdapter` (`worker/services/firestore-adapter.ts`): Cloud Firestore REST API v1 connector targeting named database `ai-studio-nexus-73f06e1c-b98d-46f6-97bb-34881026e5c2` using caller Firebase ID Token pass-through and optional Web Crypto PKCS#8 service-account OAuth2.
   - `DemoStorageAdapter` (`worker/services/demo-adapter.ts`): Local AI Studio preview adapter only (disabled in production Cloudflare Worker entrypoint).
4. **Server-Side Gemini Service (`worker/services/gemini.ts`)**:
   - Uses `@google/genai` with `User-Agent: aistudio-build` and structured `responseSchema`.
   - Wraps diagnostic logs inside `<<<UNTRUSTED_DIAGNOSTIC_LOG_DATA_START>>>` delimiters to mitigate prompt injection.
   - Falls back cleanly to `DEMO_DETERMINISTIC` only when `GEMINI_API_KEY` is unconfigured, explicitly labeling the provider.
5. **Approval & Verification Engine (`worker/services/recovery-engine.ts`)**:
   - Computes SHA-256 plan hashes via Web Crypto (`crypto.subtle.digest`).
   - Blocks execution on `PENDING`, `REJECTED`, `EXPIRED`, cross-plan mismatch, hash tamper, or duplicate execution.
   - Runs a separate post-recovery verification check before marking an incident `RESOLVED`.
