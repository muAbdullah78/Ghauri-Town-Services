// Small HTTP helpers shared by the edge functions.

export const corsHeaders: Record<string, string> = {
  // Auth is a bearer token (no cookies), so a wildcard origin does not expose anything.
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

/** Constant-time string comparison (avoids leaking the secret through response timing). */
export function safeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  const n = Math.max(x.length, y.length);
  for (let i = 0; i < n; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

export function requireEnv(name: string): string {
  const v = Deno.env.get(name);
  if (!v) throw new Error(`Missing environment variable ${name}`);
  return v;
}

type EnvReader = (name: string) => string | undefined;

/**
 * The server key the functions use for the database, Storage and the Auth admin API (bypasses RLS).
 *
 * Supabase gives every function SUPABASE_SECRET_KEYS: a JSON object of the project's secret keys by name
 * (the dashboard names the first one "default"). The legacy SUPABASE_SERVICE_ROLE_KEY is only a fallback:
 * Supabase stops accepting the legacy keys at the end of 2026.
 */
export function serviceKey(env: EnvReader = (name) => Deno.env.get(name)): string {
  const raw = env('SUPABASE_SECRET_KEYS');
  if (raw) {
    let keys: unknown = null;
    try {
      keys = JSON.parse(raw);
    } catch {
      console.warn('SUPABASE_SECRET_KEYS is not valid JSON; falling back to SUPABASE_SERVICE_ROLE_KEY');
    }
    const key = keys !== null && typeof keys === 'object' ? (keys as Record<string, unknown>)['default'] : undefined;
    if (typeof key === 'string' && key.length > 0) return key;
  }
  const legacy = env('SUPABASE_SERVICE_ROLE_KEY');
  if (legacy) return legacy;
  throw new Error('Missing environment variable SUPABASE_SECRET_KEYS (or the legacy SUPABASE_SERVICE_ROLE_KEY)');
}
