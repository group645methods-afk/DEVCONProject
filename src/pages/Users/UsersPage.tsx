import { useMemo, useState } from 'react';
import { Eye, UserPlus } from 'lucide-react';
import { Avatar, Button, Card, PageHeader, Pagination, SearchInput, Select, StatusBadge, Tabs, type TabItem } from '@/components/ui';
import { EmptyRow, Table, TBody, Td, Th, THead, Tr } from '@/components/tables/Table';
import { AddUserModal } from '@/components/modals/AddUserModal';
import { fromChapterId, toChapterId, useChapterOptions, withPlaceholder } from '@/hooks/useOptions';
import { usePagination } from '@/hooks/usePagination';
import { useAdminStore } from '@/store/AdminStore';
import { UserDetailsDrawer } from './UserDetailsDrawer';

/** '' = no role filter ("All" tab). */
const ALL = '';

export default function UsersPage() {
  const { users, lookups, loading, updateUser } = useAdminStore();
  const chapterOptions = useChapterOptions();

  const [query, setQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<string>(ALL);
  const [addOpen, setAddOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const tabs: TabItem<string>[] = useMemo(
    () => [
      { value: ALL, label: 'All', count: users.length },
      ...lookups.roles.map((r) => ({ value: r.value, label: r.label, count: users.filter((u) => u.role === r.value).length })),
    ],
    [users, lookups.roles],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return users.filter(
      (u) => (roleFilter === ALL || u.role === roleFilter) && (!q || u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q)),
    );
  }, [users, query, roleFilter]);

  const { page, setPage, totalPages, pageItems, total, pageSize } = usePagination(filtered, 8);

  return (
    <>
      <PageHeader
        title="Users and Roles"
        description="Manage accounts, role assignments and chapter membership."
        actions={
          <Button icon={UserPlus} onClick={() => setAddOpen(true)}>
            Add User
          </Button>
        }
      />

      <Card>
        <div className="space-y-4 border-b border-gray-100 p-5">
          <SearchInput
            value={query}
            onChange={(v) => {
              setQuery(v);
              setPage(1);
            }}
            placeholder="Search by name or email"
            className="max-w-md"
          />
          <Tabs
            items={tabs}
            value={roleFilter}
            onChange={(v) => {
              setRoleFilter(v);
              setPage(1);
            }}
          />
        </div>

        <Table>
          <THead>
            <tr>
              <Th>Name</Th>
              <Th>Email</Th>
              <Th>Role</Th>
              <Th>Chapter</Th>
              <Th>Status</Th>
              <Th className="text-right">Actions</Th>
            </tr>
          </THead>
          <TBody>
            {total === 0 ? (
              <EmptyRow colSpan={6} loading={loading} />
            ) : (
              pageItems.map((u) => (
                <Tr key={u.id}>
                  <Td>
                    <div className="flex items-center gap-3">
                      <Avatar name={u.name} size="sm" />
                      <span className="whitespace-nowrap font-medium text-gray-900">{u.name}</span>
                    </div>
                  </Td>
                  <Td className="text-gray-500">{u.email}</Td>
                  <Td>
                    <Select
                      size="sm"
                      className="w-48"
                      aria-label={`Role for ${u.name}`}
                      value={u.role}
                      options={withPlaceholder(lookups.roles)}
                      onChange={(v) => v && void updateUser(u.id, { role: v })}
                    />
                  </Td>
                  <Td>
                    <Select
                      size="sm"
                      className="w-36"
                      aria-label={`Chapter for ${u.name}`}
                      value={fromChapterId(u.chapterId)}
                      options={withPlaceholder(chapterOptions)}
                      onChange={(v) => void updateUser(u.id, { chapterId: toChapterId(v) })}
                    />
                  </Td>
                  <Td>
                    <StatusBadge value={u.status} options={lookups.userStatuses} />
                  </Td>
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

      <AddUserModal open={addOpen} onClose={() => setAddOpen(false)} />
      <UserDetailsDrawer userId={selectedId} onClose={() => setSelectedId(null)} />
    </>
  );
}
