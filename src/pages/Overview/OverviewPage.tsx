import { useNavigate } from 'react-router-dom';
import {
  ArrowRight, BookOpen, BookOpenCheck, Building2, CalendarCheck, Clock, History, UserCheck, Users, type LucideIcon,
} from 'lucide-react';
import { Button, Card, CardHeader, LoadError, PageHeader } from '@/components/ui';
import { EmptyRow, Table, TBody, Td, Th, THead, Tr } from '@/components/tables/Table';
import { BarList, ColumnChart, monthSeries } from '@/components/charts/Charts';
import { useAsync } from '@/hooks/useAsync';
import { useAdminStore } from '@/store/AdminStore';
import { useAuth } from '@/store/AuthStore';
import { reportsService } from '@/services/platform';
import { chaptersService } from '@/services/chapters';
import { isSchemaMissing } from '@/services/db';
import { formatDateTime, humanize, PLACEHOLDER } from '@/utils';

export function MetricCard({ label, value, icon: Icon, hint, onClick }: { label: string; value: number | string; icon: LucideIcon; hint?: string; onClick?: () => void }) {
  const body = (
    <>
      <div className="flex items-start justify-between">
        <p className="text-sm font-medium text-gray-500">{label}</p>
        <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-50 text-brand-600"><Icon className="h-[18px] w-[18px]" /></span>
      </div>
      <p className="mt-2 text-3xl font-semibold tabular-nums tracking-tight text-gray-900">{value}</p>
      {hint && <p className="mt-1 text-xs text-gray-500">{hint}</p>}
    </>
  );
  return onClick
    ? <button type="button" onClick={onClick} className="rounded-xl border border-gray-200 bg-white p-5 text-left shadow-card transition-colors hover:border-brand-300">{body}</button>
    : <Card className="p-5">{body}</Card>;
}

