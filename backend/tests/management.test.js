import { test,before,after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp,rm,readdir,readFile,writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import sharp from 'sharp';
import { createPool } from '../src/database/config.js';
import { migrate } from '../src/database/migrate.js';
import { transaction } from '../src/auth/service.js';
import { hashPassword } from '../src/auth/password.js';
import { createApp } from '../src/app.js';
import { signupSettings } from '../src/signup/settings.js';
import { createManagementService } from '../src/management/service.js';
import { readPrivateImage } from '../src/management/images.js';
import { testAuth,browser } from './auth-helpers.js';

const admin=createPool('hannamgai_test'),pool=createPool('hannamgai_test',true),users=[],stores=[];
let root,settings,hash,server,base,png;
before(async()=>{
  await migrate('hannamgai_test');root=await mkdtemp(join(tmpdir(),'hannam-db5-'));
  settings={...signupSettings({...process.env,NODE_ENV:'test'}),uploadRoot:join(root,'images')};
  hash=await hashPassword('synthetic management password');png=await sharp({create:{width:20,height:16,channels:3,background:'#ff7755'}}).png().toBuffer();
  const app=createApp({pool,settings,auth:testAuth()});server=app.listen(0,'127.0.0.1');await once(server,'listening');
  base='http://127.0.0.1:'+server.address().port;app.locals.auth.origins.push(base);
});
after(async()=>{
  if(server)await new Promise(r=>server.close(r));
  await admin.query('DELETE FROM restaurants WHERE id=ANY($1::uuid[])',[stores]);await admin.query('DELETE FROM users WHERE id=ANY($1::uuid[])',[users]);
  await pool.end();await admin.end();
  // Only this test run's mkdtemp directory; never the configured application store.
  if(root)await rm(root,{recursive:true,force:true});
});
async function account(type='guest') {
  const id=randomUUID(),email=id+'@example.invalid';users.push(id);
  await transaction(admin,async c=>{
    await c.query(`INSERT INTO users(id,email,email_key,nickname,nickname_key,password_hash,account_type,status,email_verified_at)
      VALUES($1,$2,$2,$3,$3,$4,$5,'active',now())`,[id,email,id.slice(0,18),hash,type]);
    if(type==='guest')await c.query('INSERT INTO customer_profiles(user_id) VALUES($1)',[id]);
  });
  const user={id,email,client:browser(base)};await login(user);return user;
}
async function login(user){assert.equal((await user.client.post('/login',{email:user.email,password:'synthetic management password'})).status,200);}
async function fixture(){const owner=await account('operator'),manager=await account('operator'),id=randomUUID();stores.push(id);
  await admin.query("INSERT INTO restaurants(id,handle,handle_key,name,status,verified_at) VALUES($1,$2,$2,'가상 메뉴 식당','active',now())",[id,id]);
  for(const [u,role] of [[owner,'owner'],[manager,'manager']])await admin.query('INSERT INTO restaurant_members(restaurant_id,user_id,role) VALUES($1,$2,$3)',[id,u.id,role]);
  return {owner,manager,id,path:'/operator/restaurants/'+id};
}
const get=(u,path)=>u.client.raw('/api/v1'+path);
async function request(u,path,body={},method='PATCH') {const token=await u.client.csrf();return u.client.raw('/api/v1'+path,{method,headers:{'Content-Type':'application/json','X-CSRF-Token':token},body:JSON.stringify(body)});}
async function upload(u,path,buffer=png,type='image/png') {const token=await u.client.csrf();return u.client.raw('/api/v1'+path,{method:'PUT',headers:{'Content-Type':type,'X-CSRF-Token':token},body:buffer});}
async function image(u,url){return fetch(base+url,{headers:{Origin:base,Cookie:Object.entries(u.client.cookies).map(([k,v])=>k+'='+v).join('; ')}});}
async function add(f,input={menuName:'가상 메뉴'}){const r=await request(f.owner,f.path+'/menus',input,'POST');assert.equal(r.status,201);return r.body;}
async function session(u){return (await pool.query('SELECT sess FROM auth_sessions WHERE user_id=$1',[u.id])).rows[0].sess;}
async function keys(){try{return (await readdir(settings.uploadRoot)).sort();}catch(e){if(e.code==='ENOENT')return [];throw e;}}

test('guest reads own profile without email/password or storage paths',async()=>{
  const u=await account(),r=await get(u,'/me/profile');assert.equal(r.status,200);assert.equal(r.body.userId,u.id);assert.equal(r.body.avatarUrl,null);
  assert.deepEqual(r.body.avatarCrop,{zoom:1,x:0,y:0});assert.ok(!JSON.stringify(r.body).includes(u.email));
});
test('profile PATCH persists fields and partial crop preserves omitted axes',async()=>{
  const u=await account();assert.equal((await request(u,'/me/profile',{bio:'테스트 소개',background:'plum',avatarBorder:'double',avatarCrop:{zoom:1.5,x:20,y:-20}})).status,200);
  const r=await request(u,'/me/profile',{avatarCrop:{zoom:2}});assert.equal(r.body.bio,'테스트 소개');assert.equal(r.body.background,'plum');assert.equal(r.body.avatarBorder,'double');assert.deepEqual(r.body.avatarCrop,{zoom:2,x:20,y:-20});
});
test('nickname uses NFC trimming and lowercase uniqueness while preserving display case',async()=>{
  const u=await account(),name='A'+randomUUID().slice(0,8)+'e\u0301';const r=await request(u,'/me/profile',{nickname:' '+name+' '});assert.equal(r.status,200);assert.equal(r.body.nickname,name.normalize('NFC'));
  const row=(await pool.query('SELECT nickname_key FROM users WHERE id=$1',[u.id])).rows[0];assert.equal(row.nickname_key,name.normalize('NFC').toLowerCase());
  const other=await account();assert.equal((await request(other,'/me/profile',{nickname:name.toUpperCase()})).status,409);
});
test('concurrent nickname collisions yield one success and one conflict',async()=>{
  const a=await account(),b=await account(),name='same'+randomUUID().slice(0,10);const result=await Promise.all([request(a,'/me/profile',{nickname:name}),request(b,'/me/profile',{nickname:name})]);assert.deepEqual(result.map(r=>r.status).sort(),[200,409]);
});
for(const [field,value] of [['bio','a'.repeat(151)],['nickname',' '],['background','unknown'],['avatarBorder','unknown'],['avatarCrop',{zoom:1.111}],['avatarCrop',{x:1.5}],['avatarCrop',{y:51}]])test('rejects invalid profile '+field+' '+JSON.stringify(value).slice(0,25),async()=>{
  const u=await account();assert.equal((await request(u,'/me/profile',{[field]:value})).status,422);
});
test('unicode code points count correctly for nickname and biography',async()=>{
  const u=await account();const r=await request(u,'/me/profile',{nickname:'😀'.repeat(20),bio:'😀'.repeat(150)});assert.equal(r.status,200);
});
test('profile ID and account-state spoofing rejected without touching another user',async()=>{
  const a=await account(),b=await account();const before=(await get(b,'/me/profile')).body;
  assert.equal((await request(a,'/me/profile',{userId:b.id,bio:'forged',accountType:'operator',status:'active'})).status,422);assert.deepEqual((await get(b,'/me/profile')).body,before);
});
test('operator cannot read or edit guest profile',async()=>{const u=await account('operator');assert.equal((await get(u,'/me/profile')).status,403);assert.equal((await request(u,'/me/profile',{bio:'x'})).status,403);});
test('profile avatar is reencoded and private GET returns WebP',async()=>{
  const u=await account(),r=await upload(u,'/me/avatar');assert.equal(r.status,200);assert.equal(r.body.avatarUrl,'/api/v1/me/avatar');
  const response=await image(u,r.body.avatarUrl);assert.equal(response.status,200);assert.equal(response.headers.get('x-content-type-options'),'nosniff');assert.ok(response.headers.get('cache-control').includes('no-store'));
  const meta=await sharp(Buffer.from(await response.arrayBuffer())).metadata();assert.equal(meta.format,'webp');assert.equal(meta.exif,undefined);
});
test('avatar replacement and reference deletion retain old stored files',async()=>{
  const u=await account();await upload(u,'/me/avatar');const old=(await pool.query('SELECT avatar_key FROM customer_profiles WHERE user_id=$1',[u.id])).rows[0].avatar_key;
  await upload(u,'/me/avatar');assert.ok((await readFile(join(settings.uploadRoot,old))).length);
  const r=await request(u,'/me/avatar',{},'DELETE');assert.equal(r.status,200);assert.equal(r.body.avatarUrl,null);assert.equal((await get(u,'/me/avatar')).status,404);assert.ok((await readFile(join(settings.uploadRoot,old))).length);
});
test('missing avatar returns consistent 404 and another user cannot fetch by ID or key',async()=>{
  const a=await account(),b=await account();await upload(a,'/me/avatar');assert.equal((await get(b,'/me/avatar')).body.error.code,'IMAGE_NOT_FOUND');
  assert.equal((await get(b,'/me/avatar?userId='+a.id)).status,422);assert.equal((await get(b,'/me/'+a.id+'/avatar')).status,404);
});
test('invalid image leaves previous avatar unchanged',async()=>{
  const u=await account();await upload(u,'/me/avatar');const before=(await pool.query('SELECT avatar_key FROM customer_profiles WHERE user_id=$1',[u.id])).rows[0].avatar_key;
  assert.equal((await upload(u,'/me/avatar',Buffer.from('<svg/>'))).status,422);assert.equal((await pool.query('SELECT avatar_key FROM customer_profiles WHERE user_id=$1',[u.id])).rows[0].avatar_key,before);
});
test('oversized upload and unsupported content type rejected',async()=>{const u=await account();assert.equal((await upload(u,'/me/avatar',Buffer.alloc(settings.maxFileBytes+1))).status,413);assert.equal((await upload(u,'/me/avatar',png,'text/plain')).status,415);});
for(const type of ['jpeg','webp'])test(type+' avatar accepted',async()=>{const u=await account();const data=await sharp(png).toFormat(type).toBuffer();assert.equal((await upload(u,'/me/avatar',data,'image/'+type)).status,200);});
test('excessive decoded dimensions rejected',async()=>{const u=await account();const data=await sharp({create:{width:4001,height:4000,channels:3,background:'#fff'}}).png().toBuffer();assert.equal((await upload(u,'/me/avatar',data)).status,422);});
test('private reader rejects traversal and malformed DB keys',async()=>{for(const key of ['../../.env','C:/Windows/win.ini','bad.webp'])await assert.rejects(readPrivateImage(settings,key),e=>e.status===404);});
test('owner and manager read restaurant details',async()=>{const f=await fixture();for(const [u,role] of [[f.owner,'owner'],[f.manager,'manager']]){const r=await get(u,f.path);assert.equal(r.status,200);assert.equal(r.body.role,role);assert.equal(r.body.id,f.id);}});
for(const role of ['owner','manager'])test(role+' edits store and omitted fields remain',async()=>{
  const f=await fixture();await request(f[role],f.path,{restaurantDescription:'가상 소개'});const r=await request(f[role],f.path,{restaurantName:'변경된 가상 식당'});assert.equal(r.status,200);assert.equal(r.body.restaurantDescription,'가상 소개');
});
test('restaurant public handle, ownership and status cannot be patched',async()=>{const f=await fixture();for(const field of ['restaurantId','status','role','ownerId'])assert.equal((await request(f.owner,f.path,{[field]:'forged'})).status,422);});
test('outsider and guest cannot manage store',async()=>{const f=await fixture();for(const u of [await account(),await account('operator')]){assert.equal((await get(u,f.path)).status,403);assert.equal((await request(u,f.path,{restaurantName:'forged'})).status,403);}});
test('inactive restaurant and removed manager blocked on new routes',async()=>{
  const f=await fixture();await admin.query('DELETE FROM restaurant_members WHERE restaurant_id=$1 AND user_id=$2',[f.id,f.manager.id]);assert.equal((await get(f.manager,f.path)).status,403);
  await admin.query("UPDATE restaurants SET status='suspended' WHERE id=$1",[f.id]);assert.equal((await request(f.owner,f.path,{restaurantName:'forged'})).status,403);
});
for(const type of ['profile','background'])test('restaurant '+type+' image upload, authorized read and delete',async()=>{
  const f=await fixture(),path=f.path+'/images/'+type;assert.equal((await upload(f.manager,path)).status,200);assert.equal((await image(f.owner,'/api/v1'+path)).status,200);
  assert.equal((await get(await account('operator'),path)).status,403);assert.equal((await request(f.owner,path,{},'DELETE')).status,200);assert.equal((await get(f.owner,path)).status,404);
});
test('image type allowlist enforced',async()=>{const f=await fixture();assert.equal((await upload(f.owner,f.path+'/images/other')).status,422);});
test('menu create, edit, sort and delete persist',async()=>{
  const f=await fixture(),a=await add(f,{menuName:'A',menuPrice:'9007199254740993',menuDescription:'가상 메뉴',sortOrder:10}),b=await add(f,{menuName:'B',sortOrder:2});
  assert.equal(a.menuPrice,'9007199254740993');assert.equal(b.menuPrice,null);
  const r=await request(f.manager,f.path+'/menus/'+a.id,{sortOrder:0,menuName:'A2'});assert.equal(r.status,200);assert.equal(r.body.menuDescription,'가상 메뉴');assert.equal(r.body.menuPrice,a.menuPrice);
  assert.deepEqual((await get(f.owner,f.path+'/menus')).body.menus.map(m=>m.id),[a.id,b.id]);
  assert.equal((await request(f.manager,f.path+'/menus/'+a.id,{},'DELETE')).status,200);assert.equal((await pool.query('SELECT 1 FROM restaurant_menus WHERE id=$1',[a.id])).rowCount,0);
});
for(const price of [-1,1.5,'1.5','-2','9223372036854775808',9007199254740992])test('invalid menu price '+price+' rejected',async()=>{
  const f=await fixture();assert.equal((await request(f.owner,f.path+'/menus',{menuName:'가격 테스트',menuPrice:price},'POST')).status,422);
});
test('menu price may be cleared and omitted price stays unchanged',async()=>{
  const f=await fixture(),m=await add(f,{menuName:'메뉴',menuPrice:'1000'});assert.equal((await request(f.owner,f.path+'/menus/'+m.id,{menuDescription:'text'})).body.menuPrice,'1000');assert.equal((await request(f.owner,f.path+'/menus/'+m.id,{menuPrice:null})).body.menuPrice,null);
});
test('other restaurant menu cannot be edited, deleted or uploaded',async()=>{
  const f=await fixture(),other=await fixture(),m=await add(other),path=f.path+'/menus/'+m.id;
  assert.equal((await request(f.owner,path,{menuName:'forged'})).status,404);assert.equal((await request(f.owner,path,{},'DELETE')).status,404);assert.equal((await upload(f.owner,path+'/image')).status,404);
});
test('menu image upload and delete retain file but remove reference',async()=>{
  const f=await fixture(),m=await add(f),path=f.path+'/menus/'+m.id+'/image';const r=await upload(f.manager,path);assert.equal(r.status,200);assert.equal((await image(f.owner,r.body.imageUrl)).status,200);
  const key=(await pool.query('SELECT image_key FROM restaurant_menus WHERE id=$1',[m.id])).rows[0].image_key;
  assert.equal((await request(f.owner,path,{},'DELETE')).body.imageUrl,null);assert.ok((await readFile(join(settings.uploadRoot,key))).length);assert.equal((await get(f.owner,path)).status,404);
});
test('menu deletion removes DB row but retains image under unresolved retention policy',async()=>{
  const f=await fixture(),m=await add(f);await upload(f.owner,f.path+'/menus/'+m.id+'/image');const key=(await pool.query('SELECT image_key FROM restaurant_menus WHERE id=$1',[m.id])).rows[0].image_key;
  await request(f.owner,f.path+'/menus/'+m.id,{},'DELETE');assert.ok((await readFile(join(settings.uploadRoot,key))).length);
});
test('menu limit and parallel create cannot exceed configured maximum',async()=>{
  const f=await fixture();for(let i=0;i<settings.maxMenus-1;i++)await add(f);
  const results=await Promise.all([request(f.owner,f.path+'/menus',{menuName:'last1'},'POST'),request(f.manager,f.path+'/menus',{menuName:'last2'},'POST')]);assert.deepEqual(results.map(r=>r.status).sort(),[201,409]);
});
test('unauthenticated and CSRF-less profile writes rejected',async()=>{
  assert.equal((await browser(base).raw('/api/v1/me/profile')).status,401);const u=await account();assert.equal((await u.client.raw('/api/v1/me/profile',{method:'PATCH',headers:{'Content-Type':'application/json'},body:'{}'})).status,403);
});
test('suspended account cannot read previously stored profile image',async()=>{const u=await account();await upload(u,'/me/avatar');await admin.query("UPDATE users SET status='suspended' WHERE id=$1",[u.id]);assert.equal((await get(u,'/me/avatar')).status,401);});
test('logout and fresh login restore saved profile',async()=>{
  const u=await account();await request(u,'/me/profile',{bio:'영구 저장 테스트'});await u.client.post('/logout',{});u.client=browser(base);await login(u);assert.equal((await get(u,'/me/profile')).body.bio,'영구 저장 테스트');
});
test('file write failure preserves original DB reference',async()=>{
  const u=await account();await upload(u,'/me/avatar');const original=(await pool.query('SELECT avatar_key FROM customer_profiles WHERE user_id=$1',[u.id])).rows[0].avatar_key;
  const blocked=join(root,'not-a-directory');await writeFile(blocked,'synthetic');const service=createManagementService(pool,{...settings,uploadRoot:blocked});
  await assert.rejects(service.avatar(await session(u),'put',png));assert.equal((await pool.query('SELECT avatar_key FROM customer_profiles WHERE user_id=$1',[u.id])).rows[0].avatar_key,original);
});
test('DB update failure cleans only new image directory and preserves existing image',async()=>{
  const u=await account();await upload(u,'/me/avatar');const before=await keys(),original=(await pool.query('SELECT avatar_key FROM customer_profiles WHERE user_id=$1',[u.id])).rows[0].avatar_key;
  const faultPool={async connect(){const c=await pool.connect();return {release:()=>c.release(),query(sql,args){if(sql.startsWith('UPDATE customer_profiles'))throw new Error('synthetic update failure');return c.query(sql,args);}};}};
  await assert.rejects(createManagementService(faultPool,settings).avatar(await session(u),'put',png),/synthetic/);assert.deepEqual(await keys(),before);assert.ok((await readFile(join(settings.uploadRoot,original))).length);
});
test('lost COMMIT acknowledgement retains successfully committed new image',async()=>{
  const u=await account();const faultPool={async connect(){const c=await pool.connect();return {release:()=>c.release(),async query(sql,args){const r=await c.query(sql,args);if(sql==='COMMIT')throw new Error('synthetic lost commit');return r;}};}};
  await assert.rejects(createManagementService(faultPool,settings).avatar(await session(u),'put',png),/synthetic/);
  const key=(await pool.query('SELECT avatar_key FROM customer_profiles WHERE user_id=$1',[u.id])).rows[0].avatar_key;assert.ok(key);assert.ok((await readFile(join(settings.uploadRoot,key))).length);
});
test('profile, restaurant, menu and image survive actual Node server process restart',async()=>{
  const u=await account(),f=await fixture();let child;
  async function start(){child=fork(new URL('./fixtures/management-server.js',import.meta.url),[],{execArgv:[],env:{...process.env,SIGNUP_UPLOAD_ROOT:settings.uploadRoot},stdio:['ignore','ignore','ignore','ipc']});const [message]=await once(child,'message');return message.url;}
  async function stop(){const done=once(child,'exit');child.send('stop');await done;child=null;}
  try {
    const first=await start();const guest={...u,client:browser(first)},owner={...f.owner,client:browser(first)};await login(guest);await login(owner);
    assert.equal((await request(guest,'/me/profile',{bio:'process restart persisted'})).status,200);assert.equal((await upload(guest,'/me/avatar')).status,200);
    assert.equal((await request(owner,f.path,{restaurantDescription:'restart store'})).status,200);
    const menu=await request(owner,f.path+'/menus',{menuName:'restart menu'},'POST');assert.equal(menu.status,201);
    const cookies={...guest.client.cookies},operatorCookies={...owner.client.cookies};await stop();
    const second=await start(),g={client:browser(second,cookies)},o={client:browser(second,operatorCookies)};
    assert.equal((await get(g,'/me/profile')).body.bio,'process restart persisted');assert.equal((await get(o,f.path)).body.restaurantDescription,'restart store');
    assert.ok((await get(o,f.path+'/menus')).body.menus.some(m=>m.id===menu.body.id));
    const response=await fetch(second+'/api/v1/me/avatar',{headers:{Cookie:Object.entries(cookies).map(([k,v])=>k+'='+v).join('; ')}});assert.equal(response.status,200);
  }finally{if(child)await stop();}
});
