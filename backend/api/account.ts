import { getDb, route } from '../lib/http.js';
import { deleteAll } from '../lib/core.js';
import { deleteAccount, resolveOwner } from '../lib/accounts.js';

/**
 * DELETE /api/account
 * Signed in: deletes the account, its sessions and its backup.
 * Anonymous: removes every row of this device from Neon.
 */
export default route(['DELETE'], async (req, res) => {
  const db = getDb();
  const { owner, account } = await resolveOwner(db, req.headers.authorization);
  const deleted = account ? await deleteAccount(db, account.id) : await deleteAll(db, owner);
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({ deleted, accountDeleted: Boolean(account) });
});
