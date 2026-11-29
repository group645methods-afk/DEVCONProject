-- =============================================================================
-- Phase 2 security and behaviour checks. Run AFTER all Phase 2 migrations, in
-- Supabase → SQL Editor (the same file also runs offline: supabase/tests/local).
--
-- NOTHING IS SAVED: the script ends by raising an error that rolls back every
-- change. The error message is the report.
--
-- It creates throwaway users (one per role), two chapters, events, registrations,
-- lessons and storage objects, then checks chapter isolation, child-data privacy,
-- the lesson workflow, Storage policies, notifications, reports, the public API,
-- settings validation and role-change cleanup, impersonating each role exactly as
-- Supabase does (database role + request.jwt.claims).
--
-- Requires the SQL Editor role to be allowed to insert into auth.users.
-- =============================================================================

do $$
declare
  v_ids   jsonb := '{}';
  v_name  text;
  v_id    uuid;
  v_cases jsonb := '[]';
  c       record;
  v_sql   text;
  v_out   text;
  v_msg   text;
  v_ok    boolean;
  v_pass  integer := 0;
  v_fail  integer := 0;
  v_warn  integer := 0;
  r       text := '';
  v_tab   text;
  v_kind  text;
  v_who   text;
  n       bigint;
  v_allow bigint;
  k       text;
