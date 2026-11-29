import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Eye, FolderCog, Plus, Save } from 'lucide-react';
import {
  Badge, Button, Card, FormField, LoadError, Modal, NoAccess, PageHeader, Pagination, SearchInput, Select, StatusBadge, Tabs, TextInput, Toggle,
  type TabItem,
} from '@/components/ui';
import { EmptyRow, Table, TBody, Td, Th, THead, Tr } from '@/components/tables/Table';
import { useAsync } from '@/hooks/useAsync';
import { useAction } from '@/hooks/useAction';
import { usePagination } from '@/hooks/usePagination';
import { useAdminStore } from '@/store/AdminStore';
import { useAuth } from '@/store/AuthStore';
import { lessonsService } from '@/services/lessons';
import type { Lesson, LessonCategory } from '@/types';
import { findOption, formatDate, PLACEHOLDER } from '@/utils';

const ALL = '';
type Sort = 'sequence' | 'updated' | 'title';

export default function LessonsPage() {
  const { can, profile } = useAuth();
  const { lookups, users } = useAdminStore();
  const navigate = useNavigate();
  const lessons = useAsync(() => lessonsService.list(), []);
  const categories = useAsync(() => lessonsService.categories(), []);
  const [status, setStatus] = useState<string>(ALL);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [level, setLevel] = useState('');
  const [mine, setMine] = useState(false);
  const [sort, setSort] = useState<Sort>('sequence');
  const [categoriesOpen, setCategoriesOpen] = useState(false);

  const all = useMemo(() => lessons.data ?? [], [lessons.data]);
  const tabs: TabItem<string>[] = useMemo(
    () => [{ value: ALL, label: 'All', count: all.length },
      ...lookups.lessonStatuses.map((s) => ({ value: s.value, label: s.label, count: all.filter((l) => l.status === s.value).length }))],
    [all, lookups.lessonStatuses]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = all.filter((l) =>
      (status === ALL || l.status === status) && (!category || l.category_id === category) && (!level || l.level === level) &&
      (!mine || l.author_id === profile?.id) && (!q || l.title.toLowerCase().includes(q) || l.summary.toLowerCase().includes(q)));
    const catOrder = (l: Lesson) => categories.data?.find((c) => c.id === l.category_id)?.sort_order ?? 9999;
    const by: Record<Sort, (a: Lesson, b: Lesson) => number> = {
      sequence: (a, b) => catOrder(a) - catOrder(b) || a.sequence - b.sequence || a.title.localeCompare(b.title),
      updated: (a, b) => b.updated_at.localeCompare(a.updated_at),
      title: (a, b) => a.title.localeCompare(b.title),
    };
    return [...list].sort(by[sort]);
  }, [all, status, query, category, level, mine, sort, profile?.id, categories.data]);

  const { page, setPage, totalPages, pageItems, total, pageSize } = usePagination(filtered, 10);

  if (!can('lessons.view')) return <NoAccess permission="lessons.view" />;

  const categoryName = (id: string | null) => (id ? categories.data?.find((c) => c.id === id)?.name : null) ?? 'Uncategorised';
  const authorName = (id: string | null) => (id ? users.find((u) => u.id === id)?.name : null) ?? (id === profile?.id ? 'You' : PLACEHOLDER);

  return (
    <>
      <PageHeader
        title="Lessons"
        description="Create lesson plans, send them for review, and publish approved curriculum."
        actions={<>
          {can('lessons.edit_any') && <Button variant="secondary" icon={FolderCog} onClick={() => setCategoriesOpen(true)}>Categories</Button>}
          {can('lessons.create') && <Button icon={Plus} onClick={() => navigate('/lessons/new')}>New Lesson</Button>}
        </>}
      />
      <Card>
        <div className="space-y-4 border-b border-gray-100 p-5">
          <Tabs items={tabs} value={status} onChange={(v) => { setStatus(v); setPage(1); }} />
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
            <SearchInput value={query} onChange={(v) => { setQuery(v); setPage(1); }} placeholder="Search by title or summary" className="lg:max-w-sm lg:flex-1" />
            <Select className="lg:w-48" aria-label="Filter by category" value={category} onChange={(v) => { setCategory(v); setPage(1); }}
              options={[{ value: '', label: 'All categories' }, ...(categories.data ?? []).map((c) => ({ value: c.id, label: c.name }))]} />
            <Select className="lg:w-40" aria-label="Filter by level" value={level} onChange={(v) => { setLevel(v); setPage(1); }}
              options={[{ value: '', label: 'All levels' }, ...lookups.lessonLevels]} />
            <Select className="lg:w-44" aria-label="Sort" value={sort} onChange={(v) => setSort(v as Sort)}
              options={[{ value: 'sequence', label: 'Learning sequence' }, { value: 'updated', label: 'Recently updated' }, { value: 'title', label: 'Title A–Z' }]} />
            {can('lessons.create') && (
              <label className="flex items-center gap-2 text-sm text-gray-600"><Toggle checked={mine} onChange={setMine} label="Only my lessons" /> Mine</label>
            )}
          </div>
        </div>
        {lessons.error && <div className="p-5"><LoadError error={lessons.error} onRetry={lessons.reload} /></div>}
        <Table>
          <THead>
            <tr><Th>#</Th><Th>Lesson</Th><Th>Category</Th><Th>Level</Th><Th>Status</Th><Th>Rev.</Th><Th>Author</Th><Th>Updated</Th><Th className="text-right">Actions</Th></tr>
          </THead>
          <TBody>
            {total === 0 ? <EmptyRow colSpan={9} loading={lessons.loading} message={all.length ? 'No lessons match these filters' : 'No lessons yet'} /> :
              pageItems.map((l) => (
                <Tr key={l.id} className="cursor-pointer" onClick={() => navigate(`/lessons/${l.id}`)}>
                  <Td className="text-gray-400">{l.sequence}</Td>
                  <Td className="min-w-[220px]">
                    <p className="font-medium text-gray-900">{l.title}</p>
                    {l.summary && <p className="line-clamp-1 text-xs text-gray-500">{l.summary}</p>}
                  </Td>
                  <Td className="whitespace-nowrap">{categoryName(l.category_id)}</Td>
                  <Td>{l.level ? <Badge tone="blue">{findOption(lookups.lessonLevels, l.level)?.label ?? l.level}</Badge> : PLACEHOLDER}</Td>
                  <Td><StatusBadge value={l.status} options={lookups.lessonStatuses} /></Td>
                  <Td className="text-gray-500">{l.revision}</Td>
                  <Td className="whitespace-nowrap">{authorName(l.author_id)}</Td>
                  <Td className="whitespace-nowrap text-gray-500">{formatDate(l.updated_at)}</Td>
                  <Td className="text-right">
                    <Button size="sm" variant="ghost" icon={Eye} onClick={(e) => { e.stopPropagation(); navigate(`/lessons/${l.id}`); }}>Open</Button>
                  </Td>
                </Tr>
              ))}
          </TBody>
        </Table>
        <Pagination page={page} totalPages={totalPages} total={total} pageSize={pageSize} onPageChange={setPage} />
      </Card>
      <CategoriesModal open={categoriesOpen} categories={categories.data ?? []} onClose={() => setCategoriesOpen(false)} onChanged={categories.reload} />
    </>
  );
}

