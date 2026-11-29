import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Check, ChevronDown, ChevronRight, Minus, RotateCcw, Save } from 'lucide-react';
import {
  Badge, Button, Card, CardHeader, LoadError, PageHeader, Pagination, Select, Tabs, TextInput, Toggle, type TabItem,
} from '@/components/ui';
import { EmptyRow, Table, TBody, Td, Th, THead, Tr } from '@/components/tables/Table';
import { useAsync } from '@/hooks/useAsync';
import { useAction } from '@/hooks/useAction';
import { useAdminStore } from '@/store/AdminStore';
import { useAuth } from '@/store/AuthStore';
import { notificationsService, settingsService, type AuditFilters } from '@/services/platform';
import { usersService } from '@/services/users';
import { supabaseUrl } from '@/services/supabase';
import { NOTIFICATION_KINDS, type NotificationKind, type SettingRow } from '@/types';
import { cn, formatDateTime, humanize, PLACEHOLDER } from '@/utils';

type Tab = 'general' | 'system' | 'lessons' | 'notifications' | 'permissions' | 'audit' | 'status';

const CATEGORY_COPY: Record<string, { title: string; description: string }> = {
  general: { title: 'Organisation', description: 'Public details shown in the dashboard and on the public website.' },
  system: { title: 'System configuration', description: 'Defaults and limits used across the dashboard.' },
  lessons: { title: 'Lesson tools', description: 'Optional lesson features.' },
};

const NOTIFICATION_COPY: Record<NotificationKind, { label: string; description: string; permission: string }> = {
  account_pending: { label: 'New registrations', description: 'When someone registers and needs approval.', permission: 'users.approve' },
  lesson_submitted: { label: 'Lessons submitted for review', description: 'When an author submits a lesson.', permission: 'lessons.review' },
  lesson_decision: { label: 'Decisions on my lessons', description: 'When your lesson is published or sent back with notes.', permission: 'lessons.create' },
  event_registration: { label: 'Event registrations', description: 'When a participant is registered for an event you can see.', permission: 'registrations.view' },
};

export default function SettingsPage() {
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const tabs = useMemo<TabItem<Tab>[]>(() => [
    { value: 'general', label: 'Organisation' },
    ...(can('settings.view') ? [{ value: 'system' as Tab, label: 'System' }, { value: 'lessons' as Tab, label: 'Lesson tools' }] : []),
    { value: 'notifications', label: 'My notifications' },
    ...(can('permissions.view') ? [{ value: 'permissions' as Tab, label: 'Roles & permissions' }] : []),
    ...(can('audit.view') ? [{ value: 'audit' as Tab, label: 'Audit log' }] : []),
    ...(can('settings.view') ? [{ value: 'status' as Tab, label: 'System status' }] : []),
  ], [can]);
  const requested = params.get('tab') as Tab | null;
  const tab: Tab = tabs.some((t) => t.value === requested) ? requested! : 'general';

  return (
    <>
      <PageHeader title="System Settings" description="Organisation details, configuration, permissions and the audit trail." />
      <div className="mb-6"><Tabs items={tabs} value={tab} onChange={(t) => setParams({ tab: t })} /></div>
      {(tab === 'general' || tab === 'system' || tab === 'lessons') && <SettingsCategory category={tab} />}
      {tab === 'notifications' && <NotificationPreferences />}
      {tab === 'permissions' && <PermissionMatrix />}
      {tab === 'audit' && <AuditLogViewer />}
      {tab === 'status' && <SystemStatus />}
    </>
  );
}

