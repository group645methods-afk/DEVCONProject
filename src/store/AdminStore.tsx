import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, emptyLookups } from '@/services/api';
import { useToast } from '@/components/ui';
import type {
  Camp,
  CampTask,
  Chapter,
  Lesson,
  LessonAction,
  Lookups,
  NewMemberInput,
  OverviewStats,
  Session,
  SystemSettings,
  User,
  UserInput,
} from '@/types';

/**
 * Central data store.
 *
 * Loads everything through `services/api.ts` and exposes actions.
 * Each action calls the API, then reloads data so the UI reflects the server.
 */

export const EMPTY_SETTINGS: SystemSettings = {
  allowSelfRegistration: false,
  requireApprovalForNewAccounts: false,
  enableAiDeckDrafting: false,
  allowInteractiveHtmlExport: false,
};

interface AdminData {
  session: Session | null;
  lookups: Lookups;
  overview: OverviewStats | null;
  users: User[];
  chapters: Chapter[];
  camps: Camp[];
  lessons: Lesson[];
  settings: SystemSettings;
}

const EMPTY_DATA: AdminData = {
  session: null,
  lookups: emptyLookups(),
  overview: null,
  users: [],
  chapters: [],
  camps: [],
  lessons: [],
  settings: EMPTY_SETTINGS,
};

interface AdminStore extends AdminData {
  loading: boolean;
  error: string | null;
  reload: () => Promise<void>;
  createUser: (input: UserInput) => Promise<boolean>;
  updateUser: (id: string, patch: Partial<UserInput>) => Promise<boolean>;
  deleteUser: (id: string) => Promise<boolean>;
  sendPasswordReset: (id: string) => Promise<boolean>;
  addChapterMember: (chapterId: string, input: NewMemberInput) => Promise<boolean>;
  updateCampTask: (campId: string, taskId: string, patch: Partial<Omit<CampTask, 'id'>>) => Promise<boolean>;
  setLaneOwner: (campId: string, laneId: string, userId: string | null) => Promise<boolean>;
  lessonAction: (id: string, action: LessonAction) => Promise<boolean>;
  saveSettings: (settings: SystemSettings) => Promise<boolean>;
}

const AdminStoreContext = createContext<AdminStore | null>(null);

const errorMessage = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong.');

export function AdminStoreProvider({ children }: { children: ReactNode }) {
  const notify = useToast();
  const [data, setData] = useState<AdminData>(EMPTY_DATA);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const [session, lookups, overview, users, chapters, camps, lessons, settings] = await Promise.all([
        api.getSession(),
        api.getLookups(),
        api.getOverview(),
        api.getUsers(),
        api.getChapters(),
        api.getCamps(),
        api.getLessons(),
        api.getSettings(),
      ]);
      setData({ session, lookups, overview, users, chapters, camps, lessons, settings: settings ?? EMPTY_SETTINGS });
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  /** Run an API mutation, then reload. Shows an error toast on failure. */
  const run = useCallback(
    async (fn: () => Promise<void>): Promise<boolean> => {
      try {
        await fn();
        await reload();
        return true;
      } catch (e) {
        notify(errorMessage(e), 'error');
        return false;
      }
    },
    [notify, reload],
  );

  const value = useMemo<AdminStore>(
    () => ({
      ...data,
      loading,
      error,
      reload,
      createUser: (input) => run(() => api.createUser(input)),
      updateUser: (id, patch) => run(() => api.updateUser(id, patch)),
      deleteUser: (id) => run(() => api.deleteUser(id)),
      sendPasswordReset: (id) => run(() => api.sendPasswordReset(id)),
      addChapterMember: (chapterId, input) => run(() => api.addChapterMember(chapterId, input)),
      updateCampTask: (campId, taskId, patch) => run(() => api.updateCampTask(campId, taskId, patch)),
      setLaneOwner: (campId, laneId, userId) => run(() => api.setLaneOwner(campId, laneId, userId)),
      lessonAction: (id, action) => run(() => api.lessonAction(id, action)),
      saveSettings: (settings) => run(() => api.saveSettings(settings)),
    }),
    [data, loading, error, reload, run],
  );

  return <AdminStoreContext.Provider value={value}>{children}</AdminStoreContext.Provider>;
}

export function useAdminStore(): AdminStore {
  const ctx = useContext(AdminStoreContext);
  if (!ctx) throw new Error('useAdminStore must be used inside <AdminStoreProvider>');
  return ctx;
}
