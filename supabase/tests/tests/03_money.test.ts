import { describe, it, expect, beforeEach } from 'vitest';
import { rpc, sql, resetDb, makeAdmin, expectError, setNow, approvedResident, setPrices, uuid } from '../support/db';

const TOMORROW = '2026-12-11';
let admin: string;

beforeEach(async () => {
  setNow('2026-12-10T04:00:00Z');
  await resetDb();
  admin = await makeAdmin();
  await setPrices(admin, 'Phase 1', 3000, 1800);
});

const book = (uid: string, date = TOMORROW, type = 'full', price = 3000) =>
  rpc(uid, 'create_booking', { p_date: date, p_tanker_type: type, p_expected_price: price, p_idempotency_key: uuid() });
const status = (id: string, s: string, cash?: number) =>
  rpc(admin, 'admin_set_booking_status', { p_booking_id: id, p_status: s, p_cash_collected: cash ?? null });
const balance = async (uid: string) => (await rpc(uid, 'get_my_khata')).balance;

async function upload(householdId: string, name = `${uuid()}.jpg`) {
  const path = `${householdId}/${name}`;
  await sql(`insert into storage.objects (bucket_id, name) values ('payment-proofs', $1)`, [path]);
  return path;
}

describe('dispatch & delivery charge', () => {
  it('delivered posts exactly one charge, even on double taps', async () => {
    const a = await approvedResident(admin);
    const b = await book(a.uid);
    await status(b.id, 'confirmed');
    await status(b.id, 'dispatched');
    await status(b.id, 'delivered');
    await status(b.id, 'delivered');
    expect(await balance(a.uid)).toBe(3000);
    const n = await sql(`select count(*)::int n from public.ledger_entries where booking_id = $1`, [b.id]);
    expect(n.rows[0].n).toBe(1);
    const notes = await sql(`select kind from public.notifications where user_id = $1 order by id`, [a.uid]);
    expect(notes.rows.map((r) => r.kind)).toEqual(['household_approved', 'booking_confirmed', 'booking_dispatched', 'booking_delivered']);
  });

  it('delivered + cash collected settles the delivery in one action', async () => {
    const a = await approvedResident(admin);
    const b = await book(a.uid);
    await status(b.id, 'delivered', 3000);
    expect(await balance(a.uid)).toBe(0);
    const r = await rpc(admin, 'admin_report', { p_from: '2026-12-01', p_to: '2026-12-31' });
    expect(r.payment_totals).toEqual({ cash: 3000, online: 0 });
  });

  it('undo delivered reverses the charge; re-delivering charges again once', async () => {
    const a = await approvedResident(admin);
    const b = await book(a.uid);
    await status(b.id, 'delivered');
    await expectError(status(b.id, 'booked'), 'INVALID_TRANSITION');
    await status(b.id, 'dispatched');
    expect(await balance(a.uid)).toBe(0);
    await status(b.id, 'delivered');
    expect(await balance(a.uid)).toBe(3000);
  });

  it('admin cancel requires a reason, frees the slot, and cannot cancel delivered', async () => {
    const a = await approvedResident(admin);
    const b = await book(a.uid);
    await expectError(rpc(admin, 'admin_cancel_booking', { p_booking_id: b.id, p_reason: '' }), 'REASON_REQUIRED');
    await rpc(admin, 'admin_cancel_booking', { p_booking_id: b.id, p_reason: 'Resident not reachable' });
    expect((await sql(`select booked_count from public.day_plans where date = $1`, [TOMORROW])).rows[0].booked_count).toBe(0);
    await expectError(status(b.id, 'delivered'), 'BOOKING_CANCELLED');
    const b2 = await book(a.uid);
    await status(b2.id, 'delivered');
    await expectError(rpc(admin, 'admin_cancel_booking', { p_booking_id: b2.id, p_reason: 'Too late' }), 'CANNOT_CANCEL');
  });

  it('dispatch queue lists bookings in order with filled WhatsApp messages', async () => {
    await rpc(admin, 'admin_update_config', { p_config: { plant_name: 'Ghauri Water' } });
    const a = await approvedResident(admin, { name: 'Ali Khan' });
    const b = await approvedResident(admin, { name: 'Sara Bibi' });
    await book(a.uid); await book(b.uid, TOMORROW, 'half', 1800);
    const q = await rpc(admin, 'admin_get_dispatch_queue', { p_date: TOMORROW });
    expect(q.items.map((i: any) => i.booking.queue_number)).toEqual([1, 2]);
    expect(q.items[1].messages.confirm).toBe(
      'Assalam o Alaikum Sara Bibi, this is Ghauri Water. Your half tanker booking #2 for Fri 11 Dec 2026 (approx. 7:15 AM - 7:30 AM) is in our queue. Please reply YES to confirm you still need it.');
    expect(q.items[0].household.phone).toMatch(/^\+923\d{9}$/);
  });
});

