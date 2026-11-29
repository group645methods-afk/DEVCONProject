import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Archive, Building2, CalendarDays, Crown, GraduationCap, Mail, MapPin, Pencil, Phone, Plus, RotateCcw, Trash2, UserCheck, UserPlus } from 'lucide-react';
import {
  Avatar, Badge, Button, Card, CardHeader, ConfirmDialog, EmptyState, LoadError, NoAccess, PageHeader, SearchInput, Select, StatusBadge,
} from '@/components/ui';
import { EmptyRow, Table, TBody, Td, Th, THead, Tr } from '@/components/tables/Table';
import { useAsync } from '@/hooks/useAsync';
import { useAction } from '@/hooks/useAction';
import { withPlaceholder } from '@/hooks/useOptions';
import { useAdminStore } from '@/store/AdminStore';
import { useAuth } from '@/store/AuthStore';
import { chaptersService } from '@/services/chapters';
import type { Chapter, ChapterStats } from '@/types';
import { cn, PLACEHOLDER } from '@/utils';
import { ChapterFormModal } from './ChapterFormModal';

type Sort = 'name' | 'members' | 'events';

export default function ChaptersPage() {
  const { can } = useAuth();
  const { chapters, lookups, reloadChapters, reloadUsers } = useAdminStore();
  const stats = useAsync(() => chaptersService.stats(), []);
  const [params, setParams] = useSearchParams();
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('active');
  const [sort, setSort] = useState<Sort>('name');
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Chapter | null>(null);

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    const rows = (stats.data ?? []).filter(
      (s) => (!statusFilter || s.status === statusFilter) && (!q || s.name.toLowerCase().includes(q) || s.location.toLowerCase().includes(q)),
    );
    const by: Record<Sort, (a: ChapterStats, b: ChapterStats) => number> = {
      name: (a, b) => a.name.localeCompare(b.name),
      members: (a, b) => b.members - a.members || a.name.localeCompare(b.name),
      events: (a, b) => b.events_total - a.events_total || a.name.localeCompare(b.name),
    };
    return [...rows].sort(by[sort]);
  }, [stats.data, query, statusFilter, sort]);

  if (!can('chapters.view')) return <NoAccess permission="chapters.view" />;

  const selectedId = params.get('chapter') ?? list[0]?.chapter_id ?? null;
  const selected = chapters.find((c) => c.id === selectedId) ?? null;
  const selectedStats = stats.data?.find((s) => s.chapter_id === selectedId) ?? null;
  const refreshAll = async () => {
    await Promise.all([stats.reload(), reloadChapters(), reloadUsers()]);
  };

  return (
    <>
      <PageHeader
        title="Chapters"
        description="Chapter details, leadership, membership and activity."
        actions={can('chapters.manage') && (
          <Button icon={Plus} onClick={() => { setEditing(null); setFormOpen(true); }}>New Chapter</Button>
        )}
      />

      {stats.error && <div className="mb-6"><LoadError error={stats.error} onRetry={stats.reload} /></div>}

      <Card className="mb-6 flex flex-col gap-3 p-4 sm:flex-row">
        <SearchInput value={query} onChange={setQuery} placeholder="Search chapters by name or location" className="sm:max-w-sm sm:flex-1" />
        <Select className="sm:w-44" aria-label="Filter by status" value={statusFilter} onChange={setStatusFilter}
          options={[{ value: 'active', label: 'Active' }, { value: 'archived', label: 'Archived' }, { value: '', label: 'All chapters' }]} />
        <Select className="sm:w-44" aria-label="Sort" value={sort} onChange={(v) => setSort(v as Sort)}
          options={[{ value: 'name', label: 'Name A–Z' }, { value: 'members', label: 'Most members' }, { value: 'events', label: 'Most events' }]} />
      </Card>

      {list.length === 0 ? (
        <Card>
          <EmptyState icon={Building2} title={stats.loading ? 'Loading…' : 'No chapters found'}
            description={stats.loading ? undefined : can('chapters.manage') ? 'Create the first chapter to get started.' : 'You are not assigned to any chapter yet.'} />
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {list.map((ch) => {
            const active = ch.chapter_id === selectedId;
            return (
              <button key={ch.chapter_id} onClick={() => setParams({ chapter: ch.chapter_id })} aria-pressed={active}
                className={cn('rounded-xl border bg-white p-5 text-left shadow-card transition-all',
                  active ? 'border-brand-500 ring-2 ring-brand-500/20' : 'border-gray-200 hover:border-gray-300')}>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-lg', active ? 'bg-brand-600 text-white' : 'bg-brand-50 text-brand-600')}>
                      <Building2 className="h-5 w-5" />
                    </span>
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-gray-900">{ch.name}</p>
                      {ch.location && <p className="flex items-center gap-1 truncate text-xs text-gray-500"><MapPin className="h-3 w-3" /> {ch.location}</p>}
                    </div>
                  </div>
                  {ch.status === 'archived' && <Badge>Archived</Badge>}
                </div>
                <div className="mt-4 flex items-center gap-2 text-sm text-gray-600">
                  <Crown className="h-4 w-4 text-amber-500" />
                  <span className="text-gray-500">Chapter Head:</span>
                  <span className="truncate font-medium text-gray-900">{ch.head_name || PLACEHOLDER}</span>
                </div>
                <div className="mt-4 grid grid-cols-3 gap-3 border-t border-gray-100 pt-4">
                  <Stat icon={UserCheck} label="Active" value={ch.active_members} />
                  <Stat icon={GraduationCap} label="Lead learners" value={ch.lead_learners} />
                  <Stat icon={CalendarDays} label="Upcoming" value={ch.events_upcoming} />
                </div>
              </button>
            );
          })}
        </div>
      )}

      {selected && selectedStats && (
        <ChapterDetail
          key={selected.id}
          chapter={selected}
          stats={selectedStats}
          roleOptions={lookups.roles}
          onEdit={() => { setEditing(selected); setFormOpen(true); }}
          onChanged={refreshAll}
        />
      )}

      <ChapterFormModal open={formOpen} chapter={editing} onClose={() => setFormOpen(false)}
        onSaved={async (c) => { await refreshAll(); setParams({ chapter: c.id }); }} />
    </>
  );
}

