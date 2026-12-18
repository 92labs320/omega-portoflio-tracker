import { createPublicKey, verify, type JsonWebKey } from 'node:crypto';

import { HttpError } from './core.js';

/** Fetches a provider's public signing keys (JSON Web Key Set). Injectable for tests. */
export type JwksFetcher = (url: string) => Promise<{ keys: (JsonWebKey & { kid?: string })[] }>;

const cache = new Map<string, { at: number; keys: (JsonWebKey & { kid?: string })[] }>();
const CACHE_MS = 60 * 60 * 1000;

export const fetchJwks: JwksFetcher = async (url) => {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < CACHE_MS) return { keys: hit.keys };
  const res = await fetch(url);
  if (!res.ok) throw new HttpError(502, 'Could not reach the sign-in provider');
  const body = (await res.json()) as { keys: (JsonWebKey & { kid?: string })[] };
  cache.set(url, { at: Date.now(), keys: body.keys ?? [] });
  return body;
};

function b64urlJson(part: string): Record<string, unknown> {
  try {
    return JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Record<string, unknown>;
  } catch {
    throw new HttpError(401, 'Malformed token');
  }
}

export interface VerifyOptions {
  jwksUrl: string;
  issuers: string[];
  audiences: string[];
  fetcher?: JwksFetcher;
  now?: number;
}

/** Verifies an RS256 ID token (Apple, Google) and returns its claims. */
export async function verifyIdToken(token: unknown, opts: VerifyOptions): Promise<Record<string, unknown>> {
  if (typeof token !== 'string' || token.length > 8192) throw new HttpError(400, 'Missing token');
  const parts = token.split('.');
  if (parts.length !== 3) throw new HttpError(401, 'Malformed token');
  const header = b64urlJson(parts[0]);
  const claims = b64urlJson(parts[1]);
  if (header.alg !== 'RS256') throw new HttpError(401, 'Unsupported token');

  const { keys } = await (opts.fetcher ?? fetchJwks)(opts.jwksUrl);
  const jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) throw new HttpError(401, 'Unknown signing key');
  const ok = verify(
    'RSA-SHA256',
    Buffer.from(`${parts[0]}.${parts[1]}`),
    createPublicKey({ key: jwk, format: 'jwk' }),
    Buffer.from(parts[2], 'base64url'),
  );
  if (!ok) throw new HttpError(401, 'Invalid token signature');

  const now = Math.floor((opts.now ?? Date.now()) / 1000);
  if (typeof claims.iss !== 'string' || !opts.issuers.includes(claims.iss)) throw new HttpError(401, 'Wrong token issuer');
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud.some((a) => typeof a === 'string' && opts.audiences.includes(a))) throw new HttpError(401, 'Wrong token audience');
  if (typeof claims.exp !== 'number' || claims.exp < now - 60) throw new HttpError(401, 'Token expired');
  if (typeof claims.sub !== 'string' || !claims.sub) throw new HttpError(401, 'Token has no subject');
  return claims;
}
