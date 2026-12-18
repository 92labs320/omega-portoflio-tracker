import { route } from '../../lib/http.js';
import { authConfig } from '../../lib/accounts.js';

/** GET /api/auth/config → which sign-in methods the server accepts. */
export default route(['GET'], async (_req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.status(200).json(authConfig());
});
