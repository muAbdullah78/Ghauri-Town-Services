// Service announcements and the admin money overview (migration 20261204001000).
import { describe, it, expect, beforeEach } from 'vitest';
import { rpc, sql, resetDb, makeAdmin, setNow, approvedResident, setPrices, uuid, expectError, phaseId } from '../support/db';

let admin: string;

beforeEach(async () => {
  setNow('2026-05-10T04:00:00Z');
  await resetDb();
  admin = await makeAdmin();
  await setPrices(admin, 'Phase 1', 3000, 1800);
});

const announce = (args: Record<string, unknown> = {}) => rpc(admin, 'admin_create_announcement', {
  p_title: 'No deliveries Friday', p_body: 'Motor repair. Deliveries resume Saturday 7 AM.', p_tone: 'warning',
  p_show_until: '2026-05-15', p_notify: true, ...args,
});

describe('announcements', () => {
  it('reaches every resident with the app and shows until its last day', async () => {
    const a = await approvedResident(admin);
    const b = await approvedResident(admin);
    // An offline household (added by the plant, no app) cannot be notified.
    await rpc(admin, 'admin_create_household', {
      p_name: 'Offline Family', p_phone: '03009998877', p_phase_id: await phaseId('Phase 1'), p_street: '9', p_house_number: '9', p_portion: null,
    });

    const n = await announce();
    expect(n.notified).toBe(2);
    const kinds = await sql(`select user_id, title from public.notifications where kind = 'announcement' order by user_id`);
    expect(kinds.rows.map((r) => r.user_id).sort()).toEqual([a.uid, b.uid].sort());

    const live = await rpc(a.uid, 'get_announcements');
    expect(live).toHaveLength(1);
    expect(live[0]).toMatchObject({ title: 'No deliveries Friday', tone: 'warning' });

    setNow('2026-05-15T18:00:00Z'); // 11 PM on the 15th in Pakistan: still the last day
    expect(await rpc(a.uid, 'get_announcements')).toHaveLength(1);
    setNow('2026-05-15T20:00:00Z'); // 1 AM on the 16th
    expect(await rpc(a.uid, 'get_announcements')).toHaveLength(0);
    const all = await rpc(admin, 'admin_list_announcements');
    expect(all[0].live).toBe(false);
  });

  it('can be taken down early, and quietly posted without a push', async () => {
    const a = await approvedResident(admin);
    const n = await announce({ p_notify: false });
    expect(n.notified).toBe(0);
    expect((await sql(`select count(*)::int c from public.notifications where kind = 'announcement'`)).rows[0].c).toBe(0);
    await rpc(admin, 'admin_end_announcement', { p_id: n.id });
    await rpc(admin, 'admin_end_announcement', { p_id: n.id }); // second tap is harmless
    expect(await rpc(a.uid, 'get_announcements')).toHaveLength(0);
    const log = await sql(`select action from public.audit_log where entity_id = $1 order by id`, [n.id]);
    expect(log.rows.map((r) => r.action)).toEqual(['announcement.create', 'announcement.end']);
  });

  it('validates input and is admin-only', async () => {
    const a = await approvedResident(admin);
    await expectError(rpc(a.uid, 'admin_create_announcement', { p_title: 'Hi', p_body: 'Hello there' }), 'NOT_ADMIN');
    await expectError(announce({ p_title: ' ' }), 'INVALID_TITLE');
    await expectError(announce({ p_body: 'x'.repeat(501) }), 'INVALID_MESSAGE');
    await expectError(announce({ p_tone: 'loud' }), 'INVALID_INPUT');
    await expectError(announce({ p_show_until: '2026-05-09' }), 'INVALID_RANGE');
    for (let i = 0; i < 5; i++) await announce({ p_notify: false });
    await expectError(announce({ p_notify: false }), 'TOO_MANY_ANNOUNCEMENTS');
    await expectError(rpc(null, 'get_announcements', {}, 'anon'), 'permission denied for function get_announcements');
  });
});

