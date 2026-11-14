// Vérification du jeton Cloudflare Access (en-tête Cf-Access-Jwt-Assertion).
// Cloudflare Access protège /admin et /api/update-dates sur nicolas-cornut.com,
// mais pas l'adresse technique *.workers.dev du Worker : on revérifie donc
// la signature du jeton côté serveur, quelle que soit l'adresse utilisée.

const TEAM_DOMAIN = 'https://lively-night-f977.cloudflareaccess.com';
const AUD = 'b05f7f7062c346f07e22314c0c78f056c704219076165bf8a1fc1877af3f47fc';

type Jwk = JsonWebKey & { kid: string };

let cachedKeys: { keys: Jwk[]; fetchedAt: number } | undefined;

async function getKeys(force = false): Promise<Jwk[]> {
  if (!force && cachedKeys && Date.now() - cachedKeys.fetchedAt < 3600_000) return cachedKeys.keys;
  const res = await fetch(`${TEAM_DOMAIN}/cdn-cgi/access/certs`);
  if (!res.ok) throw new Error('certs');
  const data = await res.json() as { keys: Jwk[] };
  cachedKeys = { keys: data.keys, fetchedAt: Date.now() };
  return data.keys;
}

function b64urlToBytes(s: string): Uint8Array {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4);
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

function b64urlToJson(s: string): any {
  return JSON.parse(new TextDecoder().decode(b64urlToBytes(s)));
}

export async function verifyAccessJwt(request: Request): Promise<boolean> {
  const token = request.headers.get('cf-access-jwt-assertion');
  if (!token) return false;
  try {
    const [h, p, sig] = token.split('.');
    if (!h || !p || !sig) return false;
    const header = b64urlToJson(h);
    const payload = b64urlToJson(p);
    if (header.alg !== 'RS256') return false;

    let jwk = (await getKeys()).find((k) => k.kid === header.kid);
    if (!jwk) jwk = (await getKeys(true)).find((k) => k.kid === header.kid);
    if (!jwk) return false;

    const key = await crypto.subtle.importKey(
      'jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']
    );
    const valid = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5', key, b64urlToBytes(sig), new TextEncoder().encode(`${h}.${p}`)
    );
    if (!valid) return false;

    const now = Math.floor(Date.now() / 1000);
    const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    return payload.iss === TEAM_DOMAIN && aud.includes(AUD) && typeof payload.exp === 'number' && payload.exp > now;
  } catch {
    return false;
  }
}
