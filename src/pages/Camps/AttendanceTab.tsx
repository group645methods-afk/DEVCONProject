import { useEffect, useMemo, useState } from 'react';
import { Save } from 'lucide-react';
import { Button, Card, CardHeader, EmptyState, LoadError, Select } from '@/components/ui';
import { EmptyRow, Table, TBody, Td, Th, THead, Tr } from '@/components/tables/Table';
import { useAsync } from '@/hooks/useAsync';
import { useAction } from '@/hooks/useAction';
import { useAdminStore } from '@/store/AdminStore';
import { useAuth } from '@/store/AuthStore';
import { eventsService } from '@/services/events';
import type { AttendanceRow, EventRow } from '@/types';
import { cn, datesBetween, formatDate } from '@/utils';

type Mark = AttendanceRow['status'] | null;

export function AttendanceTab({ event }: { event: EventRow }) {
  const { can } = useAuth();
  const { lookups } = useAdminStore();
  const { run, busy } = useAction();
  const regs = useAsync(() => eventsService.registrations(event.id), [event.id]);
  const attendance = useAsync(() => eventsService.attendance(event.id), [event.id]);
  const dates = useMemo(() => (event.starts_at && event.ends_at ? datesBetween(event.starts_at, event.ends_at) : []), [event.starts_at, event.ends_at]);
  const [date, setDate] = useState(dates[0] ?? '');
  const [draft, setDraft] = useState<Record<string, Mark>>({});
  const canRecord = can('attendance.manage') && event.status !== 'archived';

  const confirmed = useMemo(() => (regs.data ?? []).filter((r) => r.status === 'confirmed'), [regs.data]);
  const saved = useMemo(() => {
    const m: Record<string, Mark> = {};
    for (const a of attendance.data ?? []) if (a.session_date === date) m[a.registration_id] = a.status;
    return m;
  }, [attendance.data, date]);

  useEffect(() => setDraft({}), [date]);
  useEffect(() => {
    if (!date && dates[0]) setDate(dates[0]);
  }, [dates, date]);

  if (!dates.length) {
    return <Card><EmptyState title="Set the event dates first" description="Attendance is recorded per day between the event's start and end dates." /></Card>;
  }

  const value = (id: string): Mark => (id in draft ? draft[id] : saved[id] ?? null);
  const changed = Object.entries(draft).filter(([id, v]) => v !== (saved[id] ?? null));
  const summary = lookups.attendanceStatuses.map((o) => ({ ...o, n: confirmed.filter((r) => value(r.id) === o.value).length }));

  return (
    <Card>
      <CardHeader
        title="Attendance"
        description="Only confirmed participants appear here."
        actions={<>
          <Select className="w-48" aria-label="Session date" value={date} onChange={setDate}
            options={dates.map((d) => ({ value: d, label: formatDate(d) }))} />
          {canRecord && (
            <Button icon={Save} disabled={!changed.length || busy}
              onClick={async () => {
                const entries = changed.map(([registration_id, status]) => ({ registration_id, status }));
                if (await run(() => eventsService.recordAttendance(event.id, date, entries), `Attendance saved for ${formatDate(date)}.`)) {
                  setDraft({});
                  await attendance.reload();
                }
              }}>
              Save{changed.length ? ` (${changed.length})` : ''}
            </Button>
          )}
        </>}
      />
      <div className="flex flex-wrap gap-2 border-b border-gray-100 px-5 py-3 text-sm">
        {summary.map((s) => (
          <span key={s.value} className="rounded-lg bg-gray-50 px-3 py-1 text-gray-600">{s.label}: <span className="font-semibold text-gray-900">{s.n}</span></span>
        ))}
        <span className="rounded-lg bg-gray-50 px-3 py-1 text-gray-600">Not marked: <span className="font-semibold text-gray-900">{confirmed.filter((r) => !value(r.id)).length}</span></span>
      </div>
      {(regs.error || attendance.error) && <div className="p-5"><LoadError error={(regs.error ?? attendance.error)!} onRetry={() => { void regs.reload(); void attendance.reload(); }} /></div>}
      <Table>
        <THead><tr><Th>Participant</Th><Th>Status</Th></tr></THead>
        <TBody>
          {confirmed.length === 0 ? <EmptyRow colSpan={2} loading={regs.loading} message="No confirmed participants" /> : confirmed.map((r) => (
            <Tr key={r.id}>
              <Td className="font-medium text-gray-900">{r.participant_name}</Td>
              <Td>
                <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={`Attendance for ${r.participant_name}`}>
                  {lookups.attendanceStatuses.map((o) => {
                    const on = value(r.id) === o.value;
                    return (
                      <button key={o.value} type="button" role="radio" aria-checked={on} disabled={!canRecord}
                        onClick={() => setDraft((d) => ({ ...d, [r.id]: on ? null : (o.value as Mark) }))}
                        className={cn('rounded-lg px-3 py-1 text-xs font-medium ring-1 ring-inset transition-colors disabled:cursor-not-allowed',
                          on ? 'bg-brand-600 text-white ring-brand-600' : 'bg-white text-gray-600 ring-gray-200 hover:bg-gray-50')}>
                        {o.label}
                      </button>
                    );
                  })}
                </div>
              </Td>
            </Tr>
          ))}
        </TBody>
      </Table>
    </Card>
  );
}
