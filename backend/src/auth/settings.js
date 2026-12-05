export function authSettings(env=process.env) {
  const n=(key,fallback)=>{const value=Number(env[key] || fallback);if(!Number.isSafeInteger(value)||value<=0)throw new Error('Invalid authentication setting: '+key);return value;};
  const secret=env.SESSION_SECRET;
  if(!secret || secret.length<32)throw new Error('SESSION_SECRET is required.');
  const origins=(env.AUTH_ORIGINS || 'http://127.0.0.1:3001').split(',').map(s=>s.trim());
  for(const origin of origins) {
    const url=new URL(origin);
    if(url.origin!==origin || url.username || url.password)throw new Error('Invalid AUTH_ORIGINS');
    if(url.protocol!=='https:' && !(env.NODE_ENV!=='production' && url.protocol==='http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname))) throw new Error('HTTPS is required outside localhost development.');
  }
  return {secret,origins,secure:env.NODE_ENV==='production'||origins.every(o=>o.startsWith('https:')),
    idleMs:n('AUTH_SESSION_IDLE_MS',1800000),absoluteMs:n('AUTH_SESSION_ABSOLUTE_MS',43200000),
    resetMs:n('AUTH_RESET_TOKEN_MS',1800000),
    windowMs:n('AUTH_RATE_WINDOW_MS',900000),loginLimit:n('AUTH_LOGIN_IP_LIMIT',10),
    accountLoginLimit:n('AUTH_LOGIN_ACCOUNT_LIMIT',10),mailLimit:n('AUTH_MAIL_IP_LIMIT',5),
    mailCooldownMs:n('AUTH_MAIL_COOLDOWN_MS',60000),mailAddressWindowMs:n('AUTH_MAIL_ADDRESS_WINDOW_MS',3600000),mailAddressLimit:n('AUTH_MAIL_ADDRESS_LIMIT',5),
    confirmLimit:n('AUTH_CONFIRM_IP_LIMIT',30),csrfLimit:n('AUTH_CSRF_IP_LIMIT',60),csrfMs:n('AUTH_CSRF_TTL_MS',1800000),
    maxConcurrent:n('AUTH_MAX_CONCURRENT',2),rateMaxKeys:n('AUTH_RATE_MAX_KEYS',10000),mailboxLimit:n('AUTH_DEV_MAILBOX_LIMIT',100),bodyBytes:n('AUTH_MAX_BODY_BYTES',16384)};
}
