import { useMemo, useState } from 'react';
import { Archive, CheckCircle2, RotateCcw, type LucideIcon } from 'lucide-react';
import { Badge, Button, Card, PageHeader, Pagination, SearchInput, Select, StatusBadge, Tabs, useToast, type TabItem } from '@/components/ui';
import { EmptyRow, Table, TBody, Td, Th, THead, Tr } from '@/components/tables/Table';
import { withPlaceholder } from '@/hooks/useOptions';
import { usePagination } from '@/hooks/usePagination';
import { useAdminStore } from '@/store/AdminStore';
import type { Lesson, LessonAction } from '@/types';
import { findOption, formatDate, PLACEHOLDER } from '@/utils';

const ALL = '';

/** Button config per action. Which actions appear is decided by `lesson.allowedActions` (API). */
const ACTION_BUTTONS: Record<LessonAction, { label: string; icon: LucideIcon; variant: 'subtle' | 'ghost' | 'secondary' }> = {
  approve: { label: 'Approve', icon: CheckCircle2, variant: 'subtle' },
  archive: { label: 'Archive', icon: Archive, variant: 'ghost' },
  restore: { label: 'Restore', icon: RotateCcw, variant: 'secondary' },
};

export default function LessonsPage() {
  const { lessons, lookups, loading, lessonAction } = useAdminStore();
  const notify = useToast();
  const [statusFilter, setStatusFilter] = useState<string>(ALL);
  const [levelFilter, setLevelFilter] = useState('');
  const [query, setQuery] = useState('');

  const tabs: TabItem<string>[] = useMemo(
    () => [
      { value: ALL, label: 'All', count: lessons.length },
      ...lookups.lessonStatuses.map((s) => ({ value: s.value, label: s.label, count: lessons.filter((l) => l.status === s.value).length })),
    ],
    [lessons, lookups.lessonStatuses],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return lessons
      .filter((l) => statusFilter === ALL || l.status === statusFilter)
      .filter((l) => !levelFilter || l.level === levelFilter)
      .filter((l) => !q || l.title.toLowerCase().includes(q) || l.author.toLowerCase().includes(q));
  }, [lessons, statusFilter, levelFilter, query]);

  const { page, setPage, totalPages, pageItems, total, pageSize } = usePagination(filtered, 8);

  const act = async (lesson: Lesson, action: LessonAction) => {
    if (await lessonAction(lesson.id, action)) notify(`${ACTION_BUTTONS[action].label}: ${lesson.title}`);
  };

  return (
    <>
      <PageHeader title="Lessons" description="Review submitted lessons, approve them for chapters, and manage the archive." />

      <Card>
        <div className="space-y-4 border-b border-gray-100 p-5">
          <Tabs
            items={tabs}
            value={statusFilter}
            onChange={(v) => {
              setStatusFilter(v);
              setPage(1);
            }}
          />
          <div className="flex flex-col gap-3 sm:flex-row">
            <SearchInput
              value={query}
              onChange={(v) => {
                setQuery(v);
                setPage(1);
              }}
              placeholder="Search by title or author"
              className="sm:max-w-sm sm:flex-1"
            />
            <Select
              className="sm:w-44"
              aria-label="Filter by level"
              value={levelFilter}
              onChange={(v) => {
                setLevelFilter(v);
                setPage(1);
              }}
              options={withPlaceholder(lookups.levels)}
            />
          </div>
        </div>

        <Table>
          <THead>
            <tr>
              <Th>Lesson Title</Th>
              <Th>Author</Th>
              <Th>Source</Th>
              <Th>Level</Th>
              <Th>Date Created</Th>
              <Th>Status</Th>
              <Th className="text-right">Actions</Th>
            </tr>
          </THead>
          <TBody>
            {total === 0 ? (
              <EmptyRow colSpan={7} loading={loading} />
            ) : (
              pageItems.map((l) => (
                <Tr key={l.id}>
                  <Td className="min-w-[220px] font-medium text-gray-900">{l.title}</Td>
                  <Td className="whitespace-nowrap">{l.author || PLACEHOLDER}</Td>
                  <Td className="whitespace-nowrap text-gray-600">{findOption(lookups.lessonSources, l.source)?.label ?? (l.source || PLACEHOLDER)}</Td>
                  <Td>{l.level ? <Badge tone="blue">{findOption(lookups.levels, l.level)?.label ?? l.level}</Badge> : PLACEHOLDER}</Td>
                  <Td className="whitespace-nowrap text-gray-500">{formatDate(l.createdAt)}</Td>
                  <Td>
                    <StatusBadge value={l.status} options={lookups.lessonStatuses} />
                  </Td>
                  <Td>
                    <div className="flex justify-end gap-1.5">
                      {(l.allowedActions ?? []).map((action) => {
                        const b = ACTION_BUTTONS[action];
                        return (
                          <Button key={action} size="sm" variant={b.variant} icon={b.icon} onClick={() => act(l, action)}>
                            {b.label}
                          </Button>
                        );
                      })}
                    </div>
                  </Td>
                </Tr>
              ))
            )}
          </TBody>
        </Table>
        <Pagination page={page} totalPages={totalPages} total={total} pageSize={pageSize} onPageChange={setPage} />
      </Card>
    </>
  );
}
