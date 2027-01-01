# EventOS architecture

## Boundaries

EventOS is a modular Next.js monolith. React pages are server-rendered and call domain services directly. Browser mutations use one allowlisted route, `POST /api/actions/[action]`; the route resolves the verified session and dispatches only known action names. It does not expose a generic database or service caller.

The service layer is the authorization boundary. `src/lib/rbac.ts` resolves active users, organizations, memberships, event/team scopes, and capabilities. Services recheck authorization inside transactions when a mutation depends on a parent record. Cross-tenant and revoked-scope reads use not-found responses to avoid disclosing existence.

## Tenancy and roles

- Organization: `ORG_ADMIN` and `PLATFORM_ADMIN` oversight.
- Department: reviewer, coordinator, auditor, and department administrator scopes.
- Club: club administrator, coordinator, and read-only volunteer scopes.
- Event/team: event membership and team membership provide only their assigned operational scope.
- Participant: event-scoped read access without operational or participant-detail privileges.

Membership status and user account status are checked on every request. Suspending a membership or deactivating a user also changes the session version where required. Event assignment uses `requireEventUser`, which verifies the target user's membership against the specific event and its teams.

## Data and consistency

Prisma models cover organizations, departments, clubs, users, memberships, invitations, proposals and immutable versions, approvals, events, teams/tasks/meetings, registrations/participants, attendance/tokens, schedules/sessions/incidents, budget/sponsors, impact metrics/reports/reviews, files, notifications, and audit events.

Important invariants:

- A proposal decision applies to the exact current submitted version; activation requires an approval for that version.
- Registration imports are previewed, reconciled for duplicates, and committed transactionally.
- Cancelled registrations cannot check in. Attendance corrections require a reason and synchronize participant status.
- Incident owners can update their assigned incident; reassignment remains manager-only. Resolution and approved exception reasons are required where appropriate.
- Missing financial values are `null`, not zero. Currency is consistent within an event and received cash cannot exceed committed cash.
- Reports are versioned, reviews are retained, and closure requires an accepted report/checklist or a reviewer-authorized waiver.
- Audit payloads recursively remove credentials, contact details, tokens, storage keys, and session metadata.

## Database adapters

Prisma 7 requires a driver adapter. `src/lib/db.ts` chooses:

| Connection | Adapter | Schema/migration |
|---|---|---|
| `file:` / SQLite | `@prisma/adapter-better-sqlite3` | `prisma/schema.prisma`, `prisma/migrations/` |
| `postgres:` / `postgresql:` | `@prisma/adapter-pg` | `prisma/schema.postgresql.prisma`, `prisma/migrations-postgresql/` |

The production schema and initial SQL are derived from the reviewed SQLite source by `scripts/sync-postgres-schema.mjs`. Run `npm run db:schema:check` after schema changes. The transformation changes `DATETIME` to PostgreSQL `TIMESTAMP(3)` and removes SQLite's `ON UPDATE CASCADE` clause; Prisma continues to manage UUID and `@updatedAt` values through the client.

## Files and PDF

`src/lib/storage.ts` validates file size, extension, MIME type, and signatures before writing. Organization keys are UUID-scoped, metadata is authorized before bytes are written, and reads repeat event/proposal/organization checks. Local files are private under `storage/`; production should substitute private object storage behind the same service boundary.

PDF generation is lazy-loaded on the server to avoid bundling font assets into unrelated routes. Proposal and report PDFs are generated from the stored version/report payload, not from browser-supplied content.

## Notifications and audit reads

Notifications are recipient-scoped and now carry an optional proposal parent as well as an optional event parent. Cursor pagination is applied before visible items are returned; revoked scopes are filtered without leaking titles or bodies. Read-all and unread counts iterate every authorized page.

Audit reads use cursor pagination and per-record scope checks. Proposal version, approval, and comment records resolve their parent proposal; event, club, department, team, membership, and file records resolve their own scope. Organization administrators and organization auditors have oversight access; other users receive only their authorized records.
