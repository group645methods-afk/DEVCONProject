-- =============================================================================
-- READ-ONLY schema audit. Changes nothing.
-- Run in Supabase → SQL Editor and copy the single "audit" cell back.
-- Contains no personal data: profile rows are reported only as role/status counts.
-- =============================================================================

select jsonb_pretty(jsonb_build_object(
  'public_tables',
    (select jsonb_agg(table_name::text order by table_name)
       from information_schema.tables
      where table_schema = 'public' and table_type = 'BASE TABLE'),

  'admin_profiles_columns',
    (select jsonb_agg(jsonb_build_object(
              'column', column_name, 'type', data_type, 'udt', udt_name,
              'nullable', is_nullable, 'default', column_default)
            order by ordinal_position)
       from information_schema.columns
      where table_schema = 'public' and table_name = 'admin_profiles'),

  'admin_profiles_constraints',
    (select jsonb_agg(jsonb_build_object('name', conname, 'definition', pg_get_constraintdef(oid)))
       from pg_constraint
      where conrelid = 'public.admin_profiles'::regclass),

  'public_enum_types',
    (select jsonb_object_agg(t.typname,
              (select jsonb_agg(e.enumlabel order by e.enumsortorder) from pg_enum e where e.enumtypid = t.oid))
       from pg_type t
      where t.typnamespace = 'public'::regnamespace and t.typtype = 'e'),

  'admin_profiles_rls_enabled',
    (select relrowsecurity from pg_class where oid = 'public.admin_profiles'::regclass),

  'policies',
    (select jsonb_agg(jsonb_build_object(
              'schema', schemaname, 'table', tablename, 'name', policyname,
              'command', cmd, 'roles', roles, 'using', qual, 'with_check', with_check))
       from pg_policies
      where schemaname in ('public', 'storage')),

  'triggers',
    (select jsonb_agg(jsonb_build_object(
              'table', c.relnamespace::regnamespace::text || '.' || c.relname,
              'trigger', t.tgname,
              'function', p.pronamespace::regnamespace::text || '.' || p.proname,
              'enabled', t.tgenabled::text))
       from pg_trigger t
       join pg_class c on c.oid = t.tgrelid
       join pg_proc p on p.oid = t.tgfoid
      where not t.tgisinternal
        and (c.relnamespace = 'public'::regnamespace
             or (c.relnamespace = 'auth'::regnamespace and c.relname = 'users'))),

  'signup_trigger_function_source',
    (select jsonb_agg(pg_get_functiondef(p.oid))
       from pg_trigger t
       join pg_class c on c.oid = t.tgrelid
       join pg_proc p on p.oid = t.tgfoid
      where not t.tgisinternal
        and c.relnamespace = 'auth'::regnamespace and c.relname = 'users'),

  'public_functions',
    (select jsonb_agg(jsonb_build_object(
              'name', p.proname, 'args', pg_get_function_identity_arguments(p.oid),
              'security_definer', p.prosecdef, 'config', p.proconfig))
       from pg_proc p
      where p.pronamespace = 'public'::regnamespace),

  'storage_buckets',
    (select jsonb_agg(jsonb_build_object('id', id, 'public', public, 'file_size_limit', file_size_limit))
       from storage.buckets),

  'profile_counts_by_role_and_status',
    (select jsonb_object_agg(k, n)
       from (select role::text || ' / ' || status::text as k, count(*) as n
               from public.admin_profiles group by 1) s)
)) as audit;
