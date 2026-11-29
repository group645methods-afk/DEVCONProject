import { useMemo, useState } from 'react';
import { Check, Eye, UserPlus, X } from 'lucide-react';
import {
  Avatar, Badge, Button, Card, CardHeader, LoadError, NoAccess, PageHeader, Pagination, ReasonDialog, SearchInput, Select,
  StatusBadge, Tabs, type TabItem,
} from '@/components/ui';
import { EmptyRow, Table, TBody, Td, Th, THead, Tr } from '@/components/tables/Table';
import { usePagination } from '@/hooks/usePagination';
import { useAction } from '@/hooks/useAction';
import { useAdminStore } from '@/store/AdminStore';
import { useAuth } from '@/store/AuthStore';
import { usersService } from '@/services/users';
import type { User } from '@/types';
import { formatDate, PLACEHOLDER } from '@/utils';
import { UserDetailsDrawer } from './UserDetailsDrawer';
import { ApproveDialog, InviteUserModal, statusLabel } from './UserDialogs';

const ALL = '';
type Sort = 'newest' | 'oldest' | 'name' | 'role';

export default function UsersPage() {
  const { users, chapters, lookups, loading, error, reload, reloadUsers } = useAdminStore();
  const { profile, can } = useAuth();
  const { run } = useAction();

  const [query, setQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<string>(ALL);
  const [statusFilter, setStatusFilter] = useState('');
  const [chapterFilter, setChapterFilter] = useState('');
  const [sort, setSort] = useState<Sort>('newest');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [approving, setApproving] = useState<User | null>(null);
  const [rejecting, setRejecting] = useState<User | null>(null);

  const chapterName = (id: string) => chapters.find((c) => c.id === id)?.name;
  const pending = useMemo(() => users.filter((u) => u.status === 'pending'), [users]);

  const tabs: TabItem<string>[] = useMemo(
    () => [
      { value: ALL, label: 'All', count: users.length },
      ...lookups.roles.map((r) => ({ value: r.value, label: r.label, count: users.filter((u) => u.role === r.value).length })),
    ],
    [users, lookups.roles],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = users.filter(
      (u) =>
        (roleFilter === ALL || u.role === roleFilter) &&
        (!statusFilter || (statusFilter.startsWith('disabled:') ? u.statusDetail === statusFilter.slice(9) : u.status === statusFilter)) &&
        (!chapterFilter || u.chapterIds.includes(chapterFilter)) &&
        (!q || u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q)),
    );
    const by: Record<Sort, (a: User, b: User) => number> = {
      newest: (a, b) => b.joinedAt.localeCompare(a.joinedAt),
      oldest: (a, b) => a.joinedAt.localeCompare(b.joinedAt),
      name: (a, b) => a.name.localeCompare(b.name),
      role: (a, b) => a.role.localeCompare(b.role) || a.name.localeCompare(b.name),
    };
    return [...list].sort(by[sort]);
  }, [users, query, roleFilter, statusFilter, chapterFilter, sort]);

  const { page, setPage, totalPages, pageItems, total, pageSize } = usePagination(filtered, 10);
  const resetPage = <T,>(fn: (v: T) => void) => (v: T) => {
    fn(v);
    setPage(1);
  };

  if (!can('users.view')) return <NoAccess permission="users.view" />;

  const canApprove = can('users.approve');
  const statusOptions = [
    { value: '', label: 'Any status' },
    { value: 'pending', label: 'Pending' },
    { value: 'active', label: 'Active' },
    { value: 'disabled', label: 'Disabled (all)' },
    { value: 'disabled:rejected', label: 'Rejected' },
    { value: 'disabled:deactivated', label: 'Deactivated' },
    { value: 'disabled:suspended', label: 'Suspended' },
  ];

  return (
    <>
      <PageHeader
        title="Users and Roles"
        description="Approve registrations, assign roles, manage account status and chapter membership."
        actions={
          can('users.invite') && (
            <Button icon={UserPlus} onClick={() => setInviteOpen(true)}>
              Invite User
            </Button>
          )
        }
      />

      {error && (
        <div className="mb-6">
          <LoadError error={error} onRetry={reload} />
        </div>
      )}

      {canApprove && pending.length > 0 && (
        <Card className="mb-6 border-amber-200">
          <CardHeader
            title={
              <span className="flex items-center gap-2">
                Pending approvals <Badge tone="amber">{pending.length}</Badge>
              </span>
            }
            description="New registrations cannot sign in to the dashboard until a Super Admin approves them."
          />
          <ul className="divide-y divide-gray-100">
            {pending.map((u) => (
              <li key={u.id} className="flex flex-col gap-3 px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex min-w-0 items-center gap-3">
                  <Avatar name={u.name || u.email} size="sm" />
                  <div className="min-w-0">
                    <p className="truncate font-medium text-gray-900">{u.name || PLACEHOLDER}</p>
                    <p className="truncate text-xs text-gray-500">
                      {u.email} · registered {formatDate(u.joinedAt)}
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 gap-2">
                  <Button size="sm" variant="secondary" icon={X} onClick={() => setRejecting(u)}>
                    Reject
                  </Button>
                  <Button size="sm" icon={Check} onClick={() => setApproving(u)}>
                    Approve
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card>
        <div className="space-y-4 border-b border-gray-100 p-5">
          <div className="flex flex-col gap-3 lg:flex-row">
            <SearchInput value={query} onChange={resetPage(setQuery)} placeholder="Search by name or email" className="lg:max-w-sm lg:flex-1" />
            <Select className="lg:w-48" aria-label="Filter by status" value={statusFilter} options={statusOptions} onChange={resetPage(setStatusFilter)} />
            <Select
              className="lg:w-48"
              aria-label="Filter by chapter"
              value={chapterFilter}
              options={[{ value: '', label: 'Any chapter' }, ...chapters.map((c) => ({ value: c.id, label: c.name }))]}
              onChange={resetPage(setChapterFilter)}
            />
            <Select
              className="lg:w-44"
              aria-label="Sort"
              value={sort}
              options={[
                { value: 'newest', label: 'Newest first' },
                { value: 'oldest', label: 'Oldest first' },
                { value: 'name', label: 'Name A–Z' },
                { value: 'role', label: 'Role' },
              ]}
              onChange={(v) => setSort(v as Sort)}
            />
          </div>
          <Tabs items={tabs} value={roleFilter} onChange={resetPage(setRoleFilter)} />
        </div>

        <Table>
          <THead>
            <tr>
              <Th>Name</Th>
              <Th>Email</Th>
              <Th>Role</Th>
              <Th>Chapters</Th>
              <Th>Status</Th>
              <Th>Registered</Th>
              <Th className="text-right">Actions</Th>
            </tr>
          </THead>
          <TBody>
            {total === 0 ? (
              <EmptyRow colSpan={7} loading={loading} message={users.length ? 'No users match these filters' : undefined} />
            ) : (
              pageItems.map((u) => (
                <Tr key={u.id}>
                  <Td>
                    <div className="flex items-center gap-3">
                      <Avatar name={u.name || u.email} size="sm" />
                      <span className="whitespace-nowrap font-medium text-gray-900">
                        {u.name || PLACEHOLDER}
                        {u.id === profile?.id && <span className="ml-1.5 text-xs font-normal text-gray-400">(you)</span>}
                      </span>
                    </div>
                  </Td>
                  <Td className="text-gray-500">{u.email}</Td>
                  <Td>
                    <StatusBadge value={u.role} options={lookups.roles} />
                  </Td>
                  <Td className="max-w-[200px] truncate text-gray-600">
                    {u.chapterIds.map(chapterName).filter(Boolean).join(', ') || PLACEHOLDER}
                  </Td>
                  <Td>
                    <Badge tone={u.status === 'active' ? 'green' : u.status === 'pending' ? 'amber' : 'gray'} dot>
                      {statusLabel(u)}
                    </Badge>
                  </Td>
                  <Td className="whitespace-nowrap text-gray-500">{formatDate(u.joinedAt)}</Td>
                  <Td className="text-right">
                    <Button size="sm" variant="ghost" icon={Eye} onClick={() => setSelectedId(u.id)}>
                      View
                    </Button>
                  </Td>
                </Tr>
              ))
            )}
          </TBody>
        </Table>
        <Pagination page={page} totalPages={totalPages} total={total} pageSize={pageSize} onPageChange={setPage} />
      </Card>

      <UserDetailsDrawer userId={selectedId} onClose={() => setSelectedId(null)} />
      <InviteUserModal open={inviteOpen} onClose={() => setInviteOpen(false)} onInvited={reloadUsers} />
      <ApproveDialog user={approving} onClose={() => setApproving(null)} onDone={reloadUsers} />
      <ReasonDialog
        open={!!rejecting}
        title={`Reject ${rejecting?.name || rejecting?.email || 'registration'}?`}
        description="The account is disabled and kept for the record. The person cannot access the dashboard."
        confirmLabel="Reject registration"
        tone="danger"
        onCancel={() => setRejecting(null)}
        onConfirm={async (reason) => {
          const target = rejecting;
          if (!target) return false;
          const ok = await run(() => usersService.reject(target.id, reason), 'Registration rejected.');
          if (ok) {
            setRejecting(null);
            await reloadUsers();
          }
          return ok;
        }}
      />
    </>
  );
}
