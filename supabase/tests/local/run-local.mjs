#!/usr/bin/env node
/**
 * Offline validation of Phase 1. Runs everything inside an in-process PostgreSQL
 * (PGlite). It NEVER connects to the live Supabase project and reads no credentials.
 *
 *   cd supabase/tests/local && npm install && npm test
 *
 * Steps:
 *   1. Supabase stand-in + reconstructed existing schema (supabase-stub.sql)
 *   2. The real admin_profiles_security.sql (guard trigger, is_active_super_admin, policies)
 *   3. Read-only audit + precheck queries (must run cleanly)
 *   4. Phase 1 migration, then static checks (SECURITY DEFINER, search_path, grants)
 *   5. Migration re-run (idempotency; admin-edited settings preserved)
 *   6. phase1_checks.sql (must report 0 failures)
 *   7. Edge Function handler scenarios against the real SQL functions
 *   8. Rollback (twice): Phase 1 objects gone, pre-existing objects and data intact
 *   9. Re-apply migration after rollback and re-run phase1_checks.sql
 */
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PGlite } from '@electric-sql/pglite';

const here = fileURLToPath(new URL('.', import.meta.url));
const root = join(here, '..', '..', '..');
const read = (rel) => readFileSync(join(root, rel), 'utf8');

const FILES = {
  stub: 'supabase/tests/local/supabase-stub.sql',
  security: 'supabase/admin_profiles_security.sql',
  inspect: 'supabase/audit/00_inspect_current_schema.sql',
  precheck: 'supabase/audit/01_phase1_precheck.sql',
  migration: 'supabase/migrations/20261129000001_phase1_access_audit.sql',
  checks: 'supabase/tests/phase1_checks.sql',
  rollback: 'supabase/rollback/20261129000001_phase1_rollback.sql',
  handler: 'supabase/functions/admin-users/handler.ts',
};

let passed = 0;
let failed = 0;
const ok = (name, detail = '') => { passed++; console.log(`  PASS  ${name}${detail ? ` — ${detail}` : ''}`); };
const bad = (name, detail = '') => { failed++; console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`); };
const check = (cond, name, detail) => (cond ? ok(name, detail) : bad(name, detail));
const section = (title) => console.log(`\n${title}`);

const db = new PGlite();

/** Run as the database owner with no JWT (like the SQL Editor). */
async function sys(sql, params = []) {
  await db.exec(`reset role; select set_config('request.jwt.claims', '', false);`);
  return db.query(sql, params);
}
async function sysExec(sql) {
  await db.exec(`reset role; select set_config('request.jwt.claims', '', false);`);
  return db.exec(sql);
}

/** Objects that existed before Phase 1, to prove rollback leaves them intact. */
async function snapshotExisting() {
  const q = async (sql) => (await sys(sql)).rows;
  return JSON.stringify({
    functions: await q(`select p.proname, pg_get_functiondef(p.oid) as def from pg_proc p
                         where p.pronamespace = 'public'::regnamespace
                           and p.proname in ('handle_new_admin', 'guard_admin_profile_update', 'is_active_super_admin')
                         order by 1`),
    triggers: await q(`select tgrelid::regclass::text as tbl, tgname, tgenabled::text from pg_trigger
                        where not tgisinternal and tgrelid in ('public.admin_profiles'::regclass, 'auth.users'::regclass)
                        order by 1, 2`),
    policies: await q(`select tablename, policyname, cmd, qual, with_check from pg_policies
                        where schemaname = 'public' order by 1, 2`),
    columns: await q(`select column_name, data_type, is_nullable, column_default from information_schema.columns
                       where table_schema = 'public' and table_name = 'admin_profiles' order by ordinal_position`),
    tables: await q(`select relname from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' order by 1`),
    data: await q(`select id, full_name, email, role, status, created_at from public.admin_profiles order by id`),
  });
}

async function createUser(name, { confirmed = true } = {}) {
  const id = crypto.randomUUID();
  await sys(
    `insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                             raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
     values ('00000000-0000-0000-0000-000000000000', $1, 'authenticated', 'authenticated', $2, '',
             ${confirmed ? 'now()' : 'null'}, '{"provider":"email"}', jsonb_build_object('full_name', $3::text), now(), now())`,
    [id, `${name.toLowerCase().replace(/\W+/g, '-')}-${id.slice(0, 8)}@example.invalid`, name],
  );
  return id;
}

async function runChecks(label) {
  try {
    await sysExec(read(FILES.checks));
    bad(`${label}: phase1_checks.sql`, 'expected the script to end with its report exception');
    return;
  } catch (e) {
    const msg = String(e.message ?? e);
    const m = msg.match(/PHASE 1 TEST REPORT — (\d+) passed, (\d+) failed, (\d+) warnings \(mode: (\w+)\)/);
    if (!m) {
      bad(`${label}: phase1_checks.sql`, `aborted before reporting: ${msg.split('\n')[0]}`);
      return;
    }
    const [, p, f, w, mode] = m;
    const lines = msg.split('\n').slice(1).filter(Boolean);
    for (const line of lines.filter((l) => /^(FAIL|WARN|SKIP|INFO)/.test(l))) console.log(`        ${line}`);
    check(Number(f) === 0, `${label}: phase1_checks.sql`, `${p} passed, ${f} failed, ${w} warnings (mode: ${mode})`);
    return { passed: Number(p), failed: Number(f), warnings: Number(w), lines };
  }
}

// =============================================================================
section('1-2. Supabase stand-in, existing schema and admin_profiles_security.sql');
await db.exec(read(FILES.stub));
const superId = await createUser('Local Super Admin');
await sys(`update public.admin_profiles set role = 'super_admin', status = 'active' where id = $1`, [superId]);
// Mirrors the live database: one account with a role assigned while still pending.
const preassignedId = await createUser('Live-like Pending Lead Learner');
await sys(`update public.admin_profiles set role = 'lead_learner' where id = $1`, [preassignedId]);
await sysExec(read(FILES.security));
ok('stand-in and existing security objects loaded');

const subjectsAcl = async () => (await sys(`select coalesce(relacl::text, '') as acl, relrowsecurity as rls from pg_class where oid = 'public.subjects'::regclass`)).rows[0];
const subjectsBefore = await subjectsAcl();

