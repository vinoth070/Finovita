# FINOVITA

**Smarter Money. Better Living.**

FINOVITA is a data-first personal finance, accounts, goals, lending, borrowing, accounting, and analytics platform backed by persistent PostgreSQL storage, balanced double-entry ledgering, optimistic concurrency control, append-only version history, and full English/Tamil localization.

## Quick Start (Local Development)

1. Install dependencies: `npm install`
2. Configure environment variables using `.env.example` (never commit secrets).
3. Push PostgreSQL schema: `npx drizzle-kit push --config=src/db/drizzle.config.ts`
4. Start the full-stack server: `npm run dev`
5. Run type checks: `npm run lint`
6. Build production frontend: `npm run build`

See `docs/DEPLOYMENT_AND_RECOVERY.md` for architecture notes, free-tier limitations, Vercel + Neon migration guidance, and the 10-step backup restoration procedure.
