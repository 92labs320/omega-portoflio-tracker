import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';

import { HttpError, ownerFromAuthHeader, type Db } from './core.js';
import { verifyIdToken, type JwksFetcher } from './jwt.js';

/**
 * Optional accounts (Sign in with Apple, Google, email code).
 * An account owns its backup under the key `acct:<account id>`; signed-out devices keep
 * the anonymous backup keyed by the hash of their device secret, as before.
 */

export const SCHEMA_ACCOUNTS = [
  `CREATE TABLE IF NOT EXISTS accounts (
     id         UUID        PRIMARY KEY,
     email      TEXT        NOT NULL DEFAULT '',
     created_at TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE TABLE IF NOT EXISTS identities (
     provider   TEXT NOT NULL CHECK (provider IN ('apple', 'google', 'email')),
     subject    TEXT NOT NULL,
     account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
     email      TEXT NOT NULL DEFAULT '',
     created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     PRIMARY KEY (provider, subject)
   )`,
  'CREATE INDEX IF NOT EXISTS identities_email_idx ON identities (lower(email))',
  `CREATE TABLE IF NOT EXISTS sessions (
     token_hash TEXT PRIMARY KEY,
     account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
     created_at TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE TABLE IF NOT EXISTS email_codes (
     email      TEXT PRIMARY KEY,
     code_hash  TEXT NOT NULL,
     expires_at TIMESTAMPTZ NOT NULL,
     sent_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
     attempts   INT NOT NULL DEFAULT 0
   )`,
];

