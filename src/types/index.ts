// Domain types for LeadCode Admin.
// All values (roles, statuses, levels, counts…) are supplied by the backend.
// Nothing here hardcodes data — only the *shape* the API is expected to return.

/** Colour tone the backend can attach to any status/role option for badges. */
export type Tone = 'green' | 'amber' | 'orange' | 'gray' | 'purple' | 'blue';

/** A selectable value (role, status, level, source…) provided by the API. */
export interface Option {
  value: string;
  label: string;
  tone?: Tone;
}

/** Reference lists used to build dropdowns, filter tabs and badges. */
export interface Lookups {
  roles: Option[];
  userStatuses: Option[];
  readinessStatuses: Option[];
  levels: Option[];
  lessonStatuses: Option[];
  lessonSources: Option[];
}

export interface LoginCredentials {
  email: string;
  password: string;
}

export interface Session {
  displayRole: string;
  accessScope: string;
}

export interface User {
  id: string;
  name: string;
  email: string;
  role: string;
  chapterId: string | null;
  status: string;
  joinedAt?: string; // ISO date
}

export type UserInput = Omit<User, 'id' | 'joinedAt'>;

export interface NewMemberInput {
  name: string;
  email: string;
}

export interface Chapter {
  id: string;
  name: string;
  location?: string;
  headName?: string;
  evaluatorNames?: string[];
  leadLearnerCount?: number;
  activeUserCount?: number;
  memberCount?: number;
}

/** Overview metric values, computed by the backend. */
export interface OverviewStats {
  totalUsers: number;
  activeUsers: number;
  leadLearners: number;
  curriculumEvaluators: number;
  operationsFinance: number;
  superAdmins: number;
  chapterHeads: number;
}

export interface Progress {
  completed: number;
  total: number;
}

/** Keys of the four status columns in the camp list. */
export type CampStatusKey = 'curriculum' | 'operations' | 'finance' | 'volunteers';

export interface CampLane {
  id: string;
  name: string;
  ownerId: string | null;
  status: string;
  progress: Progress;
}

export interface CampTask {
  id: string;
  name: string;
  laneId: string;
  status: string;
  notes: string;
}

export interface Camp {
  id: string;
  name: string;
  chapterId: string;
  level: string;
  ageGroup: string;
  date?: string;
  venue?: string;
  progress: Progress;
  statusSummary: Partial<Record<CampStatusKey, string>>;
  lanes: CampLane[];
  tasks: CampTask[];
}

export type LessonAction = 'approve' | 'archive' | 'restore';

export interface Lesson {
  id: string;
  title: string;
  author: string;
  source: string;
  level: string;
  createdAt: string; // ISO date
  status: string;
  /** Which action buttons to show for this lesson — decided by the backend. */
  allowedActions: LessonAction[];
}

export interface SystemSettings {
  allowSelfRegistration: boolean;
  requireApprovalForNewAccounts: boolean;
  enableAiDeckDrafting: boolean;
  allowInteractiveHtmlExport: boolean;
}
