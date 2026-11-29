// Signed click-tracking tokens for /go/<token>. The token carries the run id,
// button index and destination URL, plus an HMAC so nobody can forge clicks
// or turn the redirect into an open redirect.

const enc = new TextEncoder();
const keyCache = new Map<string, Promise<CryptoKey>>();

function key(secret: string) {
  let k = keyCache.get(secret);
  if (!k) {
    k = crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
    keyCache.set(secret, k);
  }
  return k;
}

export function b64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromB64url(s: string): Uint8Array {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

export async function hmacHex(secret: string, data: string): Promise<string> {
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', await key(secret), enc.encode(data)));
  return [...sig].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export interface LinkClaim {
  r: number; // run id
  a: number; // automation id
  i: number; // button index
  u: string; // destination
}

export async function signLink(secret: string, claim: LinkClaim): Promise<string> {
  const body = b64url(enc.encode(JSON.stringify(claim)));
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', await key(secret), enc.encode(body)));
  return `${body}.${b64url(sig.slice(0, 16))}`;
}

export async function verifyLink(secret: string, token: string): Promise<LinkClaim | null> {
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const expected = new Uint8Array(await crypto.subtle.sign('HMAC', await key(secret), enc.encode(body)));
  if (!safeEqual(b64url(expected.slice(0, 16)), sig)) return null;
  try {
    const claim = JSON.parse(new TextDecoder().decode(fromB64url(body)));
    if (typeof claim?.u !== 'string' || !/^https?:\/\//i.test(claim.u)) return null;
    return claim as LinkClaim;
  } catch {
    return null;
  }
}
