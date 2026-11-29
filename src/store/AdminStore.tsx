import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { usersService } from '@/services/users';
import { chaptersService } from '@/services/chapters';
import { errorMessage, isSchemaMissing } from '@/services/db';
import { useAuth } from './AuthStore';
import type { Chapter, Lookups, Option, RoleInfo, Tone, User } from '@/types';
import { ADMIN_STATUSES } from '@/types';
import { humanize } from '@/utils';

/**
 * Shared reference data for every page: roles, users, chapters and the option
 * lists used by dropdowns, filters and badges. Module pages load their own
 * records (events, lessons, reports…) through the services.
 *
 * Option values are the values allowed by the database constraints; labels and
 * badge tones are presentation only.
 */

const opts = (values: string[], tones: Partial<Record<string, Tone>> = {}, labels: Partial<Record<string, string>> = {}): Option[] =>
  values.map((v) => ({ value: v, label: labels[v] ?? humanize(v), tone: tones[v] }));

const STATIC_LOOKUPS: Omit<Lookups, 'roles'> = {
  userStatuses: opts([...ADMIN_STATUSES], { active: 'green', pending: 'amber', disabled: 'gray' }),
  chapterStatuses: opts(['active', 'archived'], { active: 'green', archived: 'gray' }),
  eventStatuses: opts(['draft', 'published', 'archived'], { draft: 'amber', published: 'green', archived: 'gray' }),
  eventCategories: opts(['camp', 'workshop', 'competition', 'meetup', 'webinar', 'other']),
  eventLevels: opts(['beginner', 'intermediate', 'advanced', 'all'], {}, { all: 'All levels' }),
  registrationStatuses: opts(['pending', 'confirmed', 'waitlisted', 'cancelled'], { pending: 'amber', confirmed: 'green', waitlisted: 'blue', cancelled: 'gray' }),
  attendanceStatuses: opts(['present', 'late', 'absent', 'excused'], { present: 'green', late: 'amber', absent: 'orange', excused: 'gray' }),
  readinessStatuses: opts(['not_started', 'in_progress', 'ready', 'blocked'], { not_started: 'gray', in_progress: 'amber', ready: 'green', blocked: 'orange' }),
  taskStatuses: opts(['not_started', 'in_progress', 'done', 'blocked'], { not_started: 'gray', in_progress: 'amber', done: 'green', blocked: 'orange' }),
  lessonStatuses: opts(['draft', 'in_review', 'published', 'archived'], { draft: 'gray', in_review: 'amber', published: 'green', archived: 'gray' }, { in_review: 'In Review' }),
  lessonLevels: opts(['beginner', 'intermediate', 'advanced']),
  announcementStatuses: opts(['draft', 'published', 'archived'], { draft: 'amber', published: 'green', archived: 'gray' }),
};

const ROLE_TONES: Partial<Record<string, Tone>> = { super_admin: 'purple', chapter_head: 'blue', pending: 'amber' };

interface AdminStore {
  lookups: Lookups;
  roles: RoleInfo[];
  users: User[];
  chapters: Chapter[];
  loading: boolean;
  error: string | null;
  reload: () => Promise<void>;
  reloadUsers: () => Promise<void>;
  reloadChapters: () => Promise<void>;
}

const AdminStoreContext = createContext<AdminStore | null>(null);

export function AdminStoreProvider({ children }: { children: ReactNode }) {
  const { can } = useAuth();
  const [roles, setRoles] = useState<RoleInfo[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [chapters, setChapters] = useState<Chapter[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const canViewChapters = can('chapters.view');

  const reloadUsers = useCallback(async () => {
    setUsers(await usersService.list());
  }, []);

  const reloadChapters = useCallback(async () => {
    if (!canViewChapters) return setChapters([]);
    try {
      setChapters(await chaptersService.list());
    } catch (e) {
      if (!isSchemaMissing(e)) throw e;
      setChapters([]);
    }
  }, [canViewChapters]);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const [r] = await Promise.all([usersService.roles(), reloadUsers(), reloadChapters()]);
      setRoles(r);
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [reloadUsers, reloadChapters]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const lookups = useMemo<Lookups>(
    () => ({
      ...STATIC_LOOKUPS,
      roles: roles.map((r) => ({ value: r.role, label: r.label, tone: ROLE_TONES[r.role] })),
    }),
    [roles],
  );

  const value = useMemo<AdminStore>(
    () => ({ lookups, roles, users, chapters, loading, error, reload, reloadUsers, reloadChapters }),
    [lookups, roles, users, chapters, loading, error, reload, reloadUsers, reloadChapters],
  );

  return <AdminStoreContext.Provider value={value}>{children}</AdminStoreContext.Provider>;
}

export function useAdminStore(): AdminStore {
  const ctx = useContext(AdminStoreContext);
  if (!ctx) throw new Error('useAdminStore must be used inside <AdminStoreProvider>');
  return ctx;
}
