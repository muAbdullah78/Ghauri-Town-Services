import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { approvedResident, makeAdmin, phaseId, resetDb, rpc, setNow, setPrices, sql, sqlAs, uuid } from '../support/db';

// Real timestamps (ledger created_at, deletion time) come from the database clock, so the fake clock is set
// relative to the real time.
const DAY = 86_400_000;
const daysFromNow = (d: number) => new Date(Date.now() + d * DAY).toISOString();
const pkDate = (iso: string) => new Date(new Date(iso).getTime() + 5 * 3_600_000).toISOString().slice(0, 10);

const erase = () => sql(`select private.erase_settled_households() as n`).then((r) => r.rows[0].n as number);
const del = (uid: string) =>
  sqlAs(null, `select private.delete_household_account($1) as r`, [uid], 'service_role').then((r) => r!.rows[0].r);
const household = (id: string) => sql(`select * from public.households where id = $1`, [id]).then((r) => r.rows[0]);

describe('households kept for unpaid dues are erased once settled', () => {
  let admin: string;
  beforeEach(async () => {
    setNow(null);
    await resetDb();
    admin = await makeAdmin();
  });
  afterEach(() => setNow(null));

  /** A resident who deletes their app account while owing 700. */
  async function retained(opts: { phase?: string } = {}) {
    const a = await approvedResident(admin, opts);
    await rpc(admin, 'admin_add_manual_charge', { p_household_id: a.householdId, p_amount: 700, p_reason: 'Dues', p_idempotency_key: uuid() });
    expect((await del(a.uid)).outcome).toBe('retained_dues');
    return a;
  }
  const pay = (householdId: string, amount: number) => rpc(admin, 'admin_record_payment', {
    p_household_id: householdId, p_amount: amount, p_method: 'cash', p_idempotency_key: uuid() });

  it('keeps the record while money is owed, and for 30 quiet days after it is settled', async () => {
    const a = await retained();
    setNow(daysFromNow(60));
    expect(await erase()).toBe(0);                           // still owes 700
    setNow(null);
    await pay(a.householdId, 700);                           // settled today
    setNow(daysFromNow(29));
    expect(await erase()).toBe(0);                           // settled, but a payment 29 days ago
    expect((await household(a.householdId)).status).toBe('approved');
  });

  it('erases personal data 30 days after settlement, like an immediate deletion', async () => {
    const a = await retained();
    await sql(`insert into storage.objects (bucket_id, name) values ('payment-proofs', $1)`, [`${a.householdId}/p.jpg`]);
    await sql(`insert into public.payment_claims (household_id, method, amount, transaction_ref, screenshot_path, note, status, idempotency_key)
               values ($1, 'online', 700, 'TX-1', $2, 'my note', 'withdrawn', $3)`, [a.householdId, `${a.householdId}/p.jpg`, uuid()]);
    await sql(`insert into public.invoices (household_id, month, seq, invoice_number, opening_balance, charges_total, payments_total,
                 adjustments_total, closing_balance, items, household_snapshot, plant_snapshot)
               values ($1, '2026-11-01', 1, 'INV-TEST-1', 0, 700, 0, 0, 700, '[]',
                       '{"name":"Resident X","phone":"+923001234567"}', '{}')`, [a.householdId]);
    await pay(a.householdId, 700);

    // Before erasing, the screenshot of a household that is not deleted is not listed.
    expect(await rpc(null, 'service_expired_screenshots', {}, 'service_role')).toEqual([]);

    setNow(daysFromNow(31));
    expect(await erase()).toBe(1);
    const h = await household(a.householdId);
    expect(h).toMatchObject({ status: 'deleted', name: 'Deleted household', phone: null, street: '-', house_number: '-',
                              portion: null, admin_notes: null, auth_user_id: null });
    const claim = (await sql(`select transaction_ref, note from public.payment_claims where household_id = $1`, [a.householdId])).rows[0];
    expect(claim).toEqual({ transaction_ref: null, note: null });
    const inv = (await sql(`select household_snapshot from public.invoices where household_id = $1`, [a.householdId])).rows[0];
    expect(inv.household_snapshot).toEqual({ name: 'Deleted household' });
    const audit = await sql(`select actor_role from public.audit_log where action = 'account.erase_settled' and entity_id = $1`, [a.householdId]);
    expect(audit.rows).toEqual([{ actor_role: 'system' }]);

    // The khata totals stay (balance 0); the maintenance function now removes the screenshot.
    expect((await sql(`select private.balance($1)::int as b`, [a.householdId])).rows[0].b).toBe(0);
    expect(await rpc(null, 'service_expired_screenshots', {}, 'service_role')).toEqual([`${a.householdId}/p.jpg`]);

    // Running again changes nothing.
    expect(await erase()).toBe(0);
  });

  it('a payment or charge in the last 30 days keeps the record, even long after the deletion', async () => {
    const a = await retained();
    await pay(a.householdId, 700);
    await sql(`update public.households set app_account_deleted_at = now() - interval '90 days' where id = $1`, [a.householdId]);
    setNow(daysFromNow(25));
    expect(await erase()).toBe(0);
    setNow(daysFromNow(31));
    expect(await erase()).toBe(1);
  });

  it('a household the plant still serves by phone (open booking) is kept', async () => {
    await setPrices(admin, 'Phase 3', 3000, 1800);
    const a = await retained({ phase: 'Phase 3' });
    await pay(a.householdId, 3700);                          // paid the dues and the next tanker in advance
    const tomorrow = pkDate(daysFromNow(1));
    await rpc(admin, 'admin_create_booking', { p_household_id: a.householdId, p_date: tomorrow, p_tanker_type: 'full', p_override: true });
    setNow(daysFromNow(60));
    expect(await erase()).toBe(0);
    expect((await household(a.householdId)).status).toBe('approved');
  });

  it('never touches households that did not delete an app account', async () => {
    const active = await approvedResident(admin);
    const offline = await rpc(admin, 'admin_create_household', {
      p_name: 'Offline Family', p_phone: '03001119999', p_phase_id: await phaseId('Phase 2'), p_street: '9', p_house_number: '9',
      p_portion: null, p_admin_notes: null,
    });
    await sql(`update public.households set created_at = now() - interval '400 days'`);
    setNow(daysFromNow(400));
    expect(await erase()).toBe(0);
    expect((await household(active.householdId)).status).toBe('approved');
    expect((await household(offline.id)).status).toBe('approved');
  });

  it('clients cannot run the erase step', async () => {
    const a = await approvedResident(admin);
    for (const uid of [a.uid, admin]) {
      await expect(sqlAs(uid, `select private.erase_settled_households()`)).rejects.toThrow(/permission denied/);
    }
  });
});
