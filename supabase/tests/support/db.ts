// Test helpers: call API functions exactly as a signed-in Supabase user would (role `authenticated`,
// JWT claims set), with an optional fake clock.
import pg from 'pg';
import { randomUUID } from 'node:crypto';

const base = new URL(process.env.TEST_ADMIN_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/postgres');
base.pathname = `/${process.env.TEST_DATABASE_NAME ?? 'gts_test'}`;
export const pool = new pg.Pool({ connectionString: base.toString(), max: 40 });

export type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Fake "now" applied to every call (Karachi time). Change per test with setNow(). */
let fakeNow: string | null = null;
export function setNow(iso: string | null) { fakeNow = iso; }

export class DbError extends Error {
  constructor(public code: string, public detail: string, public sqlState: string) { super(code); }
}

function wrap(e: unknown): never {
  const err = e as { message: string; detail?: string; code?: string };
  throw new DbError(err.message, err.detail ?? '', err.code ?? '');
}

async function inTx<T>(uid: string | null, role: string, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('begin');
    if (fakeNow) await c.query(`select set_config('app.fake_now', $1, true)`, [fakeNow]);
    if (uid) await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: uid, role })]);
    await c.query(`set local role ${role}`);
    const r = await fn(c);
    await c.query('commit');
    return r;
  } catch (e) {
    await c.query('rollback').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

/** Calls public.<fn>(p_x => ...) as the given user. Returns the function's (json) result. */
export async function rpc(uid: string | null, fn: string, args: Record<string, unknown> = {}, role = 'authenticated'): Promise<Json> {
  const keys = Object.keys(args);
  const params = keys.map((k, i) => `${k} => $${i + 1}`).join(', ');
  try {
    return await inTx(uid, role, async (c) => {
      const r = await c.query(`select public.${fn}(${params}) as r`, keys.map((k) => {
        const v = args[k];
        return v !== null && typeof v === 'object' && !Array.isArray(v) ? JSON.stringify(v) : v;
      }));
      return r.rows[0].r;
    });
  } catch (e) { wrap(e); }
}

/** Runs raw SQL as the given user (for RLS tests). */
export async function sqlAs(uid: string | null, text: string, values: unknown[] = [], role = 'authenticated') {
  try {
    return await inTx(uid, role, (c) => c.query(text, values));
  } catch (e) { wrap(e); }
}

/** Runs SQL as the database owner (no RLS), e.g. for setup and assertions. */
export async function sql(text: string, values: unknown[] = []) {
  const c = await pool.connect();
  try {
    if (fakeNow) await c.query(`select set_config('app.fake_now', $1, false)`, [fakeNow]);
    else await c.query(`select set_config('app.fake_now', '', false)`);
    return await c.query(text, values);
  } finally {
    c.release();
  }
}

export async function expectError(p: Promise<unknown>, code: string) {
  try {
    await p;
  } catch (e) {
    if (e instanceof DbError && e.code === code) return e;
    throw new Error(`Expected error ${code} but got: ${(e as Error).message}`);
  }
  throw new Error(`Expected error ${code} but the call succeeded`);
}

export async function createUser(email = `${randomUUID()}@test.local`): Promise<string> {
  const r = await sql(`insert into auth.users (email) values ($1) returning id`, [email]);
  return r.rows[0].id;
}

export async function makeAdmin(): Promise<string> {
  const uid = await createUser('owner@test.local-' + randomUUID());
  await sql(`insert into public.admins (user_id, email) values ($1, 'owner@test.local')`, [uid]);
  return uid;
}

export async function phaseId(name: string): Promise<string> {
  const r = await sql(`select id from public.phases where name = $1`, [name]);
  return r.rows[0].id;
}

/** Wipes all business data and restores seed configuration. */
export async function resetDb() {
  await sql(`
    set session_replication_role = replica;
    truncate public.audit_log, public.notifications, public.account_deletions, public.invoices,
             public.ledger_entries, public.payment_claims, public.bookings, public.day_phase_prices,
             public.day_plans, public.device_tokens, public.announcements, public.households, public.admins, storage.objects cascade;
    delete from auth.users;
    set session_replication_role = origin;
    delete from public.plant_config;
    insert into public.plant_config (id) values (1);
    update public.plant_config set default_capacity = 100, default_start_time = '07:00',
      default_minutes_per_delivery = 15, default_vehicles = 1, default_cutoff_time = '17:00',
      max_bookings_per_household_per_day = 2, booking_horizon_days = 7 where id = 1;
    delete from public.phases where name not in ('Phase 1','Phase 2','Phase 3','Phase 4','Phase 4A','Phase 5','Phase 5A','Phase 6','Phase 7','Phase 8');
    update public.phases set full_price = null, half_price = null, active = true;
  `);
}

let counter = 0;
/** An approved resident in the given phase (prices for that phase set to full/half). */
export async function approvedResident(admin: string, opts: { phase?: string; phone?: string; name?: string } = {}) {
  const uid = await createUser();
  counter += 1;
  const phone = opts.phone ?? `0300${String(1000000 + counter).slice(-7)}`;
  const pid = await phaseId(opts.phase ?? 'Phase 1');
  const prof = await rpc(uid, 'register_household', {
    p_name: opts.name ?? `Resident ${counter}`, p_phone: phone, p_phase_id: pid,
    p_street: `Street ${counter}`, p_house_number: `${counter}`, p_portion: null,
  });
  await rpc(admin, 'admin_approve_household', { p_id: prof.household.id });
  return { uid, householdId: prof.household.id as string, phone };
}

export async function setPrices(admin: string, phase: string, full: number, half: number) {
  const pid = await phaseId(phase);
  const r = await rpc(admin, 'admin_get_phases');
  const p = r.find((x: Json) => x.id === pid);
  await rpc(admin, 'admin_upsert_phase', {
    p_id: pid, p_name: p.name, p_sort_order: p.sort_order, p_active: true, p_full_price: full, p_half_price: half,
  });
}

export const uuid = randomUUID;
