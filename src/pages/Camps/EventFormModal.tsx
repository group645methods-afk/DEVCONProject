import { useEffect, useState, type FormEvent } from 'react';
import { Save } from 'lucide-react';
import { Button, FormField, Modal, Select, TextArea, TextInput } from '@/components/ui';
import { useAction } from '@/hooks/useAction';
import { useChapterOptions, withPlaceholder } from '@/hooks/useOptions';
import { useAdminStore } from '@/store/AdminStore';
import { useAuth } from '@/store/AuthStore';
import { eventsService } from '@/services/events';
import type { EventInput, EventRow } from '@/types';
import { fromDateTimeLocal, toDateTimeLocal } from '@/utils';

interface FormState {
  chapter_id: string;
  title: string;
  description: string;
  category: string;
  level: string;
  age_group: string;
  location: string;
  starts_at: string;
  ends_at: string;
  registration_deadline: string;
  capacity: string;
}

const ORG_WIDE = '__org__';

export function EventFormModal({ open, event, defaultCapacity, onClose, onSaved }: {
  open: boolean; event: EventRow | null; defaultCapacity: number | null; onClose: () => void; onSaved: (e: EventRow) => Promise<void> | void;
}) {
  const { lookups } = useAdminStore();
  const { profile } = useAuth();
  const chapterOptions = useChapterOptions();
  const { run, busy } = useAction();
  const [v, setV] = useState<FormState | null>(null);
  const [errors, setErrors] = useState<Partial<Record<keyof FormState, string>>>({});
  // Organisation-wide events need a global-scope role; the server enforces this too.
  const globalScope = profile?.role && !['chapter_head', 'lead_learner'].includes(profile.role);

  useEffect(() => {
    if (!open) return;
    setErrors({});
    setV({
      chapter_id: event ? (event.chapter_id ?? ORG_WIDE) : (chapterOptions.length === 1 ? chapterOptions[0].value : ''),
      title: event?.title ?? '',
      description: event?.description ?? '',
      category: event?.category ?? 'camp',
      level: event?.level ?? '',
      age_group: event?.age_group ?? '',
      location: event?.location ?? '',
      starts_at: toDateTimeLocal(event?.starts_at),
      ends_at: toDateTimeLocal(event?.ends_at),
      registration_deadline: toDateTimeLocal(event?.registration_deadline),
      capacity: event?.capacity != null ? String(event.capacity) : defaultCapacity != null ? String(defaultCapacity) : '',
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, event]);

  if (!v) return null;
  const set = <K extends keyof FormState>(k: K, value: FormState[K]) => setV((s) => (s ? { ...s, [k]: value } : s));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const next: typeof errors = {};
    if (!v.chapter_id) next.chapter_id = 'Choose a chapter.';
    if (v.title.trim().length < 3) next.title = 'Enter a title (at least 3 characters).';
    const starts = fromDateTimeLocal(v.starts_at);
    const ends = fromDateTimeLocal(v.ends_at);
    const deadline = fromDateTimeLocal(v.registration_deadline);
    if (starts && ends && ends < starts) next.ends_at = 'The event cannot end before it starts.';
    if (deadline && ends && deadline > ends) next.registration_deadline = 'The deadline must be before the event ends.';
    const capacity = v.capacity ? Number(v.capacity) : null;
    if (capacity !== null && (!Number.isInteger(capacity) || capacity < 1 || capacity > 10000)) next.capacity = 'Use a whole number from 1 to 10000.';
    setErrors(next);
    if (Object.keys(next).length) return;

    const input: EventInput = {
      chapter_id: v.chapter_id === ORG_WIDE ? null : v.chapter_id,
      title: v.title.trim(), description: v.description, category: v.category, level: v.level, age_group: v.age_group.trim(),
      location: v.location.trim(), starts_at: starts, ends_at: ends, registration_deadline: deadline, capacity,
    };
    const result: { value: EventRow | null } = { value: null };
    const ok = await run(async () => {
      result.value = await eventsService.save(event?.id ?? null, input);
    }, event ? 'Event updated.' : 'Event created as a draft.');
    if (ok && result.value) {
      await onSaved(result.value);
      onClose();
    }
  };

  const chapterChoices = [
    ...(globalScope ? [{ value: ORG_WIDE, label: 'Organisation-wide (no chapter)' }] : []),
    ...chapterOptions,
  ];

  return (
    <Modal open={open} onClose={onClose} size="lg" title={event ? 'Edit event' : 'New camp or event'}
      description={event ? undefined : 'Events start as drafts. Operations or a Super Admin publishes them.'}
      footer={<>
        <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button type="submit" form="event-form" icon={Save} disabled={busy}>{busy ? 'Saving…' : 'Save event'}</Button>
      </>}>
      <form id="event-form" onSubmit={submit} noValidate className="space-y-4">
        <FormField label="Title" error={errors.title}>
          {(id) => <TextInput id={id} value={v.title} onChange={(e) => set('title', e.target.value)} maxLength={160} invalid={!!errors.title} />}
        </FormField>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label="Chapter" error={errors.chapter_id}>
            {(id) => <Select id={id} value={v.chapter_id} options={withPlaceholder(chapterChoices)} onChange={(x) => set('chapter_id', x)} />}
          </FormField>
          <FormField label="Category">
            {(id) => <Select id={id} value={v.category} options={lookups.eventCategories} onChange={(x) => set('category', x)} />}
          </FormField>
          <FormField label="Level">
            {(id) => <Select id={id} value={v.level} options={withPlaceholder(lookups.eventLevels, 'Not specified')} onChange={(x) => set('level', x)} />}
          </FormField>
          <FormField label="Age group" hint="e.g. 8–12 years">
            {(id) => <TextInput id={id} value={v.age_group} onChange={(e) => set('age_group', e.target.value)} maxLength={40} />}
          </FormField>
        </div>
        <FormField label="Location" hint="Required before publishing.">
          {(id) => <TextInput id={id} value={v.location} onChange={(e) => set('location', e.target.value)} maxLength={200} />}
        </FormField>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label="Starts" error={errors.starts_at}>
            {(id) => <TextInput id={id} type="datetime-local" value={v.starts_at} onChange={(e) => set('starts_at', e.target.value)} />}
          </FormField>
          <FormField label="Ends" error={errors.ends_at}>
            {(id) => <TextInput id={id} type="datetime-local" value={v.ends_at} onChange={(e) => set('ends_at', e.target.value)} invalid={!!errors.ends_at} />}
          </FormField>
          <FormField label="Registration deadline" error={errors.registration_deadline}>
            {(id) => <TextInput id={id} type="datetime-local" value={v.registration_deadline} onChange={(e) => set('registration_deadline', e.target.value)} invalid={!!errors.registration_deadline} />}
          </FormField>
          <FormField label="Capacity" error={errors.capacity} hint="Required before publishing.">
            {(id) => <TextInput id={id} type="number" min={1} max={10000} value={v.capacity} onChange={(e) => set('capacity', e.target.value)} invalid={!!errors.capacity} />}
          </FormField>
        </div>
        <FormField label="Description">
          {(id) => <TextArea id={id} rows={4} value={v.description} onChange={(e) => set('description', e.target.value)} maxLength={5000} />}
        </FormField>
      </form>
    </Modal>
  );
}
