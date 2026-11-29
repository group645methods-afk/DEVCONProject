import { getSupabase, supabaseUrl, supabasePublishableKey } from './supabase';
import { isSchemaMissing, rpc, unwrap } from './db';
import type {
  Announcement,
  AppNotification,
  AuditLog,
  DashboardOverview,
  NotificationKind,
  ReportChapterRow,
  ReportEventRow,
  ReportLessonRow,
  ReportOverview,
  SettingRow,
} from '@/types';

/** Date range for reports: ISO dates (YYYY-MM-DD) or null for "no limit". */
export interface DateRange {
  from: string | null;
  to: string | null;
}

const range = (r: DateRange) => ({ p_from: r.from || null, p_to: r.to || null });

/** Overview from admin_profiles alone, for the original schema (before dashboard_overview() exists). RLS decides which rows are counted. */
async function originalSchemaDashboard(): Promise<DashboardOverview> {
  const rows = unwrap(await getSupabase().from('admin_profiles').select('role, status')) as { role: string; status: string }[];
  const byRole: Record<string, number> = {};
  for (const r of rows) byRole[r.role] = (byRole[r.role] ?? 0) + 1;
  return {
    scope: 'organization',
    users: { total: rows.length, active: rows.filter((r) => r.status === 'active').length, by_role: byRole },
    pending_approvals: rows.filter((r) => r.status === 'pending').length,
    chapters: { total: 0, active: 0 }, // no chapters table yet
    events: null,
    lessons: null,
    recent_activity: null,
  };
}

export const reportsService = {
  dashboard: () =>
    rpc<DashboardOverview>('dashboard_overview').catch((e) => {
      if (!isSchemaMissing(e)) throw e;
      return originalSchemaDashboard();
    }),
  overview: (r: DateRange) => rpc<ReportOverview>('report_overview', range(r)),
  chapters: (r: DateRange) => rpc<ReportChapterRow[]>('report_chapters', range(r)),
  events: (r: DateRange) => rpc<ReportEventRow[]>('report_events', range(r)),
  lessons: (r: DateRange) => rpc<ReportLessonRow[]>('report_lessons', range(r)),
  /** Enforces reports.export server-side and writes an audit row before the browser builds the file. */
  recordExport: (report: 'overview' | 'chapters' | 'events' | 'lessons', r: DateRange) =>
    rpc<void>('report_record_export', { p_report: report, p_filters: { from: r.from, to: r.to } }),
};

export interface AuditFilters {
  action?: string;
  entityType?: string;
  actor?: string;
  from?: string | null;
  to?: string | null;
}

export const settingsService = {
  async list(): Promise<SettingRow[]> {
    return unwrap(await getSupabase().from('system_settings').select('*').order('category').order('key')) as SettingRow[];
  },
  update: (key: string, value: unknown) => rpc<SettingRow>('admin_update_setting', { p_key: key, p_value: value }),

  async migrations(): Promise<{ version: string; name: string; applied_at: string }[]> {
    return unwrap(await getSupabase().from('app_migrations').select('*').order('version')) as { version: string; name: string; applied_at: string }[];
  },

  async auditLogs(filters: AuditFilters, page: number, pageSize: number): Promise<{ rows: AuditLog[]; total: number }> {
    let q = getSupabase().from('audit_logs').select('*', { count: 'exact' }).order('id', { ascending: false });
    if (filters.action) q = q.ilike('action', `%${filters.action}%`);
    if (filters.entityType) q = q.eq('entity_type', filters.entityType);
    if (filters.actor) q = q.ilike('actor_email', `%${filters.actor}%`);
    if (filters.from) q = q.gte('occurred_at', filters.from);
    if (filters.to) q = q.lt('occurred_at', new Date(new Date(filters.to).getTime() + 86_400_000).toISOString());
    const { data, error, count } = await q.range((page - 1) * pageSize, page * pageSize - 1);
    return { rows: unwrap({ data, error }) as AuditLog[], total: count ?? 0 };
  },

  /** Public Supabase Auth settings (sign-ups enabled, email confirmation). No secrets involved. */
  async authSettings(): Promise<{ signupEnabled: boolean; emailConfirmation: boolean } | null> {
    if (!supabaseUrl || !supabasePublishableKey) return null;
    try {
      const res = await fetch(`${supabaseUrl}/auth/v1/settings`, { headers: { apikey: supabasePublishableKey } });
      if (!res.ok) return null;
      const s = (await res.json()) as { disable_signup?: boolean; mailer_autoconfirm?: boolean };
      return { signupEnabled: !s.disable_signup, emailConfirmation: !s.mailer_autoconfirm };
    } catch {
      return null;
    }
  },
};

export const notificationsService = {
  async list(limit = 30): Promise<AppNotification[]> {
    return unwrap(await getSupabase().from('notifications').select('*').order('created_at', { ascending: false }).limit(limit)) as AppNotification[];
  },
  async unreadCount(): Promise<number> {
    const { count, error } = await getSupabase().from('notifications').select('id', { count: 'exact', head: true }).is('read_at', null);
    if (error) throw error;
    return count ?? 0;
  },
  markRead: (ids: number[] | null) => rpc<number>('notifications_mark_read', { p_ids: ids }),
  async preferences(): Promise<Record<string, boolean>> {
    const rows = unwrap(await getSupabase().from('notification_preferences').select('kind, enabled')) as { kind: string; enabled: boolean }[];
    return Object.fromEntries(rows.map((r) => [r.kind, r.enabled]));
  },
  setPreference: (kind: NotificationKind, enabled: boolean) => rpc<void>('notification_set_preference', { p_kind: kind, p_enabled: enabled }),
};

export interface AnnouncementInput {
  chapter_id: string | null;
  title: string;
  body: string;
  publish_at: string | null;
  expires_at: string | null;
}

export const announcementsService = {
  async list(): Promise<Announcement[]> {
    return unwrap(await getSupabase().from('announcements').select('*').order('created_at', { ascending: false })) as Announcement[];
  },
  save: (id: string | null, input: AnnouncementInput) =>
    rpc<Announcement>('announcement_save', {
      p_id: id, p_chapter_id: input.chapter_id, p_title: input.title, p_body: input.body,
      p_publish_at: input.publish_at, p_expires_at: input.expires_at,
    }),
  setStatus: (id: string, action: 'publish' | 'unpublish' | 'archive' | 'restore') =>
    rpc<Announcement>('announcement_set_status', { p_id: id, p_action: action }),
};
