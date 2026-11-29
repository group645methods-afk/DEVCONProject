-- =============================================================================
-- ROLLBACK for Phase 2 (migrations 20261130000001 … 20261130000004).
-- Only run if you need to undo Phase 2. Leaves Phase 1 in place.
--
-- DESTRUCTIVE AND IRREVERSIBLE: permanently deletes every chapter, chapter
-- membership, event, readiness task, participant registration, attendance record,
-- lesson (with revisions and material records), announcement, notification and
-- notification preference. Export what you need first.
--
-- Storage: this removes the Storage POLICIES. It does not delete the buckets
-- "event-images" and "lesson-materials" or the files in them: empty and delete
-- them in Supabase → Storage if you want them gone (statements at the bottom).
--
-- public.audit_row_change() keeps its Phase 2 definition: it is a backwards
-- compatible superset of the Phase 1 function (the extra "strict" argument is
-- simply unused once the Phase 2 triggers are gone).
-- =============================================================================

begin;

-- ---- 20261130000004_platform ----------------------------------------------------
drop view if exists public.public_announcements;
drop view if exists public.public_lesson_materials;
drop view if exists public.public_lessons;
drop view if exists public.public_events;
drop view if exists public.public_chapters;

drop function if exists public.dashboard_overview();
drop function if exists public.report_record_export(text, jsonb);
drop function if exists public.report_lessons(date, date);
drop function if exists public.report_events(date, date);
drop function if exists public.report_chapters(date, date);
drop function if exists public.report_overview(date, date);
drop function if exists public.scoped_event_ids(date, date);
drop function if exists public.scoped_user_ids();
drop function if exists public.chapter_stats();

drop function if exists public.announcement_set_status(uuid, text);
drop function if exists public.announcement_save(uuid, uuid, text, text, timestamptz, timestamptz);
drop table if exists public.announcements;

drop trigger if exists admin_profiles_notify_new on public.admin_profiles;
drop function if exists public.notification_set_preference(text, boolean);
drop function if exists public.notifications_mark_read(bigint[]);
drop table if exists public.notification_preferences;
drop table if exists public.notifications;

drop trigger if exists system_settings_validate on public.system_settings;
drop function if exists public.system_settings_validate();
delete from public.system_settings
 where key in ('organization_website', 'support_phone', 'timezone', 'default_event_capacity', 'lesson_material_max_mb');

-- ---- 20261130000003_lessons -----------------------------------------------------
drop policy if exists "lesson_materials_read"   on storage.objects;
drop policy if exists "lesson_materials_insert" on storage.objects;
drop policy if exists "lesson_materials_update" on storage.objects;
drop policy if exists "lesson_materials_delete" on storage.objects;
drop function if exists public.storage_can_read_lesson_material(text);
drop function if exists public.storage_can_write_lesson_material(text);

drop function if exists public.lesson_remove_material(uuid);
drop function if exists public.lesson_add_material(uuid, text, text, text, bigint);
drop function if exists public.lesson_delete(uuid);
drop function if exists public.lesson_transition(uuid, text, text);
drop function if exists public.lesson_save(uuid, text, text, text[], text, uuid, text, text, uuid, integer);
drop function if exists public.lesson_category_save(uuid, text, text, integer, boolean);

drop table if exists public.lesson_materials;
drop table if exists public.lesson_revisions;
drop function if exists public.lesson_snapshot(public.lessons);
drop table if exists public.lessons;
drop table if exists public.lesson_categories;
drop function if exists public.notify_on_lesson_status();
drop function if exists public.can_edit_lesson(uuid);
drop function if exists public.can_view_lesson(uuid);
drop function if exists public.can_view_lesson_for(uuid, uuid);
drop function if exists public.lesson_is_published(uuid);

-- ---- 20261130000002_events ------------------------------------------------------
drop policy if exists "event_images_read"   on storage.objects;
drop policy if exists "event_images_insert" on storage.objects;
drop policy if exists "event_images_update" on storage.objects;
drop policy if exists "event_images_delete" on storage.objects;
drop function if exists public.storage_can_read_event_image(text);
drop function if exists public.storage_can_write_event_image(text);

drop function if exists public.attendance_record(uuid, date, jsonb);
drop function if exists public.registration_delete(uuid, text);
drop function if exists public.registration_set_status(uuid, text);
drop function if exists public.registration_save(uuid, uuid, text, integer, text, text, text, boolean, text);
drop function if exists public.readiness_task_delete(uuid);
drop function if exists public.readiness_task_save(uuid, uuid, text, text, text, text, date);
drop function if exists public.event_owner_candidates(uuid);
drop function if exists public.readiness_set_lane_owner(uuid, text, uuid);
drop view if exists public.event_lane_summary;
drop function if exists public.event_stats(uuid);
drop function if exists public.event_set_image(uuid, text);
drop function if exists public.event_set_status(uuid, text, text);
drop function if exists public.event_save(uuid, uuid, text, text, text, text, text, text, timestamptz, timestamptz, timestamptz, integer);

drop table if exists public.event_attendance;
drop table if exists public.event_registrations;
drop table if exists public.event_readiness_tasks;
drop table if exists public.event_readiness_lanes;
drop table if exists public.events;
drop function if exists public.notify_on_registration();
drop function if exists public.event_registrations_enforce_capacity();
drop function if exists public.events_create_lanes();
drop function if exists public.can_view_event(uuid);
drop function if exists public.event_chapter_id(uuid);
drop function if exists public.app_timezone();
drop function if exists public.notify_users(text, uuid[], text, text, text);
drop function if exists public.notify_on_new_account();

-- ---- 20261130000001_chapters ----------------------------------------------------
drop trigger if exists admin_profiles_chapter_access on public.admin_profiles;
drop function if exists public.chapter_access_on_role_change();

drop function if exists public.chapter_head_candidates();
drop function if exists public.chapter_member_candidates(uuid);
drop function if exists public.chapter_roster(uuid);
drop function if exists public.chapter_remove_member(uuid, uuid, text);
drop function if exists public.chapter_add_member(uuid, uuid);
drop function if exists public.chapter_set_head(uuid, uuid);
drop function if exists public.chapter_set_status(uuid, text, text);
drop function if exists public.chapter_save(uuid, text, text, text, text, text, boolean);

drop table if exists public.chapter_members;
drop table if exists public.chapters;

drop function if exists public.unique_slug(regclass, text, uuid);
drop function if exists public.require_chapter_permission(text, uuid);
drop function if exists public.visible_chapter_ids();
drop function if exists public.is_global_scope();
drop function if exists public.has_chapter_permission(text, uuid);
drop function if exists public.has_chapter_permission_for(uuid, text, uuid);
drop function if exists public.chapter_ids_for(uuid);
drop function if exists public.try_uuid(text);
drop function if exists public.slugify(text);

alter table public.roles drop column if exists scope;
drop table if exists public.app_migrations;

commit;

-- Optional, run separately once the buckets are empty (Supabase → Storage):
-- delete from storage.buckets where id in ('event-images', 'lesson-materials');
