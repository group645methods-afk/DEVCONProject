import { useEffect, useState, type FormEvent } from 'react';
import { UserPlus } from 'lucide-react';
import { Button, FormField, Modal, TextInput, useToast } from '@/components/ui';
import { EMPTY_USER_FORM, validateUserForm, type UserFormErrors } from '@/components/forms/UserForm';
import { useAdminStore } from '@/store/AdminStore';
import type { Chapter } from '@/types';

interface Props {
  open: boolean;
  chapter: Chapter;
  onClose: () => void;
}

/** Adds a member to a chapter roster. The backend assigns the Lead Learner role. */
export function AddLeadLearnerModal({ open, chapter, onClose }: Props) {
  const { addChapterMember } = useAdminStore();
  const notify = useToast();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [errors, setErrors] = useState<UserFormErrors>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setName('');
      setEmail('');
      setErrors({});
    }
  }, [open]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs = validateUserForm({ ...EMPTY_USER_FORM, name, email }, false);
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setSaving(true);
    const ok = await addChapterMember(chapter.id, { name: name.trim(), email: email.trim() });
    setSaving(false);
    if (ok) {
      notify(`Added to ${chapter.name}.`);
      onClose();
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="sm"
      title="Add Lead Learner"
      description={chapter.name}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="add-ll-form" icon={UserPlus} disabled={saving}>
            Add to roster
          </Button>
        </>
      }
    >
      <form id="add-ll-form" onSubmit={submit} noValidate className="space-y-4">
        <FormField label="Full name" error={errors.name}>
          {(id) => <TextInput id={id} value={name} onChange={(e) => setName(e.target.value)} invalid={!!errors.name} autoFocus />}
        </FormField>
        <FormField label="Email address" error={errors.email}>
          {(id) => <TextInput id={id} type="email" value={email} onChange={(e) => setEmail(e.target.value)} invalid={!!errors.email} />}
        </FormField>
      </form>
    </Modal>
  );
}
