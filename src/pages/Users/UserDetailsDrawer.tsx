import { useEffect, useState } from 'react';
import { Check, KeyRound, Pencil, Trash2 } from 'lucide-react';
import { Avatar, Button, ConfirmDialog, Drawer, StatusBadge, useToast } from '@/components/ui';
import { UserForm, validateUserForm, type UserFormErrors, type UserFormValues } from '@/components/forms/UserForm';
import { useAdminStore } from '@/store/AdminStore';
import type { User } from '@/types';
import { chapterName, findOption, PLACEHOLDER } from '@/utils';

interface Props {
  userId: string | null;
  onClose: () => void;
}

const toForm = ({ name, email, role, chapterId, status }: User): UserFormValues => ({ name, email, role, chapterId, status });

export function UserDetailsDrawer({ userId, onClose }: Props) {
  const { users, chapters, lookups, updateUser, deleteUser, sendPasswordReset } = useAdminStore();
  const notify = useToast();
  const user = users.find((u) => u.id === userId) ?? null;

  const [editing, setEditing] = useState(false);
  const [values, setValues] = useState<UserFormValues | null>(null);
  const [errors, setErrors] = useState<UserFormErrors>({});
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [resetSent, setResetSent] = useState(false);

  // Reset local state whenever a different user is opened.
  useEffect(() => {
    if (!user) return;
    setValues(toForm(user));
    setEditing(false);
    setErrors({});
    setResetSent(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  if (!user || !values) return null;

  const save = async () => {
    const errs = validateUserForm(values);
    setErrors(errs);
    if (Object.keys(errs).length) return;
    if (await updateUser(user.id, { ...values, name: values.name.trim(), email: values.email.trim() })) {
      setEditing(false);
      notify('Changes saved.');
    }
  };

  const sendReset = async () => {
    if (await sendPasswordReset(user.id)) {
      setResetSent(true);
      notify('Password reset link sent.', 'info');
    }
  };

  const rows: [string, string][] = [
    ['Full Name', user.name || PLACEHOLDER],
    ['Email', user.email || PLACEHOLDER],
    ['Role', findOption(lookups.roles, user.role)?.label ?? (user.role || PLACEHOLDER)],
    ['Chapter', chapterName(chapters, user.chapterId)],
  ];

  return (
    <>
      <Drawer
        open
        onClose={onClose}
        title="User details"
        footer={
          editing ? (
            <div className="flex justify-end gap-2">
              <Button
                variant="secondary"
                onClick={() => {
                  setValues(toForm(user));
                  setErrors({});
                  setEditing(false);
                }}
              >
                Cancel
              </Button>
              <Button icon={Check} onClick={save}>
                Save Changes
              </Button>
            </div>
          ) : (
            <Button variant="ghost" icon={Trash2} className="w-full text-red-600 hover:bg-red-50 hover:text-red-700" onClick={() => setConfirmRemove(true)}>
              Remove from System
            </Button>
          )
        }
      >
        <div className="flex items-center gap-4">
          <Avatar name={user.name} size="lg" />
          <div className="min-w-0">
            <p className="truncate text-base font-semibold text-gray-900">{user.name}</p>
            <p className="truncate text-sm text-gray-500">{user.email}</p>
            <div className="mt-1.5">
              <StatusBadge value={user.status} options={lookups.userStatuses} />
            </div>
          </div>
        </div>

        <div className="mt-6">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-gray-900">Account information</h3>
            {!editing && (
              <Button size="sm" variant="subtle" icon={Pencil} onClick={() => setEditing(true)}>
                Edit
              </Button>
            )}
          </div>

          {editing ? (
            <UserForm values={values} errors={errors} onChange={setValues} />
          ) : (
            <dl className="divide-y divide-gray-100 rounded-xl border border-gray-200">
              {rows.map(([k, v]) => (
                <div key={k} className="flex items-center justify-between gap-4 px-4 py-3">
                  <dt className="text-sm text-gray-500">{k}</dt>
                  <dd className="truncate text-right text-sm font-medium text-gray-900">{v}</dd>
                </div>
              ))}
              <div className="flex items-center justify-between gap-4 px-4 py-3">
                <dt className="text-sm text-gray-500">Account Status</dt>
                <dd>
                  <StatusBadge value={user.status} options={lookups.userStatuses} />
                </dd>
              </div>
            </dl>
          )}
        </div>

        <div className="mt-6 rounded-xl border border-gray-200 p-4">
          <h3 className="text-sm font-semibold text-gray-900">Security</h3>
          <p className="mt-1 text-sm text-gray-500">Send the user an email with a link to set a new password.</p>
          <Button variant="secondary" size="sm" icon={KeyRound} className="mt-3" onClick={sendReset}>
            Send Password Reset Link
          </Button>
          {resetSent && (
            <p className="mt-2 flex items-center gap-1.5 text-xs text-emerald-700">
              <Check className="h-3.5 w-3.5" /> Reset link sent to {user.email}.
            </p>
          )}
        </div>
      </Drawer>

      <ConfirmDialog
        open={confirmRemove}
        title={`Remove ${user.name}?`}
        message="This permanently removes the account from the system."
        confirmLabel="Remove user"
        onCancel={() => setConfirmRemove(false)}
        onConfirm={async () => {
          setConfirmRemove(false);
          if (await deleteUser(user.id)) {
            notify('User removed.');
            onClose();
          }
        }}
      />
    </>
  );
}
