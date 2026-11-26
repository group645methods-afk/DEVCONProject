import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Calendar, Check, MapPin, Pencil, Users, X } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ProgressBar,
  Select,
  selectToneClasses,
  StatusBadge,
  Tabs,
  TextArea,
  useToast,
} from '@/components/ui';
import { EmptyRow, Table, TBody, Td, Th, THead, Tr } from '@/components/tables/Table';
import { withPlaceholder } from '@/hooks/useOptions';
import { useAdminStore } from '@/store/AdminStore';
import type { Camp, CampTask } from '@/types';
import { chapterName, cn, findOption, formatDate, percent, PLACEHOLDER } from '@/utils';

const ALL = '';

export default function CampDetailPage() {
  const { campId } = useParams();
  const { camps, loading } = useAdminStore();
  const camp = camps.find((c) => c.id === campId);

  if (!camp) {
    return (
      <Card>
        <EmptyState
          title={loading ? 'Loading…' : 'No data available'}
          action={
            <Link to="/camps">
              <Button variant="secondary" icon={ArrowLeft}>
                Back to camps
              </Button>
            </Link>
          }
        />
      </Card>
    );
  }
  return <CampDetail camp={camp} />;
}

function CampDetail({ camp }: { camp: Camp }) {
  const { chapters, users, lookups, setLaneOwner } = useAdminStore();
  const [laneFilter, setLaneFilter] = useState<string>(ALL);

  const ownerOptions = useMemo(() => withPlaceholder(users.map((u) => ({ value: u.id, label: u.name }))), [users]);
  const laneName = (id: string) => camp.lanes.find((l) => l.id === id)?.name ?? PLACEHOLDER;
  const visibleTasks = laneFilter === ALL ? camp.tasks : camp.tasks.filter((t) => t.laneId === laneFilter);

  return (
    <>
      <Link to="/camps" className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-gray-500 hover:text-gray-800">
        <ArrowLeft className="h-4 w-4" /> Back to camps
      </Link>

      {/* Header */}
      <Card className="p-6">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-gray-900">{camp.name}</h1>
            <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-gray-600">
              <span className="flex items-center gap-1.5">
                <MapPin className="h-4 w-4 text-gray-400" /> {chapterName(chapters, camp.chapterId)}
                {camp.venue && ` · ${camp.venue}`}
              </span>
              {camp.date && (
                <span className="flex items-center gap-1.5">
                  <Calendar className="h-4 w-4 text-gray-400" /> {formatDate(camp.date)}
                </span>
              )}
              <span className="flex items-center gap-1.5">
                <Users className="h-4 w-4 text-gray-400" /> {camp.ageGroup || PLACEHOLDER}
              </span>
              {camp.level && <Badge tone="blue">{findOption(lookups.levels, camp.level)?.label ?? camp.level}</Badge>}
            </div>
          </div>
          <div className="w-full lg:w-80">
            <div className="flex items-baseline justify-between">
              <p className="text-sm font-medium text-gray-700">Overall progress</p>
              <p className="text-2xl font-semibold text-gray-900">{percent(camp.progress)}%</p>
            </div>
            <ProgressBar percent={percent(camp.progress)} size="lg" className="mt-2" />
            <p className="mt-2 text-xs text-gray-500">
              {camp.progress?.completed ?? 0} of {camp.progress?.total ?? 0} items ready
            </p>
          </div>
        </div>
      </Card>

      {/* Lane owners */}
      <h2 className="mb-3 mt-8 text-base font-semibold text-gray-900">Lane Owners</h2>
      {camp.lanes.length === 0 ? (
        <Card className="px-5 py-10 text-center text-sm text-gray-400">No data available</Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {camp.lanes.map((lane) => (
            <Card key={lane.id} className="flex flex-col p-4">
              <div className="flex items-start justify-between gap-2">
                <p className="text-sm font-semibold text-gray-900">{lane.name}</p>
                <StatusBadge value={lane.status} options={lookups.readinessStatuses} />
              </div>
              <p className="mt-1 text-xs text-gray-500">
                {lane.progress?.completed ?? 0} of {lane.progress?.total ?? 0} ready
              </p>
              <ProgressBar percent={percent(lane.progress)} size="sm" className="mt-2" />
              <label className="mt-4 text-xs font-medium text-gray-500">Owner</label>
              <Select
                size="sm"
                className="mt-1"
                aria-label={`Owner for ${lane.name}`}
                value={lane.ownerId ?? ''}
                options={ownerOptions}
                onChange={(v) => void setLaneOwner(camp.id, lane.id, v || null)}
              />
            </Card>
          ))}
        </div>
      )}

      {/* Checklist */}
      <Card className="mt-8">
        <CardHeader title="Checklist" description="Update task status and notes." />
        {camp.lanes.length > 0 && (
          <div className="border-b border-gray-100 px-5 py-3">
            <Tabs
              value={laneFilter}
              onChange={setLaneFilter}
              items={[
                { value: ALL, label: 'All', count: camp.tasks.length },
                ...camp.lanes.map((l) => ({ value: l.id, label: l.name, count: camp.tasks.filter((t) => t.laneId === l.id).length })),
              ]}
            />
          </div>
        )}
        <Table>
          <THead>
            <tr>
              <Th>Task Name</Th>
              <Th>Assigned Lane</Th>
              <Th>Status</Th>
              <Th className="min-w-[280px]">Notes</Th>
            </tr>
          </THead>
          <TBody>
            {visibleTasks.length === 0 ? (
              <EmptyRow colSpan={4} />
            ) : (
              visibleTasks.map((task) => <TaskRow key={task.id} campId={camp.id} task={task} laneName={laneName(task.laneId)} />)
            )}
          </TBody>
        </Table>
      </Card>
    </>
  );
}