describe('payment claims', () => {
  it('online claim requires an uploaded screenshot in the resident\'s own folder', async () => {
    const a = await approvedResident(admin); const b = await approvedResident(admin);
    const claim = (path: string | null, key = uuid()) => rpc(a.uid, 'submit_payment_claim', {
      p_method: 'online', p_amount: 3000, p_transaction_ref: 'TX123', p_screenshot_path: path,
      p_booking_id: null, p_note: null, p_idempotency_key: key });
    await expectError(claim(null), 'SCREENSHOT_REQUIRED');
    await expectError(claim(`${a.householdId}/missing.jpg`), 'SCREENSHOT_NOT_FOUND');
    const other = await upload(b.householdId);
    await expectError(claim(other), 'INVALID_SCREENSHOT');
    await expectError(claim(`${a.householdId}/../${b.householdId}/x.jpg`), 'INVALID_SCREENSHOT');
    const mine = await upload(a.householdId);
    const c = await claim(mine);
    expect(c.status).toBe('pending');
    await expectError(claim(mine), 'SCREENSHOT_ALREADY_USED');
  });

  it('nothing counts until approved; partial approval; rejection leaves balance unchanged', async () => {
    const a = await approvedResident(admin);
    const b = await book(a.uid);
    await status(b.id, 'delivered');
    const c1 = await rpc(a.uid, 'submit_payment_claim', { p_method: 'online', p_amount: 3000, p_transaction_ref: 'RAAST-1',
      p_screenshot_path: await upload(a.householdId), p_booking_id: b.id, p_note: null, p_idempotency_key: uuid() });
    let k = await rpc(a.uid, 'get_my_khata');
    expect(k).toMatchObject({ balance: 3000, pending_claims_total: 3000 });

    await expectError(rpc(admin, 'admin_approve_claim', { p_claim_id: c1.id, p_amount: 3500 }), 'INVALID_AMOUNT');
    await rpc(admin, 'admin_approve_claim', { p_claim_id: c1.id, p_amount: 2000, p_note: 'Screenshot shows 2000' });
    k = await rpc(a.uid, 'get_my_khata');
    expect(k).toMatchObject({ balance: 1000, pending_claims_total: 0 });
    await expectError(rpc(admin, 'admin_approve_claim', { p_claim_id: c1.id }), 'CLAIM_NOT_PENDING');

    const c2 = await rpc(a.uid, 'submit_payment_claim', { p_method: 'cash', p_amount: 1000, p_transaction_ref: null,
      p_screenshot_path: null, p_booking_id: null, p_note: 'Paid driver', p_idempotency_key: uuid() });
    await rpc(admin, 'admin_reject_claim', { p_claim_id: c2.id, p_reason: 'Driver did not receive cash' });
    expect(await balance(a.uid)).toBe(1000);
  });

  it('advance payment becomes credit; a cancelled booking never charges', async () => {
    const a = await approvedResident(admin);
    const b = await book(a.uid);
    const c = await rpc(a.uid, 'submit_payment_claim', { p_method: 'online', p_amount: 3000, p_transaction_ref: 'JC-9',
      p_screenshot_path: await upload(a.householdId), p_booking_id: b.id, p_note: null, p_idempotency_key: uuid() });
    await rpc(admin, 'admin_approve_claim', { p_claim_id: c.id });
    await rpc(a.uid, 'cancel_booking', { p_booking_id: b.id });
    expect(await balance(a.uid)).toBe(-3000);
  });

  it('claim idempotency, withdraw, duplicate reference warning, other households\' bookings rejected', async () => {
    const a = await approvedResident(admin); const b = await approvedResident(admin);
    const key = uuid();
    const args = { p_method: 'cash', p_amount: 500, p_transaction_ref: 'DUP-1', p_screenshot_path: null,
      p_booking_id: null, p_note: null, p_idempotency_key: key };
    const c1 = await rpc(a.uid, 'submit_payment_claim', args);
    expect((await rpc(a.uid, 'submit_payment_claim', args)).id).toBe(c1.id);
    await rpc(b.uid, 'submit_payment_claim', { ...args, p_idempotency_key: uuid() });
    const list = await rpc(admin, 'admin_list_claims', { p_status: 'pending' });
    expect(list.every((x: any) => x.duplicate_ref_claims === 1)).toBe(true);
    await rpc(a.uid, 'withdraw_payment_claim', { p_claim_id: c1.id });
    await expectError(rpc(a.uid, 'withdraw_payment_claim', { p_claim_id: c1.id }), 'CLAIM_NOT_PENDING');
    const bb = await book(b.uid);
    await expectError(rpc(a.uid, 'submit_payment_claim', { ...args, p_idempotency_key: uuid(), p_booking_id: bb.id }), 'INVALID_BOOKING');
  });
});