// Blocker regression: the migration must still abort on the one unsafe combination
// (an ACTIVE account with no real role), and leave nothing behind when it does.
{
  const probe = new PGlite();
  await probe.exec(read(FILES.stub));
  const id = crypto.randomUUID();
  await probe.query(`insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values ($1, 'a@example.invalid', now(), '{}')`, [id]);
  await probe.query(`update public.admin_profiles set status = 'active' where id = $1`, [id]); // active + role 'pending'
  await probe.exec(read(FILES.security));
  let msg = '';
  try { await probe.exec(read(FILES.migration)); } catch (e) { msg = String(e.message); }
  await probe.exec('rollback'); // the SQL Editor rolls back on error; PGlite leaves the failed transaction open
  const leftover = (await probe.query(`select to_regclass('public.roles') is not null as t`)).rows[0].t;
  check(/active account\(s\) have the pending role/.test(msg) && !leftover,
    'migration aborts cleanly on an ACTIVE account with the pending role (nothing applied)', msg.split('\n')[0].slice(0, 90));
  await probe.close();
}

section('3. Read-only audit queries (before migration)');
for (const key of ['inspect', 'precheck']) {
  try {
    const res = await sys(read(FILES[key]).replace(/;\s*$/, ''));
    const value = JSON.parse(Object.values(res.rows[0])[0]);
    ok(`${FILES[key]} runs`, `${Object.keys(value).length} keys`);
    if (key === 'precheck') {
      check(value.constraint_precheck['pending_status_with_a_role (allowed; grants nothing until approved)'] === 1
        && value.constraint_precheck['active_status_with_pending_role (migration aborts if > 0)'] === 0,
        'precheck: reports the pending account with a pre-assigned role (allowed) and no blocking rows');
      check(value.subjects_rls_enabled === true, 'precheck reports subjects RLS state', `rls_enabled=${value.subjects_rls_enabled}`);
      check(Array.isArray(value.policies_without_status_check)
        && value.policies_without_status_check.some((p) => p.name === 'admin_profiles_select_own'),
        'precheck flags policies without a status check', value.policies_without_status_check.map((p) => p.name).join(', '));
    }
  } catch (e) {
    bad(`${FILES[key]} runs`, e.message);
  }
}
const before = await snapshotExisting();

// =============================================================================
section('4. Phase 1 migration');
try {
  await sysExec(read(FILES.migration));
  ok('migration applied');
} catch (e) {
  bad('migration applied', e.message);
  process.exit(1);
}

// SECURITY DEFINER functions must pin search_path to ''.
const definers = (await sys(`
  select p.proname, p.proconfig from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.prosecdef`)).rows;
const unpinned = definers.filter((f) => !(f.proconfig ?? []).includes('search_path=""'));
check(unpinned.length === 0, 'every SECURITY DEFINER function has search_path = ""',
  unpinned.length ? unpinned.map((f) => f.proname).join(', ') : `${definers.length} functions`);

// Expected EXECUTE privileges per API role.
const EXPECT = {
  'has_permission(text)':                                   { anon: false, authenticated: true,  service_role: true  },
  'is_active_admin()':                                      { anon: false, authenticated: true,  service_role: true  },
  'my_access()':                                            { anon: false, authenticated: true,  service_role: true  },
  'admin_approve_account(uuid,text,text)':                  { anon: false, authenticated: true,  service_role: true  },
  'admin_reject_account(uuid,text)':                        { anon: false, authenticated: true,  service_role: true  },
  'admin_set_role(uuid,text,text)':                         { anon: false, authenticated: true,  service_role: true  },
  'admin_set_account_status(uuid,text,text)':               { anon: false, authenticated: true,  service_role: true  },
  'admin_update_profile(uuid,text)':                        { anon: false, authenticated: true,  service_role: true  },
  'update_own_profile(text)':                               { anon: false, authenticated: true,  service_role: true  },
  'admin_update_setting(text,jsonb)':                       { anon: false, authenticated: true,  service_role: true  },
  'admin_list_suspension_mismatches()':                     { anon: false, authenticated: true,  service_role: true  },
  'has_permission_for(uuid,text)':                          { anon: false, authenticated: false, service_role: true  },
  'service_suspension_change(uuid,uuid,text,text,boolean)': { anon: false, authenticated: false, service_role: true  },
  'write_audit_log(text,text,text,text,text,jsonb,jsonb,jsonb,uuid)': { anon: false, authenticated: false, service_role: true },
  'require_permission(text)':                               { anon: false, authenticated: false, service_role: false },
  'set_audit_context(text,text,uuid)':                      { anon: false, authenticated: false, service_role: false },
  'audit_row_change()':                                     { anon: false, authenticated: false, service_role: false },
  'prevent_audit_log_changes()':                            { anon: false, authenticated: false, service_role: false },
  'set_updated_at()':                                       { anon: false, authenticated: false, service_role: false },
  'purge_audit_logs(interval)':                             { anon: false, authenticated: false, service_role: false },
  // Pre-existing (from admin_profiles_security.sql), must be unchanged:
  'is_active_super_admin()':                                { anon: false, authenticated: true,  service_role: true  },
  'guard_admin_profile_update()':                           { anon: false, authenticated: false, service_role: true  },
};
const grantProblems = [];
for (const [sig, roles] of Object.entries(EXPECT)) {
  for (const [role, expected] of Object.entries(roles)) {
    const { rows } = await sys(`select has_function_privilege($1, $2, 'execute') as can`, [role, `public.${sig}`]);
    if (rows[0].can !== expected) grantProblems.push(`${role} ${expected ? 'lacks' : 'has'} EXECUTE on ${sig}`);
  }
}
check(grantProblems.length === 0, 'function EXECUTE grants match the design', grantProblems.join('; ') || `${Object.keys(EXPECT).length} functions × 3 roles`);

