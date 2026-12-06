// Run: deno test supabase/functions/push/fcm_test.ts
import { accessToken, parseServiceAccount, sendToToken } from './fcm.ts';

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

async function fakeServiceAccount() {
  const kp = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const der = new Uint8Array(await crypto.subtle.exportKey('pkcs8', kp.privateKey));
  let s = '';
  for (const b of der) s += String.fromCharCode(b);
  const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(s).match(/.{1,64}/g)!.join('\n')}\n-----END PRIVATE KEY-----\n`;
  return { sa: parseServiceAccount(JSON.stringify({ project_id: 'demo', client_email: 'svc@demo.iam.gserviceaccount.com', private_key: pem })), publicKey: kp.publicKey };
}

const realFetch = globalThis.fetch;

Deno.test('accessToken signs a valid RS256 JWT and caches the token', async () => {
  const { sa, publicKey } = await fakeServiceAccount();
  let calls = 0;
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    calls++;
    const assertion = new URLSearchParams(init.body as URLSearchParams).get('assertion')!;
    const [h, c, sig] = assertion.split('.');
    const b64 = (x: string) => Uint8Array.from(atob(x.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((x.length + 3) % 4)), (ch) => ch.charCodeAt(0));
    const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', publicKey, b64(sig), new TextEncoder().encode(`${h}.${c}`));
    assert(ok, 'signature must verify');
    const claims = JSON.parse(new TextDecoder().decode(b64(c)));
    assert(claims.iss === sa.client_email && claims.scope.includes('firebase.messaging'), 'claims');
    return new Response(JSON.stringify({ access_token: 'tok', expires_in: 3600 }));
  }) as typeof fetch;
  try {
    assert(await accessToken(sa) === 'tok', 'token');
    assert(await accessToken(sa) === 'tok', 'cached token');
    assert(calls === 1, 'token is cached');
  } finally {
    globalThis.fetch = realFetch;
  }
});

Deno.test('sendToToken classifies FCM responses', async () => {
  const { sa } = await fakeServiceAccount();
  const n = { title: 't', body: 'b', kind: 'booking_confirmed', id: 1, data: { booking_id: 'x', n: 5 } };
  const cases: [Response, string][] = [
    [new Response('{}', { status: 200 }), 'sent'],
    [new Response(JSON.stringify({ error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } }), { status: 404 }), 'invalid_token'],
    [new Response(JSON.stringify({ error: { status: 'INVALID_ARGUMENT', message: 'The registration token is not a valid FCM registration token' } }), { status: 400 }), 'invalid_token'],
    [new Response(JSON.stringify({ error: { status: 'UNAVAILABLE' } }), { status: 503 }), 'retry'],
    [new Response(JSON.stringify({ error: { status: 'RESOURCE_EXHAUSTED' } }), { status: 429 }), 'retry'],
    [new Response(JSON.stringify({ error: { status: 'PERMISSION_DENIED' } }), { status: 403 }), 'retry'],
  ];
  for (const [res, expected] of cases) {
    let sentBody: { message: { data: Record<string, unknown> } } | null = null;
    globalThis.fetch = (async (_u: string, init: RequestInit) => { sentBody = JSON.parse(init.body as string); return res; }) as typeof fetch;
    try {
      const r = await sendToToken(sa, 'oauth', 'device-token', n);
      assert(r.result === expected, `expected ${expected} got ${r.result} (${r.error})`);
      assert(Object.values(sentBody!.message.data).every((v) => typeof v === 'string'), 'data values are strings');
    } finally {
      globalThis.fetch = realFetch;
    }
  }
  globalThis.fetch = (() => Promise.reject(new Error('offline'))) as typeof fetch;
  try {
    assert((await sendToToken(sa, 'oauth', 'device-token', n)).result === 'retry', 'network error is retried');
  } finally {
    globalThis.fetch = realFetch;
  }
});
