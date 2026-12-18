import { getDb, route } from '../../lib/http.js';
import { requireAccount, signOut } from '../../lib/accounts.js';

/** GET /api/auth/session → { account }   DELETE /api/auth/session → signs this device out. */
export default route(['GET', 'DELETE'], async (req, res) => {
  const db = getDb();
  const { account, tokenHash } = await requireAccount(db, req.headers.authorization);
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'DELETE') {
    await signOut(db, tokenHash);
    res.status(200).json({ signedOut: true });
    return;
  }
  res.status(200).json({ account });
});