// Privileges RLS does not govern (TRUNCATE, REFERENCES, TRIGGER, MAINTAIN on 17+) and all writes.
const PRIV_SQL = `'INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER'`;
const maintainSql = (r, t) => `case when current_setting('server_version_num')::int >= 170000 then has_table_privilege(${r}, ${t}, 'MAINTAIN') else false end`;
// Catalog ACL of a relation: { PUBLIC: [...], anon: [...], ... } from pg_class.relacl (grantee oid 0 = PUBLIC).
// Used for PUBLIC, which is a pseudo-role: its grants are read from the catalog, not inferred.
async function catalogAcl(rel) {
  const rows = (await sys(`select coalesce(r.rolname::text, 'PUBLIC') as grantee, a.privilege_type as p
                             from pg_class c
                            cross join lateral aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
                             left join pg_roles r on r.oid = a.grantee
                            where c.oid = $1::regclass and a.grantee <> c.relowner
                            order by 1, 2`, [rel])).rows;
  const out = {};
  for (const x of rows) (out[x.grantee] ??= []).push(x.p);
  return out;
}
const PHASE1_TABLES = ['admin_profiles', 'roles', 'permissions', 'role_permissions', 'audit_logs', 'system_settings'];
// Effective privileges for the two API roles (has_table_privilege follows role inheritance).
const tablePrivs = (await sys(`
  select t, r, has_table_privilege(r, 'public.' || t, ${PRIV_SQL}) or ${maintainSql('r', "'public.' || t")} as write
    from unnest($1::text[]) t, unnest(array['anon','authenticated']) r`, [PHASE1_TABLES])).rows;
const writable = tablePrivs.filter((p) => p.write);
check(writable.length === 0, 'effective: anon/authenticated have no write, TRUNCATE, REFERENCES, TRIGGER or MAINTAIN on admin_profiles or Phase 1 tables',
  writable.map((p) => `${p.r}:${p.t}`).join(', '));
const publicGrants = [];
for (const t of PHASE1_TABLES) if ((await catalogAcl(`public.${t}`)).PUBLIC) publicGrants.push(t);
check(publicGrants.length === 0, 'catalog: no grants to PUBLIC on admin_profiles or any Phase 1 table', publicGrants.join(', '));
const apAcl = await catalogAcl('public.admin_profiles');
check(!apAcl.anon && !apAcl.PUBLIC && JSON.stringify(apAcl.authenticated) === '["SELECT"]',
  'catalog: admin_profiles grants = authenticated SELECT only (+ service_role); nothing for anon/PUBLIC', JSON.stringify(apAcl));
const apSelect = (await sys(`select has_table_privilege('anon', 'public.admin_profiles', 'SELECT') as anon,
                                    has_table_privilege('authenticated', 'public.admin_profiles', 'SELECT') as auth`)).rows[0];
check(!apSelect.anon && apSelect.auth, 'effective: admin_profiles SELECT for authenticated only (RLS-filtered)');
const preassigned = (await sys(`select role, status, status_detail from public.admin_profiles where id = $1`, [preassignedId])).rows[0];
check(preassigned.role === 'lead_learner' && preassigned.status === 'pending' && preassigned.status_detail === null,
  'existing lead_learner / pending account is left exactly as it was', JSON.stringify(preassigned));
const subjectsAfterP1 = await subjectsAcl();
check(JSON.stringify(subjectsAfterP1) === JSON.stringify(subjectsBefore), 'public.subjects privileges and RLS untouched by Phase 1');
const rlsOff = (await sys(`select relname from pg_class where relnamespace = 'public'::regnamespace
                            and relname in ('admin_profiles','roles','permissions','role_permissions','audit_logs','system_settings')
                            and not relrowsecurity`)).rows;
check(rlsOff.length === 0, 'RLS enabled on admin_profiles and every Phase 1 table', rlsOff.map((r) => r.relname).join(', '));
const updPolicy = (await sys(`select count(*)::int as n from pg_policies where tablename = 'admin_profiles' and policyname = 'admin_profiles_update_super_admin'`)).rows[0].n;
check(updPolicy === 0, 'direct-update policy admin_profiles_update_super_admin removed');

// =============================================================================
section('5. Idempotency');
await sys(`select public.set_audit_context('test', null, null)`);
await sys(`update public.system_settings set value = '"Edited Name"' where key = 'organization_name'`);
const matrixBefore = (await sys(`select count(*)::int as n from public.role_permissions`)).rows[0].n;
try {
  await sysExec(read(FILES.migration));
  ok('migration re-runs without error');
} catch (e) {
  bad('migration re-runs without error', e.message);
}
const matrixAfter = (await sys(`select count(*)::int as n from public.role_permissions`)).rows[0].n;
check(matrixBefore === 69 && matrixAfter === 69, 'permission matrix has 69 grants (28+10+11+5+10+5+0) before and after re-run', `${matrixBefore} → ${matrixAfter}`);
const orgName = (await sys(`select value #>> '{}' as v from public.system_settings where key = 'organization_name'`)).rows[0].v;
check(orgName === 'Edited Name', 're-run keeps admin-edited settings', orgName);
await sys(`update public.system_settings set value = '"DEVCON Kids"' where key = 'organization_name'`);

// =============================================================================
section('6. phase1_checks.sql');
const report = await runChecks('first run');
if (report) {
  check(['anon', 'disabled'].every((w) => report.lines.some((l) => l.startsWith(`PASS I ${w} can read 0 row(s) from public.subjects`))),
    'exposure scan: subjects (RLS on, no policies, as on live) exposes 0 rows to anon and disabled accounts');
}

// =============================================================================
section('7. Edge Function handler (real SQL functions, simulated Supabase Auth)');
const require = createRequire(join(root, 'package.json'));
const ts = require('typescript');
const out = ts.transpileModule(read(FILES.handler), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
});
const buildDir = mkdtempSync(join(tmpdir(), 'leadcode-edge-'));
writeFileSync(join(buildDir, 'handler.mjs'), out.outputText);
const { createAdminUsersHandler } = await import(pathToFileURL(join(buildDir, 'handler.mjs')).href);

const pendingId = await createUser('Edge Pending');
const targetId = await createUser('Edge Target');
const tokens = { 'tok-super': superId, 'tok-pending': pendingId, 'tok-target': targetId };

async function serviceRpc(fn, args) {
  const names = Object.keys(args);
  const values = names.map((n) => {
    const v = args[n];
    return v === undefined ? null : v !== null && typeof v === 'object' ? JSON.stringify(v) : v;
  });
  const sql = `select to_jsonb(public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(', ')})) as r`;
  await db.exec(`reset role; select set_config('request.jwt.claims', '{"role":"service_role"}', false); set role service_role;`);
  try {
    const res = await db.query(sql, values);
    return { data: res.rows[0].r, error: null };
  } catch (e) {
    return { data: null, error: { code: e.code, message: e.message } };
  } finally {
    await db.exec(`reset role; select set_config('request.jwt.claims', '', false);`);
  }
}

