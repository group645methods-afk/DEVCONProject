#!/usr/bin/env node
/**
 * Live checks against your Supabase project, using the same PUBLISHABLE key as the app.
 *
 *   npm run test:supabase                                 connection, auth settings, RLS, invalid login
 *   TEST_PASSWORD=... npm run test:supabase -- --signup you+test1@example.com
 *   TEST_PASSWORD=... npm run test:supabase -- --login  you+test1@example.com
 *
 * PowerShell:  $env:TEST_PASSWORD='...'; npm run test:supabase -- --login you@example.com
 *
 * Reads VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY from .env.local. Never prints keys.
 */
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

// ---- env ------------------------------------------------------------------------
function loadEnv() {
  let text = '';
  try {
    text = readFileSync(new URL('../.env.local', import.meta.url), 'utf8');
  } catch {
    fail('setup', '.env.local not found in the project root.');
    process.exit(1);
  }
  const env = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
  return env;
}

let failures = 0;
const ok = (name, msg) => console.log(`  PASS  ${name}${msg ? ` — ${msg}` : ''}`);
const info = (name, msg) => console.log(`  INFO  ${name} — ${msg}`);
const warn = (name, msg) => console.log(`  WARN  ${name} — ${msg}`);
function fail(name, msg) {
  failures++;
  console.log(`  FAIL  ${name} — ${msg}`);
}

const DASHBOARD_ROLES = ['super_admin', 'chapter_head', 'operations', 'finance', 'curriculum_evaluator', 'lead_learner'];
function access(p) {
  if (!p) return 'no_profile';
  if (p.status === 'disabled') return 'disabled';
  if (p.status === 'pending' || p.role === 'pending') return 'pending';
  if (p.status !== 'active') return 'disabled';
  if (!DASHBOARD_ROLES.includes(p.role)) return 'unauthorized_role';
  return 'granted';
}

const env = loadEnv();
const url = env.VITE_SUPABASE_URL;
const key = env.VITE_SUPABASE_PUBLISHABLE_KEY;
if (!url || !key) {
  fail('setup', 'VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY must both be set in .env.local.');
  process.exit(1);
}
if (/your[_-]project|your[_-]key|<project-ref>/i.test(url + key)) {
  fail('setup', '.env.local still contains placeholder values. Paste your real Project URL and publishable key.');
  process.exit(1);
}
if (key.startsWith('sb_secret_')) {
  fail('setup', 'VITE_SUPABASE_PUBLISHABLE_KEY is a SECRET key. Replace it with the publishable key and rotate the secret.');
  process.exit(1);
}

// Realtime is unused here; Node < 22 has no global WebSocket, so give it a stub that is never constructed.
class NoWebSocket {
  constructor() {
    throw new Error('Realtime is not used by the smoke test');
  }
}
const newClient = () =>
  createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    realtime: { transport: globalThis.WebSocket ?? NoWebSocket },
  });
const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const signupEmail = flag('--signup');
const loginEmail = flag('--login');
const password = process.env.TEST_PASSWORD;
const COLS = 'id, full_name, email, role, status, created_at';

console.log(`\nSupabase smoke test → ${new URL(url).host}\n`);

