import { FormField, Select, TextInput } from '@/components/ui';
import { fromChapterId, toChapterId, useChapterOptions, withPlaceholder } from '@/hooks/useOptions';
import { useAdminStore } from '@/store/AdminStore';
import type { UserInput } from '@/types';
import { isValidEmail } from '@/utils';

export type UserFormValues = UserInput;
export type UserFormErrors = Partial<Record<keyof UserFormValues, string>>;

export const EMPTY_USER_FORM: UserFormValues = { name: '', email: '', role: '', chapterId: null, status: '' };

export function validateUserForm(values: UserFormValues, requireRole = true): UserFormErrors {
  const errors: UserFormErrors = {};
  if (!values.name.trim()) errors.name = 'Full name is required.';
  if (!values.email.trim()) errors.email = 'Email is required.';
  else if (!isValidEmail(values.email)) errors.email = 'Enter a valid email address.';
  if (requireRole && !values.role) errors.role = 'Select a role.';
  return errors;
}

interface UserFormProps {
  values: UserFormValues;
  errors?: UserFormErrors;
  onChange: (values: UserFormValues) => void;
  disabled?: boolean;
  showStatus?: boolean;
}

export function UserForm({ values, errors = {}, onChange, disabled, showStatus = true }: UserFormProps) {
  const { lookups } = useAdminStore();
  const chapterOptions = useChapterOptions();
  const set = <K extends keyof UserFormValues>(key: K, value: UserFormValues[K]) => onChange({ ...values, [key]: value });

  return (
    <div className="space-y-4">
      <FormField label="Full name" error={errors.name}>
        {(id) => (
          <TextInput id={id} value={values.name} onChange={(e) => set('name', e.target.value)} disabled={disabled} invalid={!!errors.name} autoComplete="off" />
        )}
      </FormField>
      <FormField label="Email address" error={errors.email}>
        {(id) => (
          <TextInput id={id} type="email" value={values.email} onChange={(e) => set('email', e.target.value)} disabled={disabled} invalid={!!errors.email} autoComplete="off" />
        )}
      </FormField>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label="Role" error={errors.role}>
          {(id) => <Select id={id} value={values.role} options={withPlaceholder(lookups.roles)} onChange={(v) => set('role', v)} disabled={disabled} />}
        </FormField>
        <FormField label="Chapter">
          {(id) => (
            <Select
              id={id}
              value={fromChapterId(values.chapterId)}
              options={withPlaceholder(chapterOptions)}
              onChange={(v) => set('chapterId', toChapterId(v))}
              disabled={disabled}
            />
          )}
        </FormField>
      </div>
      {showStatus && (
        <FormField label="Account status">
          {(id) => <Select id={id} value={values.status} options={withPlaceholder(lookups.userStatuses)} onChange={(v) => set('status', v)} disabled={disabled} />}
        </FormField>
      )}
    </div>
  );
}
