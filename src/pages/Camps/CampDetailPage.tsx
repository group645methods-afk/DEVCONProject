import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Calendar, MapPin, Users } from 'lucide-react';
import { Badge, Button, Card, EmptyState, LoadError, NoAccess, StatusBadge, Tabs } from '@/components/ui';
import { useAsync } from '@/hooks/useAsync';
import { useAdminStore } from '@/store/AdminStore';
import { useAuth } from '@/store/AuthStore';
import { eventsService } from '@/services/events';
import { chapterName, findOption, formatDateTime, PLACEHOLDER } from '@/utils';
import { EventOverviewTab } from './EventOverviewTab';
import { RegistrationsTab } from './RegistrationsTab';
import { AttendanceTab } from './AttendanceTab';
import { ReadinessTab } from './ReadinessTab';

type Tab = 'overview' | 'registrations' | 'attendance' | 'readiness';

export default function CampDetailPage() {
  const { campId = '' } = useParams();
  const { can } = useAuth();
  const { chapters, lookups } = useAdminStore();
  const event = useAsync(() => eventsService.get(campId), [campId]);
  const [tab, setTab] = useState<Tab>('overview');

  if (!can('events.view')) return <NoAccess permission="events.view" />;

  const back = (
    <Link to="/camps" className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-gray-500 hover:text-gray-800">
      <ArrowLeft className="h-4 w-4" /> Back to camps and events
    </Link>
  );

  if (event.error) return <>{back}<LoadError error={event.error} onRetry={event.reload} /></>;
  if (!event.data) {
    return (
      <>
        {back}
        <Card>
          <EmptyState title={event.loading ? 'Loading…' : 'Event not found'}
            description={event.loading ? undefined : 'It may have been removed, or it belongs to a chapter you do not have access to.'}
            action={<Link to="/camps"><Button variant="secondary" icon={ArrowLeft}>Back to events</Button></Link>} />
        </Card>
      </>
    );
  }

  const ev = event.data;
  const canSeeParticipants = can('registrations.view');
  const tabs = [
    { value: 'overview' as Tab, label: 'Overview' },
    { value: 'registrations' as Tab, label: 'Registrations' },
    { value: 'attendance' as Tab, label: 'Attendance' },
    { value: 'readiness' as Tab, label: 'Readiness' },
  ];

  return (
    <>
      {back}
      <Card className="mb-6 p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-semibold tracking-tight text-gray-900">{ev.title}</h1>
              <StatusBadge value={ev.status} options={lookups.eventStatuses} />
              <Badge tone="blue">{findOption(lookups.eventCategories, ev.category)?.label ?? ev.category}</Badge>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-gray-600">
              <span className="flex items-center gap-1.5"><MapPin className="h-4 w-4 text-gray-400" />
                {ev.chapter_id ? chapterName(chapters, ev.chapter_id) : 'Organisation-wide'}{ev.location && ` · ${ev.location}`}</span>
              <span className="flex items-center gap-1.5"><Calendar className="h-4 w-4 text-gray-400" />
                {ev.starts_at ? formatDateTime(ev.starts_at) : 'Dates not set'}{ev.ends_at && ` – ${formatDateTime(ev.ends_at)}`}</span>
              <span className="flex items-center gap-1.5"><Users className="h-4 w-4 text-gray-400" /> {ev.age_group || PLACEHOLDER}</span>
            </div>
          </div>
        </div>
      </Card>

      <div className="mb-4">
        <Tabs items={tabs} value={tab} onChange={setTab} />
      </div>

      {tab === 'overview' && <EventOverviewTab event={ev} onChanged={event.reload} />}
      {tab === 'registrations' && (canSeeParticipants ? <RegistrationsTab event={ev} /> : <RestrictedNotice />)}
      {tab === 'attendance' && (canSeeParticipants ? <AttendanceTab event={ev} /> : <RestrictedNotice />)}
      {tab === 'readiness' && <ReadinessTab event={ev} />}
    </>
  );
}

function RestrictedNotice() {
  return (
    <NoAccess permission="registrations.view" />
  );
}
