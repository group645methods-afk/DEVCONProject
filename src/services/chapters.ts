import { getSupabase } from './supabase';
import { rpc, unwrap } from './db';
import type { Candidate, Chapter, ChapterInput, ChapterStats, RosterEntry } from '@/types';

/** Chapters module. Reads are filtered by RLS to the caller's chapters; writes are permission-checked RPCs. */
export const chaptersService = {
  async list(): Promise<Chapter[]> {
    return unwrap(await getSupabase().from('chapters').select('*').order('name')) as Chapter[];
  },

  stats: () => rpc<ChapterStats[]>('chapter_stats'),
  roster: (chapterId: string) => rpc<RosterEntry[]>('chapter_roster', { p_chapter_id: chapterId }),
  memberCandidates: (chapterId: string) => rpc<Candidate[]>('chapter_member_candidates', { p_chapter_id: chapterId }),
  headCandidates: () => rpc<Candidate[]>('chapter_head_candidates'),

  save: (id: string | null, input: ChapterInput) =>
    rpc<Chapter>('chapter_save', {
      p_id: id,
      p_name: input.name,
      p_description: input.description,
      p_location: input.location,
      p_contact_email: input.contact_email || null,
      p_contact_phone: input.contact_phone || null,
      p_is_public: input.is_public,
    }),
  setStatus: (id: string, action: 'archive' | 'restore', reason?: string) =>
    rpc<Chapter>('chapter_set_status', { p_id: id, p_action: action, p_reason: reason || null }),
  setHead: (chapterId: string, userId: string | null) => rpc<Chapter>('chapter_set_head', { p_chapter_id: chapterId, p_user_id: userId }),
  addMember: (chapterId: string, userId: string) => rpc<void>('chapter_add_member', { p_chapter_id: chapterId, p_user_id: userId }),
  removeMember: (chapterId: string, userId: string, reason?: string) =>
    rpc<void>('chapter_remove_member', { p_chapter_id: chapterId, p_user_id: userId, p_reason: reason || null }),
};
