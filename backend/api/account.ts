import type { VercelRequest, VercelResponse } from '@vercel/node';

import { getDb, route } from '../lib/http.js';
import { deleteAll, HttpError } from '../lib/core.js';
import {
  authConfig,
  deleteAccount,
  providerConfig,
  requireAccount,
  resendSender,
  resolveOwner,
  signIn,
  signOut,
  startEmailSignIn,
  verifyApple,
  verifyEmailCode,
  verifyGoogle,
} from '../lib/accounts.js';

/**
 * Accounts and sign-in, in one function (the Vercel Hobby plan allows 12 functions).
 * vercel.json rewrites /api/auth/<action> to /api/account?action=<action>.
 *
 * DELETE /api/account               signed in: deletes the account and its backup; anonymous: deletes this device's backup
 * GET    /api/auth/config           which sign-in methods the server accepts
 * POST   /api/auth/apple            { identityToken } → { token, account }
 * POST   /api/auth/google           { idToken } → { token, account }
 * POST   /api/auth/email-start      { email } → sends a 6-digit code
 * POST   /api/auth/email-verify     { email, code } → { token, account }
 * GET    /api/auth/session          → { account }
 * DELETE /api/auth/session          signs this device out
 */
const handlers: Record<string, (req: VercelRequest, res: VercelResponse) => Promise<void>> = {
  config: route(['GET'], async (_req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.status(200).json(authConfig());
  }),

  apple: route(['POST'], async (req, res) => {
    const body = (req.body ?? {}) as { identityToken?: unknown };
    const id = await verifyApple(body.identityToken, providerConfig());
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json(await signIn(getDb(), 'apple', id.subject, id.email));
  }),

  google: route(['POST'], async (req, res) => {
    const body = (req.body ?? {}) as { idToken?: unknown };
    const id = await verifyGoogle(body.idToken, providerConfig());
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json(await signIn(getDb(), 'google', id.subject, id.email));
  }),

  'email-start': route(['POST'], async (req, res) => {
    const body = (req.body ?? {}) as { email?: unknown };
    await startEmailSignIn(getDb(), body.email, resendSender);
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({ sent: true });
  }),

  'email-verify': route(['POST'], async (req, res) => {
    const body = (req.body ?? {}) as { email?: unknown; code?: unknown };
    const db = getDb();
    const id = await verifyEmailCode(db, body.email, body.code);
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json(await signIn(db, 'email', id.subject, id.email));
  }),

  session: route(['GET', 'DELETE'], async (req, res) => {
    const db = getDb();
    const { account, tokenHash } = await requireAccount(db, req.headers.authorization);
    res.setHeader('Cache-Control', 'no-store');
    if (req.method === 'DELETE') {
      await signOut(db, tokenHash);
      res.status(200).json({ signedOut: true });
      return;
    }
    res.status(200).json({ account });
  }),

  account: route(['DELETE'], async (req, res) => {
    const db = getDb();
    const { owner, account } = await resolveOwner(db, req.headers.authorization);
    const deleted = account ? await deleteAccount(db, account.id) : await deleteAll(db, owner);
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({ deleted, accountDeleted: Boolean(account) });
  }),
};

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const raw = req.query.action;
  const action = (Array.isArray(raw) ? raw[0] : raw) || 'account';
  const h = handlers[action];
  if (!h) {
    res.status(404).json({ error: new HttpError(404, 'Not found').message });
    return;
  }
  await h(req, res);
}