// ---- 1. connection + auth settings ------------------------------------------------
console.log('Connection');
try {
  const res = await fetch(`${url}/auth/v1/settings`, { headers: { apikey: key } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const s = await res.json();
  ok('auth API reachable');
  info('email sign-up', s.external?.email ? 'enabled' : 'DISABLED');
  info('sign-ups', s.disable_signup ? 'DISABLED for new users' : 'allowed');
  info('email confirmation', s.mailer_autoconfirm ? 'OFF (users are signed in right after sign-up)' : 'ON (users must click the email link)');
} catch (e) {
  fail('auth API reachable', e.message);
}

// ---- 2. table + RLS as anonymous ---------------------------------------------------
console.log('\nadmin_profiles as anonymous visitor');
{
  const { data, error } = await newClient().from('admin_profiles').select(COLS).limit(5);
  if (error && /does not exist|schema cache/i.test(error.message)) fail('table exists', error.message);
  else if (error) ok('anonymous read blocked', error.message);
  else if (data.length === 0) ok('anonymous read returns no rows (RLS)');
  else fail('anonymous read blocked', `${data.length} profile row(s) visible without logging in — enable RLS (supabase/admin_profiles_security.sql).`);
}

// ---- 3. invalid login ---------------------------------------------------------------
console.log('\nInvalid login');
{
  const { data, error } = await newClient().auth.signInWithPassword({
    email: `no-such-user-${Date.now()}@example.invalid`,
    password: 'definitely-wrong-password',
  });
  if (error && (error.code === 'invalid_credentials' || /invalid login credentials/i.test(error.message))) ok('rejected', error.message);
  else if (error) warn('rejected', `with unexpected error: ${error.message}`);
  else fail('rejected', `unexpectedly signed in as ${data.user?.id}`);
}

// ---- 4. sign-up ---------------------------------------------------------------------
if (signupEmail) {
  console.log(`\nRegistration (${signupEmail})`);
  if (!password) fail('signUp', 'set TEST_PASSWORD');
  else {
    const sb = newClient();
    const { data, error } = await sb.auth.signUp({ email: signupEmail, password, options: { data: { full_name: 'Smoke Test Admin' } } });
    if (error) fail('signUp', error.message);
    else if (data.user?.identities?.length === 0) warn('signUp', 'email already registered (Supabase returned an obfuscated user).');
    else {
      ok('signUp', `auth user ${data.user?.id}`);
      if (!data.session) {
        ok('email confirmation required', 'no session returned. Click the link in the email, then run with --login.');
      } else {
        info('email confirmation', 'not required, session returned');
        const { data: p, error: pe } = await sb.from('admin_profiles').select(COLS).eq('id', data.user.id).maybeSingle();
        if (pe) fail('profile created by trigger', pe.message);
        else if (!p) fail('profile created by trigger', 'no admin_profiles row for the new user (or RLS hides it from its owner).');
        else {
          ok('profile created by trigger', `role=${p.role} status=${p.status} full_name=${JSON.stringify(p.full_name)}`);
          if (p.full_name !== 'Smoke Test Admin') warn('full_name from metadata', `expected "Smoke Test Admin", got ${JSON.stringify(p.full_name)}`);
          if (access(p) === 'granted') warn('new account access', 'new sign-ups get dashboard access immediately — expected pending.');
          else ok('new account is restricted', `app will show: ${access(p)}`);
        }
        await sb.auth.signOut();
      }
    }
  }
}

// ---- 5. login, profile, role/status, self-escalation, logout -------------------------
if (loginEmail) {
  console.log(`\nLogin (${loginEmail})`);
  if (!password) fail('signInWithPassword', 'set TEST_PASSWORD');
  else {
    const sb = newClient();
    const { data, error } = await sb.auth.signInWithPassword({ email: loginEmail, password });
    if (error) {
      if (error.code === 'email_not_confirmed') fail('signInWithPassword', 'email not confirmed yet. Click the link in the confirmation email.');
      else fail('signInWithPassword', error.message);
    } else {
      ok('signInWithPassword', `user ${data.user.id}`);
      const uid = data.user.id;
      const { data: p, error: pe } = await sb.from('admin_profiles').select(COLS).eq('id', uid).maybeSingle();
      if (pe) fail('read own profile', pe.message);
      else if (!p) fail('read own profile', 'no row. Either the trigger did not create it, or RLS hides it from its owner.');
      else {
        ok('read own profile', `full_name=${JSON.stringify(p.full_name)} role=${p.role} status=${p.status}`);
        info('dashboard access', access(p) === 'granted' ? 'GRANTED' : `blocked → app shows "${access(p)}" screen`);

        // Users must never be able to change their own role/status.
        const target = p.role === 'super_admin' ? { role: 'pending', status: 'pending' } : { role: 'super_admin', status: 'active' };
        const { data: upd, error: ue } = await sb.from('admin_profiles').update(target).eq('id', uid).select('id');
        const { data: after } = await sb.from('admin_profiles').select('role, status').eq('id', uid).maybeSingle();
        if (after && (after.role !== p.role || after.status !== p.status)) {
          fail('self role/status change blocked', `the change WENT THROUGH. Run supabase/admin_profiles_security.sql. Reverting…`);
          await sb.from('admin_profiles').update({ role: p.role, status: p.status }).eq('id', uid);
        } else {
          ok('self role/status change blocked', ue ? ue.message : `0 rows updated (${upd?.length ?? 0})`);
        }

        // What can this user see?
        const { data: all, error: ae } = await sb.from('admin_profiles').select('id');
        if (ae) warn('list profiles', ae.message);
        else if (p.role === 'super_admin' && p.status === 'active') info('super admin sees', `${all.length} profile(s)`);
        else if (all.length > 1) warn('non-super-admin sees', `${all.length} profiles. Expected only their own.`);
        else ok('non-super-admin sees only own profile');
      }

      const { data: s1 } = await sb.auth.getSession();
      s1.session ? ok('session active after login') : fail('session active after login', 'no session');
      const { error: so } = await sb.auth.signOut();
      const { data: s2 } = await sb.auth.getSession();
      if (so) fail('signOut', so.message);
      else if (s2.session) fail('signOut', 'session still present');
      else ok('signOut', 'session cleared');
    }
  }
}

console.log(failures ? `\n${failures} check(s) failed.\n` : '\nAll checks passed.\n');
process.exit(failures ? 1 : 0);