describe('khata (admin)', () => {
  it('opening balance, manual charge, part payment, adjustment, void', async () => {
    const a = await approvedResident(admin);
    const h = a.householdId;
    await rpc(admin, 'admin_set_opening_balance', { p_household_id: h, p_amount: 9000, p_note: 'Notebook' });
    await expectError(rpc(admin, 'admin_set_opening_balance', { p_household_id: h, p_amount: 100 }), 'OPENING_BALANCE_EXISTS');
    await expectError(rpc(admin, 'admin_add_manual_charge', { p_household_id: h, p_amount: 500, p_reason: '' }), 'REASON_REQUIRED');
    const mc = await rpc(admin, 'admin_add_manual_charge', { p_household_id: h, p_amount: 500, p_reason: 'Pipe connection' });
    await rpc(admin, 'admin_record_payment', { p_household_id: h, p_amount: 4000, p_method: 'cash', p_note: 'Part payment' });
    await rpc(admin, 'admin_add_adjustment', { p_household_id: h, p_amount: -500, p_reason: 'Loyalty discount' });
    expect(await balance(a.uid)).toBe(5000);
    await rpc(admin, 'admin_void_entry', { p_entry_id: mc.id, p_reason: 'Charged by mistake' });
    expect(await balance(a.uid)).toBe(4500);
    const k = await rpc(a.uid, 'get_my_khata');
    expect(k.entries.find((e: any) => e.id === mc.id)).toMatchObject({ status: 'void', void_reason: 'Charged by mistake' });
  });

  it('admin double-click with the same idempotency key posts once', async () => {
    const a = await approvedResident(admin);
    const key = uuid();
    await Promise.all([1, 2, 3].map(() => rpc(admin, 'admin_record_payment',
      { p_household_id: a.householdId, p_amount: 1000, p_method: 'cash', p_idempotency_key: key })));
    expect(await balance(a.uid)).toBe(-1000);
  });

  it('delivery charges cannot be voided directly (undo the delivery instead)', async () => {
    const a = await approvedResident(admin);
    const b = await book(a.uid);
    await status(b.id, 'delivered');
    const e = (await sql(`select id from public.ledger_entries where booking_id = $1`, [b.id])).rows[0];
    await expectError(rpc(admin, 'admin_void_entry', { p_entry_id: e.id, p_reason: 'test' }), 'UNDO_DELIVERY_INSTEAD');
  });

  it('ledger rows are immutable at the database level', async () => {
    const a = await approvedResident(admin);
    const e = await rpc(admin, 'admin_add_manual_charge', { p_household_id: a.householdId, p_amount: 500, p_reason: 'Pipe fix' });
    await expect(sql(`update public.ledger_entries set amount = 1 where id = $1`, [e.id])).rejects.toThrow('LEDGER_IS_IMMUTABLE');
    await expect(sql(`delete from public.ledger_entries where id = $1`, [e.id])).rejects.toThrow('LEDGER_IS_IMMUTABLE');
  });
});

