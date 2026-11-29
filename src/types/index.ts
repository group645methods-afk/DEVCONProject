// Domain types for LeadCode Admin.
// Rows mirror the Supabase tables/functions in supabase/migrations (snake_case),
// except `User`, which keeps the shape the Users pages were built around.

/** Colour tone used by badges. */
export type Tone = 'green' | 'amber' | 'orange' | 'gray' | 'purple' | 'blue';

/** A selectable value with a display label and optional badge tone. */
export interface Option {
  value: string;
  label: string;
  tone?: Tone;
}

// ---- Auth ------------------------------------------------------------------

export interface LoginCredentials {
  email: string;
  password: string;
}

export interface RegisterInput {
  name: string;
  email: string;
  password: string;
}

export interface RegisterResult {
  /** True when Supabase requires the user to confirm their email before signing in. */
  needsEmailConfirmation: boolean;
}

/** Values of `admin_profiles.role`. */
export const ADMIN_ROLES = [
  'super_admin',
  'chapter_head',
  'operations',
  'finance',
  'curriculum_evaluator',
  'lead_learner',
  'pending',
] as const;
export type AdminRole = (typeof ADMIN_ROLES)[number];

/** Values of `admin_profiles.status`. Only `active` may enter the dashboard. */
export const ADMIN_STATUSES = ['pending', 'active', 'disabled'] as const;
export type AdminStatus = (typeof ADMIN_STATUSES)[number];

/** Row of `public.admin_profiles`. Phase 1 columns are optional so the app tolerates an unmigrated database. */
export interface AdminProfile {
  id: string;
  full_name: string | null;
  email: string | null;
  role: string;
  status: string;
  created_at: string;
  status_detail?: 'rejected' | 'deactivated' | 'suspended' | null;
  status_reason?: string | null;
  status_changed_at?: string | null;
  status_changed_by?: string | null;
  approved_at?: string | null;
  approved_by?: string | null;
  updated_at?: string | null;
}

/** Result of `my_access()`. */
export interface Access {
  user_id: string;
  role: string;
  status: string;
  permissions: string[];
}

// ---- Roles & permissions -----------------------------------------------------

export interface RoleInfo {
  role: string;
  label: string;
  description: string;
  sort_order: number;
  is_privileged: boolean;
  assignable: boolean;
  scope?: 'global' | 'chapter';
}

export interface PermissionInfo {
  permission: string;
  module: string;
  description: string;
}

// ---- Users -------------------------------------------------------------------

export interface User {
  id: string;
  name: string;
  email: string;
  role: string;
  status: string;
  statusDetail: string | null;
  statusReason: string | null;
  joinedAt: string;
  approvedAt: string | null;
  approvedBy: string | null;
  statusChangedAt: string | null;
  /** Chapters the user belongs to (members) or leads (chapter heads). */
  chapterIds: string[];
}

/** Option lists for dropdowns, filters and badges. Values are the database's allowed values. */
export interface Lookups {
  roles: Option[];
  userStatuses: Option[];
  chapterStatuses: Option[];
  eventStatuses: Option[];
  eventCategories: Option[];
  eventLevels: Option[];
  registrationStatuses: Option[];
  attendanceStatuses: Option[];
  readinessStatuses: Option[];
  taskStatuses: Option[];
  lessonStatuses: Option[];
  lessonLevels: Option[];
  announcementStatuses: Option[];
}

// ---- Chapters ----------------------------------------------------------------

export interface Chapter {
  id: string;
  name: string;
  slug: string;
  description: string;
  location: string;
  contact_email: string | null;
  contact_phone: string | null;
  status: 'active' | 'archived';
  is_public: boolean;
  head_id: string | null;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
}

export interface ChapterInput {
  name: string;
  description: string;
  location: string;
  contact_email: string;
  contact_phone: string;
  is_public: boolean;
}

/** Row of `chapter_stats()`. */
export interface ChapterStats {
  chapter_id: string;
  name: string;
  location: string;
  status: string;
  head_id: string | null;
  head_name: string | null;
  members: number;
  active_members: number;
  lead_learners: number;
  curriculum_evaluators: number;
  events_total: number;
  events_upcoming: number;
}

/** Row of `chapter_roster()`. Email is null unless the caller may see it. */
export interface RosterEntry {
  user_id: string;
  full_name: string | null;
  email: string | null;
  role: string;
  status: string;
  is_head: boolean;
  added_at: string;
}

export interface Candidate {
  user_id: string;
  full_name: string | null;
  role?: string;
  current_chapter_id?: string | null;
  current_chapter_name?: string | null;
}

// ---- Events --------------------------------------------------------------------

export type EventStatus = 'draft' | 'published' | 'archived';
export type Lane = 'curriculum' | 'operations' | 'finance' | 'volunteers';
export const LANES: Lane[] = ['curriculum', 'operations', 'finance', 'volunteers'];

