import { randomBytes,createHash,createHmac } from 'node:crypto';
import { ApiError } from '../signup/validation.js';
import { hashPassword,verifyPassword } from './password.js';

export const digestToken=token=>createHash('sha256').update(token).digest();
export const publicUser=user=>({id:user.id,nickname:user.nickname,accountType:user.account_type,emailVerified:Boolean(user.email_verified_at)});
const unauthorized=()=>new ApiError(401,'AUTHENTICATION_FAILED');
const tokenError=()=>new ApiError(400,'TOKEN_INVALID_OR_EXPIRED');
export async function transaction(pool,run,beforeCommit=()=>{}) {
  const c=await pool.connect();
  try {await c.query('BEGIN');await c.query("SET LOCAL lock_timeout='5s'");await c.query("SET LOCAL statement_timeout='10s'");const result=await run(c);beforeCommit();await c.query('COMMIT');return result;}
  catch(error){try{await c.query('ROLLBACK');}catch{}throw error;}finally{c.release();}
}
export function createAuthService(pool,config,mailer) {
  const mailCounters=new Map(),loginCounters=new Map();
  const key=value=>createHmac('sha256',config.secret).update(value).digest('hex');
  function counter(map,value,windowMs,max,cooldown=0) {
    const now=Date.now();for(const [k,v] of map)if(v.until<=now)map.delete(k);
    const k=key(value),entry=map.get(k) || {until:now+windowMs,count:0,last:0};
    if(entry.count>=max || now-entry.last<cooldown)return false;
    // Bounded process memory; reject rather than evict live protections.
    if(!map.has(k)&&map.size>=config.rateMaxKeys)return false;
    entry.count++;entry.last=now;map.set(k,entry);return true;
  }
  async function issue(c,user,purpose) {
    if(purpose!=='reset_password')throw new ApiError(410,'EMAIL_VERIFICATION_DISABLED');
    const token=randomBytes(32).toString('hex');
    await c.query('UPDATE auth_tokens SET revoked_at=now() WHERE user_id=$1 AND purpose=$2 AND consumed_at IS NULL AND revoked_at IS NULL',[user.id,purpose]);
    await c.query(`INSERT INTO auth_tokens(token_digest,user_id,purpose,target_email_key,expires_at)
      VALUES($1,$2,$3,$4,clock_timestamp()+($5::bigint*interval '1 millisecond'))`,[digestToken(token),user.id,purpose,user.email_key,config.resetMs]);
    return {email:user.email_key,purpose,token,link:config.origins[0]+'/reset-password'+'#token='+token};
  }
  async function deliver(message) {
    if(!message)return 'not_requested';
    try{await mailer.send(message);return 'development_capture';}catch{return 'failed';}
  }
  async function requestMail(email,purpose) {
    if(!counter(mailCounters,email,config.mailAddressWindowMs,config.mailAddressLimit,config.mailCooldownMs))return;
    const message=await transaction(pool,async c=>{
      const user=(await c.query('SELECT * FROM users WHERE email_key=$1 FOR NO KEY UPDATE',[email])).rows[0];
      if(!user || user.status!=='active')return;
      return issue(c,user,purpose);
    });
    await deliver(message); // Same public response for unknown, throttled and delivery failure.
  }
  async function withToken(token,purpose,run) {
    if(typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token))throw tokenError();
    const digest=digestToken(token);
    return transaction(pool,async c=>{
      const found=(await c.query('SELECT user_id FROM auth_tokens WHERE token_digest=$1 AND purpose=$2',[digest,purpose])).rows[0];
      if(!found)throw tokenError();
      // All token consumers and issuers lock user first, token second.
      const user=(await c.query('SELECT * FROM users WHERE id=$1 FOR NO KEY UPDATE',[found.user_id])).rows[0];
      const row=(await c.query('SELECT *,expires_at>clock_timestamp() AS valid FROM auth_tokens WHERE token_digest=$1 AND purpose=$2 FOR UPDATE',[digest,purpose])).rows[0];
      if(!user||!row||!row.valid||row.consumed_at||row.revoked_at||row.target_email_key!==user.email_key)throw tokenError();
      if(user.status!=='active')throw tokenError();
      await run(c,user);
      await c.query('UPDATE auth_tokens SET consumed_at=clock_timestamp() WHERE token_digest=$1',[digest]);
    });
  }
  async function reset(token,password) {
    if(typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token))throw tokenError();
    const hash=await hashPassword(password);
    await withToken(token,'reset_password',async(c,user)=>{
      await c.query('UPDATE users SET password_hash=$1,updated_at=clock_timestamp() WHERE id=$2',[hash,user.id]);
      await c.query('DELETE FROM auth_sessions WHERE user_id=$1',[user.id]);
    });
  }
  async function login(email,password,establish) {
    if(!counter(loginCounters,email,config.windowMs,config.accountLoginLimit))throw new ApiError(429,'RATE_LIMITED');
    const snapshot=(await pool.query('SELECT * FROM users WHERE email_key=$1',[email])).rows[0];
    if(!await verifyPassword(snapshot?.password_hash,password))throw unauthorized();
    return transaction(pool,async c=>{
      const user=(await c.query('SELECT * FROM users WHERE id=$1 FOR NO KEY UPDATE',[snapshot.id])).rows[0];
      if(!user||user.status!=='active'||user.password_hash!==snapshot.password_hash||user.auth_version!==snapshot.auth_version)throw unauthorized();
      await establish(user); // NO KEY UPDATE permits the session connection's FK key-share lock.
      return publicUser(user);
    });
  }
  return {issue,deliver,requestMail,reset,login};
}
