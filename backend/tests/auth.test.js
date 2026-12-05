import { test,before,after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID,randomBytes } from 'node:crypto';
import argon2 from 'argon2';
import { createPool } from '../src/database/config.js';
import { migrate } from '../src/database/migrate.js';
import { createApp } from '../src/app.js';
import { signupSettings } from '../src/signup/settings.js';
import { authSettings } from '../src/auth/settings.js';
import { createMemoryMailer } from '../src/auth/mailer.js';
import { digestToken } from '../src/auth/service.js';
import { seedDevelopmentLegal,developmentVersion } from '../database/seeds/development-legal.js';
import { testAuth,browser } from './auth-helpers.js';

const admin=createPool('hannamgai_test'),pool=createPool('hannamgai_test',true);
const ids=new Set();const memory=createMemoryMailer(1000);
let failMail=false,server,base,settings;
const mailer={async send(message){if(failMail)throw new Error('synthetic delivery failure');await memory.send(message);}};
async function launch(overrides={},run){
  const app=createApp({pool,settings,auth:testAuth(overrides),mailer});
  const s=app.listen(0,'127.0.0.1');await new Promise(r=>s.once('listening',r));
  const url='http://127.0.0.1:'+s.address().port;app.locals.auth.origins.push(url);
  try {await run(url,app);}finally{await new Promise(r=>s.close(r));}
}
async function fixture(type='guest',active=false,url=base) {
  const key=randomUUID();const client=browser(url);
  const input={accountType:type,email:key+'@example.invalid',nickname:key.slice(0,18),password:' synthetic auth password ',
    consents:['service_terms','personal_data_collection'].map(type=>({type,version:developmentVersion,agreed:true}))};
  if(type==='operator')input.restaurant={restaurantName:'가상 인증 식당',restaurantId:'auth-'+key.slice(0,20),menus:[]};
  const signup=await client.post('/signups',input);assert.equal(signup.status,201);
  const user=(await pool.query('SELECT * FROM users WHERE email_key=$1',[input.email])).rows[0];ids.add(user.id);
  const message=memory.take(input.email,'verify_email');
  assert.equal(message,undefined);assert.equal(user.status,'active');assert.equal(user.email_verified_at,null);
  return {input,user,client,message,signup};
}
const login=f=>f.client.post('/login',{email:f.input.email,password:f.input.password});
async function resetMessage(f,client=f.client){assert.equal((await client.post('/password-reset/request',{email:f.input.email})).status,202);return memory.take(f.input.email,'reset_password');}
async function expire(token){await admin.query("UPDATE auth_tokens SET created_at=now()-interval '2 days',expires_at=now()-interval '1 day' WHERE token_digest=$1",[digestToken(token)]);}
before(async()=>{
  await migrate('hannamgai_test');await seedDevelopmentLegal(admin);
  settings={...signupSettings({...process.env,NODE_ENV:'test'}),rateLimit:10000,maxConcurrent:8};
  const app=createApp({pool,settings,auth:testAuth(),mailer});
  server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  base='http://127.0.0.1:'+server.address().port;app.locals.auth.origins.push(base);
});
after(async()=>{
  failMail=false;if(server)await new Promise(r=>server.close(r));memory.clear();
  const c=await admin.connect();
  try{
    await c.query('BEGIN');const values=[...ids];
    await c.query('DELETE FROM user_consents WHERE user_id=ANY($1)',[values]);
    await c.query('DELETE FROM restaurants WHERE id IN (SELECT restaurant_id FROM restaurant_members WHERE user_id=ANY($1))',[values]);
    await c.query('DELETE FROM users WHERE id=ANY($1)',[values]);await c.query('COMMIT');
  }finally{c.release();await pool.end();await admin.end();}
});

