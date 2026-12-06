import { describe, it, expect, beforeEach } from 'vitest';
import { pool, rpc, sql, sqlAs, resetDb, makeAdmin, expectError, setNow, approvedResident, setPrices, uuid, createUser, phaseId } from '../support/db';

const TOMORROW = '2026-12-11';
let admin: string;

beforeEach(async () => {
  setNow('2026-12-10T04:00:00Z');
  await resetDb();
  admin = await makeAdmin();
  await setPrices(admin, 'Phase 1', 3000, 1800);
});

const book = (uid: string) => rpc(uid, 'create_booking', { p_date: TOMORROW, p_tanker_type: 'full', p_expected_price: 3000, p_idempotency_key: uuid() });

describe('data isolation (RLS)', () => {
  it('a resident sees only their own rows in every table', async () => {
    const a = await approvedResident(admin); const b = await approvedResident(admin);
    const bb = await book(b.uid);
    await rpc(admin, 'admin_set_booking_status', { p_booking_id: bb.id, p_status: 'delivered' });
    await rpc(b.uid, 'submit_payment_claim', { p_method: 'cash', p_amount: 100, p_transaction_ref: null, p_screenshot_path: null,
      p_booking_id: null, p_note: null, p_idempotency_key: uuid() });
    await book(a.uid);
    for (const t of ['households', 'bookings', 'payment_claims', 'ledger_entries', 'notifications']) {
      const cols = t === 'households' ? 'id, auth_user_id' : '*';
      const r = await sqlAs(a.uid, `select ${cols} from public.${t}`);
      const foreign = r!.rows.filter((row: any) => (row.household_id ?? row.id) === b.householdId || row.user_id === b.uid);
      expect(foreign, t).toHaveLength(0);
    }
    expect((await sqlAs(a.uid, `select * from public.bookings`))!.rows).toHaveLength(1);
    expect((await sqlAs(a.uid, `select id, name, status from public.households`))!.rows).toHaveLength(1);
    // admin-only columns are not readable, even on the resident's own row
    await expect(sqlAs(a.uid, `select admin_notes from public.households`)).rejects.toThrow(/permission denied/);
  });

  it('residents cannot read audit log, admins, deletions, device tokens or day price overrides', async () => {
    const a = await approvedResident(admin);
    await rpc(a.uid, 'register_device_token', { p_token: 'token-abcdefghijk', p_platform: 'android' });
    expect((await sqlAs(a.uid, `select * from public.audit_log`))!.rows).toHaveLength(0);
    expect((await sqlAs(a.uid, `select * from public.admins`))!.rows).toHaveLength(0);
    expect((await sqlAs(a.uid, `select * from public.account_deletions`))!.rows).toHaveLength(0);
    await expectError(sqlAs(a.uid, `select * from public.device_tokens`), 'permission denied for table device_tokens');
    await expectError(sqlAs(a.uid, `select * from public.day_phase_prices`), 'permission denied for table day_phase_prices');
  });

  it('residents cannot read other phases\' prices directly', async () => {
    const a = await approvedResident(admin);
    await expectError(sqlAs(a.uid, `select full_price from public.phases`), 'permission denied for table phases');
    expect((await sqlAs(a.uid, `select id, name from public.phases`))!.rows.length).toBe(10);
  });

  it('no client can write any table directly', async () => {
    const a = await approvedResident(admin);
    const attempts = [
      `insert into public.ledger_entries (household_id, type, amount, description, entry_date) values ('${a.householdId}', 'payment', -999, 'x', current_date)`,
      `update public.households set status = 'approved'`,
      `update public.day_plans set capacity = 1000`,
      `delete from public.bookings`,
      `insert into public.admins (user_id, email) values ('${a.uid}', 'x')`,
      `update public.plant_config set plant_name = 'hacked'`,
    ];
    for (const q of attempts) await expect(sqlAs(a.uid, q), q).rejects.toThrow(/permission denied/);
  });

  it('anonymous users can call nothing', async () => {
    await expect(sqlAs(null, `select public.get_calendar()`, [], 'anon')).rejects.toThrow(/permission denied/);
    await expect(sqlAs(null, `select public.admin_dashboard()`, [], 'anon')).rejects.toThrow(/permission denied/);
    await expect(sqlAs(null, `select * from public.households`, [], 'anon')).rejects.toThrow(/permission denied/);
  });

  it('internal functions are not callable by clients', async () => {
    const a = await approvedResident(admin);
    await expect(sqlAs(a.uid, `select private.balance('${a.householdId}')`)).rejects.toThrow(/permission denied/);
    await expect(sqlAs(a.uid, `select private.delete_household_account('${a.uid}')`)).rejects.toThrow(/permission denied/);
    await expect(sqlAs(a.uid, `select private.generate_invoices('2026-11-01', null)`)).rejects.toThrow(/permission denied/);
  });

  it('a client cannot fake the clock (API requests ignore app.fake_now)', async () => {
    const a = await approvedResident(admin);
    const c = await pool.connect();
    try {
      await c.query('begin');
      // Exactly how PostgREST runs a request: connect as authenticator, switch to the user's role.
      await c.query('set local session authorization authenticator');
      await c.query('set local role authenticated');
      await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: a.uid, role: 'authenticated' })]);
      await c.query(`select set_config('app.fake_now', '2020-01-01T00:00:00Z', true)`);
      const r = await c.query('select public.get_calendar() as cal');
      const realToday = new Date(Date.now() + 5 * 3600_000).toISOString().slice(0, 10);
      expect(r.rows[0].cal[0].date).toBe(realToday);
    } finally {
      await c.query('rollback');
      c.release();
    }
  });

  it('audit log is append-only even for the database owner', async () => {
    const a = await approvedResident(admin);
    expect(a).toBeTruthy();
    await expect(sql(`update public.audit_log set action = 'x'`)).rejects.toThrow('AUDIT_LOG_IS_APPEND_ONLY');
    await expect(sql(`delete from public.audit_log`)).rejects.toThrow('AUDIT_LOG_IS_APPEND_ONLY');
  });

  it('storage: residents upload only into their own folder and read only their own proofs', async () => {
    const a = await approvedResident(admin); const b = await approvedResident(admin);
    await sqlAs(a.uid, `insert into storage.objects (bucket_id, name) values ('payment-proofs', $1)`, [`${a.householdId}/a.jpg`]);
    await expect(sqlAs(a.uid, `insert into storage.objects (bucket_id, name) values ('payment-proofs', $1)`, [`${b.householdId}/x.jpg`]))
      .rejects.toThrow(/row-level security/);
    await sqlAs(b.uid, `insert into storage.objects (bucket_id, name) values ('payment-proofs', $1)`, [`${b.householdId}/b.jpg`]);
    const seenByA = (await sqlAs(a.uid, `select name from storage.objects`))!.rows.map((r: any) => r.name);
    expect(seenByA).toEqual([`${a.householdId}/a.jpg`]);
    expect((await sqlAs(admin, `select name from storage.objects`))!.rows).toHaveLength(2);
  });

  it('pending residents cannot upload payment proofs', async () => {
    const uid = await createUser();
    const p = await rpc(uid, 'register_household', { p_name: 'New Person', p_phone: '03007777777', p_phase_id: await phaseId('Phase 1'), p_street: '1', p_house_number: '1' });
    await expect(sqlAs(uid, `insert into storage.objects (bucket_id, name) values ('payment-proofs', $1)`, [`${p.household.id}/x.jpg`]))
      .rejects.toThrow(/row-level security/);
  });
});

