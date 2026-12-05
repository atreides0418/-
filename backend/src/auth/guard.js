import { ApiError } from '../signup/validation.js';

// Reused by /me and transactional restaurant authorization. Never trust body IDs.
export async function authenticatedUser(db, session, lock=false) {
  if (!session?.userId || !Number.isFinite(session.absoluteExpiresAt) || session.absoluteExpiresAt<=Date.now())
    throw new ApiError(401,'UNAUTHENTICATED');
  const user=(await db.query(`SELECT id,nickname,account_type,email_verified_at,status,auth_version FROM users WHERE id=$1${lock?' FOR SHARE':''}`,[session.userId])).rows[0];
  if(!user || user.status!=='active' || String(user.auth_version)!==session.authVersion)
    throw new ApiError(401,'UNAUTHENTICATED');
  return user;
}