/** Builds deps with failure injection. authPlan[i] = 'fail' makes the i-th Auth call fail. */
function makeDeps({ authPlan = [], onAuth = async () => {}, failAudit = () => false } = {}) {
  const authCalls = [];
  const invites = [];
  return {
    authCalls,
    invites,
    deps: {
      async verifyCaller(token) {
        return tokens[token] ?? null;
      },
      async rpc(fn, args) {
        if (fn === 'write_audit_log' && failAudit(args)) return { data: null, error: { code: 'XX000', message: 'simulated audit failure' } };
        return serviceRpc(fn, args);
      },
      async setAuthBlocked(userId, blocked) {
        const i = authCalls.length;
        authCalls.push(blocked);
        await onAuth(i, userId, blocked);
        if (authPlan[i] === 'fail') return { error: { message: `simulated Auth failure on call ${i}` } };
        await sys(`update auth.users set banned_until = ${blocked ? "now() + interval '100 years'" : 'null'} where id = $1`, [userId]);
        return { error: null };
      },
      async inviteUser(email, fullName) {
        const id = crypto.randomUUID();
        invites.push(email);
        await sys(`insert into auth.users (instance_id, id, aud, role, email, encrypted_password, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
                   values ('00000000-0000-0000-0000-000000000000', $1, 'authenticated', 'authenticated', $2, '', '{}', jsonb_build_object('full_name', $3::text), now(), now())`,
          [id, email, fullName]);
        return { userId: id, error: null };
      },
    },
  };
}

async function call(deps, token, body) {
  const handler = createAdminUsersHandler(deps);
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await handler(new Request('http://local/admin-users', { method: 'POST', headers, body: JSON.stringify(body) }));
  return { status: res.status, body: await res.json() };
}

const lastAuditId = async () => (await sys(`select coalesce(max(id), 0)::int as id from public.audit_logs`)).rows[0].id;
const eventsSince = async (id, entity) =>
  (await sys(`select action, actor_id from public.audit_logs where id > $1 and entity_id = $2 and actor_id is not null order by id`, [id, entity])).rows; // excludes changes the harness itself injects as "system"
const profile = async (id) =>
  (await sys(`select p.status, p.status_detail, u.banned_until is not null and u.banned_until > now() as banned
                from public.admin_profiles p join auth.users u on u.id = p.id where p.id = $1`, [id])).rows[0];
const setTarget = (status, detail, banned) => sys(
  `with p as (update public.admin_profiles set role = 'lead_learner', status = $2, status_detail = $3, status_reason = case when $3::text is null then null else 'setup' end where id = $1)
   update auth.users set banned_until = case when $4 then now() + interval '100 years' else null end where id = $1`,
  [targetId, status, detail, banned]);

async function scenario(name, fn) {
  try {
    await fn();
  } catch (e) {
    bad(name, `threw: ${e.message}`);
  }
}

await scenario('E-1 missing session', async () => {
  const { deps, authCalls } = makeDeps();
  const r = await call(deps, null, { action: 'suspend', user_id: targetId, reason: 'x' });
  check(r.status === 401 && authCalls.length === 0, 'E-1 no bearer token → 401, Auth untouched', `status ${r.status}`);
});

await scenario('E-2 invalid token', async () => {
  const { deps, authCalls } = makeDeps();
  const r = await call(deps, 'tok-forged', { action: 'suspend', user_id: targetId, reason: 'x' });
  check(r.status === 401 && authCalls.length === 0, 'E-2 unverifiable token → 401, Auth untouched', `status ${r.status}`);
});

await scenario('E-3 unauthorized caller + forged actor id in body', async () => {
  await setTarget('active', null, false);
  const start = await lastAuditId();
  const { deps, authCalls } = makeDeps();
  const r = await call(deps, 'tok-pending', { action: 'suspend', user_id: targetId, reason: 'forged', actor_id: superId, p_actor_id: superId });
  const ev = await eventsSince(start, targetId);
  check(r.status === 403 && authCalls.length === 0 && ev.length === 0,
    'E-3 pending caller cannot suspend even with a forged actor id in the body (403, no Auth call, no audit rows)', `status ${r.status}`);
});

await scenario('E-4 self-suspension', async () => {
  const { deps, authCalls } = makeDeps();
  const r = await call(deps, 'tok-super', { action: 'suspend', user_id: superId, reason: 'self' });
  check(r.status === 403 && authCalls.length === 0, 'E-4 cannot suspend yourself (403, no Auth call)', `status ${r.status}`);
});

await scenario('E-5 invalid input', async () => {
  const { deps } = makeDeps();
  const a = await call(deps, 'tok-super', { action: 'suspend', user_id: 'not-a-uuid', reason: 'x' });
  const b = await call(deps, 'tok-super', { action: 'delete_everything' });
  const c = await call(deps, 'tok-super', { action: 'suspend', user_id: targetId });
  check(a.status === 400 && b.status === 400 && c.status === 400, 'E-5 bad user_id / unknown action / missing reason → 400', `${a.status}/${b.status}/${c.status}`);
});

await scenario('E-6 suspend (happy path)', async () => {
  await setTarget('active', null, false);
  const start = await lastAuditId();
  const { deps, authCalls } = makeDeps();
  const r = await call(deps, 'tok-super', { action: 'suspend', user_id: targetId, reason: 'policy breach' });
  const ev = (await eventsSince(start, targetId)).map((e) => e.action);
  const p = await profile(targetId);
  check(r.status === 200 && p.status === 'disabled' && p.status_detail === 'suspended' && p.banned
    && JSON.stringify(authCalls) === '[true]'
    && JSON.stringify(ev) === JSON.stringify(['account.suspend_started', 'account.suspended']),
    'E-6 suspend: Auth blocked, DB suspended, events started → suspended', `${r.status} ${ev.join(' → ')}`);
  const actors = (await eventsSince(start, targetId)).every((e) => e.actor_id === superId);
  check(actors, 'E-6 every audit row names the verified caller as actor');
});

