import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  Archive, ArrowLeft, CheckCircle2, Download, FileUp, MessageSquareWarning, Plus, RotateCcw, Save, Send, Trash2, Undo2, X,
} from 'lucide-react';
import {
  Badge, Button, Card, CardHeader, ConfirmDialog, EmptyState, FormField, LoadError, NoAccess, ReasonDialog, Select, StatusBadge, Tabs,
  TextArea, TextInput,
} from '@/components/ui';
import { useAsync } from '@/hooks/useAsync';
import { useAction } from '@/hooks/useAction';
import { useChapterOptions, withPlaceholder } from '@/hooks/useOptions';
import { useAdminStore } from '@/store/AdminStore';
import { useAuth } from '@/store/AuthStore';
import { lessonsService } from '@/services/lessons';
import { settingsService } from '@/services/platform';
import type { Lesson, LessonAction, LessonInput } from '@/types';
import { formatBytes, formatDateTime, PLACEHOLDER } from '@/utils';
import { LessonContent } from './LessonContent';

type Tab = 'edit' | 'preview' | 'materials' | 'history';
const EMPTY: LessonInput = { title: '', summary: '', objectives: [''], content: '', category_id: null, level: '', audience: '', chapter_id: null, sequence: 0 };

export default function LessonEditorPage() {
  const { lessonId = 'new' } = useParams();
  const isNew = lessonId === 'new';
  const navigate = useNavigate();
  const { can, profile } = useAuth();
  const { lookups, users } = useAdminStore();
  const chapterOptions = useChapterOptions();
  const { run, busy } = useAction();
  const lesson = useAsync(() => (isNew ? Promise.resolve(null) : lessonsService.get(lessonId)), [lessonId]);
  const categories = useAsync(() => lessonsService.categories(), []);
  const [values, setValues] = useState<LessonInput>(EMPTY);
  const [errors, setErrors] = useState<{ title?: string }>({});
  const [tab, setTab] = useState<Tab>('edit');
  const [dialog, setDialog] = useState<null | 'request_changes' | 'publish' | 'archive' | 'restore' | 'submit' | 'delete'>(null);

  const l = lesson.data ?? null;
  useEffect(() => {
    if (l) {
      setValues({ title: l.title, summary: l.summary, objectives: l.objectives.length ? l.objectives : [''], content: l.content,
        category_id: l.category_id, level: l.level ?? '', audience: l.audience, chapter_id: l.chapter_id, sequence: l.sequence });
    } else if (isNew) setValues(EMPTY);
  }, [l, isNew]);

  if (!can('lessons.view')) return <NoAccess permission="lessons.view" />;
  if (isNew && !can('lessons.create')) return <NoAccess permission="lessons.create" />;

  const back = <Link to="/lessons" className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-gray-500 hover:text-gray-800"><ArrowLeft className="h-4 w-4" /> Back to lessons</Link>;
  if (lesson.error) return <>{back}<LoadError error={lesson.error} onRetry={lesson.reload} /></>;
  if (!isNew && !l) {
    return <>{back}<Card><EmptyState title={lesson.loading ? 'Loading…' : 'Lesson not found'} description={lesson.loading ? undefined : 'It may be a draft that only its author and reviewers can see.'} /></Card></>;
  }

  // These checks only decide which controls appear. The database enforces every rule.
  const isAuthor = !!l && l.author_id === profile?.id;
  const canEdit = isNew || (!!l && ((l.status === 'draft' && isAuthor && can('lessons.create')) || (['draft', 'in_review'].includes(l.status) && can('lessons.edit_any'))));
  const canSubmit = !!l && l.status === 'draft' && ((isAuthor && can('lessons.create')) || can('lessons.edit_any'));
  const set = <K extends keyof LessonInput>(k: K, v: LessonInput[K]) => setValues((s) => ({ ...s, [k]: v }));

  const save = async (e?: FormEvent) => {
    e?.preventDefault();
    if (values.title.trim().length < 3) {
      setErrors({ title: 'Enter a title (at least 3 characters).' });
      setTab('edit');
      return false;
    }
    setErrors({});
    const result: { value: Lesson | null } = { value: null };
    const ok = await run(async () => {
      result.value = await lessonsService.save(l?.id ?? null, { ...values, title: values.title.trim(), objectives: values.objectives.map((o) => o.trim()).filter(Boolean) });
    }, isNew ? 'Lesson created as a draft.' : 'Lesson saved.');
    if (ok && result.value) {
      if (isNew) navigate(`/lessons/${result.value.id}`, { replace: true });
      else await lesson.reload();
    }
    return ok;
  };

  const transition = async (action: LessonAction, notes?: string, done?: string) => {
    if (action === 'submit' && canEdit && !(await save())) return false;
    const ok = await run(() => lessonsService.transition(l!.id, action, notes), done);
    if (ok) await lesson.reload();
    return ok;
  };

  const tabs = [
    { value: 'edit' as Tab, label: canEdit ? 'Edit' : 'Details' },
    { value: 'preview' as Tab, label: 'Preview' },
    ...(isNew ? [] : [{ value: 'materials' as Tab, label: 'Materials' }, { value: 'history' as Tab, label: 'History' }]),
  ];

  return (
    <>
      {back}
      <Card className="mb-4 p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-semibold tracking-tight text-gray-900">{isNew ? 'New lesson' : l!.title}</h1>
              {l && <StatusBadge value={l.status} options={lookups.lessonStatuses} />}
              {l && <Badge>Revision {l.revision}</Badge>}
            </div>
            {l && (
              <p className="mt-1 text-sm text-gray-500">
                By {users.find((u) => u.id === l.author_id)?.name ?? (isAuthor ? 'you' : 'a curriculum author')} · updated {formatDateTime(l.updated_at)}
                {l.published_at && ` · published ${formatDateTime(l.published_at)}`}
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {canEdit && <Button icon={Save} disabled={busy} onClick={() => void save()}>{isNew ? 'Create draft' : 'Save'}</Button>}
            {canSubmit && <Button variant="secondary" icon={Send} disabled={busy} onClick={() => setDialog('submit')}>Submit for review</Button>}
            {l?.status === 'in_review' && can('lessons.review') && <Button variant="secondary" icon={Undo2} disabled={busy} onClick={() => setDialog('request_changes')}>Request changes</Button>}
            {l?.status === 'in_review' && can('lessons.publish') && <Button icon={CheckCircle2} disabled={busy} onClick={() => setDialog('publish')}>Approve &amp; publish</Button>}
            {l && l.status !== 'archived' && can('lessons.archive') && <Button variant="ghost" icon={Archive} disabled={busy} onClick={() => setDialog('archive')}>Archive</Button>}
            {l?.status === 'archived' && can('lessons.archive') && <Button variant="secondary" icon={RotateCcw} disabled={busy} onClick={() => setDialog('restore')}>Restore to draft</Button>}
            {l && l.status === 'draft' && !l.published_at && canEdit && <Button variant="ghost" icon={Trash2} className="text-red-600 hover:bg-red-50" disabled={busy} onClick={() => setDialog('delete')}>Delete</Button>}
          </div>
        </div>
        {l?.review_notes && l.status === 'draft' && (
          <div className="mt-4 flex gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
            <MessageSquareWarning className="mt-0.5 h-4 w-4 shrink-0" />
            <span><span className="font-semibold">Reviewer notes:</span> {l.review_notes}</span>
          </div>
        )}
        {l?.status === 'published' && <p className="mt-3 text-xs text-gray-500">Published lessons are read-only. To change one, archive it, restore it to draft, edit, and submit it again.</p>}
        {l?.status === 'in_review' && !canEdit && <p className="mt-3 text-xs text-gray-500">This lesson is waiting for review. It cannot be edited by its author until a reviewer responds.</p>}
      </Card>

      <div className="mb-4"><Tabs items={tabs} value={tab} onChange={setTab} /></div>

      {tab === 'edit' && (
        <Card className="p-5">
          <form onSubmit={save} noValidate className="space-y-4">
            <fieldset disabled={!canEdit} className="space-y-4 disabled:opacity-80">
              <FormField label="Title" error={errors.title}>
                {(id) => <TextInput id={id} value={values.title} onChange={(e) => set('title', e.target.value)} maxLength={160} invalid={!!errors.title} />}
              </FormField>
              <FormField label="Description" hint="A short summary shown in lesson lists and on the public website.">
                {(id) => <TextArea id={id} rows={2} maxLength={1000} value={values.summary} onChange={(e) => set('summary', e.target.value)} />}
              </FormField>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <FormField label="Category">
                  {(id) => <Select id={id} value={values.category_id ?? ''} onChange={(v) => set('category_id', v || null)}
                    options={withPlaceholder((categories.data ?? []).filter((c) => c.is_active || c.id === values.category_id).map((c) => ({ value: c.id, label: c.name })), 'Uncategorised')} />}
                </FormField>
                <FormField label="Level">
                  {(id) => <Select id={id} value={values.level} onChange={(v) => set('level', v)} options={withPlaceholder(lookups.lessonLevels, 'Not specified')} />}
                </FormField>
                <FormField label="Sequence" hint="Order within the category.">
                  {(id) => <TextInput id={id} type="number" min={0} max={10000} value={String(values.sequence)} onChange={(e) => set('sequence', Math.max(0, Number(e.target.value) || 0))} />}
                </FormField>
                <FormField label="Target audience">
                  {(id) => <TextInput id={id} value={values.audience} onChange={(e) => set('audience', e.target.value)} maxLength={120} placeholder="e.g. Ages 9–12" />}
                </FormField>
              </div>
              <FormField label="Assigned chapter (optional)" hint="Leave empty for lessons used by every chapter.">
                {(id) => <Select id={id} value={values.chapter_id ?? ''} onChange={(v) => set('chapter_id', v || null)} options={withPlaceholder(chapterOptions, 'All chapters')} />}
              </FormField>
              <div>
                <p className="mb-1.5 block text-sm font-medium text-gray-700">Learning objectives</p>
                <div className="space-y-2">
                  {values.objectives.map((o, i) => (
                    <div key={i} className="flex gap-2">
                      <TextInput value={o} maxLength={300} aria-label={`Objective ${i + 1}`} placeholder="Learners will be able to…"
                        onChange={(e) => set('objectives', values.objectives.map((x, n) => (n === i ? e.target.value : x)))} />
                      {canEdit && values.objectives.length > 1 && (
                        <Button variant="ghost" icon={X} aria-label={`Remove objective ${i + 1}`} onClick={() => set('objectives', values.objectives.filter((_, n) => n !== i))} />
                      )}
                    </div>
                  ))}
                </div>
                {canEdit && values.objectives.length < 20 && (
                  <Button size="sm" variant="ghost" icon={Plus} className="mt-2" onClick={() => set('objectives', [...values.objectives, ''])}>Add objective</Button>
                )}
              </div>
              <FormField label="Content" hint="Use # headings, - bullet lists, 1. numbered lists, **bold**, `code` and ``` code blocks ```. Check the Preview tab.">
                {(id) => <TextArea id={id} rows={16} maxLength={100000} value={values.content} onChange={(e) => set('content', e.target.value)} className="font-mono text-[13px]" />}
              </FormField>
            </fieldset>
          </form>
        </Card>
      )}

      {tab === 'preview' && (
        <Card className="p-6">
          <h2 className="text-2xl font-semibold text-gray-900">{values.title || 'Untitled lesson'}</h2>
          {values.summary && <p className="mt-2 text-gray-600">{values.summary}</p>}
          {values.objectives.some((o) => o.trim()) && (
            <div className="mt-5 rounded-xl bg-brand-50 p-4">
              <p className="text-sm font-semibold text-brand-800">Learning objectives</p>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-brand-900">{values.objectives.filter((o) => o.trim()).map((o, i) => <li key={i}>{o}</li>)}</ul>
            </div>
          )}
          <div className="mt-6"><LessonContent text={values.content} /></div>
        </Card>
      )}

      {tab === 'materials' && l && <MaterialsPanel lesson={l} canEdit={canEdit} />}
      {tab === 'history' && l && <HistoryPanel lessonId={l.id} />}

      <ConfirmDialog open={dialog === 'submit'} title="Submit for review?" tone="primary" confirmLabel="Submit"
        message="Your latest changes are saved first. A curriculum evaluator reviews the lesson before it can be published."
        onCancel={() => setDialog(null)} onConfirm={async () => { setDialog(null); await transition('submit', undefined, 'Submitted for review.'); }} />
      <ReasonDialog open={dialog === 'request_changes'} title="Request changes" label="What needs to change?" confirmLabel="Send back to draft"
        description="The lesson returns to draft and the author is notified with your notes."
        onCancel={() => setDialog(null)} onConfirm={async (notes) => { const ok = await transition('request_changes', notes, 'Changes requested.'); if (ok) setDialog(null); return ok; }} />
      <ReasonDialog open={dialog === 'publish'} title="Approve and publish" label="Review notes" minLength={0} confirmLabel="Publish"
        description="The lesson becomes visible to every role with lesson access and on the public website."
        onCancel={() => setDialog(null)} onConfirm={async (notes) => { const ok = await transition('publish', notes, 'Lesson published.'); if (ok) setDialog(null); return ok; }} />
      <ReasonDialog open={dialog === 'archive'} title="Archive lesson" label="Reason" minLength={0} confirmLabel="Archive" tone="danger"
        description="Archived lessons are removed from the public website. You can restore them to draft later."
        onCancel={() => setDialog(null)} onConfirm={async (notes) => { const ok = await transition('archive', notes, 'Lesson archived.'); if (ok) setDialog(null); return ok; }} />
      <ConfirmDialog open={dialog === 'restore'} title="Restore to draft?" tone="primary" confirmLabel="Restore" message="The lesson becomes an editable draft again."
        onCancel={() => setDialog(null)} onConfirm={async () => { setDialog(null); await transition('restore', undefined, 'Lesson restored to draft.'); }} />
      <ConfirmDialog open={dialog === 'delete'} title="Delete this draft?" confirmLabel="Delete" message="The draft and its revision history are permanently deleted. Remove its materials first."
        onCancel={() => setDialog(null)}
        onConfirm={async () => {
          setDialog(null);
          if (await run(() => lessonsService.remove(l!.id), 'Draft deleted.')) navigate('/lessons');
        }} />
    </>
  );
}

function MaterialsPanel({ lesson, canEdit }: { lesson: Lesson; canEdit: boolean }) {
  const { run, busy } = useAction();
  const materials = useAsync(() => lessonsService.materials(lesson.id), [lesson.id]);
  const maxMb = useAsync(async () => {
    const rows = await settingsService.list().catch(() => []);
    const v = rows.find((r) => r.key === 'lesson_material_max_mb')?.value;
    return typeof v === 'number' ? v : 25;
  }, []);
  const input = useRef<HTMLInputElement>(null);
  const [removing, setRemoving] = useState<string | null>(null);

  return (
    <Card>
      <CardHeader title="Materials" description={`Private until the lesson is published. Up to ${maxMb.data ?? 25} MB per file.`}
        actions={canEdit && (<>
          <input ref={input} type="file" className="hidden"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file && (await run(() => lessonsService.uploadMaterial(lesson.id, file, maxMb.data ?? 25), `${file.name} uploaded.`))) await materials.reload();
            }} />
          <Button icon={FileUp} disabled={busy} onClick={() => input.current?.click()}>{busy ? 'Uploading…' : 'Upload file'}</Button>
        </>)} />
      {materials.error && <div className="p-5"><LoadError error={materials.error} onRetry={materials.reload} /></div>}
      <ul className="divide-y divide-gray-100">
        {(materials.data ?? []).length === 0 && <li className="px-5 py-8 text-center text-sm text-gray-400">{materials.loading ? 'Loading…' : 'No materials yet'}</li>}
        {(materials.data ?? []).map((m) => (
          <li key={m.id} className="flex items-center justify-between gap-3 px-5 py-3">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-gray-900">{m.file_name}</p>
              <p className="text-xs text-gray-500">{formatBytes(m.size_bytes)} · {formatDateTime(m.created_at)}</p>
            </div>
            <div className="flex shrink-0 gap-1">
              <Button size="sm" variant="secondary" icon={Download}
                onClick={() => run(async () => { window.open(await lessonsService.materialUrl(m.storage_path), '_blank', 'noopener'); })}>Open</Button>
              {canEdit && <Button size="sm" variant="ghost" icon={Trash2} className="text-red-600 hover:bg-red-50" onClick={() => setRemoving(m.id)} aria-label={`Remove ${m.file_name}`} />}
            </div>
          </li>
        ))}
      </ul>
      <ConfirmDialog open={!!removing} title="Remove this file?" message="The file is deleted from storage." confirmLabel="Remove"
        onCancel={() => setRemoving(null)}
        onConfirm={async () => {
          const id = removing;
          setRemoving(null);
          if (id && (await run(() => lessonsService.removeMaterial(id), 'File removed.'))) await materials.reload();
        }} />
    </Card>
  );
}

function HistoryPanel({ lessonId }: { lessonId: string }) {
  const { users } = useAdminStore();
  const revisions = useAsync(() => lessonsService.revisions(lessonId), [lessonId]);
  return (
    <Card>
      <CardHeader title="Revision history" description="A snapshot is kept every time the title, description, objectives or content change." />
      {revisions.error && <div className="p-5"><LoadError error={revisions.error} onRetry={revisions.reload} /></div>}
      <ul className="divide-y divide-gray-100">
        {(revisions.data ?? []).length === 0 && <li className="px-5 py-8 text-center text-sm text-gray-400">{revisions.loading ? 'Loading…' : 'No revisions'}</li>}
        {(revisions.data ?? []).map((r) => (
          <li key={r.id} className="flex items-center justify-between gap-3 px-5 py-3 text-sm">
            <span><Badge>Rev. {r.revision}</Badge> <span className="ml-2 text-gray-900">{r.title}</span></span>
            <span className="text-gray-500">{users.find((u) => u.id === r.created_by)?.name ?? PLACEHOLDER} · {formatDateTime(r.created_at)}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}
