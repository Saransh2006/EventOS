# EventOS MVP — Implementation Plan

Source: `EventOS_Software_Requirements_Specification_v1.0.pdf` (SRS v1.0, 1 Jan 2027).
Traceability: see [TRACEABILITY.md](./TRACEABILITY.md).

## 1. Current state

EventOS v1 ("Proposal to Impact") is implemented as a Next.js modular
monolith with scoped domain services, application routes, synthetic seed data,
SQLite integration tests, and PostgreSQL production adapters/migrations. The
nine feature areas below are mapped to routes and regression coverage in
`TRACEABILITY.md`.

## 2. Architecture decisions

| Area | SRS recommendation (§10) | MVP implementation | Notes |
|---|---|---|---|
| Framework | Next.js (App Router), TypeScript, React, Tailwind | Same | Modular monolith (§10.2) |
| Database | PostgreSQL + Prisma | Prisma 7 driver adapters: **SQLite for local dev/tests**, PostgreSQL for production | Select `prisma/schema.postgresql.prisma` and `prisma/migrations-postgresql/` for production; see `ARCHITECTURE.md` |
| Money | DECIMAL/NUMERIC, never float (§8.4) | Integer **minor units** (`amountMinor`) + `currency` code | Portable across SQLite/PostgreSQL; avoids float errors |
| Auth | Auth.js or equivalent | NextAuth/Auth.js Credentials provider with bcrypt password hashing and secure JWT sessions; per-user session version for revocation | Auth boundary isolated in `src/lib/auth.ts`; database sessions/provider SSO can replace it |
| Authorization | App-level RBAC, org/dept/club/event scope | `src/lib/rbac.ts` — default-deny, every service checks scope (BR-020, NFR-005) | Cross-tenant access returns 404, never leaks existence (§14.1) |
| Validation | Zod | Zod schemas in `src/lib/validate.ts`, enforced server-side | Client validation is cosmetic only |
| Import | CSV/XLSX (Macbease direct integration is out of scope, OD-06) | CSV parser built in; XLSX via `xlsx` package | Preview → mapping → row validation → counts (FR-044–047) |
| PDF | Server-side PDF | `pdfkit` — proposal PDF + impact report PDF | Deterministic per version (NFR-019) |
| QR | QR pass / scanning (SHOULD) | `qrcode` pass generation + token entry; **manual lookup fallback is the MUST path** (FR-054, NFR-017) | Browser camera scanning is a follow-up |
| Storage | Private object storage | File metadata in DB; local `storage/` dir for dev | Signed-URL/private-bucket model documented for production |
| Tests | Vitest/Jest, RTL, Playwright | **Vitest** unit + integration (real SQLite DB) | Playwright E2E is a follow-up; UAT scenarios mapped in TRACEABILITY.md |

## 3. Feature build order (SRS §17, one-month sequence compressed)

1. **F1 — Identity, organizations, RBAC** (FR-001–007, FR-088/089 groundwork)
   Organizations, departments, clubs, users, scoped memberships, sign-in/out,
   suspend/deactivate, audit log, seed pilot data.
2. **F2 — Proposals & approval** (FR-010–033, BR-001–005)
   Draft authoring (Appendix A sections), submission validation, immutable
   version snapshots, reviewer queue, approve/reject/changes-requested with
   mandatory comments, decision history, revise & resubmit, event activation.
3. **F3 — Event workspace & planning** (FR-034–043)
   Teams, tasks with status history, meetings → action items, overdue view,
   activity feed.
4. **F4 — Registrations** (FR-044–053, BR-006–008)
   CSV/XLSX import with preview/mapping/row errors, duplicate flagging,
   participant states, permission-checked logged export.
5. **F5 — Attendance** (FR-054–061, BR-009/010)
   Idempotent check-in, QR token passes, correction with reason + audit,
   spreadsheet fallback import.
6. **F6 — Operations** (FR-062–070, BR-011–013)
   Run-of-show with planned vs actual times, incident lifecycle with mandatory
   resolution notes, event-day overview.
7. **F7 — Budget & sponsors** (FR-071–076, BR-014–016)
   Estimates vs actuals, committed vs received vs in-kind, missing ≠ zero.
8. **F8 — Impact reporting & closure** (FR-077–085, BR-017–019)
   Actuals vs projections with variance + verification status, versioned
   reports, reviewer sign-off, closure checklist, PDF export.
9. **F9 — Notifications** (FR-086)
   In-app notifications for workflow events.

Out of scope for MVP (per SRS §2.3/§17.2): Macbease API/webhook integration,
native registration forms (SHOULD, deferred), multi-stage approvals (model
supports stages; one stage in MVP, OD-02), realtime, offline sync, full
finance/procurement.

## 4. Repository layout (per §10.4, adapted)

```
app/                  Next.js App Router pages + server actions
components/           Shared UI primitives
lib/
  auth.ts             Sessions, password hashing
  rbac.ts             Roles, permissions, scope checks
  audit.ts            Append-only audit writer
  validate.ts         Zod schemas
  state.ts            State machines (proposal/event/task/incident)
  csv.ts              CSV parsing + import validation
  report.ts           Proposal-vs-actual calculations
  pdf.ts              Proposal/report PDF generation
  services/           Domain services (one file per module in §10.3)
prisma/               schema.prisma, seed.ts
tests/                unit/ + integration/ (Vitest)
docs/                 This plan, traceability, architecture, runbooks
```

## 5. Quality gates (NFR-014)

- `npm run lint` — ESLint (Next.js config)
- `npm run typecheck` — `tsc --noEmit`
- `npm test` — Vitest unit + integration
- `npm run build` — production build
- CI: `.github/workflows/ci.yml` runs all four on every PR

## 6. Open decisions (SRS §19) — MVP defaults

OD-02 one-stage approval · OD-03 Club Admin submits · OD-05 name + registration
ID required · OD-06 CSV/XLSX import only · OD-08 event-level attendance first ·
OD-12 `Asia/Kolkata` default timezone · OD-14 neutral EventOS template.
All defaults are configuration, not hard-coded policy.
