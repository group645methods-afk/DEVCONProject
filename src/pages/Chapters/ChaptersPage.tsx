import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Building2, Crown, GraduationCap, MapPin, Trash2, UserCheck, UserPlus } from 'lucide-react';
import { Avatar, Button, Card, CardHeader, ConfirmDialog, PageHeader, SearchInput, Select, StatusBadge, useToast } from '@/components/ui';
import { EmptyRow, Table, TBody, Td, Th, THead, Tr } from '@/components/tables/Table';
import { AddLeadLearnerModal } from '@/components/modals/AddLeadLearnerModal';
import { useChapterOptions, withPlaceholder } from '@/hooks/useOptions';
import { useAdminStore } from '@/store/AdminStore';
import type { User } from '@/types';
import { cn, findOption, PLACEHOLDER } from '@/utils';

export default function ChaptersPage() {
  const { users, chapters, lookups, loading, updateUser, deleteUser } = useAdminStore();
  const notify = useToast();
  const chapterOptions = useChapterOptions();
  const [params, setParams] = useSearchParams();
  const selected = chapters.find((c) => c.id === params.get('chapter')) ?? chapters[0] ?? null;

  const [query, setQuery] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const [toRemove, setToRemove] = useState<User | null>(null);

  const roster = useMemo(() => {
    if (!selected) return [];
    const q = query.trim().toLowerCase();
    return users
      .filter((u) => u.chapterId === selected.id)
      .filter((u) => !q || u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q));
  }, [users, selected, query]);

  const selectChapter = (id: string) => {
    if (!id) return;
    setParams({ chapter: id });
    setQuery('');
  };

  return (
    <>
      <PageHeader title="Chapters" description="View chapter leadership and manage each chapter's roster." />

      {chapters.length === 0 ? (
        <Card className="px-5 py-12 text-center text-sm text-gray-400">{loading ? 'Loading…' : 'No data available'}</Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {chapters.map((ch) => {
            const active = ch.id === selected?.id;
            return (
              <button
                key={ch.id}
                onClick={() => selectChapter(ch.id)}
                aria-pressed={active}
                className={cn(
                  'rounded-xl border bg-white p-5 text-left shadow-card transition-all',
                  active ? 'border-brand-500 ring-2 ring-brand-500/20' : 'border-gray-200 hover:border-gray-300',
                )}
              >
                <div className="flex items-center gap-3">
                  <span className={cn('flex h-10 w-10 items-center justify-center rounded-lg', active ? 'bg-brand-600 text-white' : 'bg-brand-50 text-brand-600')}>
                    <Building2 className="h-5 w-5" />
                  </span>
                  <div>
                    <p className="font-semibold text-gray-900">{ch.name}</p>
                    {ch.location && (
                      <p className="flex items-center gap-1 text-xs text-gray-500">
                        <MapPin className="h-3 w-3" /> {ch.location}
                      </p>
                    )}
                  </div>
                </div>
                <div className="mt-4 flex items-center gap-2 text-sm text-gray-600">
                  <Crown className="h-4 w-4 text-amber-500" />
                  <span className="text-gray-500">Chapter Head:</span>
                  <span className="truncate font-medium text-gray-900">{ch.headName || PLACEHOLDER}</span>
                </div>
                <div className="mt-4 grid grid-cols-2 gap-3 border-t border-gray-100 pt-4">
                  <div>
                    <p className="flex items-center gap-1.5 text-xs text-gray-500">
                      <GraduationCap className="h-3.5 w-3.5" /> Lead Learners
                    </p>
                    <p className="mt-0.5 text-xl font-semibold text-gray-900">{ch.leadLearnerCount ?? 0}</p>
                  </div>
                  <div>
                    <p className="flex items-center gap-1.5 text-xs text-gray-500">
                      <UserCheck className="h-3.5 w-3.5" /> Active Users
                    </p>
                    <p className="mt-0.5 text-xl font-semibold text-gray-900">{ch.activeUserCount ?? 0}</p>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}

      <Card className="mt-6">
        <CardHeader
          title="Chapter roster"
          description={selected?.name ?? PLACEHOLDER}
          actions={
            <>
              <Select
                className="w-40"
                aria-label="Select chapter"
                value={selected?.id ?? ''}
                options={withPlaceholder(chapterOptions)}
                onChange={selectChapter}
              />
              <Button icon={UserPlus} onClick={() => setAddOpen(true)} disabled={!selected}>
                Add Lead Learner
              </Button>
            </>
          }
        />
        <div className="border-b border-gray-100 px-5 py-3">
          <SearchInput value={query} onChange={setQuery} placeholder="Search this roster" className="max-w-sm" />
        </div>

        <Table>
          <THead>
            <tr>
              <Th>Name</Th>
              <Th>Email</Th>
              <Th>Role</Th>
              <Th>Status</Th>
              <Th className="text-right">Actions</Th>
            </tr>
          </THead>
          <TBody>
            {roster.length === 0 ? (
              <EmptyRow colSpan={5} loading={loading} />
            ) : (
              roster.map((u) => (
                <Tr key={u.id}>
                  <Td>
                    <div className="flex items-center gap-3">
                      <Avatar name={u.name} size="sm" />
                      <span className="whitespace-nowrap font-medium text-gray-900">{u.name}</span>
                    </div>
                  </Td>
                  <Td className="text-gray-500">{u.email}</Td>
                  <Td className="whitespace-nowrap">{findOption(lookups.roles, u.role)?.label ?? u.role}</Td>
                  <Td>
                    <div className="flex items-center gap-2">
                      <StatusBadge value={u.status} options={lookups.userStatuses} className="hidden sm:inline-flex" />
                      <Select
                        size="sm"
                        className="w-28"
                        aria-label={`Status for ${u.name}`}
                        value={u.status}
                        options={withPlaceholder(lookups.userStatuses)}
                        onChange={(v) => v && void updateUser(u.id, { status: v })}
                      />
                    </div>
                  </Td>
                  <Td>
                    <div className="flex items-center justify-end gap-2">
                      <Select
                        size="sm"
                        className="w-36"
                        aria-label={`Move ${u.name} to another chapter`}
                        value=""
                        options={withPlaceholder(chapterOptions.filter((c) => c.value !== selected?.id), 'Move to...')}
                        onChange={(v) => v && void updateUser(u.id, { chapterId: v })}
                      />
                      <Button
                        size="sm"
                        variant="ghost"
                        icon={Trash2}
                        className="text-red-600 hover:bg-red-50 hover:text-red-700"
                        onClick={() => setToRemove(u)}
                        aria-label={`Remove ${u.name}`}
                      >
                        <span className="hidden xl:inline">Remove</span>
                      </Button>
                    </div>
                  </Td>
                </Tr>
              ))
            )}
          </TBody>
        </Table>
      </Card>

      {selected && <AddLeadLearnerModal open={addOpen} chapter={selected} onClose={() => setAddOpen(false)} />}
      <ConfirmDialog
        open={!!toRemove}
        title={`Remove ${toRemove?.name ?? ''}?`}
        message="This user will be removed from the system and from this roster."
        confirmLabel="Remove"
        onCancel={() => setToRemove(null)}
        onConfirm={async () => {
          const target = toRemove;
          setToRemove(null);
          if (target && (await deleteUser(target.id))) notify('User removed.');
        }}
      />
    </>
  );
}
