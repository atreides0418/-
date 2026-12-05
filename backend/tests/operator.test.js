import { test,before,after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createPool } from '../src/database/config.js';
import { migrate } from '../src/database/migrate.js';
import { createApp } from '../src/app.js';
import { signupSettings } from '../src/signup/settings.js';
import { createMemoryMailer } from '../src/auth/mailer.js';
import { hashPassword } from '../src/auth/password.js';
import { transaction,digestToken } from '../src/auth/service.js';
import { lockRestaurant,requireRestaurantRole } from '../src/operator/authorization.js';
import { createOperatorService } from '../src/operator/service.js';
import { testAuth,browser } from './auth-helpers.js';

const admin=createPool('hannamgai_test'),pool=createPool('hannamgai_test',true),memory=createMemoryMailer(1000);
const users=[],stores=[];let base,server,hash,failMail=false;
before(async()=>{
  await migrate('hannamgai_test');hash=await hashPassword('synthetic operator password');
  const app=createApp({pool,settings:signupSettings({...process.env,NODE_ENV:'test'}),auth:testAuth(),
    mailer:{async send(message){if(failMail)throw new Error('synthetic');await memory.send(message);}}});
  server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  base='http://127.0.0.1:'+server.address().port;app.locals.auth.origins.push(base);
});
after(async()=>{
  if(server)await new Promise(r=>server.close(r));
  await admin.query('DELETE FROM restaurants WHERE id=ANY($1::uuid[])',[stores]);
  await admin.query('DELETE FROM users WHERE id=ANY($1::uuid[])',[users]);
  memory.clear();await pool.end();await admin.end();
});
async function account(type='operator',status='active') {
  const id=randomUUID(),email=id+'@example.invalid';users.push(id);
  await transaction(admin,async c=>{
    await c.query(`INSERT INTO users(id,email,email_key,nickname,nickname_key,password_hash,account_type,status,email_verified_at)
      VALUES($1,$2,$2,$3,$3,$4,$5,$6,CASE WHEN $6='pending' THEN NULL ELSE now() END)`,[id,email,id.slice(0,18),hash,type,status]);
    if(type==='guest')await c.query('INSERT INTO customer_profiles(user_id) VALUES($1)',[id]);
  });
  const client=browser(base);
  if(status==='active')assert.equal((await client.post('/login',{email,password:'synthetic operator password'})).status,200);
  return {id,email,client};
}
async function store(owner,status='active') {
  const id=randomUUID();stores.push(id);
  await admin.query("INSERT INTO restaurants(id,handle,handle_key,name,status,verified_at) VALUES($1,$2,$2,'가상 권한 식당',$3,now())",[id,id,status]);
  await member(id,owner,'owner');return id;
}
async function member(id,user,role='manager'){await admin.query('INSERT INTO restaurant_members(restaurant_id,user_id,role) VALUES($1,$2,$3)',[id,user.id,role]);}
async function request(user,path,body={},method='POST') {
  const token=await user.client.csrf();return user.client.raw('/api/v1/operator'+path,{method,
    headers:{'Content-Type':'application/json','X-CSRF-Token':token},body:JSON.stringify(body)});
}
const get=(u,path)=>u.client.raw('/api/v1/operator'+path);
async function twice(user,path,body) {
  const token=await user.client.csrf();
  return Promise.all([1,2].map(()=>user.client.raw('/api/v1/operator'+path,{method:'POST',
    headers:{'Content-Type':'application/json','X-CSRF-Token':token},body:JSON.stringify(body)})));
}
async function fixture(){const owner=await account(),target=await account(),id=await store(owner);return {owner,target,id};}
async function invite(f){const response=await request(f.owner,`/restaurants/${f.id}/invitations`,{inviteeUserId:f.target.id});assert.equal(response.status,201);return {...response.body,token:memory.take(f.target.email,'restaurant_invitation')?.token};}
const accept=(u,i)=>request(u,`/invitations/${i.id}/accept`,{token:i.token});
const revoke=(f,i)=>request(f.owner,`/restaurants/${f.id}/invitations/${i.id}/revoke`);
const remove=(u,id,target)=>request(u,`/restaurants/${id}/members/${target.id}`,{},'DELETE');
async function expire(i){await admin.query("UPDATE restaurant_invitations SET created_at=now()-interval '4 days',expires_at=now()-interval '1 day' WHERE id=$1",[i.id]);}

