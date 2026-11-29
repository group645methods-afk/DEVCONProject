import { useState } from 'react';
import { Download } from 'lucide-react';
import { Button, Card, CardHeader, LoadError, NoAccess, PageHeader, StatusBadge, TextInput } from '@/components/ui';
import { EmptyRow, Table, TBody, Td, Th, THead, Tr } from '@/components/tables/Table';
import { BarList } from '@/components/charts/Charts';
import { useAsync } from '@/hooks/useAsync';
import { useAction } from '@/hooks/useAction';
import { useAdminStore } from '@/store/AdminStore';
import { useAuth } from '@/store/AuthStore';
import { reportsService, type DateRange } from '@/services/platform';
import { downloadCsv, formatDate, humanize, PLACEHOLDER } from '@/utils';
import { MetricCard } from '../Overview/OverviewPage';
import { BookOpenCheck, CalendarCheck, ClipboardList, Percent, UserCheck, Users } from 'lucide-react';

const PRESETS: { label: string; days: number | null }[] = [
  { label: 'All time', days: null }, { label: 'Last 30 days', days: 30 }, { label: 'Last 90 days', days: 90 }, { label: 'Last 12 months', days: 365 },
];

const iso = (d: Date) => d.toISOString().slice(0, 10);
const pct = (v: number | null | undefined) => (v === null || v === undefined ? PLACEHOLDER : `${v}%`);

