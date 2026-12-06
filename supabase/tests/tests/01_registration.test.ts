import { describe, it, expect, beforeEach } from 'vitest';
import { rpc, sql, resetDb, createUser, makeAdmin, phaseId, expectError, setNow, approvedResident } from '../support/db';

let admin: string;
beforeEach(async () => {
  setNow('2026-12-10T04:00:00Z'); // 09:00 Karachi
  await resetDb();
  admin = await makeAdmin();
});

async function register(uid: string, over: Record<string, unknown> = {}) {
  return rpc(uid, 'register_household', {
    p_name: 'Ali Khan', p_phone: '0300-1234567', p_phase_id: await phaseId('Phase 4A'),
    p_street: 'Street # 12', p_house_number: '45', p_portion: null, ...over,
  });
}

describe('registration', () => {
  it('creates a pending household with a normalised phone', async () => {
    const uid = await createUser();
    const p = await register(uid);
    expect(p.household.status).toBe('pending');
    expect(p.household.phone).toBe('+923001234567');
    expect(p.household.phase_name).toBe('Phase 4A');
    expect(p.balance).toBeNull();
  });

  it('accepts all common phone formats and rejects invalid ones', async () => {
    for (const [input, ok] of [['03001234567', true], ['+92 300 1234567', true], ['923001234567', true],
      ['3001234567', true], ['00923001234567', true], ['0511234567', false], ['12345', false], ['0300123456', false]] as const) {
      await resetDb(); admin = await makeAdmin();
      const uid = await createUser();
      if (ok) expect((await register(uid, { p_phone: input })).household.phone).toBe('+923001234567');
      else await expectError(register(uid, { p_phone: input }), 'INVALID_PHONE');
    }
  });

  it('validates required fields and active phase', async () => {
    const uid = await createUser();
    await expectError(register(uid, { p_name: ' A ' }), 'INVALID_NAME');
    await expectError(register(uid, { p_street: '  ' }), 'INVALID_STREET');
    await expectError(register(uid, { p_house_number: '' }), 'INVALID_HOUSE_NUMBER');
    await sql(`update public.phases set active = false where name = 'Phase 8'`);
    await expectError(register(uid, { p_phase_id: await phaseId('Phase 8') }), 'INVALID_PHASE');
  });

  it('requires sign-in', async () => {
    await expectError(rpc(null, 'register_household', {
      p_name: 'X Y', p_phone: '03001234567', p_phase_id: await phaseId('Phase 1'), p_street: '1', p_house_number: '1',
    }), 'NOT_SIGNED_IN');
  });

  it('blocks the same phone on a second app account', async () => {
    await register(await createUser());
    await expectError(register(await createUser(), { p_house_number: '99' }), 'PHONE_IN_USE');
  });

  it('allows editing while pending and resubmitting after rejection', async () => {
    const uid = await createUser();
    const p = await register(uid);
    await register(uid, { p_name: 'Ali Raza' });
    await rpc(admin, 'admin_reject_household', { p_id: p.household.id, p_reason: 'Wrong house number' });
    let prof = await rpc(uid, 'get_my_profile');
    expect(prof.household.status).toBe('rejected');
    expect(prof.household.rejection_reason).toBe('Wrong house number');
    prof = await register(uid, { p_house_number: '46' });
    expect(prof.household.status).toBe('pending');
    expect(prof.household.rejection_reason).toBeNull();
    expect(prof.household.id).toBe(p.household.id);
  });

  it('cannot re-register once approved', async () => {
    const uid = await createUser();
    const p = await register(uid);
    await rpc(admin, 'admin_approve_household', { p_id: p.household.id });
    await expectError(register(uid), 'ALREADY_REGISTERED');
  });

  it('flags (but allows) a second family at the same normalised address', async () => {
    await register(await createUser(), { p_street: 'St 12', p_portion: 'Ground' });
    const uid2 = await createUser();
    const p2 = await register(uid2, { p_phone: '03111111111', p_street: 'street-12', p_portion: 'ground' });
    const h = await rpc(admin, 'admin_get_household', { p_id: p2.household.id });
    expect(h.household.possible_duplicates).toBe(1);
    const p3 = await register(await createUser(), { p_phone: '03222222222', p_street: 'Street 12', p_portion: 'Upper' });
    expect((await rpc(admin, 'admin_get_household', { p_id: p3.household.id })).household.possible_duplicates).toBe(0);
  });
});

