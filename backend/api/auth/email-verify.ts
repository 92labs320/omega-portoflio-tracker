import { getDb, route } from '../../lib/http.js';
import { signIn, verifyEmailCode } from '../../lib/accounts.js';

/** POST /api/auth/email-verify { email, code } → { token, account } */
export default route(['POST'], async (req, res) => {
  const body = (req.body ?? {}) as { email?: unknown; code?: unknown };
  const db = getDb();
  const id = await verifyEmailCode(db, body.email, body.code);
  const result = await signIn(db, 'email', id.subject, id.email);
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json(result);
});