/** Aggregates only: these reports never contain participant names or contact details. */
export default function ReportsPage() {
  const { can } = useAuth();
  const { lookups } = useAdminStore();
  const { run } = useAction();
  const [range, setRange] = useState<DateRange>({ from: null, to: null });
  const key = `${range.from}|${range.to}`;
  const overview = useAsync(() => reportsService.overview(range), [key]);
  const chapters = useAsync(() => reportsService.chapters(range), [key]);
  const events = useAsync(() => reportsService.events(range), [key]);
  const lessons = useAsync(() => reportsService.lessons(range), [key]);

  if (!can('reports.view')) return <NoAccess permission="reports.view" />;

  const o = overview.data;
  const canExport = can('reports.export');
  const suffix = `${range.from ?? 'start'}_to_${range.to ?? 'today'}`;
  const exportCsv = (report: 'overview' | 'chapters' | 'events' | 'lessons', build: () => void) =>
    run(async () => {
      await reportsService.recordExport(report, range); // enforces reports.export and audits the export
      build();
    }, 'Report exported.');

  const ExportButton = ({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) =>
    canExport ? <Button size="sm" variant="secondary" icon={Download} onClick={onClick} disabled={disabled}>Export CSV</Button> : null;

  const roleLabel = (r: string) => lookups.roles.find((x) => x.value === r)?.label ?? humanize(r);

  return (
    <>
      <PageHeader title="Reports & Analytics"
        description={o?.scope === 'chapter' ? 'Aggregate figures for your chapter.' : 'Aggregate figures across the organisation. No participant details are included.'} />

      <Card className="mb-6 flex flex-col gap-3 p-4 lg:flex-row lg:items-end">
        <div className="flex flex-wrap gap-2">
          {PRESETS.map((p) => {
            const from = p.days ? iso(new Date(Date.now() - p.days * 86_400_000)) : null;
            const active = range.from === from && (p.days ? range.to === iso(new Date()) : range.to === null);
            return (
              <Button key={p.label} size="sm" variant={active ? 'primary' : 'secondary'}
                onClick={() => setRange({ from, to: p.days ? iso(new Date()) : null })}>{p.label}</Button>
            );
          })}
        </div>
        <div className="flex items-end gap-2 lg:ml-auto">
          <label className="text-xs text-gray-500">From<TextInput type="date" value={range.from ?? ''} max={range.to ?? undefined} onChange={(e) => setRange((r) => ({ ...r, from: e.target.value || null }))} /></label>
          <label className="text-xs text-gray-500">To<TextInput type="date" value={range.to ?? ''} min={range.from ?? undefined} onChange={(e) => setRange((r) => ({ ...r, to: e.target.value || null }))} /></label>
        </div>
      </Card>
      <p className="-mt-4 mb-6 text-xs text-gray-500">Events and registrations are filtered by event start date; lessons by publication date; new users by registration date. Totals for users and lessons are current.</p>

      {overview.error && <div className="mb-6"><LoadError error={overview.error} onRetry={overview.reload} /></div>}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <MetricCard label="Total users" value={o?.users.total ?? '…'} icon={Users} hint={o ? `${o.users.new_in_range} registered in range · ${o.users.pending} pending` : undefined} />
        <MetricCard label="Active users" value={o?.users.active ?? '…'} icon={UserCheck} hint={o ? `${o.users.disabled} disabled` : undefined} />
        <MetricCard label="Events" value={o?.events.total ?? '…'} icon={CalendarCheck} hint={o ? `${o.events.published} published · ${o.events.upcoming} upcoming` : undefined} />
        <MetricCard label="Registrations" value={o?.registrations.total ?? '…'} icon={ClipboardList}
          hint={o ? `${o.registrations.confirmed} confirmed · ${o.registrations.waitlisted} waitlisted · ${o.registrations.cancelled} cancelled` : undefined} />
        <MetricCard label="Attendance rate" value={o ? pct(o.attendance.rate) : '…'} icon={Percent} hint={o ? `${o.attendance.attended} of ${o.attendance.records} session records` : undefined} />
        <MetricCard label="Lessons published" value={o?.lessons.published ?? '…'} icon={BookOpenCheck}
          hint={o ? `${o.lessons.published_in_range} in range · ${o.lessons.in_review} in review${o.lessons.avg_review_hours !== null ? ` · ${o.lessons.avg_review_hours} h avg review` : ''}` : undefined} />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Users by role" actions={<ExportButton disabled={!o} onClick={() => exportCsv('overview', () =>
            downloadCsv(`users-by-role_${suffix}.csv`, ['Role', 'Users'], Object.entries(o!.users.by_role).map(([r, v]) => [roleLabel(r), v])))} />} />
          <div className="p-5"><BarList caption="Users by role" data={Object.entries(o?.users.by_role ?? {}).map(([r, v]) => ({ label: roleLabel(r), value: v })).sort((a, b) => b.value - a.value)} /></div>
        </Card>
        <Card>
          <CardHeader title="Registrations by status" description="Events starting in the selected range" />
          <div className="p-5"><BarList caption="Registrations by status" data={o ? [
            { label: 'Confirmed', value: o.registrations.confirmed }, { label: 'Pending', value: o.registrations.pending },
            { label: 'Waitlisted', value: o.registrations.waitlisted }, { label: 'Cancelled', value: o.registrations.cancelled },
          ] : []} empty="No registrations in this range" /></div>
        </Card>
      </div>

      <Card className="mt-6">
        <CardHeader title="Chapter performance" actions={<ExportButton disabled={!chapters.data?.length} onClick={() => exportCsv('chapters', () =>
          downloadCsv(`chapters_${suffix}.csv`,
            ['Chapter', 'Status', 'Head', 'Members', 'Active members', 'Lead learners', 'Events', 'Published events', 'Registrations', 'Confirmed', 'Attendance records', 'Attended', 'Attendance rate %', 'Published lessons assigned'],
            chapters.data!.map((c) => [c.name, c.status, c.head_name, c.members, c.active_members, c.lead_learners, c.events, c.published_events, c.registrations, c.confirmed, c.attendance_records, c.attended, c.attendance_rate, c.lessons_assigned])))} />} />
        {chapters.error && <div className="p-5"><LoadError error={chapters.error} onRetry={chapters.reload} /></div>}
        <Table>
          <THead><tr><Th>Chapter</Th><Th>Head</Th><Th className="text-right">Members</Th><Th className="text-right">Lead learners</Th><Th className="text-right">Events</Th><Th className="text-right">Registrations</Th><Th className="text-right">Confirmed</Th><Th className="text-right">Attendance</Th></tr></THead>
          <TBody>
            {(chapters.data ?? []).length === 0 ? <EmptyRow colSpan={8} loading={chapters.loading} /> : chapters.data!.map((c) => (
              <Tr key={c.chapter_id}>
                <Td className="font-medium text-gray-900">{c.name}{c.status === 'archived' && <span className="ml-2 text-xs text-gray-400">archived</span>}</Td>
                <Td>{c.head_name ?? PLACEHOLDER}</Td>
                <Td className="text-right tabular-nums">{c.members}</Td>
                <Td className="text-right tabular-nums">{c.lead_learners}</Td>
                <Td className="text-right tabular-nums">{c.events}</Td>
                <Td className="text-right tabular-nums">{c.registrations}</Td>
                <Td className="text-right tabular-nums">{c.confirmed}</Td>
                <Td className="text-right tabular-nums">{pct(c.attendance_rate)}</Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      </Card>

      <Card className="mt-6">
        <CardHeader title="Camps and events" description="Registration and attendance summaries (counts only)"
          actions={<ExportButton disabled={!events.data?.length} onClick={() => exportCsv('events', () =>
            downloadCsv(`events_${suffix}.csv`,
              ['Event', 'Chapter', 'Category', 'Status', 'Starts', 'Capacity', 'Registrations', 'Confirmed', 'Waitlisted', 'Cancelled', 'Attendance records', 'Attended', 'Attendance rate %'],
              events.data!.map((e) => [e.title, e.chapter_name ?? 'Organisation-wide', e.category, e.status, e.starts_at?.slice(0, 10), e.capacity, e.registrations, e.confirmed, e.waitlisted, e.cancelled, e.attendance_records, e.attended, e.attendance_rate])))} />} />
        {events.error && <div className="p-5"><LoadError error={events.error} onRetry={events.reload} /></div>}
        <Table>
          <THead><tr><Th>Event</Th><Th>Chapter</Th><Th>Status</Th><Th>Starts</Th><Th className="text-right">Capacity</Th><Th className="text-right">Confirmed</Th><Th className="text-right">Waitlisted</Th><Th className="text-right">Attendance</Th></tr></THead>
          <TBody>
            {(events.data ?? []).length === 0 ? <EmptyRow colSpan={8} loading={events.loading} message="No events in this range" /> : events.data!.map((e) => (
              <Tr key={e.event_id}>
                <Td className="font-medium text-gray-900">{e.title}</Td>
                <Td>{e.chapter_name ?? 'Organisation-wide'}</Td>
                <Td><StatusBadge value={e.status} options={lookups.eventStatuses} /></Td>
                <Td className="whitespace-nowrap">{formatDate(e.starts_at)}</Td>
                <Td className="text-right tabular-nums">{e.capacity ?? PLACEHOLDER}</Td>
                <Td className="text-right tabular-nums">{e.confirmed}</Td>
                <Td className="text-right tabular-nums">{e.waitlisted}</Td>
                <Td className="text-right tabular-nums">{pct(e.attendance_rate)}</Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      </Card>

      <Card className="mt-6">
        <CardHeader title="Lessons by category" description="Current status; 'Published in range' uses the publication date"
          actions={<ExportButton disabled={!lessons.data?.length} onClick={() => exportCsv('lessons', () =>
            downloadCsv(`lessons_${suffix}.csv`, ['Category', 'Draft', 'In review', 'Published', 'Archived', 'Published in range'],
              lessons.data!.map((l) => [l.category, l.draft, l.in_review, l.published, l.archived, l.published_in_range])))} />} />
        {lessons.error && <div className="p-5"><LoadError error={lessons.error} onRetry={lessons.reload} /></div>}
        <Table>
          <THead><tr><Th>Category</Th><Th className="text-right">Draft</Th><Th className="text-right">In review</Th><Th className="text-right">Published</Th><Th className="text-right">Archived</Th><Th className="text-right">Published in range</Th></tr></THead>
          <TBody>
            {(lessons.data ?? []).length === 0 ? <EmptyRow colSpan={6} loading={lessons.loading} message="No lessons yet" /> : lessons.data!.map((l) => (
              <Tr key={l.category_id ?? 'none'}>
                <Td className="font-medium text-gray-900">{l.category}</Td>
                <Td className="text-right tabular-nums">{l.draft}</Td>
                <Td className="text-right tabular-nums">{l.in_review}</Td>
                <Td className="text-right tabular-nums">{l.published}</Td>
                <Td className="text-right tabular-nums">{l.archived}</Td>
                <Td className="text-right tabular-nums">{l.published_in_range}</Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      </Card>
    </>
  );
}