function CategoriesModal({ open, categories, onClose, onChanged }: {
  open: boolean; categories: LessonCategory[]; onClose: () => void; onChanged: () => Promise<void>;
}) {
  const { run, busy } = useAction();
  const [name, setName] = useState('');
  const [order, setOrder] = useState('0');
  const [editingId, setEditingId] = useState<string | null>(null);

  useEffect(() => {
    if (open) { setName(''); setOrder('0'); setEditingId(null); }
  }, [open]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (name.trim().length < 2) return;
    const current = categories.find((c) => c.id === editingId);
    if (await run(() => lessonsService.saveCategory(editingId, name.trim(), current?.description ?? '', Number(order) || 0, current?.is_active ?? true),
      editingId ? 'Category updated.' : 'Category added.')) {
      setName(''); setOrder('0'); setEditingId(null);
      await onChanged();
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Lesson categories" description="Lessons are grouped and ordered by category, then by sequence number.">
      <ul className="mb-4 divide-y divide-gray-100 rounded-xl border border-gray-200">
        {categories.length === 0 && <li className="px-4 py-3 text-sm text-gray-400">No categories yet</li>}
        {categories.map((c) => (
          <li key={c.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
            <span className={c.is_active ? 'text-gray-900' : 'text-gray-400 line-through'}>{c.sort_order}. {c.name}</span>
            <span className="flex items-center gap-2">
              <Toggle checked={c.is_active} label={`${c.name} active`}
                onChange={async (v) => (await run(() => lessonsService.saveCategory(c.id, c.name, c.description, c.sort_order, v))) && onChanged()} />
              <Button size="sm" variant="ghost" onClick={() => { setEditingId(c.id); setName(c.name); setOrder(String(c.sort_order)); }}>Edit</Button>
            </span>
          </li>
        ))}
      </ul>
      <form onSubmit={submit} className="flex items-end gap-2">
        <div className="flex-1">
          <FormField label={editingId ? 'Rename category' : 'New category'}>{(id) => <TextInput id={id} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />}</FormField>
        </div>
        <div className="w-24">
          <FormField label="Order">{(id) => <TextInput id={id} type="number" value={order} onChange={(e) => setOrder(e.target.value)} />}</FormField>
        </div>
        <Button type="submit" icon={Save} disabled={busy || name.trim().length < 2}>{editingId ? 'Save' : 'Add'}</Button>
      </form>
    </Modal>
  );
}
