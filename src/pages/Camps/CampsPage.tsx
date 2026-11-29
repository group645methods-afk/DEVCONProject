import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Eye, Plus } from 'lucide-react';
import { Badge, Button, Card, LoadError, NoAccess, PageHeader, Pagination, ProgressBar, SearchInput, Select, StatusBadge } from '@/components/ui';
import { EmptyRow, Table, TBody, Td, Th, THead, Tr } from '@/components/tables/Table';
import { useAsync } from '@/hooks/useAsync';
import { usePagination } from '@/hooks/usePagination';
import { useChapterOptions } from '@/hooks/useOptions';
import { useAdminStore } from '@/store/AdminStore';
import { useAuth } from '@/store/AuthStore';
import { eventsService } from '@/services/events';
import { settingsService } from '@/services/platform';
import { LANES, type EventRow, type Lane, type LaneSummary } from '@/types';
import { chapterName, findOption, formatDate, humanize, PLACEHOLDER } from '@/utils';
import { EventFormModal } from './EventFormModal';

const LANE_COLUMNS: { key: Lane; label: string }[] = LANES.map((l) => ({ key: l, label: `${humanize(l)} Status` }));
const COLUMN_COUNT = 7 + LANE_COLUMNS.length;

export default function CampsPage() {
  const { can } = useAuth();
  const { chapters, lookups } = useAdminStore();
  const chapterOptions = useChapterOptions({ includeArchived: true });
  const navigate = useNavigate();
  const events = useAsync(() => eventsService.list(), []);
  const lanes = useAsync(() => eventsService.laneSummaries(), []);
  const defaultCapacity = useAsync(async () => {
    const rows = await settingsService.list().catch(() => []);
    const v = rows.find((r) => r.key === 'default_event_capacity')?.value;
    return typeof v === 'number' ? v : null;
  }, []);
  const [query, setQuery] = useState('');
  const [chapterFilter, setChapterFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [when, setWhen] = useState<'all' | 'upcoming' | 'past'>('all');
  const [formOpen, setFormOpen] = useState(false);

  const lanesByEvent = useMemo(() => {
    const m = new Map<string, Map<Lane, LaneSummary>>();
    for (const l of lanes.data ?? []) {
      if (!m.has(l.event_id)) m.set(l.event_id, new Map());
      m.get(l.event_id)!.set(l.lane, l);
    }
    return m;
  }, [lanes.data]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const now = new Date().toISOString();
    return (events.data ?? []).filter((e: EventRow) =>
      (!chapterFilter || (chapterFilter === '__org__' ? e.chapter_id === null : e.chapter_id === chapterFilter)) &&
      (!statusFilter ? e.status !== 'archived' : e.status === statusFilter) &&
      (!categoryFilter || e.category === categoryFilter) &&
      (when === 'all' || (when === 'upcoming' ? (e.ends_at ?? e.starts_at ?? now) >= now : (e.ends_at ?? now) < now)) &&
      (!q || e.title.toLowerCase().includes(q) || e.location.toLowerCase().includes(q)));
  }, [events.data, query, chapterFilter, statusFilter, categoryFilter, when]);

  const { page, setPage, totalPages, pageItems, total, pageSize } = usePagination(filtered, 10);

  if (!can('events.view')) return <NoAccess permission="events.view" />;

  return (
    <>
      <PageHeader
        title="Camps and Events"
        description="Plan events, take registrations, record attendance and track readiness across every lane."
        actions={can('events.manage') && <Button icon={Plus} onClick={() => setFormOpen(true)}>New Event</Button>}
      />

      <Card>
        <div className="grid gap-3 border-b border-gray-100 p-5 sm:grid-cols-2 lg:grid-cols-5">
          <SearchInput value={query} onChange={(v) => { setQuery(v); setPage(1); }} placeholder="Search events" className="lg:col-span-1" />
          <Select aria-label="Filter by chapter" value={chapterFilter} onChange={(v) => { setChapterFilter(v); setPage(1); }}
            options={[{ value: '', label: 'All chapters' }, { value: '__org__', label: 'Organisation-wide' }, ...chapterOptions]} />
          <Select aria-label="Filter by status" value={statusFilter} onChange={(v) => { setStatusFilter(v); setPage(1); }}
            options={[{ value: '', label: 'Draft & published' }, ...lookups.eventStatuses]} />
          <Select aria-label="Filter by category" value={categoryFilter} onChange={(v) => { setCategoryFilter(v); setPage(1); }}
            options={[{ value: '', label: 'All categories' }, ...lookups.eventCategories]} />
          <Select aria-label="Filter by date" value={when} onChange={(v) => { setWhen(v as typeof when); setPage(1); }}
            options={[{ value: 'all', label: 'Any date' }, { value: 'upcoming', label: 'Upcoming & ongoing' }, { value: 'past', label: 'Past' }]} />
        </div>

        {(events.error || lanes.error) && <div className="p-5"><LoadError error={(events.error ?? lanes.error)!} onRetry={() => { void events.reload(); void lanes.reload(); }} /></div>}

        <Table>
          <THead>
            <tr>
              <Th>Event</Th>
              <Th>Chapter</Th>
              <Th>Dates</Th>
              <Th>Status</Th>
              <Th>Level</Th>
              <Th className="min-w-[170px]">Overall Readiness</Th>
              {LANE_COLUMNS.map((c) => <Th key={c.key}>{c.label}</Th>)}
              <Th className="text-right">Actions</Th>
            </tr>
          </THead>
          <TBody>
            {total === 0 ? (
              <EmptyRow colSpan={COLUMN_COUNT} loading={events.loading} message={(events.data ?? []).length ? 'No events match these filters' : 'No events yet'} />
            ) : (
              pageItems.map((ev) => {
                const ln = lanesByEvent.get(ev.id);
                const totals = [...(ln?.values() ?? [])].reduce((a, l) => ({ done: a.done + l.done, total: a.total + l.total }), { done: 0, total: 0 });
                return (
                  <Tr key={ev.id} className="cursor-pointer" onClick={() => navigate(`/camps/${ev.id}`)}>
                    <Td className="min-w-[200px]">
                      <p className="font-medium text-gray-900">{ev.title}</p>
                      <p className="text-xs text-gray-500">{findOption(lookups.eventCategories, ev.category)?.label ?? ev.category}{ev.location && ` · ${ev.location}`}</p>
                    </Td>
                    <Td className="whitespace-nowrap">{ev.chapter_id ? chapterName(chapters, ev.chapter_id) : 'Organisation-wide'}</Td>
                    <Td className="whitespace-nowrap text-gray-600">{ev.starts_at ? formatDate(ev.starts_at) : PLACEHOLDER}{ev.ends_at && ev.ends_at.slice(0, 10) !== ev.starts_at?.slice(0, 10) && ` – ${formatDate(ev.ends_at)}`}</Td>
                    <Td><StatusBadge value={ev.status} options={lookups.eventStatuses} /></Td>
                    <Td>{ev.level ? <Badge tone="blue">{findOption(lookups.eventLevels, ev.level)?.label ?? ev.level}</Badge> : PLACEHOLDER}</Td>
                    <Td>
                      <p className="mb-1.5 whitespace-nowrap text-xs font-medium text-gray-600">{totals.done} of {totals.total} tasks done</p>
                      <ProgressBar percent={totals.total ? (totals.done / totals.total) * 100 : 0} size="sm" />
                    </Td>
                    {LANE_COLUMNS.map((c) => (
                      <Td key={c.key}><StatusBadge value={ln?.get(c.key)?.status} options={lookups.readinessStatuses} /></Td>
                    ))}
                    <Td className="text-right">
                      <Button size="sm" variant="secondary" icon={Eye} onClick={(e) => { e.stopPropagation(); navigate(`/camps/${ev.id}`); }}>View</Button>
                    </Td>
                  </Tr>
                );
              })
            )}
          </TBody>
        </Table>
        <Pagination page={page} totalPages={totalPages} total={total} pageSize={pageSize} onPageChange={setPage} />
      </Card>

      <EventFormModal open={formOpen} event={null} defaultCapacity={defaultCapacity.data ?? null} onClose={() => setFormOpen(false)}
        onSaved={(e) => navigate(`/camps/${e.id}`)} />
    </>
  );
}