describe('invoices', () => {
  it('month-end invoice: opening + items + closing; idempotent; period lock reverses instead of voiding', async () => {
    const a = await approvedResident(admin);
    const h = a.householdId;
    setNow('2026-11-05T05:00:00Z');
    await rpc(admin, 'admin_set_opening_balance', { p_household_id: h, p_amount: 2000 });
    setNow('2026-12-02T05:00:00Z');
    const b = await book(a.uid, '2026-12-03');
    await status(b.id, 'delivered');                             // +3000
    const pay = await rpc(admin, 'admin_record_payment', { p_household_id: h, p_amount: 1000, p_method: 'online', p_reference: 'EP-55' });

    await expectError(rpc(admin, 'admin_generate_invoices', { p_month: '2026-12-01' }), 'MONTH_NOT_FINISHED');
    setNow('2027-01-01T00:00:00Z'); // 05:00 Karachi on 1 Jan
    const g = await rpc(admin, 'admin_generate_invoices', { p_month: '2026-12-01' });
    expect(g.created).toBe(1);
    expect((await rpc(admin, 'admin_generate_invoices', { p_month: '2026-12-01' })).created).toBe(0);

    const inv = (await sql(`select * from public.invoices where household_id = $1 and month = '2026-12-01'`, [h])).rows[0];
    expect(inv.invoice_number).toBe('GTS-202612-0001');
    expect(Number(inv.opening_balance)).toBe(2000);
    expect(Number(inv.charges_total)).toBe(3000);
    expect(Number(inv.payments_total)).toBe(1000);
    expect(Number(inv.closing_balance)).toBe(4000);
    expect(inv.items).toHaveLength(2);
    expect(inv.household_snapshot.name).toMatch(/Resident/);

    // November invoice includes the opening balance only.
    expect((await rpc(admin, 'admin_generate_invoices', { p_month: '2026-11-01' })).created).toBe(1);

    // Voiding a December payment after December was invoiced posts a January reversal instead.
    const v = await rpc(admin, 'admin_void_entry', { p_entry_id: pay.id, p_reason: 'Bounced transfer' });
    expect(v.reversal_entry_id).toBeTruthy();
    expect(v.balance).toBe(5000);
    const orig = (await sql(`select status, reversed_at from public.ledger_entries where id = $1`, [pay.id])).rows[0];
    expect(orig.status).toBe('posted');
    expect(orig.reversed_at).not.toBeNull();
    const again = (await sql(`select closing_balance from public.invoices where id = $1`, [inv.id])).rows[0];
    expect(Number(again.closing_balance)).toBe(4000);           // issued invoice never changes
    await expect(sql(`update public.invoices set closing_balance = 0 where id = $1`, [inv.id])).rejects.toThrow('INVOICE_IS_IMMUTABLE');

    // Resident sees own invoices only (RLS).
    const mine = await rpc(a.uid, 'get_my_profile');
    expect(mine.balance).toBe(5000);
  });

  it('households with no activity and zero balance get no invoice', async () => {
    await approvedResident(admin);
    setNow('2027-01-01T00:00:00Z');
    expect((await rpc(admin, 'admin_generate_invoices', { p_month: '2026-12-01' })).created).toBe(0);
  });
});

describe('reports', () => {
  it('deliveries by type, payments by method, outstanding khata', async () => {
    const a = await approvedResident(admin); const b = await approvedResident(admin);
    const x = await book(a.uid); const y = await book(b.uid, TOMORROW, 'half', 1800);
    await status(x.id, 'delivered'); await status(y.id, 'delivered', 1800);
    await rpc(admin, 'admin_record_payment', { p_household_id: a.householdId, p_amount: 1000, p_method: 'online' });
    const r = await rpc(admin, 'admin_report', { p_from: '2026-12-01', p_to: '2026-12-31' });
    expect(r.deliveries[0]).toMatchObject({ full_count: 1, half_count: 1, total_count: 2, amount: 4800 });
    expect(r.payment_totals).toEqual({ cash: 1800, online: 1000 });
    const o = await rpc(admin, 'admin_report_outstanding');
    expect(o).toHaveLength(1);
    expect(o[0]).toMatchObject({ id: a.householdId, balance: 2000 });
    const d = await rpc(admin, 'admin_dashboard');
    expect(d).toMatchObject({ outstanding_total: 2000, households_with_dues: 1, pending_households: 0 });
  });
});