describe('account deletion', () => {
  const del = (uid: string) => sqlAs(null, `select private.delete_household_account($1) as r`, [uid], 'service_role').then((r) => r!.rows[0].r);

  it('zero balance: personal data anonymised, upcoming bookings cancelled, slot freed', async () => {
    const a = await approvedResident(admin);
    const b = await book(a.uid);
    await sql(`insert into storage.objects (bucket_id, name) values ('payment-proofs', $1)`, [`${a.householdId}/p.jpg`]);
    const c = await rpc(a.uid, 'submit_payment_claim', { p_method: 'online', p_amount: 100, p_transaction_ref: 'T1',
      p_screenshot_path: `${a.householdId}/p.jpg`, p_booking_id: null, p_note: null, p_idempotency_key: uuid() });
    await rpc(admin, 'admin_reject_claim', { p_claim_id: c.id, p_reason: 'Not received' });
    const r = await del(a.uid);
    expect(r.outcome).toBe('anonymised');
    expect(r.screenshot_paths).toEqual([`${a.householdId}/p.jpg`]);
    const h = (await sql(`select * from public.households where id = $1`, [a.householdId])).rows[0];
    expect(h).toMatchObject({ status: 'deleted', phone: null, name: 'Deleted household', auth_user_id: null });
    expect((await sql(`select status from public.bookings where id = $1`, [b.id])).rows[0].status).toBe('cancelled');
    expect((await sql(`select booked_count from public.day_plans where date = $1`, [TOMORROW])).rows[0].booked_count).toBe(0);
  });

  it('outstanding dues: login removed, debt record retained', async () => {
    const a = await approvedResident(admin);
    await rpc(admin, 'admin_add_manual_charge', { p_household_id: a.householdId, p_amount: 5000, p_reason: 'Old dues' });
    const r = await del(a.uid);
    expect(r).toMatchObject({ outcome: 'retained_dues', balance: 5000 });
    const h = (await sql(`select * from public.households where id = $1`, [a.householdId])).rows[0];
    expect(h.auth_user_id).toBeNull();
    expect(h.status).toBe('approved');
    expect(h.phone).toMatch(/^\+92/);
    expect(h.app_account_deleted_at).not.toBeNull();
  });

  it('pending registration is removed completely; admin accounts are refused', async () => {
    const uid = await createUser();
    const p = await rpc(uid, 'register_household', { p_name: 'Short Lived', p_phone: '03008888888', p_phase_id: await phaseId('Phase 1'), p_street: '1', p_house_number: '1' });
    expect((await del(uid)).outcome).toBe('removed_unapproved');
    expect((await sql(`select count(*)::int n from public.households where id = $1`, [p.household.id])).rows[0].n).toBe(0);
    await expectError(del(admin), 'ADMIN_ACCOUNT');
  });
});
