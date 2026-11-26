# LeadCode Admin — DEVCON Kids

Frontend shell for the LeadCode Super Admin dashboard (React + TypeScript + Vite + Tailwind CSS).
It contains **no hardcoded data**: every name, count, role, status and setting is loaded from the API layer,
which currently returns empty results. Tables show "No data available", metric cards show `0`,
dropdowns show `Select...`.

## Run

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # type-check + production build
```

## Connecting the backend

1. Set `VITE_API_BASE_URL` in a `.env` file.
2. Replace each stub in `src/services/api.ts` with a real call (an `http()` helper is included).
3. Return data in the shapes defined in `src/types/index.ts`.

| API function | Returns | Used by |
|---|---|---|
| `getSession` | `Session` (`displayRole`, `accessScope`) | Sidebar |
| `getLookups` | `Lookups` — roles, user statuses, readiness statuses, levels, lesson statuses/sources, each `{ value, label, tone? }` | all dropdowns, filter tabs, badge colours |
| `getOverview` | `OverviewStats` (7 counts) | Overview metric cards |
| `getUsers` | `User[]` | Users, Chapters roster, lane owner dropdowns |
| `getChapters` | `Chapter[]` incl. `headName`, `evaluatorNames`, `leadLearnerCount`, `activeUserCount` | Overview table, Chapter cards |
| `getCamps` | `Camp[]` incl. `progress`, `statusSummary`, `lanes`, `tasks` | Camps list + detail |
| `getLessons` | `Lesson[]` incl. `allowedActions` | Lessons |
| `getSettings` | `SystemSettings` | Settings toggles |

Mutations (`createUser`, `updateUser`, `deleteUser`, `sendPasswordReset`, `addChapterMember`,
`updateCampTask`, `setLaneOwner`, `lessonAction`, `saveSettings`, `logout`) are called by the store,
which reloads data afterwards so the UI always reflects the server.

`tone` on a lookup option controls badge colour: `green` (Active/Ready), `amber`/`orange`
(In Progress/Missing), `gray` (Inactive/Archived/Not Started), `purple`, `blue`.

## Structure

```
src/
  services/api.ts         backend calls (stubs)
  store/AdminStore.tsx    loads data, exposes actions, reloads after mutations
  types/index.ts          data shapes expected from the API
  hooks/                  usePagination, useOptions (Select... placeholder helpers)
  utils/                  formatting, percent, option lookup
  components/
    layout/               AppLayout, Sidebar, SignedOutScreen
    ui/                   Button, Card, Badge/StatusBadge, inputs, Modal, ConfirmDialog, Drawer,
                          Tabs, Pagination, ProgressBar, Toggle, Toast
    tables/               Table primitives + EmptyRow
    forms/                UserForm
    modals/               AddUserModal, AddLeadLearnerModal
  pages/                  Overview, Users (+ drawer), Chapters, Camps (+ detail), Lessons, Settings
```
