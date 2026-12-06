// Run: deno test supabase/functions/_shared/
import { safeEqual, serviceKey } from './http.ts';

function assertEquals<T>(actual: T, expected: T, msg: string) {
  if (actual !== expected) throw new Error(`${msg}: expected ${String(expected)}, got ${String(actual)}`);
}

const envOf = (vars: Record<string, string>) => (name: string) => vars[name];

Deno.test('serviceKey prefers the new default secret key', () => {
  const env = envOf({
    SUPABASE_SECRET_KEYS: JSON.stringify({ default: 'sb_secret_new', other: 'sb_secret_other' }),
    SUPABASE_SERVICE_ROLE_KEY: 'legacy-jwt',
  });
  assertEquals(serviceKey(env), 'sb_secret_new', 'new key first');
});

Deno.test('serviceKey falls back to the legacy key when no usable secret key exists', () => {
  const legacy = { SUPABASE_SERVICE_ROLE_KEY: 'legacy-jwt' };
  assertEquals(serviceKey(envOf(legacy)), 'legacy-jwt', 'no new keys');
  assertEquals(serviceKey(envOf({ ...legacy, SUPABASE_SECRET_KEYS: '{}' })), 'legacy-jwt', 'no default key');
  assertEquals(serviceKey(envOf({ ...legacy, SUPABASE_SECRET_KEYS: '{"default":""}' })), 'legacy-jwt', 'empty default key');
  assertEquals(serviceKey(envOf({ ...legacy, SUPABASE_SECRET_KEYS: '["x"]' })), 'legacy-jwt', 'not an object');
  assertEquals(serviceKey(envOf({ ...legacy, SUPABASE_SECRET_KEYS: 'not json' })), 'legacy-jwt', 'invalid JSON');
});

Deno.test('serviceKey fails loudly when no key is configured', () => {
  let message = '';
  try {
    serviceKey(envOf({}));
  } catch (e) {
    message = (e as Error).message;
  }
  assertEquals(message.includes('SUPABASE_SECRET_KEYS'), true, 'throws a clear error');
});

Deno.test('safeEqual compares exactly', () => {
  assertEquals(safeEqual('abc', 'abc'), true, 'equal');
  assertEquals(safeEqual('abc', 'abd'), false, 'different');
  assertEquals(safeEqual('abc', 'abcd'), false, 'different length');
});
