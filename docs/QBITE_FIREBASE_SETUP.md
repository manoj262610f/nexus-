# QBite Secure Read-Only Firebase Setup (Stage 3A)

NEXUS AI connects to the live **QBite – SVCE Smart Cafe** Firestore database using a **server-side, read-only Firestore REST v1 connector** (`worker/services/qbite-firestore.ts`) compatible with both Node/Express local preview (`server.ts`) and Cloudflare Workers (`wrangler.jsonc`).

## Verified Target Configuration

- **Firebase Project ID:** `hypnic-factor-nlcf1`
- **Named Firestore Database ID:** `ai-studio-6a32d158-9da5-4a95-8048-53f9ee9259ff` *(NOT `(default)`)*
- **QBite Frontend URL:** `https://qbite-svce-cafe.manojreddy8022.workers.dev`
- **Collections Accessed (Read-Only):** `settings/main`, `foods`, `queue/{YYYY-MM-DD}`, `orders` (PII-free projection only), `notifications` (PII-free projection only)

## 1. Create a Dedicated Read-Only GCP Service Account

Do **not** reuse owner/editor credentials and do **not** modify QBite `firestore.rules`. Service-account REST calls authenticate via Google Cloud IAM:

1. Open Google Cloud Console IAM & Admin -> **Service Accounts** in project `hypnic-factor-nlcf1`.
2. Create a dedicated service account (e.g., `nexus-qbite-readonly@hypnic-factor-nlcf1.iam.gserviceaccount.com`).
3. Grant **only** the read-only role:
   - `Cloud Datastore Viewer` (`roles/datastore.viewer`)
   *(Provides `datastore.entities.get`, `datastore.entities.list`, `datastore.databases.get`, `datastore.indexes.list` without any write/create/update/delete permissions.)*
4. Generate a JSON key and extract `client_email` and `private_key` (PKCS#8 PEM starting with `-----BEGIN PRIVATE KEY-----`). Never commit the JSON key file.

## 2. Configure Secrets for Local Preview & Wrangler Dev

- For Express local preview (`npm run dev`), export the variables in your shell or uncommited `.env` / `.env.local`:
  ```bash
  QBITE_FIREBASE_PROJECT_ID="hypnic-factor-nlcf1"
  QBITE_FIREBASE_DATABASE_ID="ai-studio-6a32d158-9da5-4a95-8048-53f9ee9259ff"
  QBITE_FIREBASE_CLIENT_EMAIL="nexus-qbite-readonly@hypnic-factor-nlcf1.iam.gserviceaccount.com"
  QBITE_FIREBASE_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n"
  ```
- For local `wrangler dev`, copy `.dev.vars.example` to `.dev.vars` (gitignored) and populate `QBITE_FIREBASE_CLIENT_EMAIL` and `QBITE_FIREBASE_PRIVATE_KEY`.

## 3. Configure Secrets for Cloudflare Workers Deployment

`wrangler.jsonc` already includes the non-secret `vars` (`QBITE_FIREBASE_PROJECT_ID` and `QBITE_FIREBASE_DATABASE_ID`). Upload the two sensitive values strictly via Cloudflare encrypted secrets:

```bash
npx wrangler secret put QBITE_FIREBASE_CLIENT_EMAIL
npx wrangler secret put QBITE_FIREBASE_PRIVATE_KEY
```

## 4. Privacy & Safety Guarantees

- **Zero Frontend Exposure:** Secrets live only in `WorkerEnv` (`process.env` / Cloudflare Secrets) and are never sent to `src/` or API payloads.
- **Zero Writes:** `QBiteFirestoreClient` only issues read-only `GET` and `:runQuery` requests (`https://www.googleapis.com/auth/datastore` constrained by `roles/datastore.viewer`).
- **Zero Student PII:** `orders` queries strictly select `status`, `orderType`, `dateKey`, `paymentStatus`, `estimatedWaitMin`, `createdAt`, `lastStatusChangedAt`. `notifications` queries strictly select `type`, `read`, `createdAt`. `users` is never queried.
