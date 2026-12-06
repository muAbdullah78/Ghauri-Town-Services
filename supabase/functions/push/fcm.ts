// Firebase Cloud Messaging HTTP v1 sender, authenticated with a service-account key (no SDK needed).
// The key JSON lives only in the edge function secret FIREBASE_SERVICE_ACCOUNT_KEY.

interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

export type SendResult = 'sent' | 'invalid_token' | 'retry';

let cached: { token: string; expires: number } | null = null;

function b64url(data: Uint8Array | string): string {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function importKey(pem: string): Promise<CryptoKey> {
  const body = pem.replace(/-----(BEGIN|END) PRIVATE KEY-----/g, '').replace(/\s+/g, '');
  const der = Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
  return await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
}

export function parseServiceAccount(raw: string): ServiceAccount {
  const sa = JSON.parse(raw) as Partial<ServiceAccount>;
  if (!sa.project_id || !sa.client_email || !sa.private_key) throw new Error('FIREBASE_SERVICE_ACCOUNT_KEY is incomplete');
  return sa as ServiceAccount;
}

/** OAuth2 access token for FCM, cached until 5 minutes before expiry. */
export async function accessToken(sa: ServiceAccount): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  if (cached && cached.expires - 300 > now) return cached.token;
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(JSON.stringify({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  }));
  const key = await importKey(sa.private_key);
  const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${header}.${claims}`)));
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${header}.${claims}.${b64url(sig)}` }),
  });
  if (!res.ok) throw new Error(`Google token exchange failed: ${res.status} ${await res.text()}`);
  const body = await res.json() as { access_token: string; expires_in: number };
  cached = { token: body.access_token, expires: now + body.expires_in };
  return body.access_token;
}

/** Sends one notification to one device token. Never throws for per-token problems. */
export async function sendToToken(
  sa: ServiceAccount, oauth: string, token: string,
  n: { title: string; body: string; kind: string; id: number; data: Record<string, unknown> },
): Promise<{ result: SendResult; error?: string }> {
  // FCM data values must be strings.
  const data: Record<string, string> = { kind: n.kind, notification_id: String(n.id) };
  for (const [k, v] of Object.entries(n.data ?? {})) if (v !== null && v !== undefined) data[k] = String(v);

  let res: Response;
  try {
    res = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${oauth}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: {
          token,
          notification: { title: n.title, body: n.body },
          data,
          android: { priority: 'HIGH', notification: { channel_id: 'gts_updates', tag: `${n.kind}-${data.booking_id ?? data.claim_id ?? n.id}` } },
        },
      }),
    });
  } catch (e) {
    return { result: 'retry', error: `network: ${(e as Error).message}` };
  }
  if (res.ok) return { result: 'sent' };

  const text = await res.text();
  let code = '';
  try {
    const err = JSON.parse(text).error;
    code = err?.details?.find((d: { errorCode?: string }) => d.errorCode)?.errorCode ?? err?.status ?? '';
  } catch { /* not JSON */ }
  // Token no longer valid (app uninstalled / data cleared / token rotated).
  if (res.status === 404 || code === 'UNREGISTERED') return { result: 'invalid_token', error: code || '404' };
  if (res.status === 400 && /registration token/i.test(text)) return { result: 'invalid_token', error: 'INVALID_ARGUMENT' };
  // Quota, server errors and auth/config problems: try again later.
  return { result: 'retry', error: `${res.status} ${code}`.trim() };
}