let accountsReady: Promise<void> | null = null;
export function ensureAccountsSchema(db: Db): Promise<void> {
  if (!accountsReady) {
    accountsReady = (async () => {
      for (const stmt of SCHEMA_ACCOUNTS) await db.query(stmt);
    })().catch((e) => {
      accountsReady = null;
      throw e;
    });
  }
  return accountsReady;
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
export const accountOwner = (accountId: string) => `acct:${accountId}`;

export interface Account {
  id: string;
  email: string;
  provider: string;
}

/** Owner key for /api/sync and /api/account: the account if the bearer is a session token, else the anonymous device. */
export async function resolveOwner(
  db: Db,
  header: string | undefined | null,
): Promise<{ owner: string; account: Account | null; tokenHash: string }> {
  const tokenHash = ownerFromAuthHeader(header);
  await ensureAccountsSchema(db);
  const rows = await db.query<{ id: string; email: string; provider: string }>(
    `SELECT a.id, a.email,
            COALESCE((SELECT provider FROM identities i WHERE i.account_id = a.id ORDER BY created_at LIMIT 1), '') AS provider
       FROM sessions s JOIN accounts a ON a.id = s.account_id
      WHERE s.token_hash = $1`,
    [tokenHash],
  );
  const account = rows[0] ?? null;
  return { owner: account ? accountOwner(account.id) : tokenHash, account, tokenHash };
}

export async function requireAccount(db: Db, header: string | undefined | null) {
  const r = await resolveOwner(db, header);
  if (!r.account) throw new HttpError(401, 'Not signed in');
  return r as { owner: string; account: Account; tokenHash: string };
}

/**
 * Finds or creates the account for a verified identity, then opens a session.
 * A new identity whose verified email matches an existing account joins that account,
 * so Google and email sign-in with the same address reach the same portfolio.
 */
export async function signIn(
  db: Db,
  provider: 'apple' | 'google' | 'email',
  subject: string,
  rawEmail: string,
): Promise<{ token: string; account: Account }> {
  await ensureAccountsSchema(db);
  const email = rawEmail.trim().toLowerCase();
  let accountId: string | undefined = (
    await db.query<{ account_id: string }>('SELECT account_id FROM identities WHERE provider = $1 AND subject = $2', [
      provider,
      subject,
    ])
  )[0]?.account_id;

  if (!accountId) {
    if (email) {
      accountId = (
        await db.query<{ account_id: string }>(
          'SELECT account_id FROM identities WHERE lower(email) = $1 ORDER BY created_at LIMIT 1',
          [email],
        )
      )[0]?.account_id;
    }
    if (!accountId) {
      accountId = randomUUID();
      await db.query('INSERT INTO accounts (id, email) VALUES ($1, $2)', [accountId, email]);
    }
    await db.query(
      'INSERT INTO identities (provider, subject, account_id, email) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING',
      [provider, subject, accountId, email],
    );
  }
  if (email) {
    await db.query("UPDATE accounts SET email = $2 WHERE id = $1 AND email = ''", [accountId, email]);
  }

  const token = randomBytes(32).toString('hex');
  await db.query('INSERT INTO sessions (token_hash, account_id) VALUES ($1, $2)', [sha256(token), accountId]);
  const acc = (await db.query<{ email: string }>('SELECT email FROM accounts WHERE id = $1', [accountId]))[0];
  return { token, account: { id: accountId, email: acc?.email ?? email, provider } };
}

export async function signOut(db: Db, tokenHash: string): Promise<void> {
  await ensureAccountsSchema(db);
  await db.query('DELETE FROM sessions WHERE token_hash = $1', [tokenHash]);
}

/** Deletes the account, its sign-in methods, sessions and every backed-up transaction. */
export async function deleteAccount(db: Db, accountId: string): Promise<number> {
  const rows = await db.query<{ n: number }>(
    'WITH d AS (DELETE FROM transactions WHERE owner_hash = $1 RETURNING 1) SELECT count(*)::int AS n FROM d',
    [accountOwner(accountId)],
  );
  await db.query('DELETE FROM accounts WHERE id = $1', [accountId]);
  return rows[0]?.n ?? 0;
}

// ---------- Apple & Google ----------

export interface ProviderConfig {
  appleAudiences: string[];
  googleAudiences: string[];
  fetcher?: JwksFetcher;
}

export function providerConfig(): ProviderConfig {
  const list = (v: string | undefined) =>
    (v ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  return {
    appleAudiences: list(process.env.APPLE_BUNDLE_IDS || 'com.92labs.omegaportfolio,host.exp.Exponent'),
    // The iOS client ID is public (it ships in the app); GOOGLE_CLIENT_IDS can add or replace IDs.
    googleAudiences: list(process.env.GOOGLE_CLIENT_IDS || '616641120609-09dlq3gmf5g1sugpmuenomk45o3osmng.apps.googleusercontent.com'),
  };
}

export async function verifyApple(token: unknown, cfg: ProviderConfig) {
  const c = await verifyIdToken(token, {
    jwksUrl: 'https://appleid.apple.com/auth/keys',
    issuers: ['https://appleid.apple.com'],
    audiences: cfg.appleAudiences,
    fetcher: cfg.fetcher,
  });
  return { subject: c.sub as string, email: typeof c.email === 'string' ? c.email : '' };
}

export async function verifyGoogle(token: unknown, cfg: ProviderConfig) {
  if (cfg.googleAudiences.length === 0) throw new HttpError(503, 'Google sign-in is not configured');
  const c = await verifyIdToken(token, {
    jwksUrl: 'https://www.googleapis.com/oauth2/v3/certs',
    issuers: ['https://accounts.google.com', 'accounts.google.com'],
    audiences: cfg.googleAudiences,
    fetcher: cfg.fetcher,
  });
  const verified = c.email_verified === true || c.email_verified === 'true';
  return { subject: c.sub as string, email: verified && typeof c.email === 'string' ? c.email : '' };
}

// ---------- Email code ----------

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
const CODE_TTL_MS = 10 * 60 * 1000;
const RESEND_AFTER_MS = 30 * 1000;
const MAX_ATTEMPTS = 5;

export type EmailSender = (to: string, code: string) => Promise<void>;

export function normalizeEmail(raw: unknown): string {
  if (typeof raw !== 'string') throw new HttpError(400, 'Enter an email address');
  const email = raw.trim().toLowerCase();
  if (!EMAIL_RE.test(email) || email.length > 254) throw new HttpError(400, 'Enter a valid email address');
  return email;
}

const codeHash = (email: string, code: string) => sha256(`${email}:${code}`);

export async function startEmailSignIn(db: Db, rawEmail: unknown, send: EmailSender): Promise<void> {
  const email = normalizeEmail(rawEmail);
  await ensureAccountsSchema(db);
  const prev = (await db.query<{ sent_at: string | Date }>('SELECT sent_at FROM email_codes WHERE email = $1', [email]))[0];
  if (prev && Date.now() - new Date(prev.sent_at).getTime() < RESEND_AFTER_MS) {
    throw new HttpError(429, 'Please wait a few seconds before asking for a new code');
  }
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  await db.query(
    `INSERT INTO email_codes (email, code_hash, expires_at, sent_at, attempts) VALUES ($1, $2, $3, now(), 0)
     ON CONFLICT (email) DO UPDATE SET code_hash = EXCLUDED.code_hash, expires_at = EXCLUDED.expires_at,
       sent_at = now(), attempts = 0`,
    [email, codeHash(email, code), new Date(Date.now() + CODE_TTL_MS).toISOString()],
  );
  await send(email, code);
}

export async function verifyEmailCode(db: Db, rawEmail: unknown, rawCode: unknown) {
  const email = normalizeEmail(rawEmail);
  const code = typeof rawCode === 'string' ? rawCode.replace(/\s/g, '') : '';
  if (!/^\d{6}$/.test(code)) throw new HttpError(400, 'Enter the 6-digit code');
  await ensureAccountsSchema(db);
  const row = (
    await db.query<{ code_hash: string; expires_at: string | Date; attempts: number }>(
      'SELECT code_hash, expires_at, attempts FROM email_codes WHERE email = $1',
      [email],
    )
  )[0];
  if (!row || new Date(row.expires_at).getTime() < Date.now() || row.attempts >= MAX_ATTEMPTS) {
    throw new HttpError(400, 'This code has expired. Ask for a new one.');
  }
  const ok = timingSafeEqual(Buffer.from(row.code_hash), Buffer.from(codeHash(email, code)));
  if (!ok) {
    await db.query('UPDATE email_codes SET attempts = attempts + 1 WHERE email = $1', [email]);
    throw new HttpError(400, 'Wrong code');
  }
  await db.query('DELETE FROM email_codes WHERE email = $1', [email]);
  return { subject: email, email };
}

/** Sends the code with Resend (RESEND_API_KEY, EMAIL_FROM). */
export const resendSender: EmailSender = async (to, code) => {
  const key = process.env.RESEND_API_KEY;
  if (!key) throw new HttpError(503, 'Email sign-in is not configured');
  const from = process.env.EMAIL_FROM || 'Omega <onboarding@resend.dev>';
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from,
      to: [to],
      subject: `${code} is your Omega sign-in code`,
      text: `Your Omega sign-in code is ${code}\n\nIt expires in 10 minutes. If you did not ask for it, you can ignore this email.`,
      html: `<div style="font-family:-apple-system,Helvetica,Arial,sans-serif;font-size:16px;color:#111">
<p>Your Omega sign-in code is</p><p style="font-size:32px;font-weight:800;letter-spacing:6px">${code}</p>
<p style="color:#666">It expires in 10 minutes. If you did not ask for it, you can ignore this email.</p></div>`,
    }),
  });
  if (!res.ok) {
    console.error('[omega-api] resend', res.status, await res.text().catch(() => ''));
    throw new HttpError(502, 'Could not send the email. Try again later.');
  }
};

export function authConfig() {
  return {
    apple: true,
    google: providerConfig().googleAudiences.length > 0,
    email: Boolean(process.env.RESEND_API_KEY),
  };
}
