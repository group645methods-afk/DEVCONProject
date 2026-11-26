import type {
  Camp,
  CampTask,
  Chapter,
  Lesson,
  LessonAction,
  LoginCredentials,
  Lookups,
  NewMemberInput,
  OverviewStats,
  Session,
  SystemSettings,
  User,
  UserInput,
} from '@/types';

/**
 * API service layer — the ONLY place the frontend talks to the backend.
 *
 * Every function is currently a stub that resolves with empty data.
 * Replace each body with a real request, e.g.:
 *
 *   getUsers: () => http<User[]>('/users'),
 *   createUser: (input) => http('/users', { method: 'POST', body: JSON.stringify(input) }),
 */

export const API_BASE_URL: string = import.meta.env.VITE_API_BASE_URL ?? '';

/** Ready-to-use fetch helper for when the backend exists. */
export async function http<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE_URL}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
  if (!res.ok) throw new Error(`Request failed (${res.status})`);
  return (res.status === 204 ? undefined : await res.json()) as T;
}

export const emptyLookups = (): Lookups => ({
  roles: [],
  userStatuses: [],
  readinessStatuses: [],
  levels: [],
  lessonStatuses: [],
  lessonSources: [],
});

export const api = {
  // ---- Reads ---------------------------------------------------------------
  getSession: async (): Promise<Session | null> => null,
  getLookups: async (): Promise<Lookups> => emptyLookups(),
  getOverview: async (): Promise<OverviewStats | null> => null,
  getUsers: async (): Promise<User[]> => [],
  getChapters: async (): Promise<Chapter[]> => [],
  getCamps: async (): Promise<Camp[]> => [],
  getLessons: async (): Promise<Lesson[]> => [],
  getSettings: async (): Promise<SystemSettings | null> => null,

  // ---- Users ---------------------------------------------------------------
  createUser: async (_input: UserInput): Promise<void> => {},
  updateUser: async (_id: string, _patch: Partial<UserInput>): Promise<void> => {},
  deleteUser: async (_id: string): Promise<void> => {},
  sendPasswordReset: async (_id: string): Promise<void> => {},

  // ---- Chapters ------------------------------------------------------------
  /** Backend decides the role assigned to a new roster member. */
  addChapterMember: async (_chapterId: string, _input: NewMemberInput): Promise<void> => {},

  // ---- Camps ---------------------------------------------------------------
  updateCampTask: async (_campId: string, _taskId: string, _patch: Partial<Omit<CampTask, 'id'>>): Promise<void> => {},
  setLaneOwner: async (_campId: string, _laneId: string, _userId: string | null): Promise<void> => {},

  // ---- Lessons -------------------------------------------------------------
  lessonAction: async (_id: string, _action: LessonAction): Promise<void> => {},

  // ---- Settings / session --------------------------------------------------
  saveSettings: async (_settings: SystemSettings): Promise<void> => {},
  login: async (_credentials: LoginCredentials): Promise<void> => {},
  requestPasswordReset: async (_email: string): Promise<void> => {},
  logout: async (): Promise<void> => {},
};
