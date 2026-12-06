// Regression tests for the pre-release audit fixes (migration 20261204000900_audit_fixes.sql).
import { describe, it, expect, beforeEach } from 'vitest';
import { rpc, sql, sqlAs, resetDb, makeAdmin, setNow, approvedResident, setPrices, uuid, expectError } from '../support/db';

let admin: string;

beforeEach(async () => {
  setNow('2026-05-10T04:00:00Z');
  await resetDb();
  admin = await makeAdmin();
  await setPrices(admin, 'Phase 1', 3000, 1800);
});

const kinds = async (uid: string) =>
  (await sql(`select kind from public.notifications where user_id = $1 order by id`, [uid])).rows.map((r) => r.kind);
const balance = async (uid: string) => (await rpc(uid, 'get_my_khata')).balance;

describe('period lock covers later invoices', () => {
  it('an entry from May is reversed (not voided) once June is invoiced, so June still matches', async () => {
    const a = await approvedResident(admin);
    const pay = await rpc(admin, 'admin_record_payment', { p_household_id: a.householdId, p_amount: 500, p_method: 'cash' });
    setNow('2026-06-10T04:00:00Z');
    await rpc(admin, 'admin_add_manual_charge', { p_household_id: a.householdId, p_amount: 2000, p_reason: 'Pipe repair' });
    setNow('2026-07-05T04:00:00Z');
    await rpc(admin, 'admin_generate_invoices', { p_month: '2026-06-01' });
    const inv = (await sql(`select opening_balance, closing_balance from public.invoices where household_id = $1`, [a.householdId])).rows[0];
    expect(Number(inv.opening_balance)).toBe(-500);

    const r = await rpc(admin, 'admin_void_entry', { p_entry_id: pay.id, p_reason: 'Entered twice' });
    expect(r.reversal_entry_id).not.toBeNull();
    const orig = (await sql(`select status, reversed_at from public.ledger_entries where id = $1`, [pay.id])).rows[0];
    expect(orig.status).toBe('posted'); // June's opening balance (computed from posted May entries) is unchanged
    expect(orig.reversed_at).not.toBeNull();
    const june = await sql(
      `select coalesce(sum(amount),0)::int s from public.ledger_entries where household_id = $1 and status = 'posted' and entry_date < '2026-06-01'`,
      [a.householdId]);
    expect(june.rows[0].s).toBe(Number(inv.opening_balance));
    expect(await balance(a.uid)).toBe(2000); // 2000 charge, payment cancelled
    expect(await kinds(a.uid)).toContain('ledger_corrected');
  });
});

describe('undoing a delivery', () => {
  it('reverses the charge AND the cash recorded at the door', async () => {
    const a = await approvedResident(admin);
    const b = await rpc(a.uid, 'create_booking', { p_date: '2026-05-11', p_tanker_type: 'full', p_expected_price: 3000, p_idempotency_key: uuid() });
    await rpc(admin, 'admin_set_booking_status', { p_booking_id: b.id, p_status: 'delivered', p_cash_collected: 3000 });
    expect(await balance(a.uid)).toBe(0);
    await rpc(admin, 'admin_set_booking_status', { p_booking_id: b.id, p_status: 'dispatched' });
    expect(await balance(a.uid)).toBe(0);
    const live = await sql(
      `select count(*)::int n from public.ledger_entries where booking_id = $1 and status = 'posted' and reversed_at is null and reverses_entry_id is null`,
      [b.id]);
    expect(live.rows[0].n).toBe(0);
    expect(await kinds(a.uid)).toContain('booking_undelivered');

    // Delivering again charges once and records the new cash once.
    await rpc(admin, 'admin_set_booking_status', { p_booking_id: b.id, p_status: 'delivered', p_cash_collected: 1000 });
    expect(await balance(a.uid)).toBe(2000);
  });

  it('keeps a payment that was approved from a claim for the same booking', async () => {
    const a = await approvedResident(admin);
    const b = await rpc(a.uid, 'create_booking', { p_date: '2026-05-11', p_tanker_type: 'full', p_expected_price: 3000, p_idempotency_key: uuid() });
    const claim = await rpc(a.uid, 'submit_payment_claim', {
      p_method: 'cash', p_amount: 3000, p_transaction_ref: null, p_screenshot_path: null, p_booking_id: b.id, p_note: null,
      p_idempotency_key: uuid() });
    await rpc(admin, 'admin_approve_claim', { p_claim_id: claim.id });
    await rpc(admin, 'admin_set_booking_status', { p_booking_id: b.id, p_status: 'delivered' });
    await rpc(admin, 'admin_set_booking_status', { p_booking_id: b.id, p_status: 'dispatched' });
    expect(await balance(a.uid)).toBe(-3000); // advance stays: the resident really paid
  });
});

