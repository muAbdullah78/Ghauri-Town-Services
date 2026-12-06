import { beforeEach, describe, expect, it } from 'vitest';
import { approvedResident, createUser, makeAdmin, phaseId, resetDb, rpc, sql, sqlAs, uuid } from '../support/db';

const svc = (fn: string, args: Record<string, unknown> = {}) => rpc(null, fn, args, 'service_role');

describe('service API (edge functions only)', () => {
  let admin: string;
  beforeEach(async () => {
    await resetDb();
    admin = await makeAdmin();
  });

  it('clients cannot call service functions', async () => {
    const a = await approvedResident(admin);
    for (const role of ['authenticated', 'anon']) {
      await expect(sqlAs(a.uid, `select public.service_delete_account('${a.uid}')`, [], role)).rejects.toThrow(/permission denied/);
      await expect(sqlAs(a.uid, `select public.service_claim_push_batch(10)`, [], role)).rejects.toThrow(/permission denied/);
      await expect(sqlAs(a.uid, `select public.service_finish_push('[]')`, [], role)).rejects.toThrow(/permission denied/);
    }
    // even an admin
    await expect(sqlAs(admin, `select public.service_claim_push_batch(10)`)).rejects.toThrow(/permission denied/);
  });

  it('service_delete_account deletes, and refuses admin accounts', async () => {
    const a = await approvedResident(admin);
    expect((await svc('service_delete_account', { p_user_id: a.uid })).outcome).toBe('anonymised');
    await expect(svc('service_delete_account', { p_user_id: admin })).rejects.toThrow('ADMIN_ACCOUNT');
    // idempotent retry after the household is gone
    expect((await svc('service_delete_account', { p_user_id: a.uid })).outcome).toBe('no_household');
  });

  it('deleting with dues works even when an offline household has the same phone', async () => {
    const pid = await phaseId('Phase 2');
    const offline = await rpc(admin, 'admin_create_household', {
      p_name: 'Offline Family', p_phone: '03001112222', p_phase_id: pid, p_street: '9', p_house_number: '9',
      p_portion: null, p_admin_notes: null,
    });
    const uid = await createUser();
    const reg = await rpc(uid, 'register_household', {
      p_name: 'App Family', p_phone: '03001112222', p_phase_id: pid, p_street: '10', p_house_number: '10', p_portion: null,
    });
    expect(reg.household.link_candidate_id ?? offline.id).toBe(offline.id);
    await rpc(admin, 'admin_approve_household', { p_id: reg.household.id }); // approved separately, not linked
    await rpc(admin, 'admin_add_manual_charge', { p_household_id: reg.household.id, p_amount: 700, p_reason: 'Dues', p_idempotency_key: uuid() });
    const r = await svc('service_delete_account', { p_user_id: uid });
    expect(r.outcome).toBe('retained_dues');
    // The returning resident registers again: offered their own old record (with dues) first.
    const uid2 = await createUser();
    const reg2 = await rpc(uid2, 'register_household', {
      p_name: 'App Family', p_phone: '03001112222', p_phase_id: pid, p_street: '10', p_house_number: '10', p_portion: null,
    });
    const detail = await rpc(admin, 'admin_get_household', { p_id: reg2.household.id });
    expect(detail.link_candidate.id).toBe(reg.household.id);
    const linked = await rpc(admin, 'admin_approve_household', { p_id: reg2.household.id, p_link_to: reg.household.id });
    expect(linked.id).toBe(reg.household.id);
    expect(linked.balance).toBe(700);
  });

  it('push outbox: claim leases rows, skips users without devices, finish records results and drops dead tokens', async () => {
    const a = await approvedResident(admin);   // approval created a notification for a
    const b = await approvedResident(admin);   // b has no device
    await rpc(a.uid, 'register_device_token', { p_token: 'token-a-1-xxxxxxxx', p_platform: 'android' });
    await rpc(a.uid, 'register_device_token', { p_token: 'token-a-2-xxxxxxxx', p_platform: 'android' });

    const batch = await svc('service_claim_push_batch', { p_limit: 50 });
    expect(batch).toHaveLength(1);
    expect(batch[0].tokens.sort()).toEqual(['token-a-1-xxxxxxxx', 'token-a-2-xxxxxxxx']);
    expect(batch[0].attempt).toBe(1);
    const bRow = (await sql(`select push_status, push_error from public.notifications where user_id = $1`, [b.uid])).rows[0];
    expect(bRow).toMatchObject({ push_status: 'skipped', push_error: 'no device' });

    // leased: a parallel run does not get it again
    expect(await svc('service_claim_push_batch', { p_limit: 50 })).toHaveLength(0);

    await svc('service_finish_push', { p_results: JSON.stringify([{ id: batch[0].id, status: 'sent', invalid_tokens: ['token-a-2-xxxxxxxx'] }]) });
    const row = (await sql(`select push_status from public.notifications where id = $1`, [batch[0].id])).rows[0];
    expect(row.push_status).toBe('sent');
    const tokens = (await sql(`select token from public.device_tokens where user_id = $1`, [a.uid])).rows.map((x) => x.token);
    expect(tokens).toEqual(['token-a-1-xxxxxxxx']);
  });

  it('push outbox: retry becomes claimable again, gives up after 5 attempts', async () => {
    const a = await approvedResident(admin);
    await rpc(a.uid, 'register_device_token', { p_token: 'token-retry-xxxxxxxx', p_platform: 'android' });
    let id = 0;
    for (let attempt = 1; attempt <= 5; attempt++) {
      // simulate the back-off having elapsed
      await sql(`update public.notifications set push_claimed_at = now() - interval '3 minutes' where push_claimed_at is not null`);
      const batch = await svc('service_claim_push_batch', { p_limit: 10 });
      expect(batch).toHaveLength(1);
      expect(batch[0].attempt).toBe(attempt);
      id = batch[0].id;
      await svc('service_finish_push', { p_results: JSON.stringify([{ id, status: 'retry', error: 'UNAVAILABLE' }]) });
    }
    const row = (await sql(`select push_status, push_attempts from public.notifications where id = $1`, [id])).rows[0];
    expect(row).toMatchObject({ push_status: 'failed', push_attempts: 5 });
  });

  it('inserting notifications never fails without pg_net / vault (trigger is a no-op)', async () => {
    const a = await approvedResident(admin);
    const n = (await sql(`select count(*)::int as n from public.notifications where user_id = $1`, [a.uid])).rows[0].n;
    expect(n).toBeGreaterThan(0);
  });
});