function SettingsCategory({ category }: { category: string }) {
  const { can } = useAuth();
  const { run, busy } = useAction();
  const settings = useAsync(() => settingsService.list(), []);
  const rows = useMemo(() => (settings.data ?? []).filter((s) => s.category === category), [settings.data, category]);
  const [draft, setDraft] = useState<Record<string, unknown>>({});
  useEffect(() => setDraft({}), [settings.data, category]);
  const canEdit = can('settings.manage');
  const changed = rows.filter((r) => r.key in draft && JSON.stringify(draft[r.key]) !== JSON.stringify(r.value));
  const copy = CATEGORY_COPY[category] ?? { title: humanize(category), description: '' };

  const save = async () => {
    for (const r of changed) {
      const ok = await run(() => settingsService.update(r.key, draft[r.key]));
      if (!ok) return settings.reload(); // the failing setting's message is shown; earlier ones were saved
    }
    await run(() => settings.reload(), 'Settings saved.');
  };

  return (
    <Card>
      <CardHeader title={copy.title} description={copy.description}
        actions={canEdit && rows.length > 0 && (<>
          <Button variant="secondary" icon={RotateCcw} disabled={!changed.length || busy} onClick={() => setDraft({})}>Discard</Button>
          <Button icon={Save} disabled={!changed.length || busy} onClick={save}>{busy ? 'Saving…' : 'Save changes'}</Button>
        </>)} />
      {settings.error && <div className="p-5"><LoadError error={settings.error} onRetry={settings.reload} /></div>}
      {changed.length > 0 && <p className="border-b border-amber-100 bg-amber-50 px-5 py-2 text-sm text-amber-800">You have unsaved changes.</p>}
      <ul className="divide-y divide-gray-100">
        {rows.length === 0 && <li className="px-5 py-8 text-center text-sm text-gray-400">{settings.loading ? 'Loading…' : 'No settings available to your role'}</li>}
        {rows.map((r) => <SettingField key={r.key} row={r} value={r.key in draft ? draft[r.key] : r.value} disabled={!canEdit}
          onChange={(v) => setDraft((d) => ({ ...d, [r.key]: v }))} />)}
      </ul>
      {!canEdit && rows.length > 0 && <p className="border-t border-gray-100 px-5 py-3 text-xs text-gray-500">Only Super Admins can change settings.</p>}
    </Card>
  );
}

function SettingField({ row, value, disabled, onChange }: { row: SettingRow; value: unknown; disabled: boolean; onChange: (v: unknown) => void }) {
  return (
    <li className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="flex items-center gap-2 text-sm font-medium text-gray-900">{row.label} {row.is_public && <Badge tone="blue">Public</Badge>}</p>
        <p className="mt-0.5 text-sm text-gray-500">{row.description}</p>
      </div>
      <div className="shrink-0 sm:w-72">
        {row.value_type === 'boolean' ? (
          <div className="flex items-center justify-end gap-3">
            <span className={cn('text-xs font-semibold', value ? 'text-brand-700' : 'text-gray-400')}>{value ? 'ON' : 'OFF'}</span>
            <Toggle checked={!!value} label={row.label} onChange={(v) => !disabled && onChange(v)} />
          </div>
        ) : (
          <TextInput aria-label={row.label} disabled={disabled} type={row.value_type === 'integer' ? 'number' : 'text'}
            value={value === null || value === undefined ? '' : String(value)}
            onChange={(e) => onChange(row.value_type === 'integer' ? (e.target.value === '' ? '' : Number(e.target.value)) : e.target.value)} />
        )}
      </div>
    </li>
  );
}

