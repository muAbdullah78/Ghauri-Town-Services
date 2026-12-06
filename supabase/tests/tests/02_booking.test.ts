import { describe, it, expect, beforeEach } from 'vitest';
import { rpc, sql, resetDb, makeAdmin, expectError, setNow, approvedResident, setPrices, uuid, phaseId, createUser } from '../support/db';

const TODAY = '2026-12-10';
const TOMORROW = '2026-12-11';
let admin: string;

beforeEach(async () => {
  setNow('2026-12-10T04:00:00Z'); // 09:00 Karachi
  await resetDb();
  admin = await makeAdmin();
  await setPrices(admin, 'Phase 1', 3000, 1800);
  await setPrices(admin, 'Phase 4A', 3500, 2000);
});

const book = (uid: string, date = TOMORROW, type = 'full', price = 3000, key = uuid()) =>
  rpc(uid, 'create_booking', { p_date: date, p_tanker_type: type, p_expected_price: price, p_idempotency_key: key });

async function plan(date: string, over: Record<string, unknown> = {}) {
  const plans = await rpc(admin, 'admin_get_day_plans');
  const p = plans.find((x: any) => x.date === date);
  return rpc(admin, 'admin_update_day_plan', {
    p_date: date, p_capacity: p.capacity, p_start_time: p.start_time, p_minutes_per_delivery: p.minutes_per_delivery,
    p_vehicles: p.vehicles, p_cutoff_at: p.cutoff_at, p_status: p.status, p_note: p.note, ...over,
  });
}

describe('calendar', () => {
  it('shows today + 7 days with prices for the resident\'s own phase', async () => {
    const a = await approvedResident(admin, { phase: 'Phase 1' });
    const b = await approvedResident(admin, { phase: 'Phase 4A' });
    const ca = await rpc(a.uid, 'get_calendar');
    expect(ca).toHaveLength(8);
    expect(ca[0].date).toBe(TODAY);
    expect(ca[7].date).toBe('2026-12-17');
    expect(ca[0]).toMatchObject({ availability: 'open', remaining: 100, full_price: 3000, half_price: 1800 });
    const cb = await rpc(b.uid, 'get_calendar');
    expect(cb[0]).toMatchObject({ full_price: 3500, half_price: 2000 });
  });

  it('per-day phase price override applies only to that phase and day', async () => {
    const a = await approvedResident(admin, { phase: 'Phase 1' });
    await rpc(admin, 'admin_set_day_phase_price', { p_date: TOMORROW, p_phase_id: await phaseId('Phase 1'), p_full_price: 3200, p_half_price: 1900 });
    const c = await rpc(a.uid, 'get_calendar');
    expect(c[0].full_price).toBe(3000);
    expect(c[1]).toMatchObject({ full_price: 3200, half_price: 1900 });
    await rpc(admin, 'admin_set_day_phase_price', { p_date: TOMORROW, p_phase_id: await phaseId('Phase 1'), p_full_price: null, p_half_price: null });
    expect((await rpc(a.uid, 'get_calendar'))[1].full_price).toBe(3000);
  });

  it('pending residents cannot see the calendar or book', async () => {
    const uid = await createUser();
    await rpc(uid, 'register_household', { p_name: 'Pending Person', p_phone: '03009999999', p_phase_id: await phaseId('Phase 1'), p_street: '1', p_house_number: '1' });
    await expectError(rpc(uid, 'get_calendar'), 'NOT_APPROVED');
    await expectError(book(uid), 'NOT_APPROVED');
  });
});