export interface EventRow {
  id: string;
  chapter_id: string | null;
  title: string;
  slug: string;
  description: string;
  category: string;
  level: string | null;
  age_group: string;
  location: string;
  starts_at: string | null;
  ends_at: string | null;
  registration_deadline: string | null;
  capacity: number | null;
  status: EventStatus;
  image_path: string | null;
  published_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface EventInput {
  chapter_id: string | null;
  title: string;
  description: string;
  category: string;
  level: string;
  age_group: string;
  location: string;
  starts_at: string | null;
  ends_at: string | null;
  registration_deadline: string | null;
  capacity: number | null;
}

export interface LaneSummary {
  event_id: string;
  lane: Lane;
  owner_id: string | null;
  total: number;
  done: number;
  status: string;
}

export interface ReadinessTask {
  id: string;
  event_id: string;
  lane: Lane;
  title: string;
  status: string;
  notes: string;
  due_date: string | null;
  sort_order: number;
  updated_at: string;
}

export interface Registration {
  id: string;
  event_id: string;
  participant_name: string;
  participant_age: number | null;
  guardian_name: string;
  guardian_email: string | null;
  guardian_phone: string | null;
  consent_given: boolean;
  consent_recorded_at: string;
  status: 'pending' | 'confirmed' | 'waitlisted' | 'cancelled';
  notes: string;
  source: string;
  created_at: string;
}

export interface RegistrationInput {
  participant_name: string;
  participant_age: number | null;
  guardian_name: string;
  guardian_email: string;
  guardian_phone: string;
  consent_given: boolean;
  notes: string;
}

export interface AttendanceRow {
  registration_id: string;
  event_id: string;
  session_date: string;
  status: 'present' | 'absent' | 'late' | 'excused';
  recorded_at: string;
}

export interface EventStats {
  capacity: number | null;
  registrations: number;
  by_status: Record<string, number>;
  attendance_by_date: { date: string; present: number; late: number; absent: number; excused: number }[];
  lanes: { lane: Lane; total: number; done: number; status: string }[];
}

// ---- Lessons ---------------------------------------------------------------------

export type LessonStatus = 'draft' | 'in_review' | 'published' | 'archived';
export type LessonAction = 'submit' | 'request_changes' | 'publish' | 'archive' | 'restore';

export interface LessonCategory {
  id: string;
  name: string;
  description: string;
  sort_order: number;
  is_active: boolean;
}

export interface Lesson {
  id: string;
  category_id: string | null;
  title: string;
  slug: string;
  summary: string;
  objectives: string[];
  content: string;
  level: string | null;
  audience: string;
  chapter_id: string | null;
  sequence: number;
  status: LessonStatus;
  revision: number;
  author_id: string | null;
  submitted_at: string | null;
  reviewed_at: string | null;
  reviewed_by: string | null;
  review_notes: string;
  published_at: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface LessonInput {
  title: string;
  summary: string;
  objectives: string[];
  content: string;
  category_id: string | null;
  level: string;
  audience: string;
  chapter_id: string | null;
  sequence: number;
}

export interface LessonRevision {
  id: number;
  lesson_id: string;
  revision: number;
  title: string;
  created_at: string;
  created_by: string | null;
}

export interface LessonMaterial {
  id: string;
  lesson_id: string;
  storage_path: string;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  created_at: string;
}

// ---- Platform ----------------------------------------------------------------------

export interface SettingRow {
  key: string;
  value: unknown;
  value_type: 'boolean' | 'text' | 'integer';
  category: string;
  label: string;
  description: string;
  is_public: boolean;
  updated_at: string;
}

export const NOTIFICATION_KINDS = ['account_pending', 'lesson_submitted', 'lesson_decision', 'event_registration'] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

export interface AppNotification {
  id: number;
  kind: NotificationKind;
  title: string;
  body: string;
  link: string | null;
  created_at: string;
  read_at: string | null;
}

export interface AuditLog {
  id: number;
  occurred_at: string;
  actor_id: string | null;
  actor_email: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  summary: string | null;
  reason: string | null;
  old_values: Record<string, unknown> | null;
  new_values: Record<string, unknown> | null;
  metadata: Record<string, unknown>;
}

export interface Announcement {
  id: string;
  chapter_id: string | null;
  title: string;
  body: string;
  status: 'draft' | 'published' | 'archived';
  publish_at: string | null;
  expires_at: string | null;
  published_at: string | null;
  created_at: string;
  updated_at: string;
}

// ---- Dashboards & reports -------------------------------------------------------------

export interface DashboardOverview {
  scope: 'organization' | 'chapter';
  users: { total: number; active: number; by_role: Record<string, number> };
  pending_approvals: number | null;
  chapters: { total: number; active: number };
  events: { total: number; active: number; draft: number; by_month: { month: string; events: number }[] } | null;
  lessons: { total: number; published: number; in_review: number; draft: number } | null;
  recent_activity: { id: number; occurred_at: string; action: string; entity_type: string; actor_email: string | null }[] | null;
}

export interface ReportOverview {
  scope: 'organization' | 'chapter';
  users: { total: number; active: number; pending: number; disabled: number; new_in_range: number; by_role: Record<string, number> };
  chapters: { total: number; active: number };
  events: { total: number; draft: number; published: number; archived: number; upcoming: number; capacity: number };
  registrations: { total: number; confirmed: number; pending: number; waitlisted: number; cancelled: number };
  attendance: { records: number; attended: number; rate: number | null };
  lessons: {
    total: number; draft: number; in_review: number; published: number; archived: number;
    published_in_range: number; submitted_in_range: number; avg_review_hours: number | null;
  };
}

export interface ReportChapterRow {
  chapter_id: string; name: string; status: string; head_name: string | null; members: number; active_members: number;
  lead_learners: number; events: number; published_events: number; registrations: number; confirmed: number;
  attendance_records: number; attended: number; attendance_rate: number | null; lessons_assigned: number;
}

export interface ReportEventRow {
  event_id: string; title: string; chapter_name: string | null; category: string; status: string; starts_at: string | null;
  capacity: number | null; registrations: number; confirmed: number; waitlisted: number; cancelled: number;
  attendance_records: number; attended: number; attendance_rate: number | null;
}

export interface ReportLessonRow {
  category_id: string | null; category: string; draft: number; in_review: number; published: number; archived: number;
  published_in_range: number;
}

export interface Progress {
  completed: number;
  total: number;
}
