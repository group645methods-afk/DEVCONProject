import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Eye } from 'lucide-react';
import { Badge, Button, Card, PageHeader, ProgressBar, SearchInput, Select, StatusBadge } from '@/components/ui';
import { EmptyRow, Table, TBody, Td, Th, THead, Tr } from '@/components/tables/Table';
import { useChapterOptions, withPlaceholder } from '@/hooks/useOptions';
import { useAdminStore } from '@/store/AdminStore';
import type { CampStatusKey } from '@/types';
import { chapterName, findOption, percent, PLACEHOLDER } from '@/utils';

/** Column layout for the four lane-status columns; values come from `camp.statusSummary`. */
const STATUS_COLUMNS: { key: CampStatusKey; label: string }[] = [
  { key: 'curriculum', label: 'Curriculum Status' },
  { key: 'operations', label: 'Operations Status' },
  { key: 'finance', label: 'Finance Status' },
  { key: 'volunteers', label: 'Volunteers Status' },
];

const COLUMN_COUNT = 6 + STATUS_COLUMNS.length;

export default function CampsPage() {
  const { camps, chapters, lookups, loading } = useAdminStore();
  const chapterOptions = useChapterOptions();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [chapterFilter, setChapterFilter] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return camps.filter((c) => (!chapterFilter || c.chapterId === chapterFilter) && (!q || c.name.toLowerCase().includes(q)));
  }, [camps, query, chapterFilter]);

  return (
    <>
      <PageHeader title="Camps and Events" description="Track readiness across every lane for upcoming camps and events." />

      <Card>
        <div className="flex flex-col gap-3 border-b border-gray-100 p-5 sm:flex-row">
          <SearchInput value={query} onChange={setQuery} placeholder="Search camps" className="sm:max-w-sm sm:flex-1" />
          <Select
            className="sm:w-48"
            aria-label="Filter by chapter"
            value={chapterFilter}
            onChange={setChapterFilter}
            options={withPlaceholder(chapterOptions)}
          />
        </div>

        <Table>
          <THead>
            <tr>
              <Th>Camp Name</Th>
              <Th>Chapter</Th>
              <Th>Level</Th>
              <Th>Age Group</Th>
              <Th className="min-w-[180px]">Overall Progress</Th>
              {STATUS_COLUMNS.map((c) => (
                <Th key={c.key}>{c.label}</Th>
              ))}
              <Th className="text-right">Actions</Th>
            </tr>
          </THead>
          <TBody>
            {filtered.length === 0 ? (
              <EmptyRow colSpan={COLUMN_COUNT} loading={loading} />
            ) : (
              filtered.map((camp) => (
                <Tr key={camp.id}>
                  <Td className="whitespace-nowrap font-medium text-gray-900">{camp.name}</Td>
                  <Td className="whitespace-nowrap">{chapterName(chapters, camp.chapterId)}</Td>
                  <Td>{camp.level ? <Badge tone="blue">{findOption(lookups.levels, camp.level)?.label ?? camp.level}</Badge> : PLACEHOLDER}</Td>
                  <Td className="whitespace-nowrap">{camp.ageGroup || PLACEHOLDER}</Td>
                  <Td>
                    <p className="mb-1.5 whitespace-nowrap text-xs font-medium text-gray-600">
                      {camp.progress?.completed ?? 0} of {camp.progress?.total ?? 0} items ready
                    </p>
                    <ProgressBar percent={percent(camp.progress)} size="sm" />
                  </Td>
                  {STATUS_COLUMNS.map((c) => (
                    <Td key={c.key}>
                      <StatusBadge value={camp.statusSummary?.[c.key]} options={lookups.readinessStatuses} />
                    </Td>
                  ))}
                  <Td className="text-right">
                    <Button size="sm" variant="secondary" icon={Eye} onClick={() => navigate(`/camps/${camp.id}`)}>
                      View
                    </Button>
                  </Td>
                </Tr>
              ))
            )}
          </TBody>
        </Table>
      </Card>
    </>
  );
}