describe('booking rules', () => {
  it('assigns queue numbers, snapshots the price and returns a window', async () => {
    const a = await approvedResident(admin);
    const b = await approvedResident(admin);
    const b1 = await book(a.uid);
    const b2 = await book(b.uid, TOMORROW, 'half', 1800);
    expect(b1).toMatchObject({ queue_number: 1, price: 3000, status: 'booked', people_ahead: 0, tanker_type: 'full' });
    expect(b2).toMatchObject({ queue_number: 2, price: 1800, people_ahead: 1 });
    // default 07:00 start, 15 min per delivery, 1 vehicle => #2 at 07:15-07:30 Karachi
    expect(new Date(b1.window_start).toISOString()).toBe('2026-12-11T02:00:00.000Z');
    expect(new Date(b2.window_start).toISOString()).toBe('2026-12-11T02:15:00.000Z');
    expect(new Date(b2.window_end).toISOString()).toBe('2026-12-11T02:30:00.000Z');
    // A later price change never alters the existing booking.
    await setPrices(admin, 'Phase 1', 4000, 2500);
    const mine = await rpc(a.uid, 'get_my_bookings', { p_scope: 'upcoming' });
    expect(mine[0].price).toBe(3000);
  });

  it('idempotency key: a retry returns the same booking, never a duplicate', async () => {
    const a = await approvedResident(admin);
    const key = uuid();
    const x = await book(a.uid, TOMORROW, 'full', 3000, key);
    const y = await book(a.uid, TOMORROW, 'full', 3000, key);
    expect(y.id).toBe(x.id);
    await expectError(book(a.uid, TOMORROW, 'half', 1800, key), 'IDEMPOTENCY_KEY_REUSED');
    expect((await sql(`select booked_count from public.day_plans where date = $1`, [TOMORROW])).rows[0].booked_count).toBe(1);
  });

  it('rejects a stale price with PRICE_CHANGED and the new price', async () => {
    const a = await approvedResident(admin);
    await setPrices(admin, 'Phase 1', 3300, 1800);
    const e = await expectError(book(a.uid, TOMORROW, 'full', 3000), 'PRICE_CHANGED');
    expect(e.detail).toBe('3300');
    await book(a.uid, TOMORROW, 'full', 3300);
  });

  it('refuses booking when the phase price is not set', async () => {
    const a = await approvedResident(admin, { phase: 'Phase 2' });
    await expectError(book(a.uid, TOMORROW, 'full', 0), 'PRICE_NOT_SET');
  });

  it('enforces date range, pause, cutoff and daily limit', async () => {
    const a = await approvedResident(admin);
    await expectError(book(a.uid, '2026-12-09'), 'DATE_OUT_OF_RANGE');
    await expectError(book(a.uid, '2026-12-18'), 'DATE_OUT_OF_RANGE');
    await book(a.uid, '2026-12-17');

    await plan(TOMORROW, { p_status: 'paused', p_note: 'Eid holiday' });
    await expectError(book(a.uid), 'DAY_PAUSED');
    const cal = await rpc(a.uid, 'get_calendar');
    expect(cal[1]).toMatchObject({ availability: 'paused', note: 'Eid holiday' });
    await plan(TOMORROW, { p_status: 'open' });

    await book(a.uid); await book(a.uid);
    await expectError(book(a.uid), 'DAILY_LIMIT_REACHED');

    setNow('2026-12-10T12:00:00Z'); // 17:00 Karachi = default cutoff
    await expectError(book(a.uid, TODAY), 'CUTOFF_PASSED');
    expect((await rpc(a.uid, 'get_calendar'))[0].availability).toBe('closed');
  });

  it('unlimited daily bookings when the limit is 0', async () => {
    await rpc(admin, 'admin_update_config', { p_config: { max_bookings_per_household_per_day: 0 } });
    const a = await approvedResident(admin);
    for (let i = 0; i < 4; i++) await book(a.uid);
    expect((await rpc(a.uid, 'get_my_bookings', { p_scope: 'upcoming' }))).toHaveLength(4);
  });

  it('day closes when full and reopens after a cancellation; numbers are never reused', async () => {
    await plan(TOMORROW, { p_capacity: 3 });
    const r = await Promise.all([1, 2, 3, 4].map(() => approvedResident(admin)));
    const b1 = await book(r[0].uid); await book(r[1].uid); const b3 = await book(r[2].uid);
    await expectError(book(r[3].uid), 'DAY_FULL');
    expect((await rpc(r[3].uid, 'get_calendar'))[1]).toMatchObject({ availability: 'full', remaining: 0 });

    const c = await rpc(r[0].uid, 'cancel_booking', { p_booking_id: b1.id, p_reason: 'Not needed' });
    expect(c.status).toBe('cancelled');
    expect(c.window_start).toBeNull();
    const b4 = await book(r[3].uid);
    expect(b4.queue_number).toBe(4);                // #1 retired forever
    const mine3 = (await rpc(r[2].uid, 'get_my_bookings', { p_scope: 'upcoming' }))[0];
    expect(mine3.id).toBe(b3.id);
    expect(mine3.people_ahead).toBe(1);             // only #2 is ahead now
    expect(new Date(mine3.window_start).toISOString()).toBe('2026-12-11T02:15:00.000Z'); // moved up a slot
  });

  it('lowering capacity below booked count keeps bookings and shows full', async () => {
    const a = await approvedResident(admin); const b = await approvedResident(admin);
    await book(a.uid); await book(b.uid);
    const p = await plan(TOMORROW, { p_capacity: 1 });
    expect(p).toMatchObject({ availability: 'full', booked_count: 2, remaining: 0 });
  });

  it('vehicles run in parallel: windows advance once per vehicle group', async () => {
    await plan(TOMORROW, { p_vehicles: 2, p_minutes_per_delivery: 30 });
    const rs = await Promise.all([1, 2, 3].map(() => approvedResident(admin)));
    const w = [];
    for (const r of rs) w.push(new Date((await book(r.uid)).window_start).toISOString());
    expect(w).toEqual(['2026-12-11T02:00:00.000Z', '2026-12-11T02:00:00.000Z', '2026-12-11T02:30:00.000Z']);
  });

  it('today\'s window is pushed later when the plant runs behind', async () => {
    const rs = await Promise.all([1, 2, 3].map(() => approvedResident(admin)));
    setNow('2026-12-10T01:00:00Z'); // 06:00 Karachi
    for (const r of rs) await book(r.uid, TODAY);
    setNow('2026-12-10T05:00:00Z'); // 10:00 Karachi, nothing delivered yet
    const third = (await rpc(rs[2].uid, 'get_my_bookings', { p_scope: 'upcoming' }))[0];
    expect(third.people_ahead).toBe(2);
    expect(new Date(third.window_start).toISOString()).toBe('2026-12-10T05:30:00.000Z'); // now + 2 x 15 min
  });

  it('resident cancellation rules: own booking only, before cutoff, not after dispatch', async () => {
    const a = await approvedResident(admin); const b = await approvedResident(admin);
    const x = await book(a.uid, TODAY);
    await expectError(rpc(b.uid, 'cancel_booking', { p_booking_id: x.id }), 'NOT_FOUND');
    await rpc(admin, 'admin_set_booking_status', { p_booking_id: x.id, p_status: 'dispatched' });
    await expectError(rpc(a.uid, 'cancel_booking', { p_booking_id: x.id }), 'CANNOT_CANCEL');
    const y = await book(a.uid, TODAY);
    setNow('2026-12-10T12:30:00Z');
    await expectError(rpc(a.uid, 'cancel_booking', { p_booking_id: y.id }), 'CUTOFF_PASSED_CONTACT_PLANT');
    expect((await rpc(a.uid, 'get_my_bookings', { p_scope: 'upcoming' }))[1].can_cancel).toBe(false);
  });

  it('suspended residents cannot book but can still cancel', async () => {
    const a = await approvedResident(admin);
    const x = await book(a.uid);
    await rpc(admin, 'admin_suspend_household', { p_id: a.householdId, p_reason: 'Dues unpaid' });
    await expectError(book(a.uid), 'ACCOUNT_SUSPENDED');
    await rpc(a.uid, 'cancel_booking', { p_booking_id: x.id });
  });
});

