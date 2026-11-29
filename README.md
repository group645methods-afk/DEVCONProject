# LeadCode Admin — DEVCON Kids

Admin dashboard for DEVCON Kids (React + TypeScript + Vite + Tailwind CSS) on a single
Supabase backend (Auth, Postgres with Row Level Security, Storage, one Edge Function).
There is no hard-coded data: every number, list and setting comes from the database.

Modules: Overview · Users and Roles · Chapters · Camps and Events (overview, registrations,
attendance, readiness) · Lessons (workflow, materials, revisions) · Announcements ·
Reports · System Settings (organisation, configuration, notifications, permission matrix,
audit log, system status).

## Run

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # type-check + production build
```

`.env.local` (copy `.env.example`; Supabase → Project Settings → API Keys):

```
VITE_SUPABASE_URL=https://<project-ref>.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
```

Only the **publishable** key goes in the app. Never put a secret / service_role key in a `VITE_` variable.

## Database

Apply in this order in Supabase → SQL Editor (each file is one transaction and checks
that the previous one is present):

| # | File | Adds |
|---|---|---|
| 0 | `supabase/admin_profiles_security.sql` | RLS on `admin_profiles`, guard trigger (already applied) |
| 1 | `supabase/migrations/20261129000001_phase1_access_audit.sql` | permission matrix, audit log, settings, account approval / role / status functions |
| 2 | `supabase/migrations/20261130000001_chapters.sql` | chapters, membership, chapter-level isolation |
| 3 | `supabase/migrations/20261130000002_events.sql` | events, readiness, registrations (child data), attendance, `event-images` bucket |
| 4 | `supabase/migrations/20261130000003_lessons.sql` | lessons, review workflow, revisions, materials, `lesson-materials` bucket |
| 5 | `supabase/migrations/20261130000004_platform.sql` | settings, notifications, announcements, reports, overview, public website views |

Read-only checks before applying: `supabase/audit/00_inspect_current_schema.sql`, `supabase/audit/01_phase1_precheck.sql`.
Checks after applying (they roll themselves back and report as an error message):
`supabase/tests/phase1_checks.sql`, `supabase/tests/phase2_checks.sql`.
Rollbacks (destructive): `supabase/rollback/20261130000000_phase2_rollback.sql`, then
`supabase/rollback/20261129000001_phase1_rollback.sql`.

Edge Function `supabase/functions/admin-users` (`index.ts` + `handler.ts`) handles
invitations and suspension (which also blocks sign-in in Supabase Auth). Deploy with
`npx supabase functions deploy admin-users --project-ref <ref>`.

Supabase → Authentication → URL Configuration: add `http://localhost:5173/login` and the
production `/login` URL to **Redirect URLs** (confirmation, invitation and reset links).

## Security model

* Every write is a database function (RPC) that checks the caller's permission
  server-side; reads are table selects filtered by RLS. The UI only hides controls.
* Fixed permission matrix (`roles`, `permissions`, `role_permissions`) — read-only in
  System Settings. Chapter Heads and Lead Learners are chapter-scoped: RLS limits them
  to their own chapter's records.
* Child participant data (`event_registrations`, `event_attendance`) is readable only
  with `registrations.view` for that chapter. Finance sees aggregates only. The audit
  log never stores participant details or lesson bodies.
* Audit log is append-only; important actions are recorded with actor and reason.
* Storage buckets are private; files are served with short-lived signed URLs.
* Public website: read-only `public_*` views — see `docs/PUBLIC_WEBSITE_INTEGRATION.md`.

## Tests

```bash
cd supabase/tests/local && npm install && npm test
```

Runs entirely offline in an in-process PostgreSQL (PGlite) — it never connects to Supabase:
all migrations, both SQL test suites, idempotency, rollbacks, the Edge Function's
failure/compensation scenarios, and a contract check that every RPC, table and column
used by `src/services/*.ts` exists with the right argument names.
`npm run test:supabase` (repo root) runs read-only live checks against your project.

## Structure

```
src/
  services/        supabase.ts (client), db.ts (rpc/errors), auth.ts, users.ts, chapters.ts,
                   events.ts, lessons.ts, platform.ts (reports, settings, notifications, announcements)
  store/           AuthStore (session, profile, permissions), AdminStore (roles, users, chapters, option lists)
  hooks/           useAsync, useAction, useOptions, usePagination
  components/      layout/ (AppLayout, Sidebar, NotificationsBell, …), ui/, tables/, charts/
  pages/           Overview, Users, Chapters, Camps (tabs), Lessons (+ editor), Announcements, Reports, Settings, Login
supabase/
  migrations/  rollback/  audit/  tests/ (SQL suites + local/ offline harness)  functions/admin-users/
docs/PUBLIC_WEBSITE_INTEGRATION.md
```