describe('residents hear about every khata change', () => {
  it('adjustment and opening balance notify the resident', async () => {
    const a = await approvedResident(admin);
    await rpc(admin, 'admin_set_opening_balance', { p_household_id: a.householdId, p_amount: 4500, p_note: 'Notebook' });
    await rpc(admin, 'admin_add_adjustment', { p_household_id: a.householdId, p_amount: -500, p_reason: 'Late delivery discount' });
    const k = await kinds(a.uid);
    expect(k).toContain('opening_balance_set');
    expect(k).toContain('adjustment_added');
    const body = (await sql(`select body from public.notifications where user_id = $1 and kind = 'adjustment_added'`, [a.uid])).rows[0].body;
    expect(body).toContain('taken off');
  });

  it('invoice notification says "advance" for a credit balance', async () => {
    const a = await approvedResident(admin);
    await rpc(admin, 'admin_record_payment', { p_household_id: a.householdId, p_amount: 1500, p_method: 'online' });
    setNow('2026-06-02T04:00:00Z');
    await rpc(admin, 'admin_generate_invoices', { p_month: '2026-05-01' });
    const body = (await sql(`select body from public.notifications where user_id = $1 and kind = 'invoice_ready'`, [a.uid])).rows[0].body;
    expect(body).toContain('Advance (credit): Rs 1,500');
    expect(body).not.toContain('-');
  });
});

describe('registration', () => {
  it('submitting twice from the same account returns the profile, not PHONE_IN_USE', async () => {
    const uid = (await sql(`insert into auth.users (email) values ('x@test.local') returning id`)).rows[0].id;
    const pid = (await sql(`select id from public.phases where name = 'Phase 2'`)).rows[0].id;
    const args = { p_name: 'Ali Raza', p_phone: '03005550001', p_phase_id: pid, p_street: '4', p_house_number: '12', p_portion: null };
    const [x, y] = await Promise.all([rpc(uid, 'register_household', args), rpc(uid, 'register_household', args)]);
    expect(x.household.status).toBe('pending');
    expect(y.household.status).toBe('pending');
  });
});

describe('storage limits and housekeeping', () => {
  it('caps uploads at 20 per household per 24 hours', async () => {
    const a = await approvedResident(admin);
    for (let i = 0; i < 20; i++) {
      await sqlAs(a.uid, `insert into storage.objects (bucket_id, name) values ('payment-proofs', $1)`, [`${a.householdId}/${uuid()}.jpg`]);
    }
    await expect(sqlAs(a.uid, `insert into storage.objects (bucket_id, name) values ('payment-proofs', $1)`, [`${a.householdId}/${uuid()}.jpg`]))
      .rejects.toThrow(/row-level security/);
  });

  it('lists expired and orphaned screenshots for the service role only', async () => {
    const a = await approvedResident(admin);
    const old = `${a.householdId}/${uuid()}.jpg`;
    const fresh = `${a.householdId}/${uuid()}.jpg`;
    const orphan = `${a.householdId}/${uuid()}.jpg`;
    for (const p of [old, fresh, orphan]) await sql(`insert into storage.objects (bucket_id, name) values ('payment-proofs', $1)`, [p]);
    await sql(`update storage.objects set created_at = now() - interval '2 days' where name = $1`, [orphan]);
    for (const p of [old, fresh]) {
      const c = await rpc(a.uid, 'submit_payment_claim', {
        p_method: 'online', p_amount: 100, p_transaction_ref: null, p_screenshot_path: p, p_booking_id: null, p_note: null,
        p_idempotency_key: uuid() });
      await rpc(admin, 'admin_reject_claim', { p_claim_id: c.id, p_reason: 'Not received' });
    }
    await sql(`update public.payment_claims set reviewed_at = now() - interval '91 days' where screenshot_path = $1`, [old]);

    await expectError(rpc(a.uid, 'service_expired_screenshots', {}), 'permission denied for function service_expired_screenshots');
    const listed: string[] = await rpc(null, 'service_expired_screenshots', {}, 'service_role');
    expect(listed.sort()).toEqual([old, orphan].sort());

    expect(await rpc(null, 'service_mark_screenshots_deleted', { p_paths: JSON.stringify([old, orphan]) }, 'service_role')).toBe(1);
    const c = await sql(`select screenshot_deleted_at from public.payment_claims where screenshot_path = $1`, [old]);
    expect(c.rows[0].screenshot_deleted_at).not.toBeNull();
  });
});
