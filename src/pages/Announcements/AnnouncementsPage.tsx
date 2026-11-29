import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Archive, EyeOff, Megaphone, Pencil, Plus, RotateCcw, Save, Send } from 'lucide-react';
import {
  Button, Card, ConfirmDialog, EmptyState, FormField, LoadError, Modal, NoAccess, PageHeader, SearchInput, Select, StatusBadge, TextArea, TextInput,
} from '@/components/ui';
import { useAsync } from '@/hooks/useAsync';
import { useAction } from '@/hooks/useAction';
import { useChapterOptions, withPlaceholder } from '@/hooks/useOptions';
import { useAdminStore } from '@/store/AdminStore';
import { useAuth } from '@/store/AuthStore';
import { announcementsService, type AnnouncementInput } from '@/services/platform';
import type { Announcement } from '@/types';
import { chapterName, formatDateTime, fromDateTimeLocal, toDateTimeLocal } from '@/utils';

type Action = 'publish' | 'unpublish' | 'archive' | 'restore';

/** Public announcements for the future DEVCON Kids website (public_announcements view). */
export default function AnnouncementsPage() {
  const { can } = useAuth();
  const { chapters, lookups } = useAdminStore();
  const { run } = useAction();
  const items = useAsync(() => announcementsService.list(), []);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [editing, setEditing] = useState<Announcement | 'new' | null>(null);
  const [confirm, setConfirm] = useState<{ a: Announcement; action: Action } | null>(null);
  const canManage = can('announcements.manage');

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (items.data ?? []).filter((a) => (!status || a.status === status) && (!q || a.title.toLowerCase().includes(q) || a.body.toLowerCase().includes(q)));
  }, [items.data, query, status]);

  if (!canManage && !can('events.view')) return <NoAccess permission="announcements.manage" />;

  const copy: Record<Action, { title: string; message: string; label: string; done: string }> = {
    publish: { title: 'Publish announcement?', message: 'It appears on the public website from its start time until it expires.', label: 'Publish', done: 'Announcement published.' },
    unpublish: { title: 'Unpublish announcement?', message: 'It is removed from the public website and returns to draft.', label: 'Unpublish', done: 'Announcement unpublished.' },
    archive: { title: 'Archive announcement?', message: 'It is removed from the public website and can no longer be edited.', label: 'Archive', done: 'Announcement archived.' },
    restore: { title: 'Restore announcement?', message: 'It returns to draft.', label: 'Restore', done: 'Announcement restored.' },
  };

  return (
    <>
      <PageHeader title="Announcements" description="News for the public website. Only published announcements inside their date window are public."
        actions={canManage && <Button icon={Plus} onClick={() => setEditing('new')}>New Announcement</Button>} />
      <Card className="mb-6 flex flex-col gap-3 p-4 sm:flex-row">
        <SearchInput value={query} onChange={setQuery} placeholder="Search announcements" className="sm:max-w-sm sm:flex-1" />
        <Select className="sm:w-44" aria-label="Filter by status" value={status} onChange={setStatus} options={[{ value: '', label: 'All statuses' }, ...lookups.announcementStatuses]} />
      </Card>
      {items.error && <div className="mb-6"><LoadError error={items.error} onRetry={items.reload} /></div>}
      {list.length === 0 ? (
        <Card><EmptyState icon={Megaphone} title={items.loading ? 'Loading…' : 'No announcements'} /></Card>
      ) : (
        <div className="space-y-3">
          {list.map((a) => (
            <Card key={a.id} className="p-5">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-semibold text-gray-900">{a.title}</h2>
                    <StatusBadge value={a.status} options={lookups.announcementStatuses} />
                  </div>
                  <p className="mt-1 text-xs text-gray-500">
                    {a.chapter_id ? chapterName(chapters, a.chapter_id) : 'Organisation-wide'} · shows {a.publish_at ? `from ${formatDateTime(a.publish_at)}` : 'immediately'}
                    {a.expires_at && ` until ${formatDateTime(a.expires_at)}`}
                  </p>
                  <p className="mt-2 line-clamp-3 whitespace-pre-line text-sm text-gray-700">{a.body}</p>
                </div>
                {canManage && (
                  <div className="flex shrink-0 flex-wrap gap-2">
                    {a.status !== 'archived' && <Button size="sm" variant="secondary" icon={Pencil} onClick={() => setEditing(a)}>Edit</Button>}
                    {a.status === 'draft' && <Button size="sm" icon={Send} onClick={() => setConfirm({ a, action: 'publish' })}>Publish</Button>}
                    {a.status === 'published' && <Button size="sm" variant="secondary" icon={EyeOff} onClick={() => setConfirm({ a, action: 'unpublish' })}>Unpublish</Button>}
                    {a.status !== 'archived' && <Button size="sm" variant="ghost" icon={Archive} onClick={() => setConfirm({ a, action: 'archive' })}>Archive</Button>}
                    {a.status === 'archived' && <Button size="sm" variant="secondary" icon={RotateCcw} onClick={() => setConfirm({ a, action: 'restore' })}>Restore</Button>}
                  </div>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}
      <AnnouncementModal item={editing} onClose={() => setEditing(null)} onSaved={items.reload} />
      <ConfirmDialog open={!!confirm} title={confirm ? copy[confirm.action].title : ''} message={confirm ? copy[confirm.action].message : ''}
        confirmLabel={confirm ? copy[confirm.action].label : ''} tone={confirm?.action === 'publish' || confirm?.action === 'restore' ? 'primary' : 'danger'}
        onCancel={() => setConfirm(null)}
        onConfirm={async () => {
          const c = confirm;
          setConfirm(null);
          if (c && (await run(() => announcementsService.setStatus(c.a.id, c.action), copy[c.action].done))) await items.reload();
        }} />
    </>
  );
}

function AnnouncementModal({ item, onClose, onSaved }: { item: Announcement | 'new' | null; onClose: () => void; onSaved: () => Promise<void> }) {
  const { profile } = useAuth();
  const chapterOptions = useChapterOptions();
  const { run, busy } = useAction();
  const existing = item && item !== 'new' ? item : null;
  const [v, setV] = useState({ chapter: '', title: '', body: '', publish_at: '', expires_at: '' });
  const [error, setError] = useState<string | null>(null);
  const globalScope = profile?.role && !['chapter_head', 'lead_learner'].includes(profile.role);

  useEffect(() => {
    if (!item) return;
    setError(null);
    setV(existing
      ? { chapter: existing.chapter_id ?? '', title: existing.title, body: existing.body, publish_at: toDateTimeLocal(existing.publish_at), expires_at: toDateTimeLocal(existing.expires_at) }
      : { chapter: globalScope ? '' : chapterOptions[0]?.value ?? '', title: '', body: '', publish_at: '', expires_at: '' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (v.title.trim().length < 3) return setError('Enter a title (at least 3 characters).');
    const input: AnnouncementInput = { chapter_id: v.chapter || null, title: v.title.trim(), body: v.body, publish_at: fromDateTimeLocal(v.publish_at), expires_at: fromDateTimeLocal(v.expires_at) };
    if (input.publish_at && input.expires_at && input.expires_at <= input.publish_at) return setError('The expiry must be after the start.');
    if (await run(() => announcementsService.save(existing?.id ?? null, input), existing ? 'Announcement updated.' : 'Announcement saved as a draft.')) {
      await onSaved();
      onClose();
    }
  };

  return (
    <Modal open={!!item} onClose={onClose} title={existing ? 'Edit announcement' : 'New announcement'}
      footer={<><Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button><Button type="submit" form="announcement-form" icon={Save} disabled={busy}>Save</Button></>}>
      <form id="announcement-form" onSubmit={submit} noValidate className="space-y-4">
        <FormField label="Title" error={error ?? undefined}>{(id) => <TextInput id={id} value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} maxLength={160} />}</FormField>
        <FormField label="Audience">
          {(id) => <Select id={id} value={v.chapter} onChange={(c) => setV({ ...v, chapter: c })}
            options={globalScope ? withPlaceholder(chapterOptions, 'Organisation-wide') : chapterOptions} />}
        </FormField>
        <FormField label="Message">{(id) => <TextArea id={id} rows={5} maxLength={5000} value={v.body} onChange={(e) => setV({ ...v, body: e.target.value })} />}</FormField>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label="Show from (optional)">{(id) => <TextInput id={id} type="datetime-local" value={v.publish_at} onChange={(e) => setV({ ...v, publish_at: e.target.value })} />}</FormField>
          <FormField label="Expires (optional)">{(id) => <TextInput id={id} type="datetime-local" value={v.expires_at} onChange={(e) => setV({ ...v, expires_at: e.target.value })} />}</FormField>
        </div>
      </form>
    </Modal>
  );
}