describe('money overview', () => {
  it('ages unpaid charges oldest-first and splits collected vs owed', async () => {
    const a = await approvedResident(admin);
    const b = await approvedResident(admin);
    await rpc(admin, 'admin_set_opening_balance', { p_household_id: a.householdId, p_amount: 1000, p_note: 'Notebook' });
    const bk = await rpc(a.uid, 'create_booking', { p_date: '2026-05-11', p_tanker_type: 'full', p_expected_price: 3000, p_idempotency_key: uuid() });
    setNow('2026-05-11T05:00:00Z');
    await rpc(admin, 'admin_set_booking_status', { p_booking_id: bk.id, p_status: 'delivered' });
    // A charge entered by mistake and cancelled must not count anywhere.
    const wrong = await rpc(admin, 'admin_add_manual_charge', { p_household_id: a.householdId, p_amount: 700, p_reason: 'Typo' });
    await rpc(admin, 'admin_void_entry', { p_entry_id: wrong.id, p_reason: 'Entered by mistake' });

    setNow('2026-06-05T05:00:00Z');
    await rpc(admin, 'admin_record_payment', { p_household_id: a.householdId, p_amount: 2000, p_method: 'cash' });
    await rpc(admin, 'admin_record_payment', { p_household_id: b.householdId, p_amount: 500, p_method: 'online' });

    setNow('2026-07-20T05:00:00Z');
    const f = await rpc(admin, 'admin_finance_overview');

    expect(f.outstanding).toEqual({ owed_total: 2000, owed_households: 1, advance_total: 500, advance_households: 1 });
    // Rs 2,000 still owed comes from the 11 May delivery (the older opening balance counts as paid first): 70 days.
    expect(f.aging).toEqual({ d0_30: 0, d31_60: 0, d61_90: 2000, d90_plus: 0 });
    expect(f.oldest_dues).toHaveLength(1);
    expect(f.oldest_dues[0]).toMatchObject({ id: a.householdId, balance: 2000, oldest_unpaid: '2026-05-11', days: 70, last_payment_date: '2026-06-05' });

    expect(f.month).toMatchObject({ from: '2026-07-01', billed: 0, collected: 0 });
    expect(f.last_month).toMatchObject({ from: '2026-06-01', billed: 0, collected: 2500 });
    expect(f.trend).toHaveLength(6);
    const may = f.trend.find((t: { month: string }) => t.month === '2026-05-01');
    expect(may).toMatchObject({ billed: 3000, collected: 0 });
    expect(f.by_phase).toEqual([{ phase_name: 'Phase 1', households: 1, owed: 2000 }]);
    expect(f.households).toMatchObject({ approved: 2, pending: 0, without_app: 0 });
  });

  it('counts this month\'s deliveries and money, and is admin-only', async () => {
    const a = await approvedResident(admin);
    const bk = await rpc(a.uid, 'create_booking', { p_date: '2026-05-11', p_tanker_type: 'half', p_expected_price: 1800, p_idempotency_key: uuid() });
    const bk2 = await rpc(a.uid, 'create_booking', { p_date: '2026-05-11', p_tanker_type: 'full', p_expected_price: 3000, p_idempotency_key: uuid() });
    await rpc(a.uid, 'cancel_booking', { p_booking_id: bk2.id, p_reason: null });
    setNow('2026-05-11T05:00:00Z');
    await rpc(admin, 'admin_set_booking_status', { p_booking_id: bk.id, p_status: 'delivered', p_cash_collected: 1000 });

    const f = await rpc(admin, 'admin_finance_overview');
    expect(f.deliveries).toEqual({ delivered: 1, full: 0, half: 1, cancelled: 1 });
    expect(f.month).toMatchObject({ billed: 1800, collected: 1000, collected_cash: 1000, collected_online: 0 });
    expect(f.aging.d0_30).toBe(800);
    await expectError(rpc(a.uid, 'admin_finance_overview'), 'NOT_ADMIN');
  });
});