begin
  -- ------------------------------------------------------------------ users
  begin
    foreach v_name in array array['super', 'ops', 'fin', 'cur', 'headA', 'headB', 'llA', 'llX', 'pend'] loop
      v_id := gen_random_uuid();
      insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                              raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
      values ('00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated',
              'phase2-' || lower(v_name) || '-' || v_id || '@example.invalid', '', now(),
              '{"provider":"email"}', jsonb_build_object('full_name', 'P2 ' || v_name), now(), now());
      v_ids := v_ids || jsonb_build_object(v_name, v_id);
    end loop;
  exception when others then
    raise exception 'Phase 2 checks need to create test users in auth.users and could not: %', sqlerrm;
  end;

  update public.admin_profiles set status = 'active', role = case id
      when (v_ids ->> 'super')::uuid then 'super_admin'
      when (v_ids ->> 'ops')::uuid   then 'operations'
      when (v_ids ->> 'fin')::uuid   then 'finance'
      when (v_ids ->> 'cur')::uuid   then 'curriculum_evaluator'
      when (v_ids ->> 'headA')::uuid then 'chapter_head'
      when (v_ids ->> 'headB')::uuid then 'chapter_head'
      else 'lead_learner' end
   where id in (select (value #>> '{}')::uuid from jsonb_each(v_ids) where key <> 'pend');

  -- ------------------------------------------------------------------ fixtures (as super admin)
  perform set_config('request.jwt.claims', json_build_object('sub', v_ids ->> 'super', 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  v_ids := v_ids || jsonb_build_object('chA', (public.chapter_save(null, 'Phase2 Chapter A', 'A', 'City A', 'a@example.invalid', null, true)).id);
  v_ids := v_ids || jsonb_build_object('chB', (public.chapter_save(null, 'Phase2 Chapter B', 'B', 'City B', null, null, true)).id);
  perform public.chapter_set_head((v_ids ->> 'chA')::uuid, (v_ids ->> 'headA')::uuid);
  perform public.chapter_set_head((v_ids ->> 'chB')::uuid, (v_ids ->> 'headB')::uuid);
  perform public.chapter_add_member((v_ids ->> 'chA')::uuid, (v_ids ->> 'llA')::uuid);
  v_ids := v_ids || jsonb_build_object('evA', (public.event_save(null, (v_ids ->> 'chA')::uuid, 'Phase2 Camp A', 'desc', 'camp', 'beginner',
              '8-12', 'Hall A', now() + interval '10 days', now() + interval '12 days', now() + interval '5 days', 2)).id);
  v_ids := v_ids || jsonb_build_object('evB', (public.event_save(null, (v_ids ->> 'chB')::uuid, 'Phase2 Camp B', 'desc', 'camp', null,
              '', 'Hall B', now() + interval '10 days', now() + interval '11 days', null, 10)).id);
  v_ids := v_ids || jsonb_build_object('evOrg', (public.event_save(null, null, 'Phase2 Org Webinar', '', 'webinar', null,
              '', 'Online', now() + interval '20 days', now() + interval '20 days', null, 100)).id);
  v_ids := v_ids || jsonb_build_object('evIncomplete', (public.event_save(null, (v_ids ->> 'chA')::uuid, 'Phase2 Incomplete', '', 'meetup', null,
              '', '', null, null, null, null)).id);
  v_ids := v_ids || jsonb_build_object('regA1', (public.registration_save(null, (v_ids ->> 'evA')::uuid, 'Child One', 9, 'Parent One',
              'p1@example.invalid', null, true, 'allergy: none')).id);
  v_ids := v_ids || jsonb_build_object('regA2', (public.registration_save(null, (v_ids ->> 'evA')::uuid, 'Child Two', 10, 'Parent Two',
              null, '+63 900 000 0000', true, '')).id);
  v_ids := v_ids || jsonb_build_object('regB1', (public.registration_save(null, (v_ids ->> 'evB')::uuid, 'Child Three', 11, 'Parent Three',
              'p3@example.invalid', null, true, '')).id);
  v_ids := v_ids || jsonb_build_object('cat', (public.lesson_category_save(null, 'Phase2 Category', '', 1, true)).id);
  execute 'reset role';

  perform set_config('request.jwt.claims', json_build_object('sub', v_ids ->> 'llA', 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  v_ids := v_ids || jsonb_build_object('lessonLL', (public.lesson_save(null, 'Phase2 Learner Lesson', 'sum', '{}', '',
              (v_ids ->> 'cat')::uuid, 'beginner', 'kids', null, 1)).id);
  v_ids := v_ids || jsonb_build_object('lessonDel', (public.lesson_save(null, 'Phase2 Throwaway Lesson', '', '{}', '', null, null, '', null, 2)).id);
  execute 'reset role';

  perform set_config('request.jwt.claims', json_build_object('sub', v_ids ->> 'cur', 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  v_ids := v_ids || jsonb_build_object('lessonCur', (public.lesson_save(null, 'Phase2 Evaluator Draft', '', array['objective'], 'content',
              null, null, '', null, 3)).id);
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);

  -- Expected: ok | error | <SQLSTATE> | denied (= ok or 42501, for "must see zero rows" asserts)
  -- Asserts: select 1/(case when <condition> then 1 else 0 end)  → 22012 when false.

  -- ------------------------------------------------------------------ chapters & isolation
  v_cases := v_cases || jsonb_build_array(
    jsonb_build_array('CH1 chapter head sees only their chapter', 'headA',
      'select 1/(case when (select count(*) from public.chapters where id in (''{chA}'', ''{chB}'')) = 1 and exists (select 1 from public.chapters where id = ''{chA}'') then 1 else 0 end)', 'ok'),
    jsonb_build_array('CH2 lead learner sees only chapters they belong to', 'llA',
      'select 1/(case when (select count(*) from public.chapters where id in (''{chA}'', ''{chB}'')) = 1 and exists (select 1 from public.chapters where id = ''{chA}'') then 1 else 0 end)', 'ok'),
    jsonb_build_array('CH3 operations (global) sees both chapters', 'ops',
      'select 1/(case when (select count(*) from public.chapters where id in (''{chA}'', ''{chB}'')) = 2 then 1 else 0 end)', 'ok'),
    jsonb_build_array('CH4 chapter head cannot create chapters', 'headA',
      'select public.chapter_save(null, ''Rogue Chapter'')', '42501'),
    jsonb_build_array('CH5 chapter head adds a member to their own chapter', 'headA',
      'select public.chapter_add_member(''{chA}'', ''{llX}'')', 'ok'),
    jsonb_build_array('CH6 chapter head cannot add members to another chapter', 'headA',
      'select public.chapter_add_member(''{chB}'', ''{llX}'')', '42501'),
    jsonb_build_array('CH7 duplicate membership is refused', 'headA',
      'select public.chapter_add_member(''{chA}'', ''{llX}'')', '23505'),
    jsonb_build_array('CH8 a chapter head cannot be added as a member', 'super',
      'select public.chapter_add_member(''{chA}'', ''{headB}'')', '22023'),
    jsonb_build_array('CH9 a pending account cannot be added as a member', 'super',
      'select public.chapter_add_member(''{chA}'', ''{pend}'')', '22023'),
    jsonb_build_array('CH10 only chapter_head accounts can lead a chapter', 'super',
      'select public.chapter_set_head(''{chA}'', ''{llA}'')', '22023'),
    jsonb_build_array('CH11 a head cannot lead two active chapters', 'super',
      'select public.chapter_set_head(''{chB}'', ''{headA}'')', '23505'),
    jsonb_build_array('CH12 duplicate chapter names are refused', 'super',
      'select public.chapter_save(null, ''phase2 chapter a'')', '23505'),
    jsonb_build_array('CH13 roster shows emails to the chapter''s head', 'headA',
      'select 1/(case when exists (select 1 from public.chapter_roster(''{chA}'') where email is not null) then 1 else 0 end)', 'ok'),
    jsonb_build_array('CH14 chapter head cannot read another chapter''s roster', 'headA',
      'select count(*) from public.chapter_roster(''{chB}'')', '42501'),
    jsonb_build_array('CH15 roster hides emails from roles without users.view/manage_members', 'ops',
      'select 1/(case when (select count(*) from public.chapter_roster(''{chA}'')) >= 2 and not exists (select 1 from public.chapter_roster(''{chA}'') where email is not null) then 1 else 0 end)', 'ok'),
    jsonb_build_array('CH16 chapter_stats counts members per chapter', 'super',
      'select 1/(case when (select members from public.chapter_stats() where chapter_id = ''{chA}'') = 3 then 1 else 0 end)', 'ok'),
    jsonb_build_array('CH17 archive a chapter', 'super',
      'select public.chapter_set_status(''{chB}'', ''archive'', ''test'')', 'ok'),
    jsonb_build_array('CH18 archived chapters cannot be edited', 'super',
      'select public.chapter_save(''{chB}'', ''Phase2 Chapter B'')', '22023'),
    jsonb_build_array('CH19 restore a chapter', 'super',
      'select public.chapter_set_status(''{chB}'', ''restore'', null)', 'ok'),
    jsonb_build_array('CH20 chapter changes are audited', 'system',
      'select 1/(case when exists (select 1 from public.audit_logs where action = ''chapter.archived'' and entity_id = ''{chB}'' and actor_id = ''{super}'') then 1 else 0 end)', 'ok')
  );

  -- ------------------------------------------------------------------ events
  v_cases := v_cases || jsonb_build_array(
    jsonb_build_array('EV1 chapter head sees only their chapter''s events (not B, not organisation-wide)', 'headA',
      'select 1/(case when exists (select 1 from public.events where id = ''{evA}'') and not exists (select 1 from public.events where id in (''{evB}'', ''{evOrg}'')) then 1 else 0 end)', 'ok'),
    jsonb_build_array('EV2 chapter head edits their own event', 'headA',
      'select public.event_save(''{evA}'', ''{chA}'', ''Phase2 Camp A'', ''updated'', ''camp'', ''beginner'', ''8-12'', ''Hall A'', now() + interval ''10 days'', now() + interval ''12 days'', now() + interval ''5 days'', 2)', 'ok'),
    jsonb_build_array('EV3 chapter head cannot create events in another chapter', 'headA',
      'select public.event_save(null, ''{chB}'', ''Rogue event'')', '42501'),
    jsonb_build_array('EV4 chapter head cannot create organisation-wide events', 'headA',
      'select public.event_save(null, null, ''Rogue org event'')', '42501'),
    jsonb_build_array('EV5 chapter head cannot move an event into another chapter', 'headA',
      'select public.event_save(''{evA}'', ''{chB}'', ''Phase2 Camp A'')', '42501'),
    jsonb_build_array('EV6 chapter head cannot publish (events.publish)', 'headA',
      'select public.event_set_status(''{evA}'', ''publish'', null)', '42501'),
    jsonb_build_array('EV7 incomplete events cannot be published', 'ops',
      'select public.event_set_status(''{evIncomplete}'', ''publish'', null)', '22023'),
    jsonb_build_array('EV8 operations publishes an event', 'ops',
      'select public.event_set_status(''{evA}'', ''publish'', null)', 'ok'),
    jsonb_build_array('EV9 finance can view events but not edit them', 'fin',
      'select public.event_save(''{evA}'', ''{chA}'', ''x x x'')', '42501'),
    jsonb_build_array('EV10 every event gets the four readiness lanes', 'super',
      'select 1/(case when (select count(*) from public.event_readiness_lanes where event_id = ''{evA}'') = 4 then 1 else 0 end)', 'ok'),
    jsonb_build_array('EV11 chapter head adds a readiness task to their event', 'headA',
      'select public.readiness_task_save(null, ''{evA}'', ''finance'', ''Budget approved'', ''in_progress'', '''', null)', 'ok'),
    jsonb_build_array('EV12 chapter head cannot add tasks to another chapter''s event', 'headA',
      'select public.readiness_task_save(null, ''{evB}'', ''finance'', ''Rogue task'')', '42501'),
    jsonb_build_array('EV13 lane owner must belong to the event''s chapter', 'headA',
      'select public.readiness_set_lane_owner(''{evA}'', ''operations'', ''{headB}'')', '22023'),
    jsonb_build_array('EV14 chapter member can own a lane', 'headA',
      'select public.readiness_set_lane_owner(''{evA}'', ''operations'', ''{llA}'')', 'ok'),
    jsonb_build_array('EV15 lane summary respects chapter isolation', 'headA',
      'select 1/(case when not exists (select 1 from public.event_lane_summary where event_id = ''{evB}'') and (select status from public.event_lane_summary where event_id = ''{evA}'' and lane = ''finance'') = ''in_progress'' then 1 else 0 end)', 'ok'),
    jsonb_build_array('EV16 event image path must be inside the event folder', 'headA',
      'select public.event_set_image(''{evA}'', ''{evB}/x.png'')', '22023')
  );

  -- ------------------------------------------------------------------ registrations (child data)
  v_cases := v_cases || jsonb_build_array(
    jsonb_build_array('RG1 finance cannot read individual registrations', 'fin',
      'select 1/(case when (select count(*) from public.event_registrations) = 0 then 1 else 0 end)', 'denied'),
    jsonb_build_array('RG2 curriculum evaluator cannot read registrations', 'cur',
      'select 1/(case when (select count(*) from public.event_registrations) = 0 then 1 else 0 end)', 'denied'),
    jsonb_build_array('RG3 lead learner cannot read registrations', 'llA',
      'select 1/(case when (select count(*) from public.event_registrations) = 0 then 1 else 0 end)', 'denied'),
    jsonb_build_array('RG4 chapter head reads only their chapter''s registrations', 'headA',
      'select 1/(case when (select count(*) from public.event_registrations where event_id = ''{evA}'') = 2 and not exists (select 1 from public.event_registrations where event_id = ''{evB}'') then 1 else 0 end)', 'ok'),
    jsonb_build_array('RG5 operations reads registrations of all chapters', 'ops',
      'select 1/(case when (select count(*) from public.event_registrations where event_id in (''{evA}'', ''{evB}'')) = 3 then 1 else 0 end)', 'ok'),
    jsonb_build_array('RG6 guardian consent is required', 'headA',
      'select public.registration_save(null, ''{evA}'', ''No Consent'', 9, ''Parent'', ''x@example.invalid'', null, false, '''')', '22023'),
    jsonb_build_array('RG7 a guardian contact is required', 'headA',
      'select public.registration_save(null, ''{evA}'', ''No Contact'', 9, ''Parent'', null, null, true, '''')', '22023'),
    jsonb_build_array('RG8 duplicate registrations are refused', 'headA',
      'select public.registration_save(null, ''{evA}'', ''child one'', 9, ''Parent One'', ''P1@example.invalid'', null, true, '''')', '23505'),
    jsonb_build_array('RG9 a full event waitlists new registrations', 'headA',
      'select 1/(case when (public.registration_save(null, ''{evA}'', ''Child Four'', 9, ''Parent Four'', ''p4@example.invalid'', null, true, '''')).status = ''waitlisted'' then 1 else 0 end)', 'ok'),
    jsonb_build_array('RG10 confirming beyond capacity is refused', 'headA',
      'select public.registration_set_status((select id from public.event_registrations where event_id = ''{evA}'' and status = ''waitlisted'' limit 1), ''confirmed'')', '22023'),
    jsonb_build_array('RG11 chapter head cannot register for another chapter''s event', 'headA',
      'select public.registration_save(null, ''{evB}'', ''Rogue Child'', 9, ''Parent'', ''r@example.invalid'', null, true, '''')', '42501'),
    jsonb_build_array('RG12 finance gets aggregate event statistics (no names)', 'fin',
      'select 1/(case when (public.event_stats(''{evA}'') ->> ''registrations'')::int = 3 and public.event_stats(''{evA}'')::text !~* ''child|parent|example\.invalid'' then 1 else 0 end)', 'ok'),
    jsonb_build_array('RG13 editing a participant''s details', 'headA',
      'select public.registration_save(''{regA1}'', null, ''Child One Renamed'', 9, ''Parent One'', ''p1@example.invalid'', null, true, ''note'')', 'ok'),
    jsonb_build_array('RG14 audit log never contains participant or guardian details', 'system',
      'select 1/(case when not exists (select 1 from public.audit_logs where entity_type = ''event_registration'' and (coalesce(new_values, ''{}'') ?| array[''participant_name'',''participant_age'',''guardian_name'',''guardian_email'',''guardian_phone'',''notes''] or coalesce(old_values, ''{}'') ?| array[''participant_name'',''participant_age'',''guardian_name'',''guardian_email'',''guardian_phone'',''notes''])) and exists (select 1 from public.audit_logs where entity_type = ''event_registration'' and entity_id = ''{regA1}'' and (metadata ->> ''private_fields_changed'')::int > 0) then 1 else 0 end)', 'ok'),
    jsonb_build_array('RG15 deleting participant data requires a reason', 'headA',
      'select public.registration_delete(''{regA2}'', '''')', '22023')
  );

  -- ------------------------------------------------------------------ attendance
  v_cases := v_cases || jsonb_build_array(
    jsonb_build_array('AT1 attendance only for confirmed participants', 'headA',
      'select public.attendance_record(''{evA}'', (now() + interval ''10 days'')::date, jsonb_build_array(jsonb_build_object(''registration_id'', (select id from public.event_registrations where event_id = ''{evA}'' and status = ''waitlisted'' limit 1), ''status'', ''present'')))', '22023'),
    jsonb_build_array('AT2 session date must fall within the event', 'headA',
      'select public.attendance_record(''{evA}'', (now() + interval ''30 days'')::date, jsonb_build_array(jsonb_build_object(''registration_id'', ''{regA1}'', ''status'', ''present'')))', '22023'),
    jsonb_build_array('AT3 chapter head records attendance', 'headA',
      'select public.attendance_record(''{evA}'', (now() + interval ''10 days'')::date, jsonb_build_array(jsonb_build_object(''registration_id'', ''{regA1}'', ''status'', ''present''), jsonb_build_object(''registration_id'', ''{regA2}'', ''status'', ''absent'')))', 'ok'),
    jsonb_build_array('AT4 finance cannot record attendance', 'fin',
      'select public.attendance_record(''{evA}'', (now() + interval ''10 days'')::date, ''[]''::jsonb)', '42501'),
    jsonb_build_array('AT5 lead learner cannot record attendance', 'llA',
      'select public.attendance_record(''{evA}'', (now() + interval ''10 days'')::date, ''[]''::jsonb)', '42501'),
    jsonb_build_array('AT6 chapter head cannot record attendance for another chapter', 'headA',
      'select public.attendance_record(''{evB}'', (now() + interval ''10 days'')::date, ''[]''::jsonb)', '42501'),
    jsonb_build_array('AT7 attendance is reflected in event statistics', 'fin',
      'select 1/(case when (public.event_stats(''{evA}'') -> ''attendance_by_date'' -> 0 ->> ''present'')::int = 1 then 1 else 0 end)', 'ok'),
    jsonb_build_array('AT8 finance cannot read attendance rows', 'fin',
      'select 1/(case when (select count(*) from public.event_attendance) = 0 then 1 else 0 end)', 'denied')
  );

  -- ------------------------------------------------------------------ lessons
  v_cases := v_cases || jsonb_build_array(
    jsonb_build_array('LS1 authors cannot see other authors'' drafts', 'llA',
      'select 1/(case when not exists (select 1 from public.lessons where id = ''{lessonCur}'') then 1 else 0 end)', 'ok'),
    jsonb_build_array('LS2 evaluators see every draft', 'cur',
      'select 1/(case when exists (select 1 from public.lessons where id = ''{lessonLL}'') then 1 else 0 end)', 'ok'),
    jsonb_build_array('LS3 chapter head (lessons.view) does not see drafts', 'headA',
      'select 1/(case when not exists (select 1 from public.lessons where id = ''{lessonLL}'') then 1 else 0 end)', 'ok'),
    jsonb_build_array('LS4 submission needs content and objectives', 'llA',
      'select public.lesson_transition(''{lessonLL}'', ''submit'', null)', '22023'),
    jsonb_build_array('LS5 author edits own draft (revision increases)', 'llA',
      'select 1/(case when (public.lesson_save(''{lessonLL}'', ''Phase2 Learner Lesson'', ''sum'', array[''Learn loops'', '' ''], ''Body'', ''{cat}'', ''beginner'', ''kids'', null, 1)).revision = 2 then 1 else 0 end)', 'ok'),
    jsonb_build_array('LS6 blank objectives are dropped', 'llA',
      'select 1/(case when (select objectives from public.lessons where id = ''{lessonLL}'') = array[''Learn loops''] then 1 else 0 end)', 'ok'),
    jsonb_build_array('LS7 author submits for review', 'llA',
      'select public.lesson_transition(''{lessonLL}'', ''submit'', null)', 'ok'),
    jsonb_build_array('LS8 author cannot edit a lesson in review', 'llA',
      'select public.lesson_save(''{lessonLL}'', ''Changed title'')', '42501'),
    jsonb_build_array('LS9 author cannot publish', 'llA',
      'select public.lesson_transition(''{lessonLL}'', ''publish'', null)', '42501'),
    jsonb_build_array('LS10 chapter head cannot publish', 'headA',
      'select public.lesson_transition(''{lessonLL}'', ''publish'', null)', 'P0002'),
    jsonb_build_array('LS11 evaluators are notified of submissions', 'cur',
      'select 1/(case when exists (select 1 from public.notifications where kind = ''lesson_submitted'' and link = ''/lessons/{lessonLL}'') then 1 else 0 end)', 'ok'),
    jsonb_build_array('LS12 requesting changes requires notes', 'cur',
      'select public.lesson_transition(''{lessonLL}'', ''request_changes'', '''')', '22023'),
    jsonb_build_array('LS13 evaluator requests changes', 'cur',
      'select public.lesson_transition(''{lessonLL}'', ''request_changes'', ''Add an example'')', 'ok'),
    jsonb_build_array('LS14 author is notified of the decision', 'llA',
      'select 1/(case when exists (select 1 from public.notifications where kind = ''lesson_decision'') then 1 else 0 end)', 'ok'),
    jsonb_build_array('LS15 author resubmits', 'llA',
      'select public.lesson_transition(''{lessonLL}'', ''submit'', null)', 'ok'),
    jsonb_build_array('LS16 evaluator approves and publishes', 'cur',
      'select 1/(case when (public.lesson_transition(''{lessonLL}'', ''publish'', ''Looks good'')).status = ''published'' then 1 else 0 end)', 'ok'),
    jsonb_build_array('LS17 published lessons are visible to chapter heads', 'headA',
      'select 1/(case when exists (select 1 from public.lessons where id = ''{lessonLL}'') then 1 else 0 end)', 'ok'),
    jsonb_build_array('LS18 published lessons cannot be edited', 'cur',
      'select public.lesson_save(''{lessonLL}'', ''Edited after publish'')', '42501'),
    jsonb_build_array('LS19 lead learner cannot archive', 'llA',
      'select public.lesson_transition(''{lessonLL}'', ''archive'', null)', '42501'),
    jsonb_build_array('LS20 revision history is kept', 'llA',
      'select 1/(case when (select count(*) from public.lesson_revisions where lesson_id = ''{lessonLL}'') = 2 then 1 else 0 end)', 'ok'),
    jsonb_build_array('LS21 finance cannot create lessons', 'fin',
      'select public.lesson_save(null, ''Finance lesson'')', '42501'),
    jsonb_build_array('LS22 published-once lessons cannot be deleted', 'cur',
      'select public.lesson_delete(''{lessonLL}'')', '42501'),
    jsonb_build_array('LS23 author deletes a fresh draft', 'llA',
      'select public.lesson_delete(''{lessonDel}'')', 'ok'),
    jsonb_build_array('LS24 lesson body text never reaches the audit log', 'system',
      'select 1/(case when not exists (select 1 from public.audit_logs where entity_type = ''lesson'' and (coalesce(new_values, ''{}'') ? ''content'' or coalesce(new_values, ''{}'') ? ''summary'')) then 1 else 0 end)', 'ok')
  );

  -- ------------------------------------------------------------------ storage
  v_cases := v_cases || jsonb_build_array(
    jsonb_build_array('ST1 author uploads to their own draft lesson', 'cur',
      'insert into storage.objects (bucket_id, name) values (''lesson-materials'', ''{lessonCur}/worksheet.pdf'')', 'ok'),
    jsonb_build_array('ST2 a lead learner cannot upload to someone else''s lesson', 'llA',
      'insert into storage.objects (bucket_id, name) values (''lesson-materials'', ''{lessonCur}/rogue.pdf'')', '42501'),
    jsonb_build_array('ST3 nobody can upload to a published lesson', 'cur',
      'insert into storage.objects (bucket_id, name) values (''lesson-materials'', ''{lessonLL}/late.pdf'')', '42501'),
    jsonb_build_array('ST4 register the uploaded material', 'cur',
      'select public.lesson_add_material(''{lessonCur}'', ''{lessonCur}/worksheet.pdf'', ''worksheet.pdf'', ''application/pdf'', 1000)', 'ok'),
    jsonb_build_array('ST5 visitors cannot read materials of unpublished lessons', 'anon',
      'select 1/(case when (select count(*) from storage.objects where bucket_id = ''lesson-materials'' and name like ''{lessonCur}/%'') = 0 then 1 else 0 end)', 'denied'),
    jsonb_build_array('ST6 visitors cannot see unpublished materials in the public API', 'anon',
      'select 1/(case when not exists (select 1 from public.public_lesson_materials where lesson_id = ''{lessonCur}'') then 1 else 0 end)', 'ok'),
    jsonb_build_array('ST7 submit + publish the lesson with material', 'cur',
      'select public.lesson_transition(''{lessonCur}'', ''submit'', null), public.lesson_transition(''{lessonCur}'', ''publish'', null)', 'ok'),
    jsonb_build_array('ST8 visitors can read materials of published lessons', 'anon',
      'select 1/(case when (select count(*) from storage.objects where bucket_id = ''lesson-materials'' and name = ''{lessonCur}/worksheet.pdf'') = 1 and exists (select 1 from public.public_lesson_materials where lesson_id = ''{lessonCur}'') then 1 else 0 end)', 'ok'),
    jsonb_build_array('ST9 visitors cannot upload', 'anon',
      'insert into storage.objects (bucket_id, name) values (''lesson-materials'', ''{lessonCur}/anon.pdf'')', '42501'),
    jsonb_build_array('ST10 chapter head uploads an image for their event', 'headA',
      'insert into storage.objects (bucket_id, name) values (''event-images'', ''{evA}/cover.png'')', 'ok'),
    jsonb_build_array('ST11 chapter head cannot upload images for another chapter''s event', 'headA',
      'insert into storage.objects (bucket_id, name) values (''event-images'', ''{evB}/cover.png'')', '42501'),
    jsonb_build_array('ST12 set the event image', 'headA',
      'select public.event_set_image(''{evA}'', ''{evA}/cover.png'')', 'ok'),
    jsonb_build_array('ST13 super admin uploads an image for a draft event', 'super',
      'insert into storage.objects (bucket_id, name) values (''event-images'', ''{evB}/draft.png'')', 'ok'),
    jsonb_build_array('ST14 visitors see published event images only', 'anon',
      'select 1/(case when (select count(*) from storage.objects where bucket_id = ''event-images'' and name = ''{evA}/cover.png'') = 1 and (select count(*) from storage.objects where bucket_id = ''event-images'' and name = ''{evB}/draft.png'') = 0 then 1 else 0 end)', 'ok'),
    jsonb_build_array('ST15 finance cannot upload event images', 'fin',
      'insert into storage.objects (bucket_id, name) values (''event-images'', ''{evA}/fin.png'')', '42501')
  );

  -- ------------------------------------------------------------------ notifications
  v_cases := v_cases || jsonb_build_array(
    jsonb_build_array('NT1 operations is notified of registrations', 'ops',
      'select 1/(case when exists (select 1 from public.notifications where kind = ''event_registration'') then 1 else 0 end)', 'ok'),
    jsonb_build_array('NT2 finance is not notified of registrations (no registrations.view)', 'fin',
      'select 1/(case when not exists (select 1 from public.notifications where kind = ''event_registration'') then 1 else 0 end)', 'ok'),
    jsonb_build_array('NT3 users only see their own notifications', 'llA',
      'select 1/(case when not exists (select 1 from public.notifications where user_id <> ''{llA}'') then 1 else 0 end)', 'ok'),
    jsonb_build_array('NT4 turn off registration notifications', 'ops',
      'select public.notification_set_preference(''event_registration'', false)', 'ok'),
    jsonb_build_array('NT5 new registration (setup for NT6)', 'super',
      'select public.registration_save(null, ''{evB}'', ''Child Five'', 9, ''Parent Five'', ''p5@example.invalid'', null, true, '''')', 'ok'),
    jsonb_build_array('NT6 preference is respected (still 4: 3 setup registrations + RG9)', 'ops',
      'select 1/(case when (select count(*) from public.notifications where kind = ''event_registration'') = 4 then 1 else 0 end)', 'ok'),
    jsonb_build_array('NT7 mark all as read', 'ops',
      'select 1/(case when public.notifications_mark_read(null) >= 1 then 1 else 0 end)', 'ok'),
    jsonb_build_array('NT8 no unread notifications remain', 'ops',
      'select 1/(case when not exists (select 1 from public.notifications where read_at is null) then 1 else 0 end)', 'ok')
  );

  -- ------------------------------------------------------------------ announcements
  v_cases := v_cases || jsonb_build_array(
    jsonb_build_array('AN1 chapter head cannot post organisation-wide announcements', 'headA',
      'select public.announcement_save(null, null, ''Rogue news'')', '42501'),
    jsonb_build_array('AN2 operations publishes an announcement', 'ops',
      'select public.announcement_set_status((public.announcement_save(null, null, ''Phase2 News'', ''Hello'')).id, ''publish'')', 'ok'),
    jsonb_build_array('AN3 published announcements appear in the public API', 'anon',
      'select 1/(case when exists (select 1 from public.public_announcements where title = ''Phase2 News'') then 1 else 0 end)', 'ok')
  );

  -- ------------------------------------------------------------------ reports & overview
  v_cases := v_cases || jsonb_build_array(
    jsonb_build_array('RP1 finance gets the aggregate report', 'fin',
      'select 1/(case when (public.report_overview(null, null) -> ''registrations'' ->> ''total'')::int >= 4 then 1 else 0 end)', 'ok'),
    jsonb_build_array('RP2 per-event report for finance has no personal data', 'fin',
      'select 1/(case when (select count(*) from public.report_events(null, null) where event_id = ''{evA}'' and registrations = 3) = 1 then 1 else 0 end)', 'ok'),
    jsonb_build_array('RP3 chapter head''s report covers only their chapter', 'headA',
      'select 1/(case when public.report_overview(null, null) ->> ''scope'' = ''chapter'' and not exists (select 1 from public.report_events(null, null) where event_id in (''{evB}'', ''{evOrg}'')) and (select count(*) from public.report_chapters(null, null)) = 1 then 1 else 0 end)', 'ok'),
    jsonb_build_array('RP4 lead learners have no reports', 'llA',
      'select public.report_overview(null, null)', '42501'),
    jsonb_build_array('RP5 finance may record an export', 'fin',
      'select public.report_record_export(''events'', ''{"from": null}''::jsonb)', 'ok'),
    jsonb_build_array('RP6 curriculum evaluator may not export', 'cur',
      'select public.report_record_export(''events'', ''{}''::jsonb)', '42501'),
    jsonb_build_array('RP7 exports are audited', 'system',
      'select 1/(case when exists (select 1 from public.audit_logs where action = ''report.exported'' and actor_id = ''{fin}'') then 1 else 0 end)', 'ok'),
    jsonb_build_array('RP8 overview for a lead learner hides approvals and activity', 'llA',
      'select 1/(case when public.dashboard_overview() -> ''pending_approvals'' = ''null''::jsonb and public.dashboard_overview() -> ''recent_activity'' = ''null''::jsonb then 1 else 0 end)', 'ok'),
    jsonb_build_array('RP9 overview for a super admin includes approvals and activity', 'super',
      'select 1/(case when jsonb_typeof(public.dashboard_overview() -> ''recent_activity'') = ''array'' and (public.dashboard_overview() ->> ''pending_approvals'')::int >= 1 then 1 else 0 end)', 'ok'),
    jsonb_build_array('RP10 pending accounts get no overview', 'pend',
      'select public.dashboard_overview()', '42501'),
    jsonb_build_array('RP11 date range filters events', 'ops',
      'select 1/(case when not exists (select 1 from public.report_events((now() + interval ''15 days'')::date, null) where event_id = ''{evA}'') then 1 else 0 end)', 'ok')
  );

  -- ------------------------------------------------------------------ public API
  v_cases := v_cases || jsonb_build_array(
    jsonb_build_array('PB1 public events list only published events', 'anon',
      'select 1/(case when exists (select 1 from public.public_events where id = ''{evA}'') and not exists (select 1 from public.public_events where id in (''{evB}'', ''{evIncomplete}'')) then 1 else 0 end)', 'ok'),
    jsonb_build_array('PB2 public events show remaining places', 'anon',
      'select 1/(case when (select spots_left from public.public_events where id = ''{evA}'') = 0 then 1 else 0 end)', 'ok'),
    jsonb_build_array('PB3 visitors cannot read the base events table', 'anon',
      'select count(*) from public.events', '42501'),
    jsonb_build_array('PB4 visitors cannot read registrations', 'anon',
      'select count(*) from public.event_registrations', '42501'),
    jsonb_build_array('PB5 visitors cannot read lessons directly', 'anon',
      'select count(*) from public.lessons', '42501'),
    jsonb_build_array('PB6 public lessons list only published lessons', 'anon',
      'select 1/(case when exists (select 1 from public.public_lessons where id = ''{lessonLL}'') and not exists (select 1 from public.public_lessons where id = ''{lessonDel}'') then 1 else 0 end)', 'ok'),
    jsonb_build_array('PB7 public views expose no private columns', 'system',
      'select 1/(case when not exists (select 1 from information_schema.columns where table_schema = ''public'' and table_name like ''public\_%'' and column_name ~ ''(participant|guardian|notes|created_by|updated_by|author_id|review_notes|head_id|contact_phone|email_confirmed|status_reason)'') then 1 else 0 end)', 'ok'),
    jsonb_build_array('PB8 public chapters exclude archived chapters', 'anon',
      'select 1/(case when (select count(*) from public.public_chapters where id in (''{chA}'', ''{chB}'')) = 2 then 1 else 0 end)', 'ok')
  );

  -- ------------------------------------------------------------------ settings
  v_cases := v_cases || jsonb_build_array(
    jsonb_build_array('SE1 invalid time zone is refused', 'super',
      'select public.admin_update_setting(''timezone'', ''"Mars/Olympus"''::jsonb)', '22023'),
    jsonb_build_array('SE2 valid time zone is saved', 'super',
      'select 1/(case when (public.admin_update_setting(''timezone'', ''"Asia/Manila"''::jsonb)).value #>> ''{}'' = ''Asia/Manila'' then 1 else 0 end)', 'ok'),
    jsonb_build_array('SE3 capacity default must be 1–10000', 'super',
      'select public.admin_update_setting(''default_event_capacity'', ''0''::jsonb)', '22023'),
    jsonb_build_array('SE4 website must be a URL', 'super',
      'select public.admin_update_setting(''organization_website'', ''"devcon kids"''::jsonb)', '22023'),
    jsonb_build_array('SE5 visitors read public settings only', 'anon',
      'select 1/(case when exists (select 1 from public.system_settings where key = ''organization_website'') and not exists (select 1 from public.system_settings where key = ''timezone'') then 1 else 0 end)', 'ok'),
    jsonb_build_array('SE6 migration registry is readable with settings.view', 'super',
      'select 1/(case when (select count(*) from public.app_migrations) >= 5 then 1 else 0 end)', 'ok'),
    jsonb_build_array('SE7 migration registry is hidden from other roles', 'fin',
      'select 1/(case when (select count(*) from public.app_migrations) = 0 then 1 else 0 end)', 'denied')
  );

  -- ------------------------------------------------------------------ role change cleanup
  v_cases := v_cases || jsonb_build_array(
    jsonb_build_array('RC1 demote chapter head B', 'super',
      'select public.admin_set_role(''{headB}'', ''lead_learner'', ''test'')', 'ok'),
    jsonb_build_array('RC2 demoted head no longer leads the chapter', 'system',
      'select 1/(case when (select head_id from public.chapters where id = ''{chB}'') is null then 1 else 0 end)', 'ok'),
    jsonb_build_array('RC3 demoted head loses access to the chapter', 'headB',
      'select 1/(case when not exists (select 1 from public.chapters where id = ''{chB}'') then 1 else 0 end)', 'ok'),
    jsonb_build_array('RC4 promoting a member to chapter head removes their memberships', 'super',
      'select public.admin_set_role(''{llX}'', ''chapter_head'', ''test'')', 'ok'),
    jsonb_build_array('RC5 promoted member is no longer a plain member', 'system',
      'select 1/(case when not exists (select 1 from public.chapter_members where user_id = ''{llX}'') then 1 else 0 end)', 'ok')
  );

  -- ------------------------------------------------------------------ run
  for c in select x ->> 0 as name, x ->> 1 as who, x ->> 2 as sql, x ->> 3 as expect
             from jsonb_array_elements(v_cases) with ordinality t(x, ord) order by ord loop
    execute 'reset role';
    perform set_config('request.jwt.claims', '', true);
    begin
      if c.who = 'anon' then
        perform set_config('request.jwt.claims', '{"role":"anon"}', true);
        execute 'set local role anon';
      elsif c.who <> 'system' then
        perform set_config('request.jwt.claims', json_build_object('sub', v_ids ->> c.who, 'role', 'authenticated')::text, true);
        execute 'set local role authenticated';
      end if;
    exception when others then
      v_fail := v_fail + 1;
      r := r || format(E'FAIL %s  [could not act as %s: %s]\n', c.name, c.who, sqlerrm);
      continue;
    end;

    v_sql := c.sql;
    for k in select key from jsonb_each_text(v_ids) loop
      v_sql := replace(v_sql, '{' || k || '}', v_ids ->> k);
    end loop;
    begin
      execute v_sql;
      v_out := 'ok'; v_msg := '';
    exception when others then
      v_out := sqlstate; v_msg := sqlerrm;
    end;

    v_ok := case c.expect
              when 'ok'     then v_out = 'ok'
              when 'error'  then v_out <> 'ok'
              when 'denied' then v_out in ('ok', '42501')
              else v_out = c.expect
            end;
    if v_ok then v_pass := v_pass + 1; else v_fail := v_fail + 1; end if;
    r := r || format(E'%s %s  [expected %s, got %s%s]\n',
           case when v_ok then 'PASS' else 'FAIL' end, c.name, c.expect, v_out,
           case when v_msg <> '' then ': ' || case when v_out = '22012' then 'assertion was false' else left(v_msg, 160) end else '' end);
  end loop;
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);

  -- ------------------------------------------------------------------ exposure scan
  -- What an anonymous visitor and a DISABLED account (valid token) can read from
  -- every table and view in public. Phase 2 objects must stay within allowance.
  update public.admin_profiles set status = 'disabled', status_detail = 'deactivated', status_reason = 'phase 2 scan'
   where id = (v_ids ->> 'llA')::uuid;

  for v_tab, v_kind in select pc.relname::text, pc.relkind::text from pg_class pc
                where pc.relnamespace = 'public'::regnamespace and pc.relkind in ('r', 'p', 'v') order by 1 loop
    foreach v_who in array array['anon', 'disabled'] loop
      execute 'reset role';
      if v_who = 'anon' then
        perform set_config('request.jwt.claims', '{"role":"anon"}', true);
        execute 'set local role anon';
      else
        perform set_config('request.jwt.claims', json_build_object('sub', v_ids ->> 'llA', 'role', 'authenticated')::text, true);
        execute 'set local role authenticated';
      end if;
      begin
        execute format('select count(*) from public.%I', v_tab) into n;
      exception when others then
        n := -1;
      end;
      execute 'reset role';
      perform set_config('request.jwt.claims', '', true);

      v_allow := case
        when v_tab like 'public\_%' then n -- public API views: readable by design
        when v_tab = 'admin_profiles' and v_who = 'disabled' then 1
        when v_tab = 'notifications' and v_who = 'disabled' then (select count(*) from public.notifications where user_id = (v_ids ->> 'llA')::uuid)
        when v_tab = 'notification_preferences' and v_who = 'disabled' then (select count(*) from public.notification_preferences where user_id = (v_ids ->> 'llA')::uuid)
        when v_tab = 'system_settings' then (select count(*) from public.system_settings where is_public)
        else 0
      end;
      if n <= v_allow then
        v_pass := v_pass + 1;
        r := r || format(E'PASS X %s reads %s from public.%s (allowed %s)\n', v_who,
                         case when n = -1 then 'nothing' else n::text end, v_tab, v_allow);
      elsif v_tab in ('subjects') then
        v_warn := v_warn + 1;
        r := r || format(E'WARN X %s reads %s row(s) from public.%s (pre-existing table: review its policies)\n', v_who, n, v_tab);
      else
        v_fail := v_fail + 1;
        r := r || format(E'FAIL X %s reads %s row(s) from public.%s (allowed %s)\n', v_who, n, v_tab, v_allow);
      end if;
    end loop;
  end loop;

  raise exception using message = format(E'PHASE 2 TEST REPORT — %s passed, %s failed, %s warnings. All changes rolled back.\n%s',
                                         v_pass, v_fail, v_warn, r);
end;
$$;