function NotificationPreferences() {
  const { can } = useAuth();
  const { run } = useAction();
  const prefs = useAsync(() => notificationsService.preferences(), []);
  const kinds = NOTIFICATION_KINDS.filter((k) => can(NOTIFICATION_COPY[k].permission));
  return (
    <Card>
      <CardHeader title="My notifications" description="Choose which in-app notifications you receive. These settings are yours only." />
      {prefs.error && <div className="p-5"><LoadError error={prefs.error} onRetry={prefs.reload} /></div>}
      <ul className="divide-y divide-gray-100">
        {kinds.length === 0 && <li className="px-5 py-8 text-center text-sm text-gray-400">Your role does not receive notifications yet.</li>}
        {kinds.map((k) => {
          const on = prefs.data?.[k] ?? true;
          return (
            <li key={k} className="flex items-center justify-between gap-6 px-5 py-4">
              <div>
                <p className="text-sm font-medium text-gray-900">{NOTIFICATION_COPY[k].label}</p>
                <p className="mt-0.5 text-sm text-gray-500">{NOTIFICATION_COPY[k].description}</p>
              </div>
              <Toggle checked={on} label={NOTIFICATION_COPY[k].label}
                onChange={async (v) => (await run(() => notificationsService.setPreference(k, v), v ? 'Notifications on.' : 'Notifications off.')) && prefs.reload()} />
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

function PermissionMatrix() {
  const { roles } = useAdminStore();
  const data = useAsync(() => usersService.permissions(), []);
  const granted = useMemo(() => new Set((data.data?.grants ?? []).map((g) => `${g.role}|${g.permission}`)), [data.data]);
  const shown = roles.filter((r) => r.role !== 'pending');
  return (
    <Card>
      <CardHeader title="Roles & permissions" description="The fixed permission matrix stored in the database. It changes only through a reviewed migration." />
      {data.error && <div className="p-5"><LoadError error={data.error} onRetry={data.reload} /></div>}
      <div className="grid gap-3 border-b border-gray-100 p-5 sm:grid-cols-2 lg:grid-cols-3">
        {shown.map((r) => (
          <div key={r.role} className="rounded-lg border border-gray-200 p-3">
            <p className="flex items-center gap-2 text-sm font-semibold text-gray-900">{r.label} <Badge tone={r.scope === 'chapter' ? 'blue' : 'gray'}>{r.scope === 'chapter' ? 'Own chapter' : 'Organisation'}</Badge></p>
            <p className="mt-1 text-xs text-gray-500">{r.description}</p>
          </div>
        ))}
      </div>
      <Table>
        <THead><tr><Th>Permission</Th>{shown.map((r) => <Th key={r.role} className="text-center">{r.label}</Th>)}</tr></THead>
        <TBody>
          {(data.data?.permissions ?? []).length === 0 ? <EmptyRow colSpan={shown.length + 1} loading={data.loading} /> :
            data.data!.permissions.map((p) => (
              <Tr key={p.permission}>
                <Td><p className="font-medium text-gray-900">{p.description}</p><p className="font-mono text-xs text-gray-400">{p.permission}</p></Td>
                {shown.map((r) => (
                  <Td key={r.role} className="text-center">
                    {granted.has(`${r.role}|${p.permission}`)
                      ? <Check className="mx-auto h-4 w-4 text-emerald-600" aria-label="Granted" />
                      : <Minus className="mx-auto h-4 w-4 text-gray-300" aria-label="Not granted" />}
                  </Td>
                ))}
              </Tr>
            ))}
        </TBody>
      </Table>
    </Card>
  );
}

const ENTITY_TYPES = ['admin_profile', 'chapter', 'chapter_member', 'event', 'event_task', 'event_lane', 'event_registration', 'event_attendance',
  'lesson', 'lesson_category', 'lesson_material', 'announcement', 'system_setting', 'report', 'audit_log'];

function AuditLogViewer() {
  const [filters, setFilters] = useState<AuditFilters>({});
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<number | null>(null);
  const pageSize = 25;
  const logs = useAsync(() => settingsService.auditLogs(filters, page, pageSize), [JSON.stringify(filters), page]);
  const set = (patch: AuditFilters) => { setFilters((f) => ({ ...f, ...patch })); setPage(1); };
  const total = logs.data?.total ?? 0;

  return (
    <Card>
      <CardHeader title="Audit log" description="Append-only record of administrative actions. Participant details are never stored here." />
      <div className="grid gap-3 border-b border-gray-100 p-5 sm:grid-cols-2 lg:grid-cols-5">
        <TextInput placeholder="Action contains…" aria-label="Action" value={filters.action ?? ''} onChange={(e) => set({ action: e.target.value || undefined })} />
        <Select aria-label="Entity type" value={filters.entityType ?? ''} onChange={(v) => set({ entityType: v || undefined })}
          options={[{ value: '', label: 'All record types' }, ...ENTITY_TYPES.map((t) => ({ value: t, label: humanize(t) }))]} />
        <TextInput placeholder="Actor email contains…" aria-label="Actor" value={filters.actor ?? ''} onChange={(e) => set({ actor: e.target.value || undefined })} />
        <TextInput type="date" aria-label="From" value={filters.from ?? ''} onChange={(e) => set({ from: e.target.value || null })} />
        <TextInput type="date" aria-label="To" value={filters.to ?? ''} onChange={(e) => set({ to: e.target.value || null })} />
      </div>
      {logs.error && <div className="p-5"><LoadError error={logs.error} onRetry={logs.reload} /></div>}
      <Table>
        <THead><tr><Th /><Th>When</Th><Th>Action</Th><Th>Record</Th><Th>Actor</Th><Th>Reason</Th></tr></THead>
        <TBody>
          {(logs.data?.rows ?? []).length === 0 ? <EmptyRow colSpan={6} loading={logs.loading} message="No matching entries" /> :
            logs.data!.rows.flatMap((a) => {
              const rows = [(
                <Tr key={a.id} className="cursor-pointer" onClick={() => setOpen(open === a.id ? null : a.id)}>
                  <Td className="w-8">{open === a.id ? <ChevronDown className="h-4 w-4 text-gray-400" /> : <ChevronRight className="h-4 w-4 text-gray-400" />}</Td>
                  <Td className="whitespace-nowrap text-gray-500">{formatDateTime(a.occurred_at)}</Td>
                  <Td className="font-mono text-xs text-gray-900">{a.action}</Td>
                  <Td className="whitespace-nowrap">{humanize(a.entity_type)}</Td>
                  <Td className="whitespace-nowrap">{a.actor_email ?? <span className="text-gray-400">System</span>}</Td>
                  <Td className="max-w-[240px] truncate text-gray-600">{a.reason ?? PLACEHOLDER}</Td>
                </Tr>
              )];
              if (open === a.id) rows.push(
                <tr key={`${a.id}-d`} className="bg-gray-50/70">
                  <td colSpan={6} className="px-5 py-3">
                    <div className="grid gap-3 text-xs md:grid-cols-3">
                      <JsonBlock title="Before" value={a.old_values} />
                      <JsonBlock title="After" value={a.new_values} />
                      <JsonBlock title="Details" value={{ entity_id: a.entity_id, summary: a.summary, ...a.metadata }} />
                    </div>
                  </td>
                </tr>,
              );
              return rows;
            })}
        </TBody>
      </Table>
      <Pagination page={page} totalPages={Math.max(1, Math.ceil(total / pageSize))} total={total} pageSize={pageSize} onPageChange={setPage} />
    </Card>
  );
}

function JsonBlock({ title, value }: { title: string; value: unknown }) {
  return (
    <div>
      <p className="mb-1 font-semibold text-gray-600">{title}</p>
      <pre className="max-h-48 overflow-auto rounded-lg bg-white p-2 text-[11px] text-gray-700 ring-1 ring-gray-200">{value ? JSON.stringify(value, null, 2) : '—'}</pre>
    </div>
  );
}

function SystemStatus() {
  const { profile, permissions, can } = useAuth();
  const auth = useAsync(() => settingsService.authSettings(), []);
  const migrations = useAsync(() => settingsService.migrations(), []);
  const mismatches = useAsync(() => (can('users.manage_status') ? usersService.suspensionMismatches() : Promise.resolve([])), [can]);
  const row = (k: string, v: ReactNode) => (
    <div className="flex items-center justify-between gap-4 px-5 py-3"><dt className="text-sm text-gray-500">{k}</dt><dd className="text-right text-sm font-medium text-gray-900">{v}</dd></div>
  );
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card>
        <CardHeader title="Connection" />
        <dl className="divide-y divide-gray-100">
          {row('Supabase project', supabaseUrl ? new URL(supabaseUrl).host : PLACEHOLDER)}
          {row('Self-registration', auth.data ? (auth.data.signupEnabled ? <Badge tone="green">Open</Badge> : <Badge>Closed</Badge>) : auth.loading ? '…' : 'Unknown')}
          {row('Email confirmation', auth.data ? (auth.data.emailConfirmation ? <Badge tone="green">Required</Badge> : <Badge tone="amber">Not required</Badge>) : auth.loading ? '…' : 'Unknown')}
          {row('New accounts', 'Always require Super Admin approval')}
          {row('Signed in as', `${profile?.full_name ?? profile?.email ?? PLACEHOLDER} · ${humanize(profile?.role)}`)}
          {row('Your permissions', permissions.size)}
          {row('App version', import.meta.env.MODE === 'production' ? 'Production build' : 'Development build')}
        </dl>
        <p className="border-t border-gray-100 px-5 py-3 text-xs text-gray-500">Self-registration and email confirmation are configured in Supabase → Authentication → Sign In / Providers.</p>
      </Card>
      <Card>
        <CardHeader title="Database migrations" description="Applied in Supabase, oldest first." />
        {migrations.error && <div className="p-5"><LoadError error={migrations.error} onRetry={migrations.reload} /></div>}
        <ul className="divide-y divide-gray-100">
          {(migrations.data ?? []).length === 0 && <li className="px-5 py-6 text-center text-sm text-gray-400">{migrations.loading ? 'Loading…' : 'No migrations recorded'}</li>}
          {(migrations.data ?? []).map((m) => (
            <li key={m.version} className="flex items-center justify-between px-5 py-2.5 text-sm">
              <span><span className="font-mono text-xs text-gray-500">{m.version}</span> <span className="ml-2 text-gray-900">{humanize(m.name)}</span></span>
              <span className="text-xs text-gray-500">{formatDateTime(m.applied_at)}</span>
            </li>
          ))}
        </ul>
      </Card>
      {can('users.manage_status') && (
        <Card className="lg:col-span-2">
          <CardHeader title="Suspension consistency" description="Accounts whose Supabase Auth sign-in block disagrees with their status (for example after an interrupted suspension). Retry the action from the Users page to fix one." />
          {mismatches.error && <div className="p-5"><LoadError error={mismatches.error} onRetry={mismatches.reload} /></div>}
          <ul className="divide-y divide-gray-100">
            {(mismatches.data ?? []).length === 0 && <li className="px-5 py-6 text-center text-sm text-gray-400">{mismatches.loading ? 'Checking…' : 'Everything is consistent'}</li>}
            {(mismatches.data ?? []).map((m) => (
              <li key={m.user_id} className="flex items-center justify-between px-5 py-2.5 text-sm"><span className="text-gray-900">{m.email}</span><span className="text-amber-700">{m.issue}</span></li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

