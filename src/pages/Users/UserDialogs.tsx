import { useEffect, useState, type FormEvent } from 'react';
import { Check, UserPlus } from 'lucide-react';
import { Button, FormField, Modal, Select, TextArea, TextInput } from '@/components/ui';
import { useAction } from '@/hooks/useAction';
import { useAssignableRoleOptions, withPlaceholder } from '@/hooks/useOptions';
import { usersService } from '@/services/users';
import type { User } from '@/types';
import { humanize, isValidEmail } from '@/utils';

/** 'Rejected' / 'Deactivated' / 'Suspended' for disabled accounts, otherwise the status. */
export function statusLabel(u: User): string {
  return u.status === 'disabled' && u.statusDetail ? humanize(u.statusDetail) : humanize(u.status);
}

/** Approve a pending or rejected registration and assign its role. */
export function ApproveDialog({ user, onClose, onDone }: { user: User | null; onClose: () => void; onDone: () => Promise<void> | void }) {
  const roleOptions = useAssignableRoleOptions();
  const { run, busy } = useAction();
  const [role, setRole] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (user) {
      setRole('');
      setNote('');
      setError(null);
    }
  }, [user]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    if (!role) return setError('Select the role this person will have.');
    const ok = await run(() => usersService.approve(user.id, role, note.trim()), `${user.name || user.email} approved.`);
    if (ok) {
      await onDone();
      onClose();
    }
  };

  return (
    <Modal
      open={!!user}
      onClose={onClose}
      title={`Approve ${user?.name || user?.email || ''}`}
      description="The account becomes active with the role you choose. The person must have confirmed their email."
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form="approve-form" icon={Check} disabled={busy}>
            {busy ? 'Approving…' : 'Approve'}
          </Button>
        </>
      }
    >
      <form id="approve-form" onSubmit={submit} noValidate className="space-y-4">
        <FormField label="Role" error={error ?? undefined}>
          {(id) => <Select id={id} value={role} options={withPlaceholder(roleOptions)} onChange={setRole} />}
        </FormField>
        <FormField label="Note (optional)" hint="Recorded in the audit log.">
          {(id) => <TextArea id={id} rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />}
        </FormField>
      </form>
    </Modal>
  );
}

/** Invite someone by email (admin-users Edge Function). They appear as pending until approved. */
export function InviteUserModal({ open, onClose, onInvited }: { open: boolean; onClose: () => void; onInvited: () => Promise<void> | void }) {
  const { run, busy } = useAction();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [errors, setErrors] = useState<{ name?: string; email?: string }>({});

  useEffect(() => {
    if (open) {
      setName('');
      setEmail('');
      setErrors({});
    }
  }, [open]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const next: typeof errors = {};
    if (!name.trim()) next.name = 'Full name is required.';
    if (!isValidEmail(email)) next.email = 'Enter a valid email address.';
    setErrors(next);
    if (Object.keys(next).length) return;
    const ok = await run(() => usersService.invite(email.trim().toLowerCase(), name.trim()), `Invitation sent to ${email.trim()}.`);
    if (ok) {
      await onInvited();
      onClose();
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Invite user"
      description="We email an invitation. After they accept, approve them here and assign a role."
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form="invite-form" icon={UserPlus} disabled={busy}>
            {busy ? 'Sending…' : 'Send invitation'}
          </Button>
        </>
      }
    >
      <form id="invite-form" onSubmit={submit} noValidate className="space-y-4">
        <FormField label="Full name" error={errors.name}>
          {(id) => <TextInput id={id} value={name} onChange={(e) => setName(e.target.value)} maxLength={120} invalid={!!errors.name} />}
        </FormField>
        <FormField label="Email address" error={errors.email}>
          {(id) => <TextInput id={id} type="email" value={email} onChange={(e) => setEmail(e.target.value)} invalid={!!errors.email} />}
        </FormField>
      </form>
    </Modal>
  );
}
