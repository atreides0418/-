import { test,before,after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID,createHash } from 'node:crypto';
import { mkdtemp,rm,readdir,readFile,writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import sharp from 'sharp';
import argon2 from 'argon2';
import { createApp } from '../src/app.js';
import { signupSettings } from '../src/signup/settings.js';
import { createPool } from '../src/database/config.js';
import { migrate } from '../src/database/migrate.js';
import { seedDevelopmentLegal,developmentVersion } from '../database/seeds/development-legal.js';
import { testAuth,csrfFetch } from './auth-helpers.js';

const admin=createPool('hannamgai_test'),pool=createPool('hannamgai_test',true);
const emails=new Set();
let root,settings,server,url,png;
function body(type='guest') {
  const id=randomUUID(); const email=id+'@example.invalid'; emails.add(email.toLowerCase());
  const common={accountType:type,email,nickname:id.slice(0,18),password:' synthetic password 123 ',
    consents:['service_terms','personal_data_collection'].map(type=>({type,version:developmentVersion,agreed:true,agreedAt:'1900-01-01',source:'untrusted'}))};
  if(type==='guest') common.profile={bio:'가상 소개',background:'sage',avatarBorder:'double',avatarCrop:{zoom:1.25,x:-4,y:12}};
  else common.restaurant={restaurantName:'가상 식당',restaurantId:'test-'+id.slice(0,20),restaurantDescription:'테스트',menus:[
    {clientId:'first',menuName:'가상 메뉴1',menuPrice:'12000',menuDescription:'설명'},
    {clientId:'second',menuName:'가상 메뉴2',menuPrice:null}]};
  return common;
}
async function request(input,files=[],base=url) {
  let payload,headers;
  if(files.length){payload=new FormData();payload.append('signup',JSON.stringify(input));for(const f of files)payload.append(f.name,new Blob([f.bytes],{type:f.mime??'image/png'}),'untrusted.png');}
  else {payload=JSON.stringify(input);headers={'Content-Type':'application/json'};}
  const response=await csrfFetch(base+'/api/v1/auth/signups',{method:'POST',headers,body:payload});
  return {status:response.status,body:await response.json(),headers:response.headers};
}
async function account(input){return (await pool.query('SELECT * FROM users WHERE email_key=$1',[input.email.trim().toLowerCase()])).rows[0];}
async function temporaryApp(overrides,run,db=pool){
  const app=createApp({pool:db,settings:{...settings,...overrides},auth:testAuth()});
  const s=app.listen(0,'127.0.0.1');await new Promise(r=>s.once('listening',r));
  const base='http://127.0.0.1:'+s.address().port;app.locals.auth.origins.push(base);
  try {await run(base);} finally {await new Promise(r=>s.close(r));}
}
before(async()=>{
  await migrate('hannamgai_test');
  root=await mkdtemp(join(tmpdir(),'hannamgai-signup-test-'));
  settings={...signupSettings({...process.env,NODE_ENV:'test'}),uploadRoot:root,rateLimit:1000,maxConcurrent:4};
  await seedDevelopmentLegal(admin);
  png=await sharp({create:{width:20,height:20,channels:3,background:'#ed6545'}}).png().toBuffer();
  const app=createApp({pool,settings,auth:testAuth()});
  server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  url='http://127.0.0.1:'+server.address().port;
  app.locals.auth.origins.push(url);
});
after(async()=>{
  if(server) await new Promise(r=>server.close(r));
  // Delete only this run's explicitly generated fixtures, never existing rows.
  const client=await admin.connect();
  try {
    await client.query('BEGIN');
    const ids=(await client.query('SELECT id FROM users WHERE email_key=ANY($1)',[[...emails]])).rows.map(r=>r.id);
    await client.query('DELETE FROM user_consents WHERE user_id=ANY($1)',[ids]);
    await client.query('DELETE FROM restaurants WHERE id IN (SELECT restaurant_id FROM restaurant_members WHERE user_id=ANY($1))',[ids]);
    await client.query('DELETE FROM users WHERE id=ANY($1)',[ids]);
    await client.query('COMMIT');
  } finally {client.release();await pool.end();await admin.end();if(root)await rm(root,{recursive:true,force:true});}
});

test('guest HTTP signup persists active account, profile, design and server consent time',async()=>{
  const input=body();const result=await request(input);assert.equal(result.status,201);
  const user=await account(input);assert.equal(user.account_type,'guest');assert.equal(user.status,'active');assert.equal(user.email_verified_at,null);
  const profile=(await pool.query('SELECT * FROM customer_profiles WHERE user_id=$1',[user.id])).rows[0];
  assert.equal(profile.bio,input.profile.bio);assert.equal(profile.background,'sage');assert.equal(profile.avatar_border,'double');assert.equal(profile.crop_zoom,'1.25');assert.equal(profile.crop_x,-4);
  const consents=(await pool.query('SELECT * FROM user_consents WHERE user_id=$1',[user.id])).rows;
  assert.equal(consents.length,2);assert.ok(consents.every(c=>c.source==='guest_signup'&&c.recorded_at.getFullYear()>2020));
  assert.equal(result.body.emailVerificationAvailable,false);assert.equal(result.body.externalEmailDeliveryAvailable,false);assert.equal(result.headers.get('set-cookie'),null);
  assert.equal((await pool.query('SELECT 1 FROM auth_sessions WHERE user_id=$1',[user.id])).rowCount,0);
});
test('operator signup stores new pending restaurant, owner and ordered menus',async()=>{
  const input=body('operator');assert.equal((await request(input)).status,201);
  const user=await account(input);assert.equal(user.status,'active');
  const row=(await pool.query('SELECT r.*,m.role FROM restaurants r JOIN restaurant_members m ON m.restaurant_id=r.id WHERE m.user_id=$1',[user.id])).rows[0];
  assert.equal(row.role,'owner');assert.equal(row.status,'pending_verification');assert.equal(row.verified_at,null);
  const menus=(await pool.query('SELECT * FROM restaurant_menus WHERE restaurant_id=$1 ORDER BY sort_order',[row.id])).rows;
  assert.deepEqual(menus.map(m=>m.price),['12000',null]);assert.deepEqual(menus.map(m=>m.sort_order),[0,1]);
  assert.equal((await pool.query('SELECT 1 FROM customer_profiles WHERE user_id=$1',[user.id])).rowCount,0);
});
test('Argon2id stores a verifiable hash and preserves password whitespace',async()=>{
  const input=body();assert.equal((await request(input)).status,201);const user=await account(input);
  assert.notEqual(user.password_hash,input.password);assert.match(user.password_hash,/^\$argon2id\$/);
  assert.ok(await argon2.verify(user.password_hash,input.password));assert.equal(await argon2.verify(user.password_hash,input.password.trim()),false);
});
for(const [name,change] of [
  ['invalid email',b=>b.email='not-an-email'],['short password',b=>b.password='1234567'],['long password',b=>b.password='x'.repeat(129)],
  ['unknown type',b=>b.accountType='admin'],['privilege injection',b=>b.role='owner'],['nickname mismatch',b=>b.profile.nickname='불일치'],
  ['invalid design',b=>b.profile.background='evil'],['oversized biography',b=>b.profile.bio='가'.repeat(151)],
  ['invalid crop',b=>b.profile.avatarCrop.zoom=3],['missing consent',b=>b.consents=[]],['refused required consent',b=>b.consents[0].agreed=false],
  ['duplicate consent',b=>b.consents.push(b.consents[0])],
]) test(name+' is rejected without an account',async()=>{const b=body();change(b);assert.equal((await request(b)).status,422);assert.equal(await account(b),undefined);});
test('unknown and unpublished document versions are rejected',async()=>{
  const version='unpublished-'+randomUUID();
  await admin.query("INSERT INTO legal_documents(type,version,required,content_key,content_sha256) VALUES('service_terms',$1,true,'test-only',$2)",[version,createHash('sha256').update('test').digest()]);
  try {for(const v of ['missing-version',version]) {const b=body();b.consents[0].version=v;assert.equal((await request(b)).body.error.code,'CONSENT_VERSION_CHANGED');}}
  finally {await admin.query("DELETE FROM legal_documents WHERE type='service_terms' AND version=$1",[version]);}
});
test('no effective mandatory terms fails closed',async()=>{
  const wrapped={connect:async()=>{const c=await pool.connect();return {release:()=>c.release(),query:(sql,args)=>sql.includes('SELECT type,version,required')?Promise.resolve({rows:[]}):c.query(sql,args)};},query:pool.query.bind(pool)};
  await temporaryApp({},async base=>{const b=body();assert.equal((await request(b,[],base)).body.error.code,'LEGAL_DOCUMENTS_UNAVAILABLE');assert.equal(await account(b),undefined);},wrapped);
});
test('email normalization rejects a case/space duplicate but preserves plus addressing',async()=>{
  const b=body();assert.equal((await request(b)).status,201);const dup=body();dup.email=' '+b.email.toUpperCase()+' ';
  assert.equal((await request(dup)).status,409);
  const plus=body();plus.email=b.email.replace('@','+tag@');emails.add(plus.email);assert.equal((await request(plus)).status,201);
});
test('nickname NFC and case-insensitive uniqueness; code point length',async()=>{
  const b=body();b.nickname='É'+randomUUID().slice(0,12);assert.equal((await request(b)).status,201);
  const dup=body();dup.nickname=b.nickname.toLowerCase().normalize('NFD');assert.equal((await request(dup)).status,409);
  const emoji=body();emoji.nickname='😀'.repeat(19)+'가';assert.equal((await request(emoji)).status,201);
});
for(const [name,value] of [['negative',-1],['fractional',1.5],['fractional string','12000.5'],['overflow','9223372036854775808']])
  test(name+' menu price is rejected',async()=>{const b=body('operator');b.restaurant.menus[0].menuPrice=value;assert.equal((await request(b)).status,422);assert.equal(await account(b),undefined);});
test('restaurant handle duplicate cannot attach to an existing restaurant',async()=>{
  const first=body('operator');assert.equal((await request(first)).status,201);
  const second=body('operator');second.restaurant.restaurantId=first.restaurant.restaurantId.toUpperCase();assert.equal((await request(second)).status,409);assert.equal(await account(second),undefined);
});
test('internal restaurant and user IDs are rejected',async()=>{
  const b=body('operator');b.restaurant.id=randomUUID();assert.equal((await request(b)).status,422);
});
test('too many menus and blank menu names are rejected',async()=>{
  const b=body('operator');b.restaurant.menus[0].menuName=' ';assert.equal((await request(b)).status,422);
  b.restaurant.menus=Array.from({length:21},(_,i)=>({clientId:'m'+i,menuName:'메뉴'}));assert.equal((await request(b)).status,422);
});
test('concurrent duplicate email produces exactly one account',async()=>{
  const b=body();const other={...b,nickname:randomUUID().slice(0,18)};
  const results=await Promise.all([request(b),request(other)]);assert.deepEqual(results.map(r=>r.status).sort(),[201,409]);
  assert.equal((await pool.query('SELECT 1 FROM users WHERE email_key=$1',[b.email])).rowCount,1);
});
test('guest upload ignores MIME claims, reencodes and stores a private server key',async()=>{
  const b=body();assert.equal((await request(b,[{name:'avatar',bytes:png,mime:'text/plain'}])).status,201);
  const u=await account(b);const key=(await pool.query('SELECT avatar_key FROM customer_profiles WHERE user_id=$1',[u.id])).rows[0].avatar_key;
  assert.match(key,/^[a-f0-9-]+\/[a-f0-9-]+\.webp$/);const meta=await sharp(await readFile(join(root,key))).metadata();assert.equal(meta.format,'webp');assert.equal(meta.exif,undefined);
});
test('operator photos map to the intended menu and restaurant slots',async()=>{
  const b=body('operator');b.restaurant.profileFileKey='store';b.restaurant.backgroundFileKey='background';b.restaurant.menus[1].imageFileKey='second-menu';
  assert.equal((await request(b,['store','background','second-menu'].map(name=>({name,bytes:png})))).status,201);
  const u=await account(b);const r=(await pool.query('SELECT r.* FROM restaurants r JOIN restaurant_members m ON m.restaurant_id=r.id WHERE m.user_id=$1',[u.id])).rows[0];
  assert.ok(r.profile_image_key&&r.background_image_key);assert.notEqual(r.profile_image_key,r.background_image_key);
  const menus=(await pool.query('SELECT image_key FROM restaurant_menus WHERE restaurant_id=$1 ORDER BY sort_order',[r.id])).rows;
  assert.equal(menus[0].image_key,null);assert.ok(menus[1].image_key);
});
test('fake image, SVG and corrupt PNG are rejected',async()=>{
  for(const bytes of [Buffer.from('not an image'),Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),png.subarray(0,30)]) {
    const b=body();const result=await request(b,[{name:'avatar',bytes}]);assert.equal(result.status,422);assert.equal(await account(b),undefined);
  }
});
test('unreferenced, missing and duplicate file bindings are rejected',async()=>{
  const b=body('operator');assert.equal((await request(b,[{name:'unreferenced',bytes:png}])).status,422);
  b.restaurant.profileFileKey='missing';assert.equal((await request(b)).status,422);
  const g=body();assert.equal((await request(g,[{name:'avatar',bytes:png},{name:'avatar',bytes:png}])).status,422);
});
test('file and decoded pixel limits are enforced',async()=>{
  await temporaryApp({maxFileBytes:10},async base=>assert.equal((await request(body(),[{name:'avatar',bytes:png}],base)).status,413));
  await temporaryApp({maxPixels:100},async base=>assert.equal((await request(body(),[{name:'avatar',bytes:png}],base)).status,422));
});
test('animated WebP is rejected and JPEG/WebP still images are accepted',async()=>{
  const pixels=Buffer.concat([Buffer.alloc(2*2*3,0),Buffer.alloc(2*2*3,255)]);
  const animation=await sharp(pixels,{raw:{width:2,height:4,channels:3,pageHeight:2}}).webp({lossless:true}).toBuffer();
  assert.equal((await sharp(animation,{animated:true}).metadata()).pages,2);
  assert.equal((await request(body(),[{name:'avatar',bytes:animation,mime:'image/webp'}])).status,422);
  for(const format of ['jpeg','webp']) {
    const bytes=await sharp(png).toFormat(format).toBuffer();
    assert.equal((await request(body(),[{name:'avatar',bytes,mime:'image/'+format}])).status,201);
  }
});
test('future, expired and privacy-policy-as-consent versions are rejected',async()=>{
  const version=randomUUID(),types=['future_test','expired_test','privacy_policy'];
  try {
    for(const type of types) await admin.query(`INSERT INTO legal_documents(type,version,required,content_key,content_sha256,published_at,effective_from,effective_until)
      VALUES($1,$2,false,'test-only',$3,now(),now()+$4::interval,$5::timestamptz)`,
      [type,version,createHash('sha256').update('test').digest(),type==='future_test'?'1 day':'-2 days',type==='expired_test'?new Date(Date.now()-86400000):null]);
    for(const type of types){const b=body();b.consents.push({type,version,agreed:true});assert.equal((await request(b)).body.error.code,'CONSENT_VERSION_CHANGED');}
  } finally {await admin.query('DELETE FROM legal_documents WHERE type=ANY($1) AND version=$2',[types,version]);}
});
test('request size and rate limits return standardized responses',async()=>{
  await temporaryApp({maxRequestBytes:50},async base=>assert.equal((await request(body(),[],base)).status,413));
  await temporaryApp({rateLimit:1},async base=>{await request({},[],base);assert.equal((await request({},[],base)).body.error.code,'RATE_LIMITED');});
});
test('chunked requests cannot bypass total size limits',async()=>{
  await temporaryApp({maxRequestBytes:50},async base=>{
    const result=await csrfFetch(base+'/api/v1/auth/signups',{method:'POST',headers:{'Content-Type':'application/json'},
      body:Readable.from([JSON.stringify(body())]),duplex:'half'});
    assert.equal(result.status,413);assert.equal((await result.json()).error.code,'REQUEST_LIMIT_EXCEEDED');
  });
});
test('malformed JSON and multipart return safe client errors',async()=>{
  for(const [type,payload] of [['application/json','{'],['multipart/form-data; boundary=test','invalid multipart']]) {
    const result=await csrfFetch(url+'/api/v1/auth/signups',{method:'POST',headers:{'Content-Type':type},body:payload});
    assert.equal(result.status,400);assert.ok(['INVALID_JSON','INVALID_MULTIPART'].includes((await result.json()).error.code));
  }
});
test('mid-transaction failure rolls back account and cleans only its new images',async()=>{
  const beforeFiles=await readdir(root);const b=body();
  const fault={connect:async()=>{const c=await pool.connect();return {release:()=>c.release(),query:(sql,args)=>sql.includes('INSERT INTO user_consents')?Promise.reject(new Error('synthetic failure with secret details')):c.query(sql,args)};},query:pool.query.bind(pool)};
  await temporaryApp({},async base=>{const result=await request(b,[{name:'avatar',bytes:png}],base);assert.equal(result.status,500);assert.deepEqual(result.body,{error:{code:'INTERNAL_ERROR'}});},fault);
  assert.equal(await account(b),undefined);assert.deepEqual(await readdir(root),beforeFiles);
});
test('file storage failure prevents any database account',async()=>{
  const blocked=join(root,'not-a-directory');await writeFile(blocked,'test');
  try {await temporaryApp({uploadRoot:blocked},async base=>{const b=body();assert.equal((await request(b,[{name:'avatar',bytes:png}],base)).status,500);assert.equal(await account(b),undefined);});}
  finally {await rm(blocked);}
});
test('lost COMMIT response preserves images referenced by the committed account',async()=>{
  const b=body();
  const fault={connect:async()=>{const c=await pool.connect();return {release:()=>c.release(),query:async(sql,args)=>{
    const result=await c.query(sql,args);if(sql==='COMMIT')throw new Error('synthetic lost response');return result;
  }};},query:pool.query.bind(pool)};
  await temporaryApp({},async base=>assert.equal((await request(b,[{name:'avatar',bytes:png}],base)).status,500),fault);
  const user=await account(b);assert.ok(user);
  const key=(await pool.query('SELECT avatar_key FROM customer_profiles WHERE user_id=$1',[user.id])).rows[0].avatar_key;
  assert.ok((await readFile(join(root,key))).length>0);
});
