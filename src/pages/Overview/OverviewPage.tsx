import { useNavigate } from 'react-router-dom';
import { ArrowRight, ClipboardCheck, Crown, GraduationCap, ShieldCheck, UserCheck, Users, Wallet, type LucideIcon } from 'lucide-react';
import { Button, Card, CardHeader, PageHeader } from '@/components/ui';
import { EmptyRow, Table, TBody, Td, Th, THead, Tr } from '@/components/tables/Table';
import { useAdminStore } from '@/store/AdminStore';
import type { OverviewStats } from '@/types';
import { PLACEHOLDER } from '@/utils';

/** Card layout config. Values come from `OverviewStats` (API). */
const METRICS: { key: keyof OverviewStats; label: string; icon: LucideIcon }[] = [
  { key: 'totalUsers', label: 'Total Users', icon: Users },
  { key: 'activeUsers', label: 'Active Users', icon: UserCheck },
  { key: 'leadLearners', label: 'Lead Learners', icon: GraduationCap },
  { key: 'curriculumEvaluators', label: 'Curriculum Evaluators', icon: ClipboardCheck },
  { key: 'operationsFinance', label: 'Operations & Finance', icon: Wallet },
  { key: 'superAdmins', label: 'Super Admins', icon: ShieldCheck },
  { key: 'chapterHeads', label: 'Chapter Heads', icon: Crown },
];

export function MetricCard({ label, value, icon: Icon }: { label: string; value: number | string; icon: LucideIcon }) {
  return (
    <Card className="p-5">
      <div className="flex items-start justify-between">
        <p className="text-sm font-medium text-gray-500">{label}</p>
        <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-50 text-brand-600">
          <Icon className="h-[18px] w-[18px]" />
        </span>
      </div>
      <p className="mt-2 text-3xl font-semibold tracking-tight text-gray-900">{value}</p>
    </Card>
  );
}

export default function OverviewPage() {
  const { overview, chapters, loading } = useAdminStore();
  const navigate = useNavigate();

  return (
    <>
      <PageHeader title="System Overview" description="A snapshot of people, chapters and activity." />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {METRICS.map((m) => (
          <MetricCard key={m.key} label={m.label} icon={m.icon} value={overview?.[m.key] ?? 0} />
        ))}
      </div>

      <Card className="mt-6">
        <CardHeader title="People by Chapter" description="Leadership and headcount for each chapter." />
        <Table>
          <THead>
            <tr>
              <Th>Chapter</Th>
              <Th>Chapter Head</Th>
              <Th>Curriculum Evaluator</Th>
              <Th className="text-center">Lead Learners</Th>
              <Th className="text-center">Active Users</Th>
              <Th className="text-right">Actions</Th>
            </tr>
          </THead>
          <TBody>
            {chapters.length === 0 ? (
              <EmptyRow colSpan={6} loading={loading} />
            ) : (
              chapters.map((ch) => (
                <Tr key={ch.id}>
                  <Td>
                    <p className="font-medium text-gray-900">{ch.name}</p>
                    {ch.location && <p className="text-xs text-gray-500">{ch.location}</p>}
                  </Td>
                  <Td>{ch.headName || PLACEHOLDER}</Td>
                  <Td>{ch.evaluatorNames?.length ? ch.evaluatorNames.join(', ') : PLACEHOLDER}</Td>
                  <Td className="text-center font-medium">{ch.leadLearnerCount ?? 0}</Td>
                  <Td className="text-center font-medium">{ch.activeUserCount ?? 0}</Td>
                  <Td className="text-right">
                    <Button size="sm" variant="secondary" icon={ArrowRight} onClick={() => navigate(`/chapters?chapter=${ch.id}`)}>
                      Open Roster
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