export default function OverviewPage() {
  const navigate = useNavigate();
  const { can } = useAuth();
  const { lookups } = useAdminStore();
  const overview = useAsync(() => reportsService.dashboard(), []);
  const people = useAsync(
    () => (can('chapters.view')
      ? chaptersService.stats().catch((e) => { if (isSchemaMissing(e)) return []; throw e; }) // no chapters table yet
      : Promise.resolve([])),
    [can],
  );
  const o = overview.data;
  const roleLabel = (r: string) => lookups.roles.find((x) => x.value === r)?.label ?? humanize(r);
  const n = (v: number | null | undefined) => (overview.loading && !o ? '…' : v ?? 0);

  return (
    <>
      <PageHeader title="System Overview"
        description={o?.scope === 'chapter' ? 'A snapshot of your chapter: people, events and lessons.' : 'A snapshot of people, chapters, events and lessons.'} />

      {overview.error && <div className="mb-6"><LoadError error={overview.error} onRetry={overview.reload} /></div>}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard label="Total users" value={n(o?.users.total)} icon={Users} />
        <MetricCard label="Active users" value={n(o?.users.active)} icon={UserCheck} />
        {o?.pending_approvals !== null && o?.pending_approvals !== undefined
          ? <MetricCard label="Pending approvals" value={o.pending_approvals} icon={Clock} hint={o.pending_approvals ? 'Waiting for a Super Admin' : 'Nothing to review'} onClick={() => navigate('/users')} />
          : <MetricCard label="Active chapters" value={n(o?.chapters.active)} icon={Building2} />}
        <MetricCard label="Total chapters" value={n(o?.chapters.total)} icon={Building2} onClick={can('chapters.view') ? () => navigate('/chapters') : undefined} />
        {o?.events && <MetricCard label="Active camps & events" value={o.events.active} icon={CalendarCheck} hint={`${o.events.draft} draft`} onClick={() => navigate('/camps')} />}
        {o?.lessons && <MetricCard label="Total lessons" value={o.lessons.total} icon={BookOpen} hint={`${o.lessons.in_review} in review · ${o.lessons.draft} draft`} onClick={() => navigate('/lessons')} />}
        {o?.lessons && <MetricCard label="Published lessons" value={o.lessons.published} icon={BookOpenCheck} onClick={() => navigate('/lessons')} />}
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Users by role" description={o?.scope === 'chapter' ? 'People in your chapter' : 'All admin accounts'} />
          <div className="p-5">
            <BarList caption="Users by role"
              data={Object.entries(o?.users.by_role ?? {}).map(([r, v]) => ({ label: roleLabel(r), value: v })).sort((a, b) => b.value - a.value)} />
          </div>
        </Card>
        {o?.events ? (
          <Card>
            <CardHeader title="Events by month" description="Draft and published events by start month, last 6 and next 6 months" />
            <div className="p-5"><ColumnChart caption="Events by start month" data={monthSeries(o.events.by_month)} valueLabel="Events" /></div>
          </Card>
        ) : o?.lessons ? (
          <Card>
            <CardHeader title="Lessons by status" />
            <div className="p-5"><BarList caption="Lessons by status" data={[
              { label: 'Published', value: o.lessons.published }, { label: 'In review', value: o.lessons.in_review }, { label: 'Draft', value: o.lessons.draft },
            ]} /></div>
          </Card>
        ) : null}
      </div>

      {can('chapters.view') && (
        <Card className="mt-6">
          <CardHeader title="People by Chapter" description="Leadership and headcount for each chapter." />
          {people.error && <div className="p-5"><LoadError error={people.error} onRetry={people.reload} /></div>}
          <Table>
            <THead>
              <tr><Th>Chapter</Th><Th>Chapter Head</Th><Th className="text-center">Members</Th><Th className="text-center">Lead Learners</Th>
                <Th className="text-center">Curriculum Evaluators</Th><Th className="text-center">Active</Th><Th className="text-center">Upcoming events</Th><Th className="text-right">Actions</Th></tr>
            </THead>
            <TBody>
              {(people.data ?? []).filter((c) => c.status === 'active').length === 0 ? (
                <EmptyRow colSpan={8} loading={people.loading} message="No active chapters yet" />
              ) : (people.data ?? []).filter((c) => c.status === 'active').map((ch) => (
                <Tr key={ch.chapter_id}>
                  <Td><p className="font-medium text-gray-900">{ch.name}</p>{ch.location && <p className="text-xs text-gray-500">{ch.location}</p>}</Td>
                  <Td>{ch.head_name || PLACEHOLDER}</Td>
                  <Td className="text-center font-medium tabular-nums">{ch.members}</Td>
                  <Td className="text-center font-medium tabular-nums">{ch.lead_learners}</Td>
                  <Td className="text-center font-medium tabular-nums">{ch.curriculum_evaluators}</Td>
                  <Td className="text-center font-medium tabular-nums">{ch.active_members}</Td>
                  <Td className="text-center font-medium tabular-nums">{ch.events_upcoming}</Td>
                  <Td className="text-right">
                    <Button size="sm" variant="secondary" icon={ArrowRight} onClick={() => navigate(`/chapters?chapter=${ch.chapter_id}`)}>Open</Button>
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        </Card>
      )}

      {o?.recent_activity && (
        <Card className="mt-6">
          <CardHeader title={<span className="flex items-center gap-2"><History className="h-4 w-4 text-gray-400" /> Recent activity</span>}
            actions={<Button size="sm" variant="ghost" onClick={() => navigate('/settings?tab=audit')}>View audit log</Button>} />
          <ul className="divide-y divide-gray-100">
            {o.recent_activity.length === 0 && <li className="px-5 py-6 text-center text-sm text-gray-400">No activity yet</li>}
            {o.recent_activity.map((a) => (
              <li key={a.id} className="flex flex-col gap-0.5 px-5 py-2.5 text-sm sm:flex-row sm:items-center sm:justify-between">
                <span className="text-gray-900">{humanize(a.action.replace('.', '_'))} <span className="text-gray-400">· {humanize(a.entity_type)}</span></span>
                <span className="text-xs text-gray-500">{a.actor_email ?? 'System'} · {formatDateTime(a.occurred_at)}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}