await scenario('E-7 suspend an already suspended account', async () => {
  const { deps, authCalls } = makeDeps();
  const r = await call(deps, 'tok-super', { action: 'suspend', user_id: targetId, reason: 'again' });
  check(r.status === 400 && authCalls.length === 0, 'E-7 validation fails before Auth is touched (400)', `status ${r.status}`);
});

await scenario('E-8 unsuspend (happy path)', async () => {
  const start = await lastAuditId();
  const { deps, authCalls } = makeDeps();
  const r = await call(deps, 'tok-super', { action: 'unsuspend', user_id: targetId, reason: 'appeal accepted' });
  const ev = (await eventsSince(start, targetId)).map((e) => e.action);
  const p = await profile(targetId);
  check(r.status === 200 && p.status === 'active' && !p.banned && JSON.stringify(authCalls) === '[false]'
    && JSON.stringify(ev) === JSON.stringify(['account.unsuspend_started', 'account.unsuspended']),
    'E-8 unsuspend: Auth unblocked, DB active, events started → unsuspended', `${r.status} ${ev.join(' → ')}`);
});

await scenario('E-9 Auth fails (suspend)', async () => {
  await setTarget('active', null, false);
  const start = await lastAuditId();
  const { deps } = makeDeps({ authPlan: ['fail'] });
  const r = await call(deps, 'tok-super', { action: 'suspend', user_id: targetId, reason: 'x y z' });
  const ev = (await eventsSince(start, targetId)).map((e) => e.action);
  const p = await profile(targetId);
  check(r.status === 502 && p.status === 'active' && !p.banned
    && JSON.stringify(ev) === JSON.stringify(['account.suspend_started', 'account.suspend_failed']),
    'E-9 Auth failure: nothing changed, events started → failed', `${r.status} ${ev.join(' → ')}`);
});

await scenario('E-10 Auth ok, DB fails, rollback ok (suspend)', async () => {
  await setTarget('active', null, false);
  const start = await lastAuditId();
  // Another admin deactivates the account between the Auth step and the DB step.
  const { deps, authCalls } = makeDeps({
    onAuth: async (i) => { if (i === 0) await setTarget('disabled', 'deactivated', false); },
  });
  const r = await call(deps, 'tok-super', { action: 'suspend', user_id: targetId, reason: 'race' });
  const ev = (await eventsSince(start, targetId)).map((e) => e.action);
  const p = await profile(targetId);
  check(r.status === 400 && !p.banned && p.status_detail === 'deactivated' && JSON.stringify(authCalls) === '[true,false]'
    && JSON.stringify(ev) === JSON.stringify(['account.suspend_started', 'account.suspend_rolled_back']),
    'E-10 DB failure after Auth block: block undone, events started → rolled_back', `${r.status} ${ev.join(' → ')}`);
});

await scenario('E-11 Auth ok, DB fails, rollback fails (suspend)', async () => {
  await setTarget('active', null, false);
  const start = await lastAuditId();
  const { deps, authCalls } = makeDeps({
    authPlan: [undefined, 'fail'],
    onAuth: async (i) => { if (i === 0) await setTarget('disabled', 'deactivated', false); },
  });
  const r = await call(deps, 'tok-super', { action: 'suspend', user_id: targetId, reason: 'race' });
  const ev = (await eventsSince(start, targetId)).map((e) => e.action);
  const p = await profile(targetId);
  const meta = (await sys(`select metadata from public.audit_logs where action = 'account.suspension_state_inconsistent' and entity_id = $1 order by id desc limit 1`, [targetId])).rows[0]?.metadata;
  check(r.status === 500 && r.body.inconsistent === true && p.banned && JSON.stringify(authCalls) === '[true,false]'
    && JSON.stringify(ev) === JSON.stringify(['account.suspend_started', 'account.suspension_state_inconsistent'])
    && meta?.left_blocked_in_auth === true,
    'E-11 rollback failure: account left BLOCKED in Auth, inconsistency audited', `${r.status} ${ev.join(' → ')}`);
  const mism = await serviceRpc('admin_list_suspension_mismatches', {});
  // Called as service role (no JWT) → permission check must refuse it.
  check(['28000', '42501'].includes(mism.error?.code), 'E-11 mismatch report refuses a caller with no user identity', mism.error?.code);
  await db.exec(`reset role; select set_config('request.jwt.claims', '${JSON.stringify({ sub: superId, role: 'authenticated' })}', false); set role authenticated;`);
  const rows = (await db.query(`select user_id, issue from public.admin_list_suspension_mismatches()`)).rows;
  await db.exec(`reset role; select set_config('request.jwt.claims', '', false);`);
  check(rows.some((x) => x.user_id === targetId), 'E-11 super admin sees the account in admin_list_suspension_mismatches()', rows.map((x) => x.issue).join('; '));
});

await scenario('E-12 Auth ok, DB fails, rollback ok (unsuspend)', async () => {
  await setTarget('disabled', 'suspended', true);
  const start = await lastAuditId();
  const { deps, authCalls } = makeDeps({
    onAuth: async (i) => { if (i === 0) await setTarget('disabled', 'deactivated', false); },
  });
  const r = await call(deps, 'tok-super', { action: 'unsuspend', user_id: targetId });
  const ev = (await eventsSince(start, targetId)).map((e) => e.action);
  const p = await profile(targetId);
  check(r.status === 400 && p.banned && JSON.stringify(authCalls) === '[false,true]'
    && JSON.stringify(ev) === JSON.stringify(['account.unsuspend_started', 'account.unsuspend_rolled_back']),
    'E-12 unsuspend DB failure: account re-blocked, events started → rolled_back', `${r.status} ${ev.join(' → ')}`);
});

await scenario('E-13 Auth ok, DB fails, re-block fails twice (unsuspend)', async () => {
  await setTarget('disabled', 'suspended', true);
  const start = await lastAuditId();
  const { deps, authCalls } = makeDeps({
    authPlan: [undefined, 'fail', 'fail'],
    onAuth: async (i) => { if (i === 0) await setTarget('disabled', 'deactivated', false); },
  });
  const r = await call(deps, 'tok-super', { action: 'unsuspend', user_id: targetId });
  const ev = (await eventsSince(start, targetId)).map((e) => e.action);
  const p = await profile(targetId);
  check(r.status === 500 && r.body.inconsistent === true && p.status === 'disabled' && JSON.stringify(authCalls) === '[false,true,true]'
    && JSON.stringify(ev) === JSON.stringify(['account.unsuspend_started', 'account.suspension_state_inconsistent']),
    'E-13 worst case: account unblocked in Auth but still disabled in DB (no data access), inconsistency audited', `${r.status} ${ev.join(' → ')}`);
});

