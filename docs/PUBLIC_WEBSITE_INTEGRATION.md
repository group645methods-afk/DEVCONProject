# DEVCON Kids public website — integration guide

The public website uses the **same Supabase project** as LeadCode Admin, with the
**publishable key only**. Everything it may read is exposed through read-only views
whose names start with `public_`. Admin tables, admin profiles, settings that are not
marked public, audit logs, participant registrations and unpublished lesson
materials are not readable with that key (verified by `supabase/tests/phase2_checks.sql`,
sections PB and X).

## 1. Setup

```ts
import { createClient } from '@supabase/supabase-js';

export const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL,
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY, // never the secret / service_role key
  { auth: { persistSession: false } },             // visitors do not sign in
);
```

## 2. What the website can read

| View | Rows | Columns |
|---|---|---|
| `public_chapters` | Active chapters marked "Show on the public website" | `id, slug, name, description, location, contact_email` |
| `public_events` | Published events of public chapters (and organisation-wide events) | `id, slug, title, description, category, level, age_group, location, starts_at, ends_at, registration_deadline, capacity, spots_left, image_path, chapter_id, chapter_name, chapter_slug` |
| `public_lessons` | Published lessons | `id, slug, title, summary, objectives, content, level, audience, sequence, category_id, category_name, published_at, revision` |
| `public_lesson_materials` | Files of published lessons | `id, lesson_id, file_name, mime_type, size_bytes, storage_path` |
| `public_announcements` | Published announcements inside their show-from / expiry window | `id, title, body, chapter_id, chapter_name, published_at, expires_at` |
| `system_settings` (rows with `is_public = true`) | Organisation name, support email/phone, website | `key, value` |

## 3. Examples

```ts
// Upcoming events
const { data: events } = await supabase
  .from('public_events')
  .select('slug, title, starts_at, ends_at, location, spots_left, chapter_name, image_path')
  .gte('ends_at', new Date().toISOString())
  .order('starts_at');

// One lesson by slug, plus its materials
const { data: lesson } = await supabase.from('public_lessons').select('*').eq('slug', slug).maybeSingle();
const { data: files } = await supabase.from('public_lesson_materials').select('*').eq('lesson_id', lesson!.id);

// Organisation details
const { data: settings } = await supabase.from('system_settings').select('key, value');
const org = Object.fromEntries((settings ?? []).map((s) => [s.key, s.value]));
```

### Images and files (private buckets)

Both buckets (`event-images`, `lesson-materials`) are **private**. Storage policies let
visitors read a file only while its event or lesson is published, so the website
requests a short-lived signed URL:

```ts
const { data } = await supabase.storage.from('event-images').createSignedUrl(event.image_path, 3600);
// <img src={data?.signedUrl} />

const { data: file } = await supabase.storage.from('lesson-materials').createSignedUrl(material.storage_path, 600);
```

When an event or lesson is unpublished or archived, new signed URLs stop working
immediately (already-issued URLs expire at their own time).

## 4. Lesson content format

`public_lessons.content` uses a small Markdown subset: `#`/`##`/`###` headings,
`-`/`*` bullets, `1.` numbered lists, `**bold**`, `` `code` `` and fenced code blocks.
Render it with a Markdown library **with raw HTML disabled**, or reuse the safe renderer
in `src/pages/Lessons/LessonContent.tsx`.

## 5. Not available yet (needs a decision first)

* **Online event registration by parents.** Registrations contain children's data and
  are deliberately not writable by visitors. Add this as an Edge Function that
  validates input, records guardian consent, rate-limits / uses a CAPTCHA, and inserts
  with `source = 'website'` — not as a public table policy.
* **Search across content.** Use `.ilike()` on the views for now.

## 6. Rules for anyone extending the public API

1. Expose new public data only through a `public_*` view with an explicit column list
   and a `WHERE` that keeps unpublished rows out. Never grant `anon` access to a base table.
2. Never include `participant_*`, `guardian_*`, `notes`, `created_by`, `author_id`,
   `head_id`, emails of staff or `review_notes`. `phase2_checks.sql` (PB7) fails if a
   `public_*` view gains such a column.
3. Re-run `supabase/tests/phase2_checks.sql` after any change.