test('guest cannot use operator API',async()=>assert.equal((await get(await account('guest'),'/restaurants')).status,403));
test('anonymous and pending accounts cannot use operator API',async()=>assert.equal((await get(await account('operator','pending'),'/restaurants')).status,401));
for(const state of ['suspended','withdrawn'])test(state+' invalidates existing session at management API',async()=>{
  const u=await account();await admin.query('UPDATE users SET status=$1 WHERE id=$2',[state,u.id]);assert.equal((await get(u,'/restaurants')).status,401);
});
test('operator lists only own stores including pending status',async()=>{
  const f=await fixture();await store(f.target);await store(f.owner,'pending_verification');const r=await get(f.owner,'/restaurants');
  assert.equal(r.status,200);assert.equal(r.body.restaurants.length,2);assert.ok(r.body.restaurants.some(r=>r.status==='pending_verification'));
});
for(const role of ['owner','manager'])test(role+' can read own members without private data',async()=>{
  const f=await fixture();await member(f.id,f.target);const r=await get(role==='owner'?f.owner:f.target,`/restaurants/${f.id}/members`);
  assert.equal(r.status,200);assert.equal(r.body.members.length,2);assert.ok(!JSON.stringify(r.body).includes('@'));assert.deepEqual(Object.keys(r.body.members[0]).sort(),['created_at','id','nickname','role']);
});
test('outsider cannot read another store members',async()=>{const f=await fixture();assert.equal((await get(f.target,`/restaurants/${f.id}/members`)).status,403);});
for(const state of ['pending_verification','rejected','suspended','closed'])test(state+' store blocks management',async()=>{
  const f=await fixture();await admin.query('UPDATE restaurants SET status=$1 WHERE id=$2',[state,f.id]);assert.equal((await get(f.owner,`/restaurants/${f.id}/members`)).status,403);
});
test('invitation has exact 72h lifetime and digest-only storage',async()=>{
  const f=await fixture(),i=await invite(f);assert.equal(new Date(i.expires_at)-new Date(i.created_at),72*3600000);
  const row=(await pool.query('SELECT token_digest FROM restaurant_invitations WHERE id=$1',[i.id])).rows[0];assert.ok(row.token_digest.equals(digestToken(i.token)));
  const list=await get(f.target,'/invitations');assert.equal(list.body.invitations.length,1);assert.ok(!JSON.stringify(list.body).includes(i.token));
});
test('manager cannot invite',async()=>{const f=await fixture();await member(f.id,f.target);assert.equal((await request(f.target,`/restaurants/${f.id}/invitations`,{inviteeUserId:(await account()).id})).status,403);});
for(const type of ['guest','missing','pending'])test(type+' target cannot be invited',async()=>{
  const f=await fixture(),target=type==='missing'?{id:randomUUID()}:await account(type==='guest'?'guest':'operator',type==='pending'?'pending':'active');
  assert.equal((await request(f.owner,`/restaurants/${f.id}/invitations`,{inviteeUserId:target.id})).status,422);
});
test('existing member and duplicate pending invitation rejected',async()=>{
  const f=await fixture();await invite(f);assert.equal((await request(f.owner,`/restaurants/${f.id}/invitations`,{inviteeUserId:f.target.id})).status,409);
  assert.equal((await request(f.owner,`/restaurants/${f.id}/invitations`,{inviteeUserId:f.owner.id})).status,409);
});
test('received invitations scoped to target and forged query rejected',async()=>{
  const f=await fixture();await invite(f);assert.deepEqual((await get(f.owner,'/invitations')).body.invitations,[]);
  assert.equal((await get(f.owner,'/invitations?userId='+f.target.id)).status,422);
});
test('accept creates manager and replay fails',async()=>{
  const f=await fixture(),i=await invite(f);assert.equal((await accept(f.target,i)).status,200);assert.equal((await accept(f.target,i)).status,409);
  assert.equal((await pool.query('SELECT role FROM restaurant_members WHERE restaurant_id=$1 AND user_id=$2',[f.id,f.target.id])).rows[0].role,'manager');
});
test('expired invitation blocked and re-invite expires old row',async()=>{
  const f=await fixture(),i=await invite(f);await expire(i);assert.equal((await accept(f.target,i)).status,409);
  assert.equal((await get(f.target,'/invitations')).body.invitations[0].status,'expired');const next=await invite(f);assert.notEqual(next.id,i.id);
  assert.equal((await pool.query('SELECT status FROM restaurant_invitations WHERE id=$1',[i.id])).rows[0].status,'expired');
});
test('revoked invitation cannot be accepted',async()=>{const f=await fixture(),i=await invite(f);assert.equal((await revoke(f,i)).status,200);assert.equal((await accept(f.target,i)).status,409);});
test('token possession without target identity cannot accept or decline',async()=>{
  const f=await fixture(),i=await invite(f);assert.equal((await accept(f.owner,i)).status,403);assert.equal((await request(f.owner,`/invitations/${i.id}/decline`)).status,403);
});
test('wrong token cannot accept',async()=>{const f=await fixture(),i=await invite(f);assert.equal((await accept(f.target,{...i,token:'0'.repeat(64)})).status,400);});
test('loss of inviter owner role prevents acceptance',async()=>{
  const f=await fixture(),i=await invite(f);await admin.query("UPDATE restaurant_members SET role='manager' WHERE restaurant_id=$1 AND user_id=$2",[f.id,f.owner.id]);assert.equal((await accept(f.target,i)).status,409);
});
test('suspended inviter prevents acceptance',async()=>{
  const f=await fixture(),i=await invite(f);await admin.query("UPDATE users SET status='suspended' WHERE id=$1",[f.owner.id]);assert.equal((await accept(f.target,i)).status,409);
});
test('inactive store prevents acceptance',async()=>{const f=await fixture(),i=await invite(f);await admin.query("UPDATE restaurants SET status='suspended' WHERE id=$1",[f.id]);assert.equal((await accept(f.target,i)).status,403);});
test('decline is final and permits new invitation',async()=>{const f=await fixture(),i=await invite(f);assert.equal((await request(f.target,`/invitations/${i.id}/decline`)).status,200);assert.equal((await accept(f.target,i)).status,409);await invite(f);});
test('wrong-store revoke rejected',async()=>{const f=await fixture(),i=await invite(f),other=await store(f.owner);assert.equal((await request(f.owner,`/restaurants/${other}/invitations/${i.id}/revoke`)).status,403);});
test('concurrent accept and revoke have exactly one winner',async()=>{
  const f=await fixture(),i=await invite(f),results=await Promise.all([accept(f.target,i),revoke(f,i)]);assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  const status=(await pool.query('SELECT status FROM restaurant_invitations WHERE id=$1',[i.id])).rows[0].status;
  assert.equal((await pool.query('SELECT 1 FROM restaurant_members WHERE restaurant_id=$1 AND user_id=$2',[f.id,f.target.id])).rowCount,status==='accepted'?1:0);
});
test('concurrent accept creates one membership',async()=>{
  const f=await fixture(),i=await invite(f);const results=await twice(f.target,`/invitations/${i.id}/accept`,{token:i.token});assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
});
test('concurrent invite creates one pending record',async()=>{
  const f=await fixture();const results=await twice(f.owner,`/restaurants/${f.id}/invitations`,{inviteeUserId:f.target.id});assert.deepEqual(results.map(r=>r.status).sort(),[201,409]);
});
test('owner removes manager and existing session loses access immediately',async()=>{
  const f=await fixture();await member(f.id,f.target);assert.equal((await remove(f.owner,f.id,f.target)).status,200);assert.equal((await get(f.target,`/restaurants/${f.id}/members`)).status,403);
});
test('manager cannot remove others or owner',async()=>{const f=await fixture();await member(f.id,f.target);assert.equal((await remove(f.target,f.id,f.owner)).status,403);assert.equal((await remove(f.target,f.id,f.target)).status,403);});
test('owner cannot remove last owner',async()=>{const f=await fixture();assert.equal((await remove(f.owner,f.id,f.owner)).status,403);});
test('owner cannot remove another store manager',async()=>{const f=await fixture(),other=await store(f.target);assert.equal((await remove(f.owner,other,f.target)).status,403);});
test('CSRF and Origin enforced on management writes',async()=>{
  const f=await fixture();assert.equal((await f.owner.client.raw(`/api/v1/operator/restaurants/${f.id}/invitations`,{method:'POST'})).status,403);
  const token=await f.owner.client.csrf();assert.equal((await f.owner.client.raw(`/api/v1/operator/restaurants/${f.id}/invitations`,{method:'POST',headers:{Origin:'https://attacker.invalid','X-CSRF-Token':token}})).status,403);
});
test('body permission spoofing and invalid UUID rejected',async()=>{
  const f=await fixture();assert.equal((await request(f.owner,`/restaurants/${f.id}/invitations`,{inviteeUserId:f.target.id,role:'owner',userId:f.owner.id,accountType:'operator'})).status,422);
  assert.equal((await get(f.owner,'/restaurants/invalid/members')).status,422);
});
test('existing owner is never downgraded on acceptance',async()=>{
  const f=await fixture(),i=await invite(f);await member(f.id,f.target,'owner');assert.equal((await accept(f.target,i)).status,409);
  assert.equal((await pool.query('SELECT role FROM restaurant_members WHERE restaurant_id=$1 AND user_id=$2',[f.id,f.target.id])).rows[0].role,'owner');
});
test('mailer failure preserves invitation for owner revoke and retry',async()=>{
  const f=await fixture();failMail=true;let r;try{r=await request(f.owner,`/restaurants/${f.id}/invitations`,{inviteeUserId:f.target.id});}finally{failMail=false;}
  assert.equal(r.status,201);assert.equal(r.body.delivery,'failed');assert.equal((await revoke(f,r.body)).status,200);await invite(f);
});
test('reusable guard protects future menu writes within transaction',async()=>{
  const f=await fixture();await member(f.id,f.target);
  const sessionFor=async user=>(await admin.query('SELECT sess FROM auth_sessions WHERE user_id=$1',[user.id])).rows[0].sess;
  const session=await sessionFor(f.target);
  await transaction(pool,async c=>{const r=await lockRestaurant(c,f.id);await requireRestaurantRole(c,session,r);await c.query('UPDATE restaurants SET description=$1 WHERE id=$2',['authorized synthetic update',f.id]);});
  const other=await store(await account());
  await assert.rejects(transaction(pool,async c=>{const r=await lockRestaurant(c,other);await requireRestaurantRole(c,session,r);await c.query("UPDATE restaurants SET description='forged' WHERE id=$1",[other]);}),e=>e.status===403);
  assert.equal((await pool.query('SELECT description FROM restaurants WHERE id=$1',[other])).rows[0].description,'');
});
test('failure after membership insert rolls back invitation and membership together',async()=>{
  const f=await fixture(),i=await invite(f);
  const session=(await admin.query('SELECT sess FROM auth_sessions WHERE user_id=$1',[f.target.id])).rows[0].sess;
  const faultPool={async connect(){const c=await pool.connect();return {release:()=>c.release(),query(sql,args){
    if(sql.startsWith('UPDATE restaurant_invitations SET status=$1'))throw new Error('synthetic transaction failure');return c.query(sql,args);
  }};}};
  await assert.rejects(createOperatorService(faultPool,memory).resolve(session,i.id,'accepted',i.token),/synthetic/);
  assert.equal((await pool.query('SELECT 1 FROM restaurant_members WHERE restaurant_id=$1 AND user_id=$2',[f.id,f.target.id])).rowCount,0);
  assert.equal((await pool.query('SELECT status FROM restaurant_invitations WHERE id=$1',[i.id])).rows[0].status,'pending');
});
test('operator request rate limiter applies before database access',async()=>{
  const app=createApp({pool,settings:signupSettings({...process.env,NODE_ENV:'test'}),auth:testAuth({confirmLimit:1}),mailer:memory});
  const s=app.listen(0,'127.0.0.1');await new Promise(r=>s.once('listening',r));const url='http://127.0.0.1:'+s.address().port;app.locals.auth.origins.push(url);
  try{const c=browser(url);assert.equal((await c.raw('/api/v1/operator/restaurants')).status,401);assert.equal((await c.raw('/api/v1/operator/restaurants')).status,429);}finally{await new Promise(r=>s.close(r));}
});
