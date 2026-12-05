import session from 'express-session';
import connectPgSimple from 'connect-pg-simple';

const PgStore = connectPgSimple(session);
export function createSessionStore(pool, maxAgeMs) {
  if (!Number.isSafeInteger(maxAgeMs) || maxAgeMs <= 0) {
    throw new Error('An explicitly approved session lifetime is required.');
  }
  return new PgStore({
    pool, schemaName: 'public', tableName: 'auth_sessions',
    createTableIfMissing: false, pruneSessionInterval: false,
    ttl: Math.ceil(maxAgeMs / 1000),
  });
}

export function sessionOptions(pool, { secret, maxAgeMs, secure = true }) {
  if (!secret || secret.length < 32) throw new Error('Session secret is missing or too short.');
  return {
    store: createSessionStore(pool, maxAgeMs),
    secret, resave: false, saveUninitialized: false,
    cookie: { httpOnly: true, secure, sameSite: 'lax', maxAge: maxAgeMs },
  };
}

export async function revokeUserSessions(pool, userId) {
  await pool.query('DELETE FROM auth_sessions WHERE user_id = $1', [userId]);
}
