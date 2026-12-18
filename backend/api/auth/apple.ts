import { getDb, route } from '../../lib/http.js';
import { providerConfig, signIn, verifyApple } from '../../lib/accounts.js';

/** POST /api/auth/apple { identityToken, email? } → { token, account } */
export default route(['POST'], async (req, res) => {
  const body = (req.body ?? {}) as { identityToken?: unknown };
  const id = await verifyApple(body.identityToken, providerConfig());
  const result = await signIn(getDb(), 'apple', id.subject, id.email);
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json(result);
});