describe('admin approval flow', () => {
  it('approve -> suspend -> reactivate, with audit and notifications', async () => {
    const uid = await createUser();
    const p = await register(uid);
    let h = await rpc(admin, 'admin_approve_household', { p_id: p.household.id });
    expect(h.status).toBe('approved');
    await expectError(rpc(admin, 'admin_approve_household', { p_id: p.household.id }), 'INVALID_STATE');
    await expectError(rpc(admin, 'admin_suspend_household', { p_id: p.household.id, p_reason: '' }), 'REASON_REQUIRED');
    h = await rpc(admin, 'admin_suspend_household', { p_id: p.household.id, p_reason: 'Unpaid for 3 months' });
    expect(h.status).toBe('suspended');
    h = await rpc(admin, 'admin_reactivate_household', { p_id: p.household.id });
    expect(h.status).toBe('approved');
    const audit = await sql(`select action from public.audit_log order by id`);
    expect(audit.rows.map((r) => r.action)).toEqual(['household.approve', 'household.suspend', 'household.reactivate']);
    const notes = await sql(`select kind from public.notifications where user_id = $1 order by id`, [uid]);
    expect(notes.rows.map((r) => r.kind)).toEqual(['household_approved', 'household_suspended', 'household_reactivated']);
  });

  it('links an app registration to an existing offline household (history kept)', async () => {
    const offline = await rpc(admin, 'admin_create_household', {
      p_name: 'Bashir Ahmed', p_phone: '03451234567', p_phase_id: await phaseId('Phase 2'),
      p_street: '7', p_house_number: '12', p_portion: null, p_admin_notes: 'Old customer',
    });
    expect(offline.status).toBe('approved');
    expect(offline.has_app).toBe(false);
    await rpc(admin, 'admin_set_opening_balance', { p_household_id: offline.id, p_amount: 4500, p_note: 'Notebook page 12' });

    const uid = await createUser();
    const p = await register(uid, { p_name: 'Bashir', p_phone: '0345 1234567', p_phase_id: await phaseId('Phase 2') });
    expect(p.household.status).toBe('pending');
    const pend = await rpc(admin, 'admin_get_household', { p_id: p.household.id });
    expect(pend.link_candidate.id).toBe(offline.id);

    const linked = await rpc(admin, 'admin_approve_household', { p_id: p.household.id, p_link_to: offline.id });
    expect(linked.id).toBe(offline.id);
    expect(linked.has_app).toBe(true);
    const prof = await rpc(uid, 'get_my_profile');
    expect(prof.household.id).toBe(offline.id);
    expect(prof.balance).toBe(4500);
    expect((await sql(`select count(*)::int n from public.households where id = $1`, [p.household.id])).rows[0].n).toBe(0);
  });

  it('offline household phone must be unique', async () => {
    const args = { p_name: 'Bashir Ahmed', p_phone: '03451234567', p_phase_id: await phaseId('Phase 2'),
      p_street: '7', p_house_number: '12' };
    await rpc(admin, 'admin_create_household', args);
    await expectError(rpc(admin, 'admin_create_household', { ...args, p_house_number: '13' }), 'PHONE_IN_USE');
  });

  it('residents cannot use admin functions', async () => {
    const r = await approvedResident(admin);
    await expectError(rpc(r.uid, 'admin_dashboard'), 'NOT_ADMIN');
    await expectError(rpc(r.uid, 'admin_approve_household', { p_id: r.householdId }), 'NOT_ADMIN');
    await expectError(rpc(r.uid, 'admin_record_payment', { p_household_id: r.householdId, p_amount: 100, p_method: 'cash' }), 'NOT_ADMIN');
  });

  it('a deactivated admin loses access immediately', async () => {
    await sql(`update public.admins set active = false where user_id = $1`, [admin]);
    await expectError(rpc(admin, 'admin_dashboard'), 'NOT_ADMIN');
  });
});
