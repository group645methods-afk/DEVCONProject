import { useEffect, useState, type FormEvent } from 'react';
import { UserPlus } from 'lucide-react';
import { Button, Modal, useToast } from '@/components/ui';
import { EMPTY_USER_FORM, UserForm, validateUserForm, type UserFormErrors, type UserFormValues } from '@/components/forms/UserForm';
import { useAdminStore } from '@/store/AdminStore';

export function AddUserModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { createUser } = useAdminStore();
  const notify = useToast();
  const [values, setValues] = useState<UserFormValues>(EMPTY_USER_FORM);
  const [errors, setErrors] = useState<UserFormErrors>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setValues(EMPTY_USER_FORM);
      setErrors({});
    }
  }, [open]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs = validateUserForm(values);
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setSaving(true);
    const ok = await createUser({ ...values, name: values.name.trim(), email: values.email.trim() });
    setSaving(false);
    if (ok) {
      notify('User added.');
      onClose();
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add user"
      description="Create a new account and assign a role and chapter."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="add-user-form" icon={UserPlus} disabled={saving}>
            Add user
          </Button>
        </>
      }
    >
      <form id="add-user-form" onSubmit={submit} noValidate>
        <UserForm values={values} errors={errors} onChange={setValues} />
      </form>
    </Modal>
  );
}
