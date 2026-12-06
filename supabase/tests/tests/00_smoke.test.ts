import { describe, it, expect } from 'vitest';
import { sql } from '../support/db';

describe('migrations', () => {
  it('apply and seed phases + config', async () => {
    const r = await sql('select count(*)::int n from public.phases');
    expect(r.rows[0].n).toBe(10);
    const c = await sql('select default_capacity, max_bookings_per_household_per_day from public.plant_config');
    expect(c.rows[0]).toEqual({ default_capacity: 100, max_bookings_per_household_per_day: 2 });
  });
});
