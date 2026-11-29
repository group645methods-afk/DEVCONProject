import { getSupabase } from './supabase';
import { DbError, rpc, unwrap } from './db';
import type { Lesson, LessonAction, LessonCategory, LessonInput, LessonMaterial, LessonRevision } from '@/types';

const BUCKET = 'lesson-materials';
export const MATERIAL_TYPES = [
  'application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'image/gif', 'text/plain', 'text/markdown', 'application/zip',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
];

const safeName = (name: string) => name.normalize('NFKD').replace(/[^\w.\- ]+/g, '').replace(/\s+/g, '-').slice(-120) || 'file';

/** Lessons module. RLS shows published lessons to everyone with lessons.view and drafts only to authors/reviewers. */
export const lessonsService = {
  async list(): Promise<Lesson[]> {
    return unwrap(await getSupabase().from('lessons').select('*').order('sequence').order('title')) as Lesson[];
  },
  async get(id: string): Promise<Lesson | null> {
    return unwrap(await getSupabase().from('lessons').select('*').eq('id', id).maybeSingle()) as Lesson | null;
  },
  async categories(): Promise<LessonCategory[]> {
    return unwrap(await getSupabase().from('lesson_categories').select('*').order('sort_order').order('name')) as LessonCategory[];
  },
  saveCategory: (id: string | null, name: string, description: string, sortOrder: number, isActive: boolean) =>
    rpc<LessonCategory>('lesson_category_save', { p_id: id, p_name: name, p_description: description, p_sort_order: sortOrder, p_is_active: isActive }),

  save: (id: string | null, input: LessonInput) =>
    rpc<Lesson>('lesson_save', {
      p_id: id,
      p_title: input.title,
      p_summary: input.summary,
      p_objectives: input.objectives,
      p_content: input.content,
      p_category_id: input.category_id,
      p_level: input.level || null,
      p_audience: input.audience,
      p_chapter_id: input.chapter_id,
      p_sequence: input.sequence,
    }),
  transition: (id: string, action: LessonAction, notes?: string) => rpc<Lesson>('lesson_transition', { p_id: id, p_action: action, p_notes: notes || null }),
  remove: (id: string) => rpc<void>('lesson_delete', { p_id: id }),

  async revisions(id: string): Promise<LessonRevision[]> {
    return unwrap(await getSupabase().from('lesson_revisions').select('id, lesson_id, revision, title, created_at, created_by')
      .eq('lesson_id', id).order('revision', { ascending: false })) as LessonRevision[];
  },
  async materials(id: string): Promise<LessonMaterial[]> {
    return unwrap(await getSupabase().from('lesson_materials').select('*').eq('lesson_id', id).order('created_at')) as LessonMaterial[];
  },

  async uploadMaterial(lessonId: string, file: File, maxMb: number): Promise<LessonMaterial> {
    if (!MATERIAL_TYPES.includes(file.type)) throw new DbError('That file type is not allowed. Use PDF, images, Office documents, text or ZIP.');
    if (file.size > maxMb * 1024 * 1024) throw new DbError(`Files must be ${maxMb} MB or smaller.`);
    const path = `${lessonId}/${Date.now()}-${safeName(file.name)}`;
    const sb = getSupabase();
    const { error } = await sb.storage.from(BUCKET).upload(path, file, { contentType: file.type, upsert: false });
    if (error) throw new DbError(/row-level security|unauthori[sz]ed|403/i.test(error.message) ? 'You cannot add materials to this lesson in its current status.' : error.message);
    try {
      return await rpc<LessonMaterial>('lesson_add_material', {
        p_lesson_id: lessonId, p_storage_path: path, p_file_name: file.name, p_mime_type: file.type, p_size_bytes: file.size,
      });
    } catch (e) {
      await sb.storage.from(BUCKET).remove([path]); // do not leave an orphaned file
      throw e;
    }
  },
  async removeMaterial(id: string): Promise<void> {
    const path = await rpc<string>('lesson_remove_material', { p_id: id });
    await getSupabase().storage.from(BUCKET).remove([path]);
  },
  async materialUrl(path: string): Promise<string> {
    const { data, error } = await getSupabase().storage.from(BUCKET).createSignedUrl(path, 60 * 10);
    if (error) throw new DbError('Could not open the file.');
    return data.signedUrl;
  },
};
