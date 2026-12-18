import { getDb, route } from '../../lib/http.js';
import { resendSender, startEmailSignIn } from '../../lib/accounts.js';

/** POST /api/auth/email-start { email } → sends a 6-digit code. */
export default route(['POST'], async (req, res) => {
  const body = (req.body ?? {}) as { email?: unknown };
  await startEmailSignIn(getDb(), body.email, resendSender);
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({ sent: true });
});
