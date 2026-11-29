import { useMemo, useState } from 'react';
import { Check, Pencil, Plus, Trash2, X } from 'lucide-react';
import { Card, CardHeader, ConfirmDialog, LoadError, ProgressBar, Select, StatusBadge, TextInput, Button } from '@/components/ui';
import { useAsync } from '@/hooks/useAsync';
import { useAction } from '@/hooks/useAction';
import { withPlaceholder } from '@/hooks/useOptions';
import { useAdminStore } from '@/store/AdminStore';
import { useAuth } from '@/store/AuthStore';
import { eventsService } from '@/services/events';
import { LANES, type EventRow, type Lane, type ReadinessTask } from '@/types';
import { formatDate, humanize } from '@/utils';

/** The four readiness lanes (curriculum, operations, finance, volunteers) with owners and tasks. */
export function ReadinessTab({ event }: { event: EventRow }) {
  const { can } = useAuth();
  const { users } = useAdminStore();
  const canManage = can('events.manage') && event.status !== 'archived';
  const lanes = useAsync(() => eventsService.laneSummaries([event.id]), [event.id]);
  const tasks = useAsync(() => eventsService.tasks(event.id), [event.id]);
  const owners = useAsync(() => (canManage ? eventsService.ownerCandidates(event.id) : Promise.resolve([])), [event.id, canManage]);
  const refresh = async () => { await Promise.all([lanes.reload(), tasks.reload()]); };

  const ownerName = (id: string | null) =>
    id ? owners.data?.find((o) => o.user_id === id)?.full_name ?? users.find((u) => u.id === id)?.name ?? 'Assigned' : 'Unassigned';

  return (
    <div className="space-y-4">
      {(lanes.error || tasks.error) && <LoadError error={(lanes.error ?? tasks.error)!} onRetry={refresh} />}
      <div className="grid gap-4 lg:grid-cols-2">
        {LANES.map((lane) => (
          <LaneCard key={lane} lane={lane} event={event}
            summary={lanes.data?.find((l) => l.lane === lane)}
            tasks={(tasks.data ?? []).filter((t) => t.lane === lane)}
            ownerName={ownerName(lanes.data?.find((l) => l.lane === lane)?.owner_id ?? null)}
            ownerOptions={(owners.data ?? []).map((o) => ({ value: o.user_id, label: o.full_name ?? 'Unnamed' }))}
            canManage={canManage}
            onChanged={refresh} />
        ))}
      </div>
    </div>
  );
}

function LaneCard({ lane, event, summary, tasks, ownerName, ownerOptions, canManage, onChanged }: {
  lane: Lane; event: EventRow; summary?: { owner_id: string | null; total: number; done: number; status: string };
  tasks: ReadinessTask[]; ownerName: string; ownerOptions: { value: string; label: string }[]; canManage: boolean; onChanged: () => Promise<void>;
}) {
  const { lookups } = useAdminStore();
  const { run, busy } = useAction();
  const [newTitle, setNewTitle] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editDue, setEditDue] = useState('');
  const [deleting, setDeleting] = useState<ReadinessTask | null>(null);
  const percent = summary && summary.total ? (summary.done / summary.total) * 100 : 0;
  const sorted = useMemo(() => [...tasks].sort((a, b) => a.sort_order - b.sort_order), [tasks]);

  return (
    <Card>
      <CardHeader
        title={<span className="flex items-center gap-2">{humanize(lane)} <StatusBadge value={summary?.status ?? 'not_started'} options={lookups.readinessStatuses} /></span>}
        description={`${summary?.done ?? 0} of ${summary?.total ?? 0} tasks done`}
        actions={canManage ? (
          <Select size="sm" className="w-48" aria-label={`${humanize(lane)} lane owner`} value={summary?.owner_id ?? ''}
            options={withPlaceholder(ownerOptions, 'Unassigned')}
            onChange={async (v) => (await run(() => eventsService.setLaneOwner(event.id, lane, v || null), 'Lane owner updated.')) && onChanged()} />
        ) : <span className="text-sm text-gray-500">Owner: <span className="font-medium text-gray-800">{ownerName}</span></span>}
      />
      <div className="px-5 pt-4"><ProgressBar percent={percent} size="sm" /></div>
      <ul className="divide-y divide-gray-100 px-5 py-2">
        {sorted.length === 0 && <li className="py-3 text-sm text-gray-400">No tasks yet</li>}
        {sorted.map((t) => (
          <li key={t.id} className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-center">
            {editing === t.id ? (
              <div className="flex flex-1 flex-wrap items-center gap-2">
                <TextInput className="min-w-[160px] flex-1" value={editTitle} onChange={(e) => setEditTitle(e.target.value)} aria-label="Task title" maxLength={200} />
                <TextInput type="date" className="w-40" value={editDue} onChange={(e) => setEditDue(e.target.value)} aria-label="Due date" />
                <Button size="sm" icon={Check} disabled={busy || editTitle.trim().length < 2} aria-label="Save task"
                  onClick={async () => {
                    if (await run(() => eventsService.saveTask(t.id, event.id, lane, editTitle.trim(), t.status, t.notes, editDue || null), 'Task updated.')) {
                      setEditing(null);
                      await onChanged();
                    }
                  }} />
                <Button size="sm" variant="ghost" icon={X} onClick={() => setEditing(null)} aria-label="Cancel" />
              </div>
            ) : (
              <>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-gray-900">{t.title}</p>
                  {t.due_date && <p className="text-xs text-gray-500">Due {formatDate(t.due_date)}</p>}
                </div>
                {canManage ? (
                  <div className="flex items-center gap-1">
                    <Select size="sm" className="w-36" aria-label={`Status of ${t.title}`} value={t.status} options={lookups.taskStatuses}
                      onChange={async (v) => (await run(() => eventsService.saveTask(t.id, event.id, lane, t.title, v, t.notes, t.due_date))) && onChanged()} />
                    <Button size="sm" variant="ghost" icon={Pencil} aria-label={`Edit ${t.title}`}
                      onClick={() => { setEditing(t.id); setEditTitle(t.title); setEditDue(t.due_date ?? ''); }} />
                    <Button size="sm" variant="ghost" icon={Trash2} className="text-red-600 hover:bg-red-50" aria-label={`Delete ${t.title}`} onClick={() => setDeleting(t)} />
                  </div>
                ) : <StatusBadge value={t.status} options={lookups.taskStatuses} />}
              </>
            )}
          </li>
        ))}
      </ul>
      {canManage && (
        <form className="flex gap-2 border-t border-gray-100 px-5 py-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (newTitle.trim().length < 2) return;
            if (await run(() => eventsService.saveTask(null, event.id, lane, newTitle.trim(), 'not_started', '', null), 'Task added.')) {
              setNewTitle('');
              await onChanged();
            }
          }}>
          <TextInput value={newTitle} onChange={(e) => setNewTitle(e.target.value)} placeholder={`Add a ${humanize(lane).toLowerCase()} task`} aria-label="New task" maxLength={200} />
          <Button type="submit" size="sm" variant="secondary" icon={Plus} disabled={busy || newTitle.trim().length < 2}>Add</Button>
        </form>
      )}
      <ConfirmDialog open={!!deleting} title={`Delete "${deleting?.title ?? ''}"?`} message="The task is removed from this lane." confirmLabel="Delete"
        onCancel={() => setDeleting(null)}
        onConfirm={async () => {
          const t = deleting;
          setDeleting(null);
          if (t && (await run(() => eventsService.deleteTask(t.id), 'Task deleted.'))) await onChanged();
        }} />
    </Card>
  );
}
