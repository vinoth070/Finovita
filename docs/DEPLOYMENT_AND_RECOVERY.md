# FINOVITA — Deployment, Backup & Recovery Guide

**Tagline:** Smarter Money. Better Living.

---

## 1. Runtime Architecture Note (AI Studio vs. Vercel)

- **Inside Google AI Studio (Active Live Runtime):**  
  FINOVITA runs on a full-stack **Node.js + Express (`server.ts`)** backend paired with the provisioned **Cloud SQL PostgreSQL** instance (`asia-south1`) managed via **Drizzle ORM** (`src/db/schema.ts`), **Firebase Authentication (Google Sign-In)** verified server-side with `firebase-admin`, and **Vite** middleware in development.
- **External Vercel + Neon PostgreSQL Deployment:**  
  Because Vercel Hobby/Free does not host an always-running Express server, when deploying independently to Vercel you can:
  1. Host the Vite SPA on Vercel (`npm run build` -> `dist/`).
  2. Adapt each route module (`server/routes/*.ts`) into Vercel Serverless Functions (`/api/v1/[...route].ts`) or deploy `server.ts` on a persistent Node container (Cloud Run, Railway, Render) and point `VITE_API_BASE_URL` to it.
  3. Use **Neon PostgreSQL** with pooled connection string (`DATABASE_URL`) and direct migration string (`DIRECT_URL`).

---

## 2. Complete Project Structure

```
/
├── server.ts                          # Express entrypoint, X-Request-Id, Helmet, Rate Limit, Vite middleware
├── server/
│   ├── routes/
│   │   ├── finance.routes.ts          # Preferences, categories, budgets, expenses (versioned), income, salary
│   │   ├── lending.routes.ts          # Customers, lending, borrowing, payments, idempotency, schedules
│   │   ├── insights.routes.ts         # Dashboard, calendar, analytics, 3-mo forecast, reports, backups
│   │   └── finovita.routes.ts         # Accounts, transfers, goals, record history, date dossier, system health
│   ├── services/
│   │   ├── interest.service.ts        # Deterministic 5-method interest engine
│   │   ├── schedule.service.ts        # Installment schedule & missed carryover engine
│   │   └── ledger.service.ts          # Balanced double-entry, field diffing, versioning, snapshots, idempotency
│   └── utils/
│       ├── money.ts                   # Integer-paise decimal-safe arithmetic
│       └── dates.ts                   # IST (Asia/Kolkata) calendar-date helpers
├── src/
│   ├── db/
│   │   ├── schema.ts                  # 26 normalized PostgreSQL tables (Drizzle ORM)
│   │   ├── index.ts                   # Pooled pg.Pool instance
│   │   └── drizzle.config.ts          # Non-destructive schema push config
│   ├── contexts/AppContext.tsx        # Auth, prefs, authoritative saveStatus, ApiConflictError, idempotency keys
│   ├── hooks/
│   │   ├── useDraftAutosave.ts        # Temporary local draft recovery + beforeunload guard
│   │   └── usePWAInstall.ts           # Installable PWA prompt & iOS Safari guide
│   ├── components/                    # AppShell, AuthGate, FinovitaHeroVisual, PWAInstallButton, RecordHistoryModal, ConflictResolutionModal
│   ├── pages/                         # Dashboard, Finance, Accounts/Goals, Lending, Collections, DateHistory, Analytics, Reports, Data/Backup, SystemHealth, Settings
│   ├── locales/{en,ta}/               # Complete English & Tamil i18n namespaces
│   └── theme/                         # 4 accent themes × light/dark/system tokens
└── docs/DEPLOYMENT_AND_RECOVERY.md    # This document
```

---

## 3. Database Schema (26 Normalized PostgreSQL Tables)

- **Core:** `users`, `user_preferences`, `categories`, `budgets`, `customers`
- **Accounts & Goals:** `financial_accounts`, `account_transfers`, `financial_goals`, `goal_contributions`
- **Ledger & Immutable History:** `transactions`, `transaction_entries`, `record_versions`, `audit_logs`, `daily_balance_snapshots`, `idempotency_records`
- **Finance Modules:** `expenses`, `income_records`, `salary_records`
- **Lending & Borrowing:** `interest_configurations`, `lending_accounts`, `borrowing_accounts`, `payment_schedules`, `payments`, `payment_allocations`
- **System:** `notifications`, `backup_metadata`

**Precision:** Every monetary value uses PostgreSQL `NUMERIC(14, 2)` and server-side integer-paise arithmetic (`server/utils/money.ts`).  
**Date Isolation:** Business dates (`expense_date`, `txn_date`, `transfer_date`) are stored as explicit `YYYY-MM-DD` strings, separate from UTC `created_at` / `updated_at` timestamps rendered in `Asia/Kolkata` (IST).  
**Concurrency:** Mutable financial tables carry `record_version` (`INTEGER NOT NULL DEFAULT 1`). Conflicting updates return HTTP `409 VERSION_CONFLICT` with the latest server row.

---

## 4. Environment Variables (`.env.example`)

Never commit real secrets. Never prefix database credentials or admin tokens with `VITE_`.

- `SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, `SQL_DB_NAME`, `SQL_ADMIN_USER`, `SQL_ADMIN_PASSWORD` (AI Studio Cloud SQL)
- `APP_URL` (Hosting URL)
- `NODE_ENV` (`development` | `production`)

For external Neon/Vercel deployments, replace `SQL_*` with pooled `DATABASE_URL` and `DIRECT_URL`, plus external S3/R2/Vercel Blob credentials if moving receipt uploads off inline image data.

---

## 5. Free-Tier Limitations (Honest Disclosure)

- **Vercel Free:** No long-running Express server; 10s serverless execution timeout; ephemeral `/tmp` filesystem.
- **Neon Free PostgreSQL:** Scale-to-zero cold starts (1–2s), limited storage (0.5 GB) and limited Point-in-Time Restore window.
- **Backups:** Free tiers generally do **not** provide permanent offsite point-in-time recovery. Use **Data & Backup -> Export Full JSON** periodically and store an encrypted copy outside the primary database provider.
- **System Health:** Reports `"Backup exists with SHA-256 checksum, but restoration has not been verified"` until a snapshot is restored and reconciled in a separate test database.

---

## 6. 10-Step Backup Restoration & Recovery Procedure

1. Identify the latest verified backup snapshot in **Data & Backup** (check `backup_code`, timestamp, and `record_count`).
2. Download the JSON snapshot and confirm its **SHA-256 checksum** matches the stored hash.
3. Provision a **separate staging/test PostgreSQL database** (never restore directly over production first).
4. Push the schema (`npx drizzle-kit push --config=src/db/drizzle.config.ts`).
5. Import tables in FK dependency order inside a transaction (`users` -> `user_preferences` -> `categories` -> `customers` -> `financial_accounts` -> `interest_configurations` -> `lending_accounts` / `borrowing_accounts` -> `transactions` -> `transaction_entries` -> `payments` -> `record_versions` / `audit_logs`).
6. Verify row counts match `backup_metadata.record_count`.
7. Verify ledger debit/credit balance sums (`SUM(debit) = SUM(credit)`).
8. Verify account balances by calling `POST /api/v1/accounts/:id/reconcile`.
9. Verify historical dates via **Date History** and spot-check `record_versions` diffs.
10. Only after approval and reconciliation, swap the production connection string and restart the app.
