import { resolve } from 'node:path';

export function signupSettings(env = process.env) {
  if (!['development','test'].includes(env.NODE_ENV)) throw new Error('DB-2 signup is development/test only.');
  function positive(key, fallback) {
    const value = Number(env[key] || fallback);
    if (!Number.isSafeInteger(value) || value < 1) throw new Error('Invalid signup limit: '+key);
    return value;
  }
  return {
    deletionRateLimit:positive('ACCOUNT_DELETION_RATE_LIMIT',10),
    maxFileBytes:positive('SIGNUP_MAX_FILE_BYTES',5*1024*1024),
    maxPixels:positive('SIGNUP_MAX_IMAGE_PIXELS',16000000),
    maxRequestBytes:positive('SIGNUP_MAX_REQUEST_BYTES',25*1024*1024),
    maxMenus:positive('SIGNUP_MAX_MENUS',20),
    rateWindowMs:positive('SIGNUP_RATE_WINDOW_MS',15*60*1000),
    rateLimit:positive('SIGNUP_RATE_LIMIT',10),
    maxConcurrent:positive('SIGNUP_MAX_CONCURRENT',2),
    uploadRoot:resolve(env.SIGNUP_UPLOAD_ROOT || '.local/signup-images'),
  };
}
