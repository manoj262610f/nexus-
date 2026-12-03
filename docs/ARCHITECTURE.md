# NEXUS AI Architecture Overview

## Layer Boundaries

1. **Frontend (`src/`)**: React 19 + TypeScript + Vite + Tailwind CSS v4 + Recharts. Never imports `@google/genai` or reads `GEMINI_API_KEY`. Communicates strictly via `/api/v1/*`.
2. **Worker API Router (`worker/`)**: Web-Standard `Request -> Response` handlers (`worker/router.ts`, `worker/handlers/api.ts`) with zero Node-only imports (`fs`, `path`, `express`).
3. **Persistence Abstraction (`worker/services/storage.ts`)**:
   - `D1StorageAdapter` (`worker/services/d1-adapter.ts`): Parameterized SQLite queries against Cloudflare D1 (`database/schema.sql`).
   - `DemoStorageAdapter` (`worker/services/demo-adapter.ts`): Preview adapter used when `env.DB` is unbound (e.g., Google AI Studio preview).
4. **Server-Side Gemini Service (`worker/services/gemini.ts`)**:
   - Uses `@google/genai` with `User-Agent: aistudio-build` and structured `responseSchema`.
   - Wraps diagnostic logs inside `<<<UNTRUSTED_DIAGNOSTIC_LOG_DATA_START>>>` delimiters to mitigate prompt injection.
   - Falls back cleanly to `DEMO_DETERMINISTIC` only when `GEMINI_API_KEY` is unconfigured, explicitly labeling the provider.
5. **Approval & Verification Engine (`worker/services/recovery-engine.ts`)**:
   - Computes SHA-256 plan hashes via Web Crypto (`crypto.subtle.digest`).
   - Blocks execution on `PENDING`, `REJECTED`, `EXPIRED`, cross-plan mismatch, hash tamper, or duplicate execution.
   - Runs a separate post-recovery verification check before marking an incident `RESOLVED`.
