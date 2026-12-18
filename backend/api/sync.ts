import { getDb, route } from '../lib/http.js';
import { sync } from '../lib/core.js';
import { resolveOwner } from '../lib/accounts.js';

/** POST /api/sync  { cursor, changes[] } → { cursor, hasMore, rows[] } */
export default route(['POST'], async (req, res) => {
  const db = getDb();
  const { owner } = await resolveOwner(db, req.headers.authorization);
  const result = await sync(db, owner, req.body);
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json(result);
});
