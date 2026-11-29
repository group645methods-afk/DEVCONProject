import { getSupabase } from './supabase';
import { DbError, rpc, unwrap } from './db';
import type {
  AttendanceRow,
  Candidate,
  EventInput,
  EventRow,
  EventStats,
  LaneSummary,
  Lane,
  ReadinessTask,
  Registration,
  RegistrationInput,
} from '@/types';

const IMAGE_BUCKET = 'event-images';
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

/** Camps & events. Participant data (registrations, attendance) is only returned by RLS to authorised roles. */
export const eventsService = {
  async list(): Promise<EventRow[]> {
    return unwrap(await getSupabase().from('events').select('*').order('starts_at', { ascending: false, nullsFirst: false })) as EventRow[];
  },
  async get(id: string): Promise<EventRow | null> {
    return unwrap(await getSupabase().from('events').select('*').eq('id', id).maybeSingle()) as EventRow | null;
  },
  async laneSummaries(eventIds?: string[]): Promise<LaneSummary[]> {
    let q = getSupabase().from('event_lane_summary').select('*');
    if (eventIds) q = q.in('event_id', eventIds.length ? eventIds : ['00000000-0000-0000-0000-000000000000']);
    return unwrap(await q) as LaneSummary[];
  },

  save: (id: string | null, input: EventInput) =>
    rpc<EventRow>('event_save', {
      p_id: id,
      p_chapter_id: input.chapter_id,
      p_title: input.title,
      p_description: input.description,
      p_category: input.category,
      p_level: input.level || null,
      p_age_group: input.age_group,
      p_location: input.location,
      p_starts_at: input.starts_at,
      p_ends_at: input.ends_at,
      p_registration_deadline: input.registration_deadline,
      p_capacity: input.capacity,
    }),
  setStatus: (id: string, action: 'publish' | 'unpublish' | 'archive' | 'restore', reason?: string) =>
    rpc<EventRow>('event_set_status', { p_id: id, p_action: action, p_reason: reason || null }),
  stats: (id: string) => rpc<EventStats>('event_stats', { p_event_id: id }),

  // ---- readiness --------------------------------------------------------------
  async tasks(eventId: string): Promise<ReadinessTask[]> {
    return unwrap(await getSupabase().from('event_readiness_tasks').select('*').eq('event_id', eventId).order('lane').order('sort_order')) as ReadinessTask[];
  },
  saveTask: (id: string | null, eventId: string, lane: Lane, title: string, status: string, notes: string, dueDate: string | null) =>
    rpc<ReadinessTask>('readiness_task_save', {
      p_id: id, p_event_id: eventId, p_lane: lane, p_title: title, p_status: status, p_notes: notes, p_due_date: dueDate,
    }),
  deleteTask: (id: string) => rpc<void>('readiness_task_delete', { p_id: id }),
  setLaneOwner: (eventId: string, lane: Lane, userId: string | null) =>
    rpc<void>('readiness_set_lane_owner', { p_event_id: eventId, p_lane: lane, p_user_id: userId }),
  ownerCandidates: (eventId: string) => rpc<Candidate[]>('event_owner_candidates', { p_event_id: eventId }),

  // ---- registrations & attendance (child data) ----------------------------------
  async registrations(eventId: string): Promise<Registration[]> {
    return unwrap(await getSupabase().from('event_registrations').select('*').eq('event_id', eventId).order('created_at')) as Registration[];
  },
  saveRegistration: (id: string | null, eventId: string, input: RegistrationInput) =>
    rpc<Registration>('registration_save', {
      p_id: id,
      p_event_id: eventId,
      p_participant_name: input.participant_name,
      p_participant_age: input.participant_age,
      p_guardian_name: input.guardian_name,
      p_guardian_email: input.guardian_email || null,
      p_guardian_phone: input.guardian_phone || null,
      p_consent_given: input.consent_given,
      p_notes: input.notes,
    }),
  setRegistrationStatus: (id: string, status: Registration['status']) => rpc<Registration>('registration_set_status', { p_id: id, p_status: status }),
  deleteRegistration: (id: string, reason: string) => rpc<void>('registration_delete', { p_id: id, p_reason: reason }),
  async attendance(eventId: string): Promise<AttendanceRow[]> {
    return unwrap(await getSupabase().from('event_attendance').select('*').eq('event_id', eventId)) as AttendanceRow[];
  },
  recordAttendance: (eventId: string, date: string, entries: { registration_id: string; status: AttendanceRow['status'] | null }[]) =>
    rpc<number>('attendance_record', { p_event_id: eventId, p_session_date: date, p_entries: entries }),

  // ---- image (private bucket, signed URLs) -------------------------------------------
  async uploadImage(eventId: string, file: File): Promise<EventRow> {
    if (!IMAGE_TYPES.includes(file.type)) throw new DbError('Use a JPEG, PNG or WebP image.');
    if (file.size > MAX_IMAGE_BYTES) throw new DbError('Images must be 5 MB or smaller.');
    const ext = file.name.split('.').pop()?.toLowerCase().replace(/[^a-z0-9]/g, '') || 'img';
    const path = `${eventId}/cover-${Date.now()}.${ext}`;
    const { error } = await getSupabase().storage.from(IMAGE_BUCKET).upload(path, file, { contentType: file.type, upsert: false });
    if (error) throw new DbError(/row-level security|unauthori[sz]ed|403/i.test(error.message) ? 'You do not have permission to upload images for this event.' : error.message);
    return rpc<EventRow>('event_set_image', { p_id: eventId, p_path: path });
  },
  async removeImage(event: EventRow): Promise<EventRow> {
    const updated = await rpc<EventRow>('event_set_image', { p_id: event.id, p_path: null });
    if (event.image_path) await getSupabase().storage.from(IMAGE_BUCKET).remove([event.image_path]);
    return updated;
  },
  async imageUrl(path: string): Promise<string | null> {
    const { data, error } = await getSupabase().storage.from(IMAGE_BUCKET).createSignedUrl(path, 60 * 30);
    return error ? null : data.signedUrl;
  },
};