function TaskRow({ campId, task, laneName }: { campId: string; task: CampTask; laneName: string }) {
  const { lookups, updateCampTask } = useAdminStore();
  const notify = useToast();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(task.notes);
  const tone = findOption(lookups.readinessStatuses, task.status)?.tone;

  const saveNotes = async () => {
    if (await updateCampTask(campId, task.id, { notes: draft.trim() })) {
      setEditing(false);
      notify('Notes updated.');
    }
  };

  const cancel = () => {
    setDraft(task.notes);
    setEditing(false);
  };

  return (
    <Tr>
      <Td className="whitespace-nowrap font-medium text-gray-900">{task.name}</Td>
      <Td className="whitespace-nowrap text-gray-500">{laneName}</Td>
      <Td>
        <Select
          size="sm"
          className={cn('w-36', tone && selectToneClasses[tone])}
          aria-label={`Status for ${task.name}`}
          value={task.status}
          options={withPlaceholder(lookups.readinessStatuses)}
          onChange={(v) => v && void updateCampTask(campId, task.id, { status: v })}
        />
      </Td>
      <Td>
        {editing ? (
          <div className="space-y-2">
            <TextArea
              rows={2}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              autoFocus
              aria-label={`Notes for ${task.name}`}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void saveNotes();
                if (e.key === 'Escape') {
                  e.stopPropagation();
                  cancel();
                }
              }}
            />
            <div className="flex gap-2">
              <Button size="sm" icon={Check} onClick={saveNotes}>
                Save
              </Button>
              <Button size="sm" variant="ghost" icon={X} onClick={cancel}>
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <button
            onClick={() => {
              setDraft(task.notes);
              setEditing(true);
            }}
            className="group -mx-2 flex w-full items-start justify-between gap-2 rounded-lg px-2 py-1 text-left hover:bg-gray-100"
          >
            <span className={cn('text-sm', task.notes ? 'text-gray-700' : 'text-gray-400')}>{task.notes || PLACEHOLDER}</span>
            <Pencil className="mt-0.5 h-3.5 w-3.5 shrink-0 text-gray-300 group-hover:text-gray-500" />
          </button>
        )}
      </Td>
    </Tr>
  );
}
