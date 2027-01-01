# MVP traceability

This matrix maps the nine implementation features in `IMPLEMENTATION_PLAN.md` to the main service, route, and regression coverage. It is a development map, not a claim that deferred SRS integrations are included.

| Feature | Implementation | Application routes | Regression coverage |
|---|---|---|---|
| F1 Identity, organizations, RBAC | `services/identity.ts`, `rbac.ts`, `services/events.ts`, `services/audit.ts` | `/login`, `/admin`, `/audit`, invitation/recovery pages | `workflow.test.ts`, `security.test.ts`, `scoping.test.ts` |
| F2 Proposals and approval | `services/proposals.ts`, version snapshots, decisions, comments, PDFs | `/proposals`, `/proposals/new`, `/proposals/[id]`, `/proposals/[id]/edit` | `workflow.test.ts`, `mutations.test.ts` |
| F3 Event workspace and planning | `services/planning.ts`, teams/tasks/meetings/history | `/events/[id]/planning` | `operations.test.ts`, `mutations.test.ts` |
| F4 Registrations | `services/registrations.ts`, `lib/import.ts`, CSV/XLSX preview, adjustable mapping, remap revalidation, duplicate reconciliation, private source files, manager completion notifications | `/events/[id]/participants`, participant/error CSV exports | `import.test.ts`, `operations.test.ts`, `workflow.test.ts`, `security.test.ts`, `mutations.test.ts` |
| F5 Attendance and QR | `services/attendance.ts`, idempotent check-in, hashed tokens, corrections, spreadsheet fallback | Participant page and manual pass-code form | `workflow.test.ts`, `mutations.test.ts` |
| F6 Operations | `services/operations.ts`, run-of-show, sessions, incidents, event-day summary | `/events/[id]/operations` | `operations.test.ts`, `security.test.ts` |
| F7 Budget and sponsors | `services/finance.ts`, integer minor units, nullable totals, currency/evidence checks | `/events/[id]/finance` | `operations.test.ts`, `security.test.ts`, `mutations.test.ts` |
| F8 Impact reporting and closure | `services/reporting.ts`, comparison, versioned reports/reviews, PDF, closure waiver | `/events/[id]/reporting` | `operations.test.ts`, `security.test.ts`, `mutations.test.ts` |
| F9 Notifications | `services/notifications.ts`, proposal/event parents, cursor pages, read state | `/notifications`, workspace notification badge | `security.test.ts`, `scoping.test.ts` |

## Deferred by the MVP decisions

Macbease direct integration/webhooks, native public registration forms, multi-stage approvals, realtime/offline synchronization, browser camera scanning, and full procurement are not included. Manual attendance lookup and spreadsheet import are the attendance fallback. Email delivery is optional; local invitation/recovery handoff links are omitted in production responses.

## Quality gates

`.github/workflows/ci.yml` runs lint, typecheck, Vitest, production build, and the PostgreSQL schema synchronization/generation checks. Integration tests use real temporary SQLite SQL and multi-tenant fixtures; no test uses production credentials or data.
