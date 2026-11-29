import { useEffect, useState, type FormEvent } from 'react';
import { Save } from 'lucide-react';
import { Button, FormField, Modal, TextArea, TextInput, Toggle } from '@/components/ui';
import { useAction } from '@/hooks/useAction';
import { chaptersService } from '@/services/chapters';
import type { Chapter, ChapterInput } from '@/types';
import { isValidEmail } from '@/utils';

const EMPTY: ChapterInput = { name: '', description: '', location: '', contact_email: '', contact_phone: '', is_public: true };

export function ChapterFormModal({ open, chapter, onClose, onSaved }: {
  open: boolean; chapter: Chapter | null; onClose: () => void; onSaved: (c: Chapter) => Promise<void> | void;
}) {
  const { run, busy } = useAction();
  const [values, setValues] = useState<ChapterInput>(EMPTY);
  const [errors, setErrors] = useState<Partial<Record<keyof ChapterInput, string>>>({});

  useEffect(() => {
    if (!open) return;
    setErrors({});
    setValues(chapter
      ? { name: chapter.name, description: chapter.description, location: chapter.location, contact_email: chapter.contact_email ?? '',
          contact_phone: chapter.contact_phone ?? '', is_public: chapter.is_public }
      : EMPTY);
  }, [open, chapter]);

  const set = <K extends keyof ChapterInput>(k: K, v: ChapterInput[K]) => setValues((s) => ({ ...s, [k]: v }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const next: typeof errors = {};
    if (values.name.trim().length < 2) next.name = 'Enter a chapter name (at least 2 characters).';
    if (values.contact_email && !isValidEmail(values.contact_email)) next.contact_email = 'Enter a valid email address.';
    if (values.contact_phone && !/^[0-9+() -]{6,30}$/.test(values.contact_phone)) next.contact_phone = 'Use digits, spaces, +, - and parentheses only.';
    setErrors(next);
    if (Object.keys(next).length) return;
    let saved: Chapter | null = null;
    const ok = await run(async () => {
      saved = await chaptersService.save(chapter?.id ?? null, { ...values, name: values.name.trim() });
    }, chapter ? 'Chapter updated.' : 'Chapter created.');
    if (ok && saved) {
      await onSaved(saved);
      onClose();
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={chapter ? 'Edit chapter' : 'New chapter'}
      footer={<>
        <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button type="submit" form="chapter-form" icon={Save} disabled={busy}>{busy ? 'Saving…' : 'Save chapter'}</Button>
      </>}>
      <form id="chapter-form" onSubmit={submit} noValidate className="space-y-4">
        <FormField label="Chapter name" error={errors.name}>
          {(id) => <TextInput id={id} value={values.name} onChange={(e) => set('name', e.target.value)} maxLength={120} invalid={!!errors.name} />}
        </FormField>
        <FormField label="Location">
          {(id) => <TextInput id={id} value={values.location} onChange={(e) => set('location', e.target.value)} maxLength={200} />}
        </FormField>
        <FormField label="Description">
          {(id) => <TextArea id={id} rows={3} value={values.description} onChange={(e) => set('description', e.target.value)} maxLength={2000} />}
        </FormField>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label="Contact email" error={errors.contact_email}>
            {(id) => <TextInput id={id} type="email" value={values.contact_email} onChange={(e) => set('contact_email', e.target.value)} invalid={!!errors.contact_email} />}
          </FormField>
          <FormField label="Contact phone" error={errors.contact_phone}>
            {(id) => <TextInput id={id} value={values.contact_phone} onChange={(e) => set('contact_phone', e.target.value)} invalid={!!errors.contact_phone} />}
          </FormField>
        </div>
        <div className="flex items-center justify-between gap-4 rounded-lg border border-gray-200 px-4 py-3">
          <div>
            <p className="text-sm font-medium text-gray-900">Show on the public website</p>
            <p className="text-xs text-gray-500">Name, description, location and contact email become publicly visible.</p>
          </div>
          <Toggle checked={values.is_public} onChange={(v) => set('is_public', v)} label="Show on the public website" />
        </div>
      </form>
    </Modal>
  );
}