describe('admin booking on behalf of a household', () => {
  it('books phone orders with the next number and can override a full day (audited)', async () => {
    await plan(TOMORROW, { p_capacity: 1 });
    const a = await approvedResident(admin);
    const off = await rpc(admin, 'admin_create_household', { p_name: 'Phone Customer', p_phone: '03331112222',
      p_phase_id: await phaseId('Phase 1'), p_street: '3', p_house_number: '9' });
    await book(a.uid);
    await expectError(rpc(admin, 'admin_create_booking', { p_household_id: off.id, p_date: TOMORROW, p_tanker_type: 'full' }), 'DAY_FULL');
    const x = await rpc(admin, 'admin_create_booking', { p_household_id: off.id, p_date: TOMORROW, p_tanker_type: 'half', p_override: true, p_note: 'Called at 9am' });
    expect(x).toMatchObject({ queue_number: 2, price: 1800, created_via: 'admin' });
    const audit = await sql(`select metadata from public.audit_log where action = 'booking.create_for_household'`);
    expect(audit.rows[0].metadata.override).toBe(true);
  });
});

describe('concurrency (busy day)', () => {
  it('150 simultaneous bookings on a 100-slot day: exactly 100 succeed with numbers 1..100', async () => {
    await rpc(admin, 'admin_update_config', { p_config: { max_bookings_per_household_per_day: 0 } });
    const residents = await Promise.all(Array.from({ length: 30 }, () => approvedResident(admin)));
    const attempts = Array.from({ length: 150 }, (_, i) => book(residents[i % 30].uid).then(
      (b) => ({ ok: true as const, n: b.queue_number as number }),
      (e) => ({ ok: false as const, code: e.code as string })));
    const results = await Promise.all(attempts);
    const ok = results.filter((r) => r.ok) as { n: number }[];
    const failed = results.filter((r) => !r.ok) as { code: string }[];
    expect(ok).toHaveLength(100);
    expect(failed.every((f) => f.code === 'DAY_FULL')).toBe(true);
    expect(ok.map((r) => r.n).sort((a, b) => a - b)).toEqual(Array.from({ length: 100 }, (_, i) => i + 1));
    const dp = (await sql(`select booked_count, last_queue_number from public.day_plans where date = $1`, [TOMORROW])).rows[0];
    expect(dp).toEqual({ booked_count: 100, last_queue_number: 100 });
  });

  it('concurrent retries with one idempotency key create exactly one booking', async () => {
    const a = await approvedResident(admin);
    const key = uuid();
    const res = await Promise.all(Array.from({ length: 10 }, () => book(a.uid, TOMORROW, 'full', 3000, key)));
    expect(new Set(res.map((r) => r.id)).size).toBe(1);
    expect((await sql(`select count(*)::int n from public.bookings`)).rows[0].n).toBe(1);
  });
});
