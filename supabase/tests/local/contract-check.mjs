#!/usr/bin/env node
/**
 * Frontend ↔ database contract check (offline).
 *
 * PostgREST matches RPC arguments by exact name and fails at runtime when a
 * table, column or argument is misspelled. TypeScript cannot see that, so this
 * script applies every migration to an in-process PGlite database and checks
 * each call made in src/services/*.ts against the real schema:
 *   * rpc('fn', { p_a, p_b })      → function exists, every argument name exists,
 *                                    every argument without a default is supplied
 *   * .from('table')               → table or view exists
 *   * .select('a, b'), .eq('a'), .order('a'), .in('a'), .is('a'), .ilike/gte/lt('a')
 *                                    → those columns exist on that table/view
 *
 *   cd supabase/tests/local && node contract-check.mjs
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';

const here = fileURLToPath(new URL('.', import.meta.url));
const root = join(here, '..', '..', '..');
const read = (rel) => readFileSync(join(root, rel), 'utf8');

const db = new PGlite();
await db.exec(read('supabase/tests/local/supabase-stub.sql'));
await db.exec(read('supabase/admin_profiles_security.sql'));
for (const f of ['20261129000001_phase1_access_audit', '20261130000001_chapters', '20261130000002_events', '20261130000003_lessons', '20261130000004_platform']) {
  await db.exec(read(`supabase/migrations/${f}.sql`));
}

const fns = new Map();
for (const r of (await db.query(`
  select p.proname, coalesce(p.proargnames, '{}') as names, p.pronargs as nargs, p.pronargdefaults as ndefaults
    from pg_proc p where p.pronamespace = 'public'::regnamespace`)).rows) {
  fns.set(r.proname, { names: r.names.slice(0, r.nargs), required: r.names.slice(0, r.nargs - r.ndefaults) });
}
const cols = new Map();
for (const r of (await db.query(`select table_name, column_name from information_schema.columns where table_schema = 'public'`)).rows) {
  if (!cols.has(r.table_name)) cols.set(r.table_name, new Set());
  cols.get(r.table_name).add(r.column_name);
}

let ok = 0;
const problems = [];
const dir = join(root, 'src', 'services');
for (const file of readdirSync(dir).filter((f) => f.endsWith('.ts'))) {
  const src = readFileSync(join(dir, file), 'utf8');

  // rpc('name', { p_x: ..., p_y: ... })  (also rpc<T>('name', ...))
  for (const m of src.matchAll(/rpc(?:<[^>]*(?:<[^>]*>[^>]*)*>)?\(\s*'([a-z_]+)'\s*(?:,\s*\{([\s\S]*?)\}\s*)?\)/g)) {
    const [, name, body = ''] = m;
    const fn = fns.get(name);
    if (!fn) { problems.push(`${file}: rpc '${name}' — function does not exist`); continue; }
    const passed = [...body.matchAll(/\b(p_[a-z_]+)\s*:/g)].map((x) => x[1]);
    const unknown = passed.filter((a) => !fn.names.includes(a));
    const missing = fn.required.filter((a) => !passed.includes(a));
    if (unknown.length || missing.length) problems.push(`${file}: rpc '${name}' — unknown args [${unknown}] missing required [${missing}]`);
    else ok++;
  }
  // Edge Function wrapper calls the DB through the function, not checked here.

  // .from('table') … column references up to the next statement end
  // The chain ends at the next .from( (Promise.all arrays have no ';' between queries) or at ';'.
  for (const m of src.matchAll(/\.from\('([a-z_]+)'\)([\s\S]*?)(?=\.from\(|;)/g)) {
    const [, table, chain] = m;
    const c = cols.get(table);
    if (!c) { problems.push(`${file}: from('${table}') — table/view does not exist`); continue; }
    const refs = [];
    for (const s of chain.matchAll(/\.select\('([^']*)'/g)) {
      if (s[1].trim() !== '*') refs.push(...s[1].split(',').map((x) => x.trim()).filter(Boolean));
    }
    for (const s of chain.matchAll(/\.(?:eq|order|in|is|ilike|gte|lt|neq)\('([a-z_]+)'/g)) refs.push(s[1]);
    const bad = refs.filter((r) => !c.has(r));
    if (bad.length) problems.push(`${file}: from('${table}') — unknown columns [${bad}]`);
    else ok++;
  }
}

// Columns the services select into fixed types (fetchProfiles) are declared as constants.
const users = read('src/services/users.ts');
for (const m of users.matchAll(/const (FULL|BASE)_COLUMNS =\s*'([^']+)'/g)) {
  const bad = m[2].split(',').map((x) => x.trim()).filter((x) => !cols.get('admin_profiles').has(x));
  if (bad.length) problems.push(`users.ts: ${m[1]}_COLUMNS — unknown admin_profiles columns [${bad}]`);
  else ok++;
}

for (const p of problems) console.log(`  FAIL  ${p}`);
console.log(`\n${problems.length ? 'CONTRACT CHECK FAILED' : 'CONTRACT CHECK PASSED'}: ${ok} calls verified, ${problems.length} problems\n`);
process.exit(problems.length ? 1 : 0);
