import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Archive, EyeOff, ImagePlus, Pencil, RotateCcw, Send, Trash2 } from 'lucide-react';
import { Button, Card, CardHeader, ConfirmDialog, LoadError, ProgressBar, StatusBadge } from '@/components/ui';
import { useAsync } from '@/hooks/useAsync';
import { useAction } from '@/hooks/useAction';
import { useAdminStore } from '@/store/AdminStore';
import { useAuth } from '@/store/AuthStore';
import { eventsService } from '@/services/events';
import type { EventRow } from '@/types';
import { findOption, formatDate, formatDateTime, humanize, PLACEHOLDER } from '@/utils';
import { EventFormModal } from './EventFormModal';

type StatusAction = 'publish' | 'unpublish' | 'archive' | 'restore';

export function EventOverviewTab({ event, onChanged }: { event: EventRow; onChanged: () => Promise<void> }) {
  const { can } = useAuth();
  const { lookups } = useAdminStore();
  const { run, busy } = useAction();
  const stats = useAsync(() => eventsService.stats(event.id), [event.id, event.updated_at]);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [confirm, setConfirm] = useState<StatusAction | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let alive = true;
    setImageUrl(null);
    if (event.image_path) void eventsService.imageUrl(event.image_path).then((u) => alive && setImageUrl(u));
    return () => { alive = false; };
  }, [event.image_path]);

  // canManage/canPublish only decide which buttons appear; the database re-checks chapter scope.
  const canManage = can('events.manage') && event.status !== 'archived';
  const canPublish = can('events.publish');
  const s = stats.data;
  const confirmed = s?.by_status.confirmed ?? 0;
  const capacity = event.capacity ?? s?.capacity ?? null;

  const statusCopy: Record<StatusAction, { title: string; message: string; label: string; done: string }> = {
    publish: { title: 'Publish this event?', message: 'It becomes visible on the public website with its dates, location and remaining places.', label: 'Publish', done: 'Event published.' },
    unpublish: { title: 'Unpublish this event?', message: 'It is removed from the public website and returns to draft. Registrations are kept.', label: 'Unpublish', done: 'Event unpublished.' },
    archive: { title: 'Archive this event?', message: 'It can no longer be edited and is hidden from the public website. Registrations and attendance are kept.', label: 'Archive', done: 'Event archived.' },
    restore: { title: 'Restore this event?', message: 'It returns to draft so it can be edited again.', label: 'Restore', done: 'Event restored to draft.' },
  };

  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <Card className="lg:col-span-2">
        <CardHeader
          title="Event details"
          actions={<>
            {canManage && <Button size="sm" variant="secondary" icon={Pencil} onClick={() => setEditOpen(true)}>Edit</Button>}
            {canPublish && event.status === 'draft' && <Button size="sm" icon={Send} onClick={() => setConfirm('publish')}>Publish</Button>}
            {canPublish && event.status === 'published' && <Button size="sm" variant="secondary" icon={EyeOff} onClick={() => setConfirm('unpublish')}>Unpublish</Button>}
            {canPublish && event.status !== 'archived' && <Button size="sm" variant="ghost" icon={Archive} onClick={() => setConfirm('archive')}>Archive</Button>}
            {canPublish && event.status === 'archived' && <Button size="sm" variant="secondary" icon={RotateCcw} onClick={() => setConfirm('restore')}>Restore</Button>}
          </>}
        />
        <dl className="grid gap-x-6 gap-y-4 px-5 py-5 sm:grid-cols-2">
          <Detail label="Category">{findOption(lookups.eventCategories, event.category)?.label ?? event.category}</Detail>
          <Detail label="Level">{event.level ? findOption(lookups.eventLevels, event.level)?.label ?? event.level : PLACEHOLDER}</Detail>
          <Detail label="Starts">{formatDateTime(event.starts_at)}</Detail>
          <Detail label="Ends">{formatDateTime(event.ends_at)}</Detail>
          <Detail label="Registration deadline">{formatDateTime(event.registration_deadline)}</Detail>
          <Detail label="Capacity">{capacity ?? PLACEHOLDER}</Detail>
          <Detail label="Location">{event.location || PLACEHOLDER}</Detail>
          <Detail label="Published">{event.published_at ? formatDate(event.published_at) : 'Not published'}</Detail>
          <div className="sm:col-span-2">
            <dt className="text-xs font-medium uppercase tracking-wide text-gray-500">Description</dt>
            <dd className="mt-1 whitespace-pre-line text-sm text-gray-800">{event.description || PLACEHOLDER}</dd>
          </div>
        </dl>
        {event.status === 'draft' && canPublish && (!event.starts_at || !event.ends_at || !event.capacity || !event.location) && (
          <p className="border-t border-gray-100 px-5 py-3 text-xs text-amber-700">Add start and end dates, a location and a capacity before publishing.</p>
        )}
      </Card>

      <div className="space-y-6">
        <Card>
          <CardHeader title="Image" description="Shown on the public website when published." />
          <div className="p-5">
            {imageUrl ? <img src={imageUrl} alt="" className="aspect-video w-full rounded-lg object-cover" />
              : <div className="flex aspect-video items-center justify-center rounded-lg bg-gray-50 text-sm text-gray-400">No image</div>}
            {canManage && (
              <div className="mt-3 flex gap-2">
                <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp" className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (file && (await run(() => eventsService.uploadImage(event.id, file), 'Image updated.'))) await onChanged();
                  }} />
                <Button size="sm" variant="secondary" icon={ImagePlus} disabled={busy} onClick={() => fileInput.current?.click()}>
                  {event.image_path ? 'Replace' : 'Upload'}
                </Button>
                {event.image_path && (
                  <Button size="sm" variant="ghost" icon={Trash2} disabled={busy}
                    onClick={async () => (await run(() => eventsService.removeImage(event), 'Image removed.')) && onChanged()}>
                    Remove
                  </Button>
                )}
              </div>
            )}
            <p className="mt-2 text-xs text-gray-400">JPEG, PNG or WebP, up to 5 MB.</p>
          </div>
        </Card>

        <Card>
          <CardHeader title="Registrations" description="Counts only — no participant details." />
          <div className="space-y-3 p-5">
            {stats.error ? <LoadError error={stats.error} onRetry={stats.reload} /> : (
              <>
                <div className="flex items-baseline justify-between">
                  <span className="text-3xl font-semibold text-gray-900">{confirmed}</span>
                  <span className="text-sm text-gray-500">of {capacity ?? '—'} places confirmed</span>
                </div>
                <ProgressBar percent={capacity ? (confirmed / capacity) * 100 : 0} />
                <ul className="grid grid-cols-2 gap-2 text-sm">
                  {lookups.registrationStatuses.map((o) => (
                    <li key={o.value} className="flex items-center justify-between rounded-lg bg-gray-50 px-3 py-1.5">
                      <StatusBadge value={o.value} options={lookups.registrationStatuses} />
                      <span className="font-medium text-gray-900">{s?.by_status[o.value] ?? 0}</span>
                    </li>
                  ))}
                </ul>
                {(s?.attendance_by_date.length ?? 0) > 0 && (
                  <div className="border-t border-gray-100 pt-3">
                    <p className="mb-2 text-xs font-medium uppercase tracking-wide text-gray-500">Attendance</p>
                    <ul className="space-y-1 text-sm">
                      {s!.attendance_by_date.map((d) => (
                        <li key={d.date} className="flex justify-between text-gray-600">
                          <span>{formatDate(d.date)}</span>
                          <span><span className="font-medium text-gray-900">{d.present + d.late}</span> attended · {d.absent} absent</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {(s?.lanes.length ?? 0) > 0 && (
                  <div className="border-t border-gray-100 pt-3">
                    <p className="mb-2 text-xs font-medium uppercase tracking-wide text-gray-500">Readiness</p>
                    <ul className="space-y-1.5 text-sm">
                      {s!.lanes.map((l) => (
                        <li key={l.lane} className="flex items-center justify-between">
                          <span className="text-gray-600">{humanize(l.lane)}</span>
                          <StatusBadge value={l.status} options={lookups.readinessStatuses} />
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}
          </div>
        </Card>
      </div>

      <EventFormModal open={editOpen} event={event} defaultCapacity={null} onClose={() => setEditOpen(false)} onSaved={() => onChanged()} />
      <ConfirmDialog
        open={!!confirm}
        title={confirm ? statusCopy[confirm].title : ''}
        message={confirm ? statusCopy[confirm].message : ''}
        confirmLabel={confirm ? statusCopy[confirm].label : ''}
        tone={confirm === 'archive' || confirm === 'unpublish' ? 'danger' : 'primary'}
        onCancel={() => setConfirm(null)}
        onConfirm={async () => {
          const a = confirm;
          setConfirm(null);
          if (a && (await run(() => eventsService.setStatus(event.id, a), statusCopy[a].done))) await onChanged();
        }}
      />
    </div>
  );
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-wide text-gray-500">{label}</dt>
      <dd className="mt-1 text-sm text-gray-900">{children}</dd>
    </div>
  );
}