function Stat({ icon: Icon, label, value }: { icon: typeof UserCheck; label: string; value: number }) {
  return (
    <div>
      <p className="flex items-center gap-1.5 text-xs text-gray-500"><Icon className="h-3.5 w-3.5" /> {label}</p>
      <p className="mt-0.5 text-xl font-semibold text-gray-900">{value}</p>
    </div>
  );
}

function ChapterDetail({ chapter, stats, roleOptions, onEdit, onChanged }: {
  chapter: Chapter; stats: ChapterStats; roleOptions: { value: string; label: string }[];
  onEdit: () => void; onChanged: () => Promise<void>;
}) {
  const { can, profile } = useAuth();
  const { run, busy } = useAction();
  const roster = useAsync(() => chaptersService.roster(chapter.id), [chapter.id]);
  const canManage = can('chapters.manage');
  const canMembers = can('chapters.manage_members') && chapter.status === 'active';
  const candidates = useAsync(() => (canMembers ? chaptersService.memberCandidates(chapter.id) : Promise.resolve([])), [chapter.id, canMembers]);
  const heads = useAsync(() => (canManage ? chaptersService.headCandidates() : Promise.resolve([])), [canManage]);
  const [newMember, setNewMember] = useState('');
  const [newHead, setNewHead] = useState('');
  const [confirm, setConfirm] = useState<null | 'archive' | 'restore' | { remove: string; name: string }>(null);

  const refresh = async () => {
    await Promise.all([roster.reload(), candidates.reload(), heads.reload(), onChanged()]);
  };

  const headOptions = (heads.data ?? [])
    .filter((h) => h.user_id !== chapter.head_id)
    .map((h) => ({
      value: h.user_id,
      label: `${h.full_name ?? 'Unnamed'}${h.current_chapter_name ? ` (leads ${h.current_chapter_name})` : ''}`,
    }));

  return (
    <Card className="mt-6">
      <CardHeader
        title={<span className="flex items-center gap-2">{chapter.name} {chapter.status === 'archived' && <Badge>Archived</Badge>}</span>}
        description={chapter.description || 'No description'}
        actions={canManage && (
          <>
            {chapter.status === 'active' && <Button size="sm" variant="secondary" icon={Pencil} onClick={onEdit}>Edit</Button>}
            {chapter.status === 'active'
              ? <Button size="sm" variant="ghost" icon={Archive} onClick={() => setConfirm('archive')}>Archive</Button>
              : <Button size="sm" variant="secondary" icon={RotateCcw} onClick={() => setConfirm('restore')}>Restore</Button>}
          </>
        )}
      />

      <div className="grid gap-6 border-b border-gray-100 px-5 py-4 md:grid-cols-3">
        <div className="space-y-1.5 text-sm">
          <p className="flex items-center gap-2 text-gray-600"><MapPin className="h-4 w-4 text-gray-400" /> {chapter.location || PLACEHOLDER}</p>
          <p className="flex items-center gap-2 text-gray-600"><Mail className="h-4 w-4 text-gray-400" /> {chapter.contact_email || PLACEHOLDER}</p>
          <p className="flex items-center gap-2 text-gray-600"><Phone className="h-4 w-4 text-gray-400" /> {chapter.contact_phone || PLACEHOLDER}</p>
          <p className="text-xs text-gray-400">{chapter.is_public ? 'Listed on the public website' : 'Hidden from the public website'}</p>
        </div>
        <div className="grid grid-cols-3 gap-3 md:col-span-2">
          <Stat icon={UserCheck} label="Members" value={stats.members} />
          <Stat icon={GraduationCap} label="Lead learners" value={stats.lead_learners} />
          <Stat icon={CalendarDays} label="Events" value={stats.events_total} />
        </div>
      </div>

      {canManage && chapter.status === 'active' && (
        <div className="flex flex-col gap-2 border-b border-gray-100 px-5 py-4 sm:flex-row sm:items-center">
          <span className="text-sm font-medium text-gray-700 sm:w-40">Chapter head</span>
          <Select className="sm:w-80" aria-label="Assign chapter head" value={newHead} onChange={setNewHead}
            options={withPlaceholder(headOptions, headOptions.length ? 'Choose a Chapter Head…' : 'No other Chapter Head accounts')} />
          <Button size="sm" variant="secondary" disabled={!newHead || busy}
            onClick={async () => { if (await run(() => chaptersService.setHead(chapter.id, newHead), 'Chapter head assigned.')) { setNewHead(''); await refresh(); } }}>
            Assign
          </Button>
          {chapter.head_id && (
            <Button size="sm" variant="ghost" disabled={busy}
              onClick={async () => (await run(() => chaptersService.setHead(chapter.id, null), 'Chapter head removed.')) && refresh()}>
              Remove head
            </Button>
          )}
        </div>
      )}

      <div className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <h3 className="text-sm font-semibold text-gray-900">Roster</h3>
        {canMembers && (
          <div className="flex gap-2">
            <Select className="sm:w-72" aria-label="Add member" value={newMember} onChange={setNewMember}
              options={withPlaceholder((candidates.data ?? []).map((c) => ({ value: c.user_id, label: `${c.full_name ?? 'Unnamed'} · ${roleOptions.find((r) => r.value === c.role)?.label ?? c.role}` })), 'Add a member…')} />
            <Button size="sm" icon={UserPlus} disabled={!newMember || busy}
              onClick={async () => { if (await run(() => chaptersService.addMember(chapter.id, newMember), 'Member added.')) { setNewMember(''); await refresh(); } }}>
              Add
            </Button>
          </div>
        )}
      </div>
      {roster.error && <div className="px-5 pb-4"><LoadError error={roster.error} onRetry={roster.reload} /></div>}
      <Table>
        <THead>
          <tr><Th>Name</Th><Th>Email</Th><Th>Role</Th><Th>Status</Th><Th className="text-right">Actions</Th></tr>
        </THead>
        <TBody>
          {(roster.data ?? []).length === 0 ? (
            <EmptyRow colSpan={5} loading={roster.loading} message="No members yet" />
          ) : (
            roster.data!.map((m) => (
              <Tr key={m.user_id}>
                <Td>
                  <div className="flex items-center gap-3">
                    <Avatar name={m.full_name || '?'} size="sm" />
                    <span className="font-medium text-gray-900">{m.full_name || PLACEHOLDER}</span>
                    {m.is_head && <Badge tone="blue">Head</Badge>}
                    {m.user_id === profile?.id && <span className="text-xs text-gray-400">(you)</span>}
                  </div>
                </Td>
                <Td className="text-gray-500">{m.email ?? <span className="text-gray-400">Hidden</span>}</Td>
                <Td><StatusBadge value={m.role} options={roleOptions} /></Td>
                <Td><Badge tone={m.status === 'active' ? 'green' : 'gray'} dot>{m.status}</Badge></Td>
                <Td className="text-right">
                  {canMembers && !m.is_head && (
                    <Button size="sm" variant="ghost" icon={Trash2} className="text-red-600 hover:bg-red-50 hover:text-red-700"
                      onClick={() => setConfirm({ remove: m.user_id, name: m.full_name ?? 'this member' })}>
                      Remove
                    </Button>
                  )}
                </Td>
              </Tr>
            ))
          )}
        </TBody>
      </Table>

      <ConfirmDialog
        open={!!confirm}
        title={confirm === 'archive' ? `Archive ${chapter.name}?` : confirm === 'restore' ? `Restore ${chapter.name}?` : `Remove ${typeof confirm === 'object' && confirm ? confirm.name : ''}?`}
        message={confirm === 'archive'
          ? 'The chapter is hidden from the public website and can no longer be edited. Its history is kept and you can restore it later.'
          : confirm === 'restore' ? 'The chapter becomes active again.' : 'They lose access to this chapter’s events and data.'}
        confirmLabel={confirm === 'archive' ? 'Archive' : confirm === 'restore' ? 'Restore' : 'Remove'}
        tone={confirm === 'restore' ? 'primary' : 'danger'}
        onCancel={() => setConfirm(null)}
        onConfirm={async () => {
          const c = confirm;
          setConfirm(null);
          if (c === 'archive' || c === 'restore') {
            if (await run(() => chaptersService.setStatus(chapter.id, c), c === 'archive' ? 'Chapter archived.' : 'Chapter restored.')) await refresh();
          } else if (c) {
            if (await run(() => chaptersService.removeMember(chapter.id, c.remove), 'Member removed.')) await refresh();
          }
        }}
      />
    </Card>
  );
}
