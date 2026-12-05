import { test,before,after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp,rm,mkdir,writeFile,readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { createPostService } from '../src/posts/service.js';
import { postSettings } from '../src/posts/settings.js';
import { seedDevelopmentLegal,developmentVersion } from '../database/seeds/development-legal.js';
import { pathToFileURL } from 'node:url';
import { once } from 'node:events';
import { createPool } from '../src/database/config.js';
import { migrate } from '../src/database/migrate.js';
import { transaction } from '../src/auth/service.js';
import { hashPassword } from '../src/auth/password.js';
import { createApp } from '../src/app.js';
import { signupSettings } from '../src/signup/settings.js';
import { createDeletionService,removeOwnedFile } from '../src/account-deletion/service.js';
import { testAuth,browser } from './auth-helpers.js';
const admin=createPool('hannamgai_test'),pool=createPool('hannamgai_test',true),ids=[],stores=[];
const password='synthetic deletion password';
let root,settings,hash,server,base,service;
before(async()=>{
 await migrate('hannamgai_test');await seedDevelopmentLegal(admin);root=await mkdtemp(join(tmpdir(),'hannam-delete-'));
 settings={...signupSettings({...process.env,NODE_ENV:'test'}),uploadRoot:root,deletionRateLimit:1000};hash=await hashPassword(password);
 const app=createApp({pool,settings,auth:testAuth()});service=app.locals.accountDeletion;server=app.listen(0,'127.0.0.1');await once(server,'listening');base='http://127.0.0.1:'+server.address().port;app.locals.auth.origins.push(base);
});
after(async()=>{
 if(server)await new Promise(r=>server.close(r));
 await admin.query('DELETE FROM account_deletions WHERE upload_root=$1',[root]);
 await admin.query('DELETE FROM posts WHERE author_user_id=ANY($1::uuid[])',[ids]);
 await admin.query('DELETE FROM restaurants WHERE id=ANY($1::uuid[])',[stores]);
 await admin.query('DELETE FROM user_consents WHERE user_id=ANY($1::uuid[])',[ids]);
 await admin.query('DELETE FROM users WHERE id=ANY($1::uuid[])',[ids]);
 await admin.query('DELETE FROM media_ownership WHERE owner_id=ANY($1::uuid[])',[ids.concat(stores)]);
 await pool.end();await admin.end();if(root)await rm(root,{recursive:true,force:true});
});
async function account(type='guest',reuse) {
 const id=randomUUID(),email=reuse?.email||id+'@example.invalid',nickname=reuse?.nickname||id.slice(0,18);ids.push(id);
 await transaction(admin,async c=>{await c.query("INSERT INTO users(id,email,email_key,nickname,nickname_key,password_hash,account_type) VALUES($1,$2,$2,$3,$3,$4,$5)",[id,email,nickname,hash,type]);if(type==='guest')await c.query('INSERT INTO customer_profiles(user_id) VALUES($1)',[id]);});
 const u={id,email,nickname,client:browser(base)};assert.equal((await u.client.post('/login',{email,password})).status,200);return u;
}
async function session(u){return (await pool.query('SELECT sess FROM auth_sessions WHERE user_id=$1',[u.id])).rows[0].sess;}
async function del(u,body={password}){return u.client.raw('/api/v1/me/account',{method:'DELETE',headers:{'Content-Type':'application/json','X-CSRF-Token':await u.client.csrf()},body:JSON.stringify(body)});}
async function file(u){const key=randomUUID()+'/'+randomUUID()+'.webp';await mkdir(join(root,key.split('/')[0]));await writeFile(join(root,key),'synthetic image');await pool.query('UPDATE customer_profiles SET avatar_key=$1 WHERE user_id=$2',[key,u.id]);return key;}
async function fixture(){const owner=await account('operator'),manager=await account('operator'),id=randomUUID();stores.push(id);await admin.query("INSERT INTO restaurants(id,handle,handle_key,name,status,verified_at) VALUES($1::uuid,$1::text,$1::text,'가상 탈퇴 식당','active',now())",[id]);for(const [u,role] of [[owner,'owner'],[manager,'manager']])await admin.query('INSERT INTO restaurant_members(restaurant_id,user_id,role) VALUES($1,$2,$3)',[id,u.id,role]);return {owner,manager,id};}
async function personalPost(u){const id=randomUUID(),key=randomUUID()+'/'+randomUUID()+'.webp';await mkdir(join(root,key.split('/')[0]));await writeFile(join(root,key),'synthetic media');await admin.query("INSERT INTO posts(id,author_user_id,author_account_type) VALUES($1,$2,'guest')",[id,u.id]);await admin.query("INSERT INTO post_media(id,post_id,media_type,storage_key,sort_order,width,height,byte_size) VALUES($1,$2,'image',$3,0,1,1,1)",[randomUUID(),id,key]);return {id,key};}

test('guest deletion removes account/profile and releases identifiers only after completion',async()=>{const u=await account();assert.equal((await del(u)).body.status,'deleted');assert.equal((await pool.query('SELECT 1 FROM users WHERE id=$1',[u.id])).rowCount,0);assert.equal((await pool.query('SELECT 1 FROM customer_profiles WHERE user_id=$1',[u.id])).rowCount,0);await account('guest',u);});
test('wrong password leaves active account and sessions untouched',async()=>{const u=await account();assert.equal((await del(u,{password:'incorrect password'})).body.error.code,'INVALID_PASSWORD');assert.equal((await u.client.me()).status,200);});
test('body cannot select another account',async()=>{const a=await account(),b=await account();assert.equal((await del(a,{password,userId:b.id})).status,422);assert.equal((await b.client.me()).status,200);});
test('anonymous deletion rejected',async()=>{const u={client:browser(base)};assert.equal((await del(u)).status,401);});
test('CSRF missing rejects deletion',async()=>{const u=await account();assert.equal((await u.client.raw('/api/v1/me/account',{method:'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify({password})})).status,403);});
test('CSRF foreign origin rejects deletion',async()=>{const u=await account();assert.equal((await u.client.raw('/api/v1/me/account',{method:'DELETE',headers:{Origin:'https://invalid.example','Content-Type':'application/json','X-CSRF-Token':await u.client.csrf()},body:JSON.stringify({password})})).status,403);});
test('all sessions and tokens removed and login rejected',async()=>{const u=await account(),other=browser(base);await other.post('/login',{email:u.email,password});await admin.query("INSERT INTO auth_tokens(token_digest,user_id,purpose,target_email_key,expires_at) VALUES(decode($1,'hex'),$2,'reset_password',$3,now()+interval '30 minutes')",[randomUUID().replaceAll('-','').repeat(2),u.id,u.email]);assert.equal((await del(u)).status,200);assert.equal((await other.me()).status,401);assert.equal((await other.post('/login',{email:u.email,password})).status,401);for(const table of ['auth_sessions','auth_tokens'])assert.equal((await pool.query('SELECT 1 FROM '+table+' WHERE user_id=$1',[u.id])).rowCount,0);});
test('current and replaced owned avatars removed; other user file preserved',async()=>{const u=await account(),b=await account(),old=await file(u),current=await file(u),other=await file(b);assert.equal((await del(u)).status,200);for(const key of [old,current])await assert.rejects(readFile(join(root,key)),{code:'ENOENT'});assert.ok(await readFile(join(root,other)));});
test('personal posts and media physically deleted',async()=>{const u=await account(),p=await personalPost(u);assert.equal((await del(u)).status,200);assert.equal((await pool.query('SELECT 1 FROM posts WHERE id=$1',[p.id])).rowCount,0);assert.equal((await pool.query('SELECT 1 FROM post_media WHERE post_id=$1',[p.id])).rowCount,0);await assert.rejects(readFile(join(root,p.key)),{code:'ENOENT'});});
test('owner deletion blocked without changes',async()=>{const f=await fixture();assert.equal((await del(f.owner)).body.error.code,'RESTAURANT_OWNERSHIP_REQUIRED');assert.equal((await f.owner.client.me()).status,200);});
test('manager deletion keeps restaurant, menus and owner',async()=>{const f=await fixture();await admin.query("INSERT INTO restaurant_menus(id,restaurant_id,name) VALUES($1,$2,'가상 메뉴')",[randomUUID(),f.id]);assert.equal((await del(f.manager)).status,200);assert.equal((await pool.query('SELECT 1 FROM restaurants WHERE id=$1',[f.id])).rowCount,1);assert.equal((await pool.query('SELECT 1 FROM restaurant_menus WHERE restaurant_id=$1',[f.id])).rowCount,1);assert.equal((await pool.query('SELECT role FROM restaurant_members WHERE restaurant_id=$1',[f.id])).rows[0].role,'owner');});
test('official post author blocked and official post preserved',async()=>{const f=await fixture();const id=randomUUID();await admin.query("INSERT INTO posts(id,author_user_id,author_account_type,restaurant_id) VALUES($1,$2,'operator',$3)",[id,f.manager.id,f.id]);assert.equal((await del(f.manager)).body.error.code,'OFFICIAL_POSTS_BLOCK_DELETION');assert.equal((await pool.query('SELECT 1 FROM posts WHERE id=$1',[id])).rowCount,1);});
test('failed file cleanup blocks login and preserves reservation; retry completes',async()=>{const u=await account();const key=await file(u),s=await session(u),broken=createDeletionService(pool,settings,{removeFile:async()=>{throw new Error('simulated');}});const r=await broken.remove(s,{password});assert.equal(r.status,'pending');assert.equal((await u.client.me()).status,401);assert.equal((await pool.query('SELECT status,password_hash FROM users WHERE id=$1',[u.id])).rows[0].password_hash,'!deleted');const job=(await pool.query('SELECT * FROM account_deletions WHERE user_id=$1',[u.id])).rows[0];assert.equal(job.last_error,'CLEANUP_RETRY_REQUIRED');await assert.rejects(account('guest',u),{code:'23505'});await service.finish(job.id);await assert.rejects(readFile(join(root,key)),{code:'ENOENT'});await account('guest',u);});
test('other storage root cannot finalize a pending job',async()=>{const u=await account();await file(u);await createDeletionService(pool,settings,{removeFile:async()=>{throw Error();}}).remove(await session(u),{password});const job=(await pool.query('SELECT id FROM account_deletions WHERE user_id=$1',[u.id])).rows[0];await createDeletionService(pool,{...settings,uploadRoot:join(root,'wrong')}).finish(job.id);assert.equal((await pool.query('SELECT status FROM users WHERE id=$1',[u.id])).rows[0].status,'withdrawn');await service.finish(job.id);});
test('duplicate requests cannot delete another account or resurrect session',async()=>{const u=await account(),s=await session(u);const result=await Promise.allSettled([service.remove(s,{password}),service.remove(s,{password})]);assert.equal(result.filter(r=>r.status==='fulfilled').length,1);assert.equal((await pool.query('SELECT 1 FROM users WHERE id=$1',[u.id])).rowCount,0);});
test('concurrent login and deletion leaves no usable session',async()=>{const u=await account(),b=browser(base),s=await session(u);await Promise.allSettled([service.remove(s,{password}),b.post('/login',{email:u.email,password})]);assert.equal((await b.me()).status,401);assert.equal((await pool.query('SELECT 1 FROM auth_sessions WHERE user_id=$1',[u.id])).rowCount,0);});
test('transaction failure rolls back withdrawn status and sessions',async()=>{const u=await account(),s=await session(u);const failing={query:(...a)=>pool.query(...a),connect:async()=>{const c=await pool.connect();return {query:(sql,args)=>{if(sql.startsWith('SELECT purge_withdrawn_content'))throw Error('injected');return c.query(sql,args);},release:()=>c.release()};}};await assert.rejects(createDeletionService(failing,settings).remove(s,{password}));assert.equal((await u.client.me()).status,200);assert.equal((await pool.query('SELECT 1 FROM account_deletions WHERE user_id=$1',[u.id])).rowCount,0);});
test('unknown old files are never swept',async()=>{const u=await account(),key=randomUUID()+'.webp';await writeFile(join(root,key),'unowned');await service.remove(await session(u),{password});assert.ok(await readFile(join(root,key)));});
test('unsafe file path rejected',async()=>{await assert.rejects(removeOwnedFile(root,'../outside.webp'));});
test('shared cross-owner references rejected by ownership tracking',async()=>{const a=await account(),b=await account(),key=await file(a);await assert.rejects(pool.query('UPDATE customer_profiles SET avatar_key=$1 WHERE user_id=$2',[key,b.id]),{code:'23514'});});
test('invitation records removed without removing inviter',async()=>{const f=await fixture();await admin.query("INSERT INTO restaurant_invitations(id,restaurant_id,invited_by,invitee_user_id,token_digest,expires_at) VALUES($1,$2,$3,$4,decode($5,'hex'),now()+interval '72 hours')",[randomUUID(),f.id,f.owner.id,f.manager.id,randomUUID().replaceAll('-','').repeat(2)]);await service.remove(await session(f.manager),{password});assert.equal((await pool.query('SELECT 1 FROM restaurant_invitations WHERE invitee_user_id=$1',[f.manager.id])).rowCount,0);assert.equal((await f.owner.client.me()).status,200);});
test('actual Chrome confirms deletion and refresh denies old session',{skip:!process.env.PLAYWRIGHT_MODULE},async()=>{const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);const chrome=await chromium.launch({executablePath:process.env.BROWSER_EXECUTABLE,headless:true});try{const page=await chrome.newPage();const u=await account();await page.goto(base+'/login');await page.fill('#login-email',u.email);await page.fill('#login-password',password);await page.click('#login-form button');await page.waitForURL('**/home');await page.goto(base+'/account');await page.click('#open-delete-account');await page.fill('#delete-account-password',password);await page.check('#delete-account-confirm');await page.click('#delete-account-form button[type=submit]');await page.waitForURL('**/signup');assert.equal(await page.locator('#signup-form').isVisible(),true);await page.reload();assert.equal((await page.request.get(base+'/api/v1/auth/me')).status(),401);assert.equal((await pool.query('SELECT 1 FROM users WHERE id=$1',[u.id])).rowCount,0);}finally{await chrome.close();}});

test('consent rows removed while legal documents and other consents remain',async()=>{
 const a=await account(),b=await account();
 for(const u of [a,b])await admin.query("INSERT INTO user_consents(user_id,document_type,document_version,agreed,source,operation_id) VALUES($1,'service_terms',$2,true,'guest_signup',$3)",[u.id,developmentVersion,randomUUID()]);
 await service.remove(await session(a),{password});
 assert.equal((await pool.query('SELECT 1 FROM user_consents WHERE user_id=$1',[a.id])).rowCount,0);
 assert.equal((await pool.query('SELECT 1 FROM user_consents WHERE user_id=$1',[b.id])).rowCount,1);
 assert.equal((await pool.query("SELECT 1 FROM legal_documents WHERE type='service_terms' AND version=$1",[developmentVersion])).rowCount,1);
});
test('active user cannot invoke consent purge',async()=>{const u=await account();await assert.rejects(pool.query('SELECT purge_withdrawn_content($1)',[u.id]),{code:'42501'});});
test('concurrent post creation and deletion leaves no post or usable session',async()=>{
 const u=await account(),s=await session(u),png=await sharp({create:{width:2,height:2,channels:3,background:'#ff0000'}}).png().toBuffer();
 const posts=createPostService(pool,settings,postSettings()),path=join(root,randomUUID()+'.upload');await writeFile(path,png);
 const results=await Promise.allSettled([posts.create(s,{caption:'concurrent'},[{path,size:png.length,fieldname:'media',mimetype:'image/png'}]),service.remove(s,{password})]);
 assert.equal(results[1].status,'fulfilled');if(results[0].status==='rejected')assert.equal(results[0].reason.code,'UNAUTHENTICATED');
 assert.equal((await pool.query('SELECT 1 FROM users WHERE id=$1',[u.id])).rowCount,0);
 assert.equal((await pool.query('SELECT 1 FROM posts WHERE author_user_id=$1',[u.id])).rowCount,0);
 assert.equal((await u.client.me()).status,401);
});
test('referenced file is protected during retry',async()=>{
 const u=await account(),key=await file(u);await createDeletionService(pool,settings,{removeFile:async()=>{throw Error();}}).remove(await session(u),{password});
 const job=(await pool.query('SELECT id FROM account_deletions WHERE user_id=$1',[u.id])).rows[0];
 // Simulates an unexpected retained reference, using only this withdrawn fixture.
 await admin.query('UPDATE customer_profiles SET avatar_key=$1 WHERE user_id=$2',[key,u.id]);
 assert.equal((await service.finish(job.id)).status,'pending');assert.ok(await readFile(join(root,key)));
 await admin.query('UPDATE customer_profiles SET avatar_key=NULL WHERE user_id=$1',[u.id]);
 assert.equal((await service.finish(job.id)).status,'deleted');
});
test('post-commit cleanup transaction failure is recoverable after files already removed',async()=>{
 const u=await account(),key=await file(u);const failing={query:(...a)=>pool.query(...a),connect:async()=>{const c=await pool.connect();return {query:(sql,args)=>{if(sql.startsWith('DELETE FROM users'))throw Error('injected');return c.query(sql,args);},release:()=>c.release()};}};
 assert.equal((await createDeletionService(failing,settings).remove(await session(u),{password})).status,'pending');
 await assert.rejects(readFile(join(root,key)),{code:'ENOENT'});const job=(await pool.query('SELECT id FROM account_deletions WHERE user_id=$1',[u.id])).rows[0];
 assert.equal((await service.finish(job.id)).status,'deleted');
});

test('missing storage root is not mistaken for successful physical deletion',async()=>{
 await assert.rejects(removeOwnedFile(join(root,'unavailable-volume'),randomUUID()+'/'+randomUUID()+'.webp'),{code:'ENOENT'});
});
