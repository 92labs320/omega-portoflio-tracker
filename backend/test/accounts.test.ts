import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { generateKeyPairSync, randomBytes, randomUUID, sign } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';

import { HttpError, sync, type Db } from '../lib/core.js';
import {
  deleteAccount,
  resolveOwner,
  signIn,
  signOut,
  startEmailSignIn,
  verifyApple,
  verifyEmailCode,
  verifyGoogle,
  type ProviderConfig,
} from '../lib/accounts.js';

let db: Db;
before(async () => {
  const pg = new PGlite();
  await pg.exec(await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8'));
  db = { query: async (text, params) => (await pg.query(text, params as unknown[])).rows as never[] };
});

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1' };
const cfg: ProviderConfig = {
  appleAudiences: ['com.92labs.omegaportfolio'],
  googleAudiences: ['123.apps.googleusercontent.com'],
  fetcher: async () => ({ keys: [jwk] }),
};
function jwt(claims: Record<string, unknown>, kid = 'k1') {
  const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const head = `${enc({ alg: 'RS256', kid })}.${enc(claims)}`;
  return `${head}.${sign('RSA-SHA256', Buffer.from(head), privateKey).toString('base64url')}`;
}
const exp = () => Math.floor(Date.now() / 1000) + 600;
const bearer = (t: string) => `Bearer ${t}`;

test('Apple and Google ID tokens are verified (signature, issuer, audience, expiry)', async () => {
  const ok = jwt({ iss: 'https://appleid.apple.com', aud: 'com.92labs.omegaportfolio', sub: 'a1', email: 'x@privaterelay.appleid.com', exp: exp() });
  assert.deepEqual(await verifyApple(ok, cfg), { subject: 'a1', email: 'x@privaterelay.appleid.com' });

  const bad = [
    jwt({ iss: 'https://evil.com', aud: 'com.92labs.omegaportfolio', sub: 'a1', exp: exp() }),
    jwt({ iss: 'https://appleid.apple.com', aud: 'other.app', sub: 'a1', exp: exp() }),
    jwt({ iss: 'https://appleid.apple.com', aud: 'com.92labs.omegaportfolio', sub: 'a1', exp: 1000 }),
    jwt({ iss: 'https://appleid.apple.com', aud: 'com.92labs.omegaportfolio', sub: 'a1', exp: exp() }, 'unknown'),
    ok.slice(0, -4) + 'AAAA',
  ];
  for (const t of bad) await assert.rejects(verifyApple(t, cfg), HttpError);

  const g = jwt({ iss: 'https://accounts.google.com', aud: '123.apps.googleusercontent.com', sub: 'g1', email: 'Dana@Gmail.com', email_verified: true, exp: exp() });
  assert.deepEqual(await verifyGoogle(g, cfg), { subject: 'g1', email: 'Dana@Gmail.com' });
  const unverified = jwt({ iss: 'accounts.google.com', aud: '123.apps.googleusercontent.com', sub: 'g2', email: 'a@b.co', email_verified: false, exp: exp() });
  assert.equal((await verifyGoogle(unverified, cfg)).email, '');
  await assert.rejects(verifyGoogle(g, { ...cfg, googleAudiences: [] }), HttpError);
});

test('sessions map to one account; same verified email joins the same account', async () => {
  const g = await signIn(db, 'google', 'g-' + randomUUID(), 'Same@Example.com');
  const e = await signIn(db, 'email', 'same@example.com', 'same@example.com');
  assert.equal(e.account.id, g.account.id);
  const again = await signIn(db, 'google', 'g-other-' + randomUUID(), '');
  assert.notEqual(again.account.id, g.account.id);

  const r = await resolveOwner(db, bearer(g.token));
  assert.equal(r.owner, `acct:${g.account.id}`);
  assert.equal((await resolveOwner(db, bearer(e.token))).owner, r.owner);

  // An anonymous device secret still works as before.
  const anon = await resolveOwner(db, bearer(randomBytes(32).toString('hex')));
  assert.equal(anon.account, null);
  assert.match(anon.owner, /^[0-9a-f]{64}$/);

  // Data written from one device is visible from the other session.
  const tx = {
    id: randomUUID(), assetId: 'bitcoin', symbol: 'BTC', name: 'Bitcoin', category: 'crypto', type: 'buy',
    quantity: 1, priceUsd: 10, feeUsd: 0, exchange: '', notes: '',
    executedAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', deleted: false,
  };
  await sync(db, r.owner, { cursor: null, changes: [tx] });
  const pulled = await sync(db, (await resolveOwner(db, bearer(e.token))).owner, { cursor: null, changes: [] });
  assert.equal(pulled.rows.length, 1);

  await signOut(db, r.tokenHash);
  assert.equal((await resolveOwner(db, bearer(g.token))).account, null);

  assert.equal(await deleteAccount(db, g.account.id), 1);
  assert.equal((await resolveOwner(db, bearer(e.token))).account, null);
  const empty = await sync(db, `acct:${g.account.id}`, { cursor: null, changes: [] });
  assert.equal(empty.rows.length, 0);
});

test('email code: sent, wrong code counted, right code accepted once, rate limited', async () => {
  let sent = '';
  const sender = async (_to: string, code: string) => {
    sent = code;
  };
  await assert.rejects(startEmailSignIn(db, 'not-an-email', sender), HttpError);
  await startEmailSignIn(db, ' Dana@Example.com ', sender);
  assert.match(sent, /^\d{6}$/);
  await assert.rejects(startEmailSignIn(db, 'dana@example.com', sender), /wait/);

  const wrong = sent === '000000' ? '111111' : '000000';
  await assert.rejects(verifyEmailCode(db, 'dana@example.com', wrong), /Wrong code/);
  assert.deepEqual(await verifyEmailCode(db, 'DANA@example.com', sent), { subject: 'dana@example.com', email: 'dana@example.com' });
  await assert.rejects(verifyEmailCode(db, 'dana@example.com', sent), /expired/);
});

test('email code locks after 5 wrong attempts', async () => {
  let sent = '';
  await startEmailSignIn(db, 'lock@example.com', async (_t, c) => {
    sent = c;
  });
  const wrong = sent === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i++) await assert.rejects(verifyEmailCode(db, 'lock@example.com', wrong));
  await assert.rejects(verifyEmailCode(db, 'lock@example.com', sent), /expired/);
});
