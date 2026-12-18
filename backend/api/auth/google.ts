import { getDb, route } from '../../lib/http.js';
import { providerConfig, signIn, verifyGoogle } from '../../lib/accounts.js';

/** POST /api/auth/google { idToken } → { token, account } */
export default route(['POST'], async (req, res) => {
  const body = (req.body ?? {}) as { idToken?: unknown };
  const id = await verifyGoogle(body.idToken, providerConfig());
  const result = await signIn(getDb(), 'google', id.subject, id.email);
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json(result);
});