await scenario('E-14 audit "started" cannot be written', async () => {
  await setTarget('active', null, false);
  const { deps, authCalls } = makeDeps({ failAudit: (a) => a.p_action === 'account.suspend_started' });
  const r = await call(deps, 'tok-super', { action: 'suspend', user_id: targetId, reason: 'no audit' });
  const p = await profile(targetId);
  check(r.status === 500 && authCalls.length === 0 && p.status === 'active' && !p.banned,
    'E-14 no audit trail → no action (500, Auth untouched)', `status ${r.status}`);
});

await scenario('E-15 invite', async () => {
  const { deps: d1, invites: i1 } = makeDeps();
  const denied = await call(d1, 'tok-pending', { action: 'invite', email: 'new.admin@example.invalid', full_name: 'New Admin' });
  check(denied.status === 403 && i1.length === 0, 'E-15 pending caller cannot invite (403, no invitation sent)', `status ${denied.status}`);
  const start = await lastAuditId();
  const { deps: d2, invites: i2 } = makeDeps();
  const r = await call(d2, 'tok-super', { action: 'invite', email: 'New.Admin@Example.invalid', full_name: 'New Admin' });
  const created = r.body.user_id
    ? (await sys(`select role, status, full_name from public.admin_profiles where id = $1`, [r.body.user_id])).rows[0]
    : null;
  const ev = r.body.user_id ? (await eventsSince(start, r.body.user_id)).map((e) => e.action) : [];
  check(r.status === 200 && i2[0] === 'new.admin@example.invalid' && created?.status === 'pending' && created?.full_name === 'New Admin'
    && ev.includes('account.invited'),
    'E-15 super admin invite → pending profile via signup trigger, audited', `${r.status} ${ev.join(' → ')}`);
  const bad1 = await call(d2, 'tok-super', { action: 'invite', email: 'nope', full_name: 'x' });
  check(bad1.status === 400, 'E-15 invalid email rejected (400)');
});

// =============================================================================
// Phase 2 (chapters, events, lessons, platform)
// =============================================================================
const PHASE2 = [
  'supabase/migrations/20261130000001_chapters.sql',
  'supabase/migrations/20261130000002_events.sql',
  'supabase/migrations/20261130000003_lessons.sql',
  'supabase/migrations/20261130000004_platform.sql',
];
const PHASE2_ROLLBACK = 'supabase/rollback/20261130000000_phase2_rollback.sql';
const PHASE2_CHECKS = 'supabase/tests/phase2_checks.sql';

async function applyPhase2(label) {
  for (const f of PHASE2) {
    try {
      await sysExec(read(f));
      ok(`${label}: ${f.split('/').pop()}`);
    } catch (e) {
      bad(`${label}: ${f.split('/').pop()}`, e.message);
      return false;
    }
  }
  return true;
}

async function runPhase2Checks(label) {
  try {
    await sysExec(read(PHASE2_CHECKS));
    bad(`${label}: phase2_checks.sql`, 'expected the script to end with its report exception');
  } catch (e) {
    const msg = String(e.message ?? e);
    const m = msg.match(/PHASE 2 TEST REPORT — (\d+) passed, (\d+) failed, (\d+) warnings/);
    if (!m) {
      bad(`${label}: phase2_checks.sql`, `aborted before reporting: ${msg.split('\n')[0]}`);
      return null;
    }
    const lines = msg.split('\n').slice(1).filter(Boolean);
    for (const line of lines.filter((l) => /^(FAIL|WARN)/.test(l))) console.log(`        ${line}`);
    check(Number(m[2]) === 0, `${label}: phase2_checks.sql`, `${m[1]} passed, ${m[2]} failed, ${m[3]} warnings`);
    return lines;
  }
  return null;
}

