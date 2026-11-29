import { useEffect, useState, type ReactNode } from 'react';
import { Ban, Check, KeyRound, Pencil, PlayCircle, ShieldOff, Trash2, UserMinus, X } from 'lucide-react';
import { Avatar, Badge, Button, Drawer, ReasonDialog, Select, StatusBadge, TextInput } from '@/components/ui';
import { useAction } from '@/hooks/useAction';
import { useAssignableRoleOptions, useChapterOptions, withPlaceholder } from '@/hooks/useOptions';
import { useAdminStore } from '@/store/AdminStore';
import { useAuth } from '@/store/AuthStore';
import { usersService } from '@/services/users';
import { chaptersService } from '@/services/chapters';
import { formatDateTime, PLACEHOLDER } from '@/utils';
import { ApproveDialog, statusLabel } from './UserDialogs';

type Pending = null | 'reject' | 'deactivate' | 'suspend' | 'reactivate' | 'unsuspend';

export function UserDetailsDrawer({ userId, onClose }: { userId: string | null; onClose: () => void }) {
  const { users, chapters, lookups, reloadUsers, reloadChapters } = useAdminStore();
  const { profile, can, refreshAccess } = useAuth();
  const { run, busy } = useAction();
  const roleOptions = useAssignableRoleOptions();
  const chapterOptions = useChapterOptions();
  const user = users.find((u) => u.id === userId) ?? null;

  const [role, setRole] = useState('');
  const [editingName, setEditingName] = useState(false);
  const [name, setName] = useState('');
  const [addChapter, setAddChapter] = useState('');
  const [dialog, setDialog] = useState<Pending>(null);
  const [approveOpen, setApproveOpen] = useState(false);

  useEffect(() => {
    if (user) {
      setRole(user.role);
      setName(user.name);
      setEditingName(false);
      setAddChapter('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  if (!user) return null;

  const isSelf = user.id === profile?.id;
  const refresh = async () => {
    await Promise.all([reloadUsers(), reloadChapters()]);
    if (isSelf) await refreshAccess();
  };
  const ledChapters = chapters.filter((c) => c.head_id === user.id);
  const memberChapters = chapters.filter((c) => user.chapterIds.includes(c.id) && c.head_id !== user.id);
  const canManageRoles = can('users.manage_roles') && !isSelf;
  const canManageStatus = can('users.manage_status') && !isSelf;
  const canApprove = can('users.approve') && !isSelf;
  const isRejected = user.status === 'disabled' && user.role === 'pending';
  const membershipAllowed = user.status === 'active' && !['pending', 'chapter_head', 'super_admin'].includes(user.role);

  const rows: [string, ReactNode][] = [
    ['Role', <StatusBadge key="r" value={user.role} options={lookups.roles} />],
    ['Status', <Badge key="s" tone={user.status === 'active' ? 'green' : user.status === 'pending' ? 'amber' : 'gray'} dot>{statusLabel(user)}</Badge>],
    ['Registered', formatDateTime(user.joinedAt)],
    ['Approved', user.approvedAt ? `${formatDateTime(user.approvedAt)} by ${users.find((u) => u.id === user.approvedBy)?.name ?? 'a Super Admin'}` : PLACEHOLDER],
    ['Last status change', formatDateTime(user.statusChangedAt)],
  ];
  if (user.statusReason) rows.push(['Reason', user.statusReason]);

  const reasonDialogs: Record<Exclude<Pending, null>, { title: string; label: string; confirm: string; min: number; tone: 'danger' | 'primary'; description: string; action: (r: string) => Promise<unknown>; done: string }> = {
    reject: { title: 'Reject registration', label: 'Reason', confirm: 'Reject', min: 3, tone: 'danger', description: 'The account is disabled and kept for the record.', action: (r) => usersService.reject(user.id, r), done: 'Registration rejected.' },
    deactivate: { title: 'Deactivate account', label: 'Reason', confirm: 'Deactivate', min: 3, tone: 'danger', description: 'The account loses dashboard access immediately. Existing sessions end when they next refresh.', action: (r) => usersService.deactivate(user.id, r), done: 'Account deactivated.' },
    suspend: { title: 'Suspend account', label: 'Reason', confirm: 'Suspend', min: 3, tone: 'danger', description: 'Access is removed immediately and sign-in is blocked in Supabase Auth.', action: (r) => usersService.suspend(user.id, r), done: 'Account suspended and signed out.' },
    reactivate: { title: 'Reactivate account', label: 'Note', confirm: 'Reactivate', min: 0, tone: 'primary', description: 'The account regains its role and dashboard access.', action: (r) => usersService.reactivate(user.id, r), done: 'Account reactivated.' },
    unsuspend: { title: 'Lift suspension', label: 'Note', confirm: 'Lift suspension', min: 0, tone: 'primary', description: 'Sign-in is unblocked and dashboard access restored.', action: (r) => usersService.unsuspend(user.id, r), done: 'Suspension lifted.' },
  };
  const active = dialog ? reasonDialogs[dialog] : null;

  return (
    <>
      <Drawer open onClose={onClose} title="User details">
        <div className="flex items-center gap-4">
          <Avatar name={user.name || user.email} size="lg" />
          <div className="min-w-0 flex-1">
            {editingName ? (
              <div className="flex gap-2">
                <TextInput value={name} onChange={(e) => setName(e.target.value)} maxLength={120} aria-label="Full name" />
                <Button size="sm" icon={Check} disabled={busy || !name.trim()}
                  onClick={async () => {
                    const ok = await run(() => (isSelf ? usersService.updateOwnName(name.trim()) : usersService.updateName(user.id, name.trim())), 'Name updated.');
                    if (ok) {
                      setEditingName(false);
                      await refresh();
                    }
                  }}
                  aria-label="Save name"
                />
                <Button size="sm" variant="ghost" icon={X} onClick={() => setEditingName(false)} aria-label="Cancel" />
              </div>
            ) : (
              <p className="flex items-center gap-2 truncate text-base font-semibold text-gray-900">
                {user.name || PLACEHOLDER}
                {(isSelf || can('users.edit')) && (
                  <button onClick={() => setEditingName(true)} className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600" aria-label="Edit name">
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                )}
              </p>
            )}
            <p className="truncate text-sm text-gray-500">{user.email}</p>
          </div>
        </div>

        {isSelf && <p className="mt-4 rounded-lg bg-gray-50 px-3 py-2 text-xs text-gray-500">This is your account. Nobody can change their own role or status.</p>}

        <dl className="mt-6 divide-y divide-gray-100 rounded-xl border border-gray-200">
          {rows.map(([k, v]) => (
            <div key={k} className="flex items-center justify-between gap-4 px-4 py-2.5">
              <dt className="text-sm text-gray-500">{k}</dt>
              <dd className="max-w-[60%] text-right text-sm font-medium text-gray-900">{v}</dd>
            </div>
          ))}
        </dl>

        {/* ---- Account actions -------------------------------------------------- */}
        {!isSelf && (canApprove || canManageRoles || canManageStatus) && (
          <section className="mt-6">
            <h3 className="mb-3 text-sm font-semibold text-gray-900">Account</h3>
            <div className="space-y-3">
              {(user.status === 'pending' || isRejected) && canApprove && (
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" icon={Check} onClick={() => setApproveOpen(true)}>Approve</Button>
                  {user.status === 'pending' && (
                    <Button size="sm" variant="secondary" icon={X} onClick={() => setDialog('reject')}>Reject</Button>
                  )}
                </div>
              )}

              {user.role !== 'pending' && canManageRoles && (
                <div className="flex gap-2">
                  <Select className="flex-1" aria-label="Role" value={role} options={withPlaceholder(roleOptions)} onChange={setRole} />
                  <Button size="sm" variant="secondary" disabled={busy || !role || role === user.role}
                    onClick={async () => (await run(() => usersService.setRole(user.id, role), 'Role updated.')) && refresh()}>
                    Change role
                  </Button>
                </div>
              )}

              {canManageStatus && (
                <div className="flex flex-wrap gap-2">
                  {user.status === 'active' && (
                    <>
                      <Button size="sm" variant="secondary" icon={UserMinus} onClick={() => setDialog('deactivate')}>Deactivate</Button>
                      <Button size="sm" variant="danger" icon={Ban} onClick={() => setDialog('suspend')}>Suspend</Button>
                    </>
                  )}
                  {user.statusDetail === 'deactivated' && (
                    <Button size="sm" icon={PlayCircle} onClick={() => setDialog('reactivate')}>Reactivate</Button>
                  )}
                  {user.statusDetail === 'suspended' && (
                    <Button size="sm" icon={ShieldOff} onClick={() => setDialog('unsuspend')}>Lift suspension</Button>
                  )}
                </div>
              )}
            </div>
          </section>
        )}

        {/* ---- Chapters ---------------------------------------------------------- */}
        <section className="mt-6">
          <h3 className="mb-3 text-sm font-semibold text-gray-900">Chapters</h3>
          <ul className="divide-y divide-gray-100 rounded-xl border border-gray-200">
            {ledChapters.map((c) => (
              <li key={c.id} className="flex items-center justify-between px-4 py-2.5 text-sm">
                <span className="font-medium text-gray-900">{c.name}</span>
                <Badge tone="blue">Chapter head</Badge>
              </li>
            ))}
            {memberChapters.map((c) => (
              <li key={c.id} className="flex items-center justify-between px-4 py-2.5 text-sm">
                <span className="text-gray-900">{c.name}</span>
                {can('chapters.manage_members') && (
                  <Button size="sm" variant="ghost" icon={Trash2} className="text-red-600 hover:bg-red-50"
                    onClick={async () => (await run(() => chaptersService.removeMember(c.id, user.id), `Removed from ${c.name}.`)) && refresh()}>
                    Remove
                  </Button>
                )}
              </li>
            ))}
            {ledChapters.length + memberChapters.length === 0 && <li className="px-4 py-3 text-sm text-gray-400">Not in any chapter</li>}
          </ul>
          {can('chapters.manage_members') && membershipAllowed && (
            <div className="mt-3 flex gap-2">
              <Select className="flex-1" aria-label="Add to chapter" value={addChapter}
                options={withPlaceholder(chapterOptions.filter((o) => !user.chapterIds.includes(o.value)), 'Add to chapter…')} onChange={setAddChapter} />
              <Button size="sm" variant="secondary" disabled={!addChapter || busy}
                onClick={async () => {
                  if (await run(() => chaptersService.addMember(addChapter, user.id), 'Added to chapter.')) {
                    setAddChapter('');
                    await refresh();
                  }
                }}>
                Add
              </Button>
            </div>
          )}
          {user.role === 'chapter_head' && <p className="mt-2 text-xs text-gray-500">Chapter heads are assigned on the Chapters page.</p>}
        </section>

        {/* ---- Security ------------------------------------------------------------ */}
        {(isSelf || can('users.edit')) && (
          <section className="mt-6 rounded-xl border border-gray-200 p-4">
            <h3 className="text-sm font-semibold text-gray-900">Password</h3>
            <p className="mt-1 text-sm text-gray-500">Email a link to set a new password.</p>
            <Button variant="secondary" size="sm" icon={KeyRound} className="mt-3" disabled={busy}
              onClick={() => run(() => usersService.sendPasswordReset(user.email), `Reset link sent to ${user.email}.`)}>
              Send password reset link
            </Button>
          </section>
        )}
      </Drawer>

      <ApproveDialog user={approveOpen ? user : null} onClose={() => setApproveOpen(false)} onDone={refresh} />
      {active && (
        <ReasonDialog
          open
          title={active.title}
          description={active.description}
          label={active.label}
          confirmLabel={active.confirm}
          minLength={active.min}
          tone={active.tone}
          onCancel={() => setDialog(null)}
          onConfirm={async (reason) => {
            const ok = await run(() => active.action(reason), active.done);
            if (ok) {
              setDialog(null);
              await refresh();
            }
            return ok;
          }}
        />
      )}
    </>
  );
}