test('signup saves active unverified email without any verification token or session',async()=>{
 const f=await fixture('operator');assert.equal(f.signup.body.status,'active');assert.equal(f.signup.body.nextAction,'login');assert.equal(f.signup.body.emailVerificationAvailable,false);assert.equal(f.user.email,f.input.email);assert.equal(f.user.email_verified_at,null);
 assert.equal((await pool.query('SELECT 1 FROM auth_tokens WHERE user_id=$1',[f.user.id])).rowCount,0);
 assert.equal((await pool.query('SELECT 1 FROM auth_sessions WHERE user_id=$1',[f.user.id])).rowCount,0);
 assert.equal((await pool.query('SELECT r.status FROM restaurants r JOIN restaurant_members m ON m.restaurant_id=r.id WHERE m.user_id=$1',[f.user.id])).rows[0].status,'pending_verification');
});
test('retired verification and resend endpoints cannot issue or consume tokens',async()=>{const f=await fixture();for(const path of ['/verify-email','/resend-verification'])assert.equal((await f.client.post(path,{email:f.input.email,token:'old-token'})).status,404);assert.equal((await pool.query('SELECT 1 FROM auth_tokens WHERE user_id=$1',[f.user.id])).rowCount,0);});
test('mail transport failure does not affect signup or immediate login',async()=>{try{failMail=true;const f=await fixture();assert.equal((await login(f)).status,200);}finally{failMail=false;}});
for(const type of ['guest','operator'])test(type+' login creates a PostgreSQL session and safe /me response',async()=>{
  const f=await fixture(type,true);const result=await login(f);assert.equal(result.status,200);
  const me=await f.client.me();assert.equal(me.status,200);assert.deepEqual(Object.keys(me.body).sort(),['accountType','emailVerified','id','nickname']);assert.equal(me.body.accountType,type);
  assert.equal((await pool.query('SELECT 1 FROM auth_sessions WHERE user_id=$1',[f.user.id])).rowCount,1);
  const cookie=result.headers.getSetCookie().find(c=>c.startsWith('hannam.sid='));assert.ok(cookie?.includes('HttpOnly'));assert.ok(cookie.includes('SameSite=Lax'));assert.ok(!cookie.includes('Secure'));
});
test('bad password and unknown email share login failure',async()=>{
  const f=await fixture();const outcomes=[await f.client.post('/login',{email:f.input.email,password:'wrong password'}),await f.client.post('/login',{email:randomUUID()+'@example.invalid',password:'wrong password'})];
  assert.ok(outcomes.every(r=>r.status===401));assert.ok(outcomes.every(r=>r.body.error.code==='AUTHENTICATION_FAILED'));
});
for(const status of ['suspended','withdrawn'])test(status+' user cannot log in',async()=>{
  const f=await fixture('guest',true);await admin.query('UPDATE users SET status=$1 WHERE id=$2',[status,f.user.id]);assert.equal((await login(f)).status,401);
});
test('session ID is regenerated and the prior ID no longer authenticates',async()=>{
  const f=await fixture('guest',true);assert.equal((await login(f)).status,200);const prior={...f.client.cookies};
  assert.equal((await login(f)).status,200);assert.ok(prior['hannam.sid']!==f.client.cookies['hannam.sid']);
  assert.equal((await browser(base,prior).me()).status,401);assert.equal((await f.client.me()).status,200);
});
test('attacker supplied session ID is not adopted on login',async()=>{
  const f=await fixture('guest',true);f.client.cookies['hannam.sid']='s%3Aattacker.invalid';assert.equal((await login(f)).status,200);assert.ok(!f.client.cookies['hannam.sid'].includes('attacker'));
});
test('logout removes session and repeated logout is safe',async()=>{
  const f=await fixture('guest',true);await login(f);const prior={...f.client.cookies};assert.equal((await f.client.post('/logout',{})).status,200);
  assert.equal((await pool.query('SELECT 1 FROM auth_sessions WHERE user_id=$1',[f.user.id])).rowCount,0);
  assert.equal((await browser(base,prior).me()).status,401);assert.equal((await f.client.post('/logout',{})).status,200);
});
test('a concurrent user lookup cannot recreate a logged-out session',async()=>{
  const f=await fixture('guest',true);await login(f);const reader=browser(base,{...f.client.cookies});
  const [,logout]=await Promise.all([reader.me(),f.client.post('/logout',{})]);assert.equal(logout.status,200);
  assert.equal((await pool.query('SELECT 1 FROM auth_sessions WHERE user_id=$1',[f.user.id])).rowCount,0);assert.equal((await reader.me()).status,401);
});
test('expired server-side session is rejected even if cookie is replayed',async()=>{
  const f=await fixture('guest',true);await login(f);await admin.query("UPDATE auth_sessions SET expire=(now() AT TIME ZONE 'UTC')-interval '1 second' WHERE user_id=$1",[f.user.id]);assert.equal((await f.client.me()).status,401);
});
test('absolute expiry rejects a session even with a future idle expiry',async()=>{
  const f=await fixture('guest',true);await login(f);await admin.query("UPDATE auth_sessions SET sess=jsonb_set(sess::jsonb,'{absoluteExpiresAt}',to_jsonb($1::bigint))::json,expire=(now() AT TIME ZONE 'UTC')+interval '1 hour' WHERE user_id=$2",[Date.now()-1,f.user.id]);assert.equal((await f.client.me()).status,401);
});
test('activity extends idle expiry without extending absolute expiry',async()=>{
  const f=await fixture('guest',true);await login(f);const before=(await pool.query('SELECT sess FROM auth_sessions WHERE user_id=$1',[f.user.id])).rows[0];
  await admin.query("UPDATE auth_sessions SET expire=(now() AT TIME ZONE 'UTC')+interval '1 minute' WHERE user_id=$1",[f.user.id]);assert.equal((await f.client.me()).status,200);
  const after=(await pool.query("SELECT sess,expire>(now() AT TIME ZONE 'UTC')+interval '20 minutes' AS extended FROM auth_sessions WHERE user_id=$1",[f.user.id])).rows[0];assert.ok(after.extended);assert.equal(before.sess.absoluteExpiresAt,after.sess.absoluteExpiresAt);
});
test('suspension and reactivation do not revive an old session',async()=>{
  const f=await fixture('guest',true);await login(f);const old={...f.client.cookies};
  await admin.query("UPDATE users SET status='suspended' WHERE id=$1",[f.user.id]);assert.equal((await f.client.me()).status,401);
  await admin.query("UPDATE users SET status='active' WHERE id=$1",[f.user.id]);assert.equal((await browser(base,old).me()).status,401);
});
test('password reset hashes the new password, revokes every session and rejects old credentials',async()=>{
  const f=await fixture('guest',true);await login(f);const other=browser(base);await other.post('/login',{email:f.input.email,password:f.input.password});
  const message=await resetMessage(f);assert.ok(message);const newPassword=' replacement password ';
  assert.equal((await browser(base).post('/password-reset/confirm',{token:message.token,password:newPassword})).status,200);
  assert.equal((await pool.query('SELECT 1 FROM auth_sessions WHERE user_id=$1',[f.user.id])).rowCount,0);
  assert.equal((await f.client.me()).status,401);assert.equal((await other.me()).status,401);assert.equal((await login(f)).status,401);
  assert.equal((await f.client.post('/login',{email:f.input.email,password:newPassword})).status,200);
  const row=(await pool.query('SELECT password_hash,status FROM users WHERE id=$1',[f.user.id])).rows[0];assert.equal(row.status,'active');assert.ok(await argon2.verify(row.password_hash,newPassword));assert.ok(row.password_hash!==newPassword);
});
test('expired reset token cannot change password',async()=>{
  const f=await fixture('guest',true);const message=await resetMessage(f);await expire(message.token);assert.equal((await f.client.post('/password-reset/confirm',{token:message.token,password:'new test password'})).status,400);assert.equal((await login(f)).status,200);
});
test('login racing with password reset cannot leave an old-credential session usable',async()=>{
  const f=await fixture('guest',true);const message=await resetMessage(f);
  const [attempt,reset]=await Promise.all([login(f),browser(base).post('/password-reset/confirm',{token:message.token,password:'concurrent replacement password'})]);
  assert.ok([200,401].includes(attempt.status));assert.equal(reset.status,200);assert.equal((await f.client.me()).status,401);
});
test('a newly issued reset token revokes the previous one',async()=>{
  const f=await fixture('guest',true);const old=await resetMessage(f);const current=await resetMessage(f);
  assert.equal((await f.client.post('/password-reset/confirm',{token:old.token,password:'test replacement password'})).status,400);
  assert.equal((await f.client.post('/password-reset/confirm',{token:current.token,password:'test replacement password'})).status,200);
});
test('reset token is single-use under concurrent requests',async()=>{
  const f=await fixture('guest',true);const message=await resetMessage(f);const payload={token:message.token,password:'replacement test password'};
  const results=await Promise.all([f.client.post('/password-reset/confirm',payload),browser(base).post('/password-reset/confirm',payload)]);assert.deepEqual(results.map(r=>r.status).sort(),[200,400]);assert.equal((await f.client.post('/password-reset/confirm',payload)).status,400);
});
for(const status of ['pending','suspended','withdrawn'])test(status+' account is not eligible for password-reset delivery',async()=>{
  const f=await fixture('guest',status!=='pending');await admin.query('UPDATE users SET status=$1 WHERE id=$2',[status,f.user.id]);
  assert.equal(await resetMessage(f),undefined);
});
test('suspension after reset-token issuance prevents reset confirmation',async()=>{
  const f=await fixture('guest',true);const message=await resetMessage(f);await admin.query("UPDATE users SET status='suspended' WHERE id=$1",[f.user.id]);assert.equal((await f.client.post('/password-reset/confirm',{token:message.token,password:'test replacement password'})).status,400);
});
test('unknown tokens cannot be used for password reset',async()=>{
  const f=await fixture();assert.equal((await f.client.post('/password-reset/confirm',{token:randomBytes(32).toString('hex'),password:'test replacement password'})).status,400);
});
test('CSRF requires both allowed Origin and a matching signed token',async()=>{
  const c=browser(base);const path='/api/v1/auth/login',payload=JSON.stringify({email:'nobody@example.invalid',password:'test password'});
  assert.equal((await c.raw(path,{method:'POST',headers:{'Content-Type':'application/json'},body:payload})).status,403);
  const token=await c.csrf();
  for(const headers of [{'X-CSRF-Token':token,Origin:'https://untrusted.invalid'},{'X-CSRF-Token':'tampered'}, {'X-CSRF-Token':token,Origin:''}])assert.equal((await c.raw(path,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:payload})).status,403);
});
test('pre-login CSRF token is invalid after session regeneration',async()=>{
  const f=await fixture('guest',true);const old=await f.client.csrf();await login(f);
  assert.equal((await f.client.raw('/api/v1/auth/logout',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':old},body:'{}'})).status,403);
  assert.equal((await f.client.me()).status,200);
});
test('login IP limit and account limit are separately enforced',async()=>{
  await launch({loginLimit:1},async url=>{const c=browser(url),input={email:randomUUID()+'@example.invalid',password:'test password'};assert.equal((await c.post('/login',input)).status,401);assert.equal((await c.post('/login',input)).status,429);});
  await launch({accountLoginLimit:1},async url=>{const input={email:randomUUID()+'@example.invalid',password:'test password'};assert.equal((await browser(url).post('/login',input)).status,401);assert.equal((await browser(url).post('/login',input)).status,429);});
});
test('resend cooldown silently suppresses duplicates and mail IP limit applies',async()=>{
  await launch({mailCooldownMs:60000},async url=>{const f=await fixture('guest',false,url);await f.client.post('/password-reset/request',{email:f.input.email});assert.ok(memory.take(f.input.email,'reset_password'));assert.equal((await f.client.post('/password-reset/request',{email:f.input.email})).status,202);assert.equal(memory.take(f.input.email,'reset_password'),undefined);});
  await launch({mailLimit:1},async url=>{const c=browser(url);assert.equal((await c.post('/password-reset/request',{email:'none@example.invalid'})).status,202);assert.equal((await c.post('/password-reset/request',{email:'none@example.invalid'})).status,429);});
});
test('address hourly cap and confirmation IP cap apply',async()=>{
  await launch({mailAddressLimit:1},async url=>{const f=await fixture('guest',false,url);await f.client.post('/password-reset/request',{email:f.input.email});memory.take(f.input.email,'reset_password');await f.client.post('/password-reset/request',{email:f.input.email});assert.equal(memory.take(f.input.email,'reset_password'),undefined);});
  await launch({confirmLimit:1},async url=>{const c=browser(url);assert.equal((await c.post('/password-reset/confirm',{token:'invalid',password:'test replacement password'})).status,400);assert.equal((await c.post('/password-reset/confirm',{token:'invalid',password:'test replacement password'})).status,429);});
});
test('secure production configuration requires HTTPS and auth_version cannot be set directly',async()=>{
  const secure=authSettings({NODE_ENV:'production',SESSION_SECRET:randomBytes(32).toString('hex'),AUTH_ORIGINS:'https://example.invalid'});assert.equal(secure.secure,true);
  assert.throws(()=>authSettings({NODE_ENV:'production',SESSION_SECRET:randomBytes(32).toString('hex'),AUTH_ORIGINS:'http://127.0.0.1:3001'}));
  const f=await fixture();await assert.rejects(admin.query('UPDATE users SET auth_version=123 WHERE id=$1',[f.user.id]),{code:'23514'});
  assert.equal(authSettings({...process.env,NODE_ENV:'test',AUTH_RATE_MAX_KEYS:'50'}).rateMaxKeys,50);
});