section('8. Phase 2 migrations');
const phase2Applied = await applyPhase2('apply');
if (phase2Applied) {
  const definers2 = (await sys(`select p.proname, p.proconfig from pg_proc p
                                 where p.pronamespace = 'public'::regnamespace and p.prosecdef`)).rows;
  const unpinned2 = definers2.filter((f) => !(f.proconfig ?? []).includes('search_path=""'));
  check(unpinned2.length === 0, 'every SECURITY DEFINER function (Phase 1 + 2) has search_path = ""',
    unpinned2.length ? unpinned2.map((f) => f.proname).join(', ') : `${definers2.length} functions`);

  // Anonymous visitors may execute only the two Storage read helpers.
  const anonFns = (await sys(`select p.oid::regprocedure::text as sig from pg_proc p
                               where p.pronamespace = 'public'::regnamespace and p.prorettype <> 'trigger'::regtype and has_function_privilege('anon', p.oid, 'execute')
                               order by 1`)).rows.map((r) => r.sig);
  const anonAllowed = ['storage_can_read_event_image(text)', 'storage_can_read_lesson_material(text)', 'slugify(text)', 'try_uuid(text)'];
  const anonUnexpected = anonFns.filter((s) => !anonAllowed.some((a) => s.endsWith(a)));
  check(anonUnexpected.length === 0, 'anon can execute no public (non-trigger) function except the Storage read helpers',
    anonUnexpected.join(', ') || anonFns.join(', '));

  // No table writes for API roles; anon reads only public views and system_settings.
  const writable2 = (await sys(`select c.relname, r from pg_class c, unnest(array['anon','authenticated']) r
                                 where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','v')
                                   and c.relname <> 'subjects'
                                   and (has_table_privilege(r, c.oid, ${PRIV_SQL}) or ${maintainSql('r', 'c.oid')})`)).rows;
  check(writable2.length === 0, 'effective: anon/authenticated have no write, TRUNCATE, REFERENCES, TRIGGER or MAINTAIN on any Phase 1/2 table or view',
    writable2.map((w) => `${w.r}:${w.relname}`).join(', '));
  const publicGrants2 = (await sys(`select c.relname from pg_class c
                                     cross join lateral aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
                                     where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','v')
                                       and c.relname <> 'subjects' and a.grantee = 0
                                     group by c.relname order by 1`)).rows.map((r) => r.relname);
  check(publicGrants2.length === 0, 'catalog: no grants to PUBLIC on any Phase 1/2 table or view', publicGrants2.join(', '));
  const anonReadable = (await sys(`select c.relname from pg_class c
                                    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','v')
                                      and c.relname <> 'subjects' and has_table_privilege('anon', c.oid, 'select')
                                    order by 1`)).rows.map((r) => r.relname);
  const anonOk = anonReadable.every((t) => t.startsWith('public_') || t === 'system_settings');
  check(anonOk, 'anon SELECT grants limited to public_* views and system_settings', anonReadable.join(', '));
  check(JSON.stringify(await subjectsAcl()) === JSON.stringify(subjectsBefore), 'public.subjects privileges and RLS untouched by Phase 2');

  // ---- Response shapes the frontend depends on (src/types: Access, DashboardOverview) ----
  const asUser = async (uid, sql) => {
    await db.exec(`reset role; select set_config('request.jwt.claims', '${JSON.stringify({ sub: uid, role: 'authenticated' })}', false); set role authenticated;`);
    try { return { data: (await db.query(sql)).rows[0], error: null }; }
    catch (e) { return { data: null, error: e }; }
    finally { await db.exec(`reset role; select set_config('request.jwt.claims', '', false);`); }
  };
  const isNum = (x) => typeof x === 'number';
  const shapeAccess = (a) => a && typeof a.user_id === 'string' && typeof a.role === 'string' && typeof a.status === 'string'
    && Array.isArray(a.permissions) && a.permissions.every((p) => typeof p === 'string')
    && Object.keys(a).sort().join() === 'permissions,role,status,user_id';
  const shapeDashboard = (d, { events, lessons, approvals, activity }) => {
    const keys = 'chapters,events,lessons,pending_approvals,recent_activity,scope,users';
    if (!d || Object.keys(d).sort().join() !== keys) return 'top-level keys ' + Object.keys(d ?? {}).sort().join();
    if (!['organization', 'chapter'].includes(d.scope)) return 'scope';
    if (!(isNum(d.users.total) && isNum(d.users.active) && typeof d.users.by_role === 'object')) return 'users';
    if (!(isNum(d.chapters.total) && isNum(d.chapters.active))) return 'chapters';
    if (approvals ? !isNum(d.pending_approvals) : d.pending_approvals !== null) return 'pending_approvals';
    if (events ? !(d.events && isNum(d.events.total) && isNum(d.events.active) && isNum(d.events.draft) && Array.isArray(d.events.by_month)
        && d.events.by_month.every((m) => typeof m.month === 'string' && /^\d{4}-\d{2}$/.test(m.month) && isNum(m.events))) : d.events !== null) return 'events';
    if (lessons ? !(d.lessons && ['total', 'published', 'in_review', 'draft'].every((k) => isNum(d.lessons[k]))) : d.lessons !== null) return 'lessons';
    if (activity ? !(Array.isArray(d.recent_activity) && d.recent_activity.every((a) => isNum(a.id) && typeof a.occurred_at === 'string'
        && typeof a.action === 'string' && typeof a.entity_type === 'string' && (a.actor_email === null || typeof a.actor_email === 'string'))) : d.recent_activity !== null) return 'recent_activity';
    return null;
  };
  const llId = await createUser('Shape Lead Learner');
  await sys(`update public.admin_profiles set role = 'lead_learner', status = 'active' where id = $1`, [llId]);
  await sys(`insert into public.events (title, slug, starts_at, ends_at) values ('Shape event', 'shape-event-' || substr(md5(random()::text), 1, 6), now(), now() + interval '1 day')`);
  const accSuper = await asUser(superId, `select public.my_access() as v`);
  check(shapeAccess(accSuper.data?.v) && accSuper.data.v.permissions.length === 28, 'my_access() shape matches Access (super admin, 28 permissions)');
  const accPending = await asUser(preassignedId, `select public.my_access() as v`);
  check(shapeAccess(accPending.data?.v) && accPending.data.v.permissions.length === 0 && accPending.data.v.role === 'lead_learner',
    'my_access() for the pending account with a pre-assigned role: correct shape, zero permissions');
  const dSuper = await asUser(superId, `select public.dashboard_overview() as v`);
  const errSuper = shapeDashboard(dSuper.data?.v, { events: true, lessons: true, approvals: true, activity: true });
  check(!dSuper.error && errSuper === null, 'dashboard_overview() shape matches DashboardOverview (super admin: all sections)', dSuper.error?.message ?? errSuper ?? '');
  const dLl = await asUser(llId, `select public.dashboard_overview() as v`);
  const errLl = shapeDashboard(dLl.data?.v, { events: true, lessons: true, approvals: false, activity: false });
  check(!dLl.error && errLl === null, 'dashboard_overview() shape for a lead learner: approvals and activity are null', dLl.error?.message ?? errLl ?? '');
  const dPending = await asUser(preassignedId, `select public.dashboard_overview() as v`);
  check(dPending.error?.code === '42501', 'dashboard_overview() refuses the pending account (42501)', dPending.error?.code ?? 'no error');
  await sys(`delete from public.events where title = 'Shape event'`);
  const noRls = (await sys(`select relname from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r'
                              and relname <> 'subjects' and not relrowsecurity`)).rows.map((r) => r.relname);
  check(noRls.length === 0, 'RLS enabled on every Phase 1/2 table', noRls.join(', '));
  const buckets = (await sys(`select id, public from storage.buckets order by id`)).rows;
  check(buckets.length === 2 && buckets.every((b) => b.public === false), 'Storage buckets event-images and lesson-materials exist and are private',
    buckets.map((b) => `${b.id}:${b.public ? 'public' : 'private'}`).join(', '));

  section('9. Phase 2 idempotency and tests');
  await applyPhase2('re-run');
  const lines2 = await runPhase2Checks('phase 2');
  if (lines2) {
    check(['anon', 'disabled'].every((w) => lines2.some((l) => l.startsWith(`PASS X ${w} reads 0 from public.subjects`))),
      'phase 2 exposure scan: subjects exposes 0 rows to anon and disabled accounts');
  }
  await runChecks('phase 1 regression with phase 2 applied');

  section('10. Phase 2 rollback');
  {
    let msg = '';
    try { await sysExec(read(FILES.rollback)); } catch (e) { msg = String(e.message); }
    await db.exec('rollback');
    const stillThere = (await sys(`select to_regclass('public.roles') is not null and to_regclass('public.chapters') is not null as ok`)).rows[0].ok;
    check(/Phase 2 is still applied/.test(msg) && stillThere, 'Phase 1 rollback refuses to run while Phase 2 is applied (nothing dropped)', msg.split('\n')[0]);
  }
  for (const run of [1, 2]) {
    try {
      await sysExec(read(PHASE2_ROLLBACK));
      ok(`phase 2 rollback run ${run} completes`);
    } catch (e) {
      bad(`phase 2 rollback run ${run} completes`, e.message);
    }
  }
  const left2 = (await sys(`select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace
                              and c.relname in ('chapters','chapter_members','events','event_readiness_lanes','event_readiness_tasks',
                                                'event_registrations','event_attendance','lesson_categories','lessons','lesson_revisions',
                                                'lesson_materials','notifications','notification_preferences','announcements','app_migrations',
                                                'public_chapters','public_events','public_lessons','public_lesson_materials',
                                                'public_announcements','event_lane_summary')
                            union all select policyname from pg_policies where schemaname = 'storage'
                            union all select column_name from information_schema.columns where table_schema = 'public'
                                       and table_name = 'roles' and column_name = 'scope'`)).rows;
  check(left2.length === 0, 'phase 2 rollback removes every Phase 2 table, view, Storage policy and column', left2.map((r) => r.relname).join(', '));
  await runChecks('phase 1 still passes after phase 2 rollback');
  await applyPhase2('re-apply after phase 2 rollback');
  await runPhase2Checks('phase 2 after rollback + re-apply');
  // Leave Phase 1 alone for its own rollback test below.
  await sysExec(read(PHASE2_ROLLBACK));
}

