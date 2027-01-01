# EventOS

EventOS is a multi-tenant campus event workspace covering the path from proposal to impact: identity and RBAC, approvals, planning, registrations, attendance/QR, operations, finance, impact reporting, notifications, private files, and audit history.

## Local quick start

```bash
npm ci
npm run db:setup       # applies the checked-in SQLite migration and seeds synthetic data
npm run dev -- --hostname 0.0.0.0 --port 3000
```

Open `http://localhost:3000`. Arena previews started through `npm run dev` or `npm start` automatically use their public HTTPS origin for NextAuth and the app URL; local development keeps the localhost URL. For another HTTPS deployment, set `NEXTAUTH_URL` and `APP_URL` to that public origin instead of localhost.

The seed is synthetic and uses the password `Password123!` for every demo account:

| Role | Email |
|---|---|
| Organization/platform administrator | `admin@eventos.demo` |
| Department reviewer | `reviewer@eventos.demo` |
| Club administrator | `club@eventos.demo` |
| Event coordinator | `coordinator@eventos.demo` |
| Club volunteer | `volunteer@eventos.demo` |
| Separate tenant administrator | `other@eventos.demo` |

The seed creates an approved, live event with participants, attendance, planning, operations, finance, notifications, audit records, and a report draft. Do not use these credentials or records in production.

## Quality gates

```bash
npm run lint
PRISMA_SCHEMA_ENGINE_BINARY=/bin/true npm run typecheck
npx vitest run
PRISMA_SCHEMA_ENGINE_BINARY=/bin/true npm run build
npm run db:schema:check
```

The `PRISMA_SCHEMA_ENGINE_BINARY=/bin/true` prefix is only an offline sandbox workaround for Prisma generation; it does not validate or apply a database migration. The integration tests apply the checked-in SQLite SQL directly. Use the normal Prisma engine in a networked development or CI environment when available.

## Database architecture

- Prisma 7 driver adapters are selected from `DATABASE_URL` in `src/lib/db.ts`.
- Local development and Vitest use SQLite through `@prisma/adapter-better-sqlite3`.
- Production uses PostgreSQL through `@prisma/adapter-pg` and `pg`.
- `prisma/schema.prisma` is the reviewed local source schema. `prisma/schema.postgresql.prisma` and `prisma/migrations-postgresql/` are generated from it by `npm run db:schema:sync`; CI checks that they are synchronized.
- Money is stored as integer minor units, never floating-point currency values. Missing financial values remain `null` rather than becoming zero.

### Production PostgreSQL

Set the production connection and NextAuth secret, then select the PostgreSQL schema and migration directory for Prisma commands:

```bash
export DATABASE_URL='postgresql://user:password@host:5432/eventos?schema=public'
export NEXTAUTH_SECRET='replace-with-a-long-random-secret'
export PRISMA_SCHEMA='prisma/schema.postgresql.prisma'
export PRISMA_MIGRATIONS_PATH='prisma/migrations-postgresql'

npm run db:migrate:postgres
npm run db:generate:postgres
npm run build
npm start
```

The PostgreSQL initial migration is checked in; do not use `db push` as a substitute for reviewed migrations. Back up the database before deploying schema changes.

## Application map

- `/dashboard`, `/proposals`, `/events` — scoped overview and queues
- `/proposals/[id]` — immutable versions, comments, review decisions, PDF, activation
- `/events/[id]/planning` — teams, tasks, meetings, activity
- `/events/[id]/participants` — CSV/XLSX preview and commit, participant export, check-in, QR passes, corrections
- `/events/[id]/operations` — run-of-show, sessions, incidents
- `/events/[id]/finance` — budget, sponsors, deliverables
- `/events/[id]/reporting` — impact comparison, evidence, report versions/reviews, closure
- `/notifications`, `/audit`, `/admin` — scoped updates, sanitized audit history, identity/RBAC administration

All page data and mutation actions pass through the session and domain-service authorization checks. Cross-tenant records are not returned. See [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) and [docs/TRACEABILITY.md](./docs/TRACEABILITY.md).

## Storage and integrations

Private files use a local `storage/` directory in the MVP development environment with randomized keys, restrictive permissions, signature checks, and scoped reads. A production deployment should place the same metadata/service boundary over private S3-compatible object storage; the environment template includes placeholders for that integration. Macbease direct integration, native registration forms, realtime, offline sync, and browser camera scanning are outside the MVP; manual pass-code entry and spreadsheet attendance are the fallback paths.

## Tests

Vitest integration tests use a temporary SQLite database and synthetic multi-tenant fixtures. Coverage includes proposal version immutability, exact-version approval, RBAC and cross-tenant denial, private participant files, finance nullability, attendance consistency, incident ownership, report history/PDFs, browser mutation decoding, notification pagination/revocation, audit scoping/redaction, and event scoping.