// =============================================================================
section('11. Phase 1 rollback');
for (const run of [1, 2]) {
  try {
    await sysExec(read(FILES.rollback));
    ok(`rollback run ${run} completes`);
  } catch (e) {
    bad(`rollback run ${run} completes`, e.message);
  }
}
const leftovers = (await sys(`
  select 'table ' || relname as o from pg_class where relnamespace = 'public'::regnamespace
     and relname in ('roles','permissions','role_permissions','audit_logs','system_settings')
  union all
  select 'function ' || proname from pg_proc where pronamespace = 'public'::regnamespace
     and proname not in ('handle_new_admin','guard_admin_profile_update','is_active_super_admin')
  union all
  select 'column ' || column_name from information_schema.columns where table_schema = 'public' and table_name = 'admin_profiles'
     and column_name in ('status_detail','status_reason','status_changed_at','status_changed_by','approved_at','approved_by','updated_at')
  union all
  select 'constraint ' || conname from pg_constraint where conrelid = 'public.admin_profiles'::regclass and conname in ('admin_profiles_status_consistency', 'admin_profiles_status_detail_check', 'admin_profiles_status_reason_length')
  union all
  select 'index ' || indexname from pg_indexes where schemaname = 'public' and indexname in
     ('admin_profiles_status_idx','admin_profiles_role_idx','admin_profiles_created_at_idx','admin_profiles_email_lower_idx')`)).rows;
check(leftovers.length === 0, 'rollback removes every Phase 1 object', leftovers.map((r) => r.o).join(', '));
const rbPrivs = (await sys(`select has_table_privilege('authenticated', 'public.admin_profiles', 'SELECT') as sel,
                                   has_table_privilege('authenticated', 'public.admin_profiles', 'UPDATE') as upd,
                                   has_table_privilege('authenticated', 'public.admin_profiles', 'INSERT, DELETE, TRUNCATE, REFERENCES, TRIGGER') as extra,
                                   has_table_privilege('anon', 'public.admin_profiles', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') as anon`)).rows[0];
check(rbPrivs.sel && rbPrivs.upd && !rbPrivs.extra && !rbPrivs.anon,
  'effective after rollback: authenticated SELECT+UPDATE only; anon nothing', JSON.stringify(rbPrivs));
const rbAcl = await catalogAcl('public.admin_profiles');
check(!rbAcl.PUBLIC && !rbAcl.anon && JSON.stringify(rbAcl.authenticated) === '["SELECT","UPDATE"]',
  'catalog after rollback: no INSERT/DELETE/TRUNCATE/REFERENCES/TRIGGER/MAINTAIN, nothing for anon or PUBLIC', JSON.stringify(rbAcl));
const preassignedAfterRb = (await sys(`select role, status from public.admin_profiles where id = $1`, [preassignedId])).rows[0];
check(preassignedAfterRb.role === 'lead_learner' && preassignedAfterRb.status === 'pending', 'rollback keeps the lead_learner / pending account unchanged');

// Compare pre-existing objects. Data rows created by the tests after the snapshot are excluded.
const afterRaw = JSON.parse(await snapshotExisting());
const beforeObj = JSON.parse(before);
const beforeIds = new Set(beforeObj.data.map((r) => r.id));
afterRaw.data = afterRaw.data.filter((r) => beforeIds.has(r.id));
const keys = ['functions', 'triggers', 'policies', 'columns', 'tables'];
for (const k of keys) {
  check(JSON.stringify(afterRaw[k]) === JSON.stringify(beforeObj[k]), `rollback restores pre-existing ${k} exactly`);
}
check(JSON.stringify(afterRaw.data) === JSON.stringify(beforeObj.data), 'rollback keeps pre-existing admin_profiles rows (id, name, email, role, status, created_at)');

// =============================================================================
section('12. Re-apply Phase 1 + Phase 2 after full rollback');
try {
  await sysExec(read(FILES.migration));
  ok('migration re-applies after rollback');
  await runChecks('after rollback + re-apply');
  if (await applyPhase2('full re-apply')) await runPhase2Checks('phase 2 after full re-apply');
} catch (e) {
  bad('migration re-applies after rollback', e.message);
}

console.log(`\n${failed === 0 ? 'ALL LOCAL CHECKS PASSED' : 'LOCAL CHECKS FAILED'}: ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
