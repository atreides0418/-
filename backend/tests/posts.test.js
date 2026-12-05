import { test,before,after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp,rm,readFile,readdir,writeFile,stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';
import { createPool } from '../src/database/config.js';
import { migrate } from '../src/database/migrate.js';
import { transaction } from '../src/auth/service.js';
import { hashPassword } from '../src/auth/password.js';
import { createApp } from '../src/app.js';
import { signupSettings } from '../src/signup/settings.js';
import { postSettings } from '../src/posts/settings.js';
import { createPostService } from '../src/posts/service.js';
import { preparePostMedia,runTool,probeVideo,mediaPath } from '../src/posts/media.js';
import { testAuth,browser } from './auth-helpers.js';

const admin=createPool('hannamgai_test'),pool=createPool('hannamgai_test',true),users=[],stores=[];
let root,settings,config,server,base,hash,png,clip,clipPath,chrome;
before(async()=>{
  await migrate('hannamgai_test');root=await mkdtemp(join(tmpdir(),'hannam-db7-'));
  settings={...signupSettings({...process.env,NODE_ENV:'test'}),uploadRoot:join(root,'media')};
  config={...postSettings(),rateLimit:1000,maxConcurrent:8};
  hash=await hashPassword('synthetic posts password');png=await sharp({create:{width:32,height:24,channels:3,background:'#ee7755'}}).png().toBuffer();
  clipPath=join(root,'fixture.mp4');
  await runTool(config.ffmpeg,['-v','error','-nostdin','-f','lavfi','-i','color=c=red:s=320x240:r=24','-f','lavfi','-i','sine=frequency=440:sample_rate=44100','-t','1','-c:v','libx264','-threads','1','-pix_fmt','yuv420p','-c:a','aac','-movflags','+faststart',clipPath],10000);clip=await readFile(clipPath);
  const auth=testAuth(),app=createApp({pool,settings,auth,posts:config});server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));base='http://127.0.0.1:'+server.address().port;auth.origins.push(base);
  if(process.env.PLAYWRIGHT_MODULE){const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);chrome=await chromium.launch({executablePath:process.env.BROWSER_EXECUTABLE,headless:true});}
});
after(async()=>{
  if(chrome)await chrome.close();if(server)await new Promise(r=>server.close(r));
  await admin.query('DELETE FROM posts WHERE author_user_id=ANY($1::uuid[])',[users]);
  await admin.query('DELETE FROM restaurants WHERE id=ANY($1::uuid[])',[stores]);await admin.query('DELETE FROM users WHERE id=ANY($1::uuid[])',[users]);
  await pool.end();await admin.end();if(root)await rm(root,{recursive:true,force:true});
});
async function account(type='guest',status='active') {
  const id=randomUUID(),email=id+'@example.invalid';users.push(id);
  await transaction(admin,async c=>{await c.query(`INSERT INTO users(id,email,email_key,nickname,nickname_key,password_hash,account_type,status,email_verified_at) VALUES($1,$2,$2,$3,$3,$4,$5,$6,CASE WHEN $6='pending' THEN NULL ELSE now() END)`,[id,email,id.slice(0,18),hash,type,status]);if(type==='guest')await c.query('INSERT INTO customer_profiles(user_id) VALUES($1)',[id]);});
  const client=browser(base);if(status==='active')assert.equal((await client.post('/login',{email,password:'synthetic posts password'})).status,200);return {id,email,client};
}
async function store(owner,state='active') {
  const id=randomUUID();stores.push(id);await admin.query("INSERT INTO restaurants(id,handle,handle_key,name,status,verified_at) VALUES($1,$2,$2,'가상 피드 식당',$3,now())",[id,id,state]);await admin.query("INSERT INTO restaurant_members(restaurant_id,user_id,role) VALUES($1,$2,'owner')",[id,owner.id]);return id;
}
const get=(u,path)=>u.client.raw('/api/v1'+path);
async function write(u,path,body={},method='PATCH'){const csrf=await u.client.csrf();return u.client.raw('/api/v1'+path,{method,headers:{'Content-Type':'application/json','X-CSRF-Token':csrf},body:JSON.stringify(body)});}
async function post(u,input={caption:'가상 게시물'},files=[{buffer:png,name:'photo.png',type:'image/png'}]) {
  const body=new FormData();body.append('post',JSON.stringify(input));for(const file of files)body.append('media',new Blob([file.buffer],{type:file.type}),file.name);
  const token=await u.client.csrf();return u.client.raw('/api/v1/posts',{method:'POST',headers:{'X-CSRF-Token':token},body});
}
async function created(u,input,files){const r=await post(u,input,files);assert.equal(r.status,201,JSON.stringify(r.body));return r.body;}
const video=()=>({buffer:clip,name:'clip.mp4',type:'video/mp4'});
async function rawMedia(u,url,headers={}){return fetch(base+url,{headers:{Cookie:Object.entries(u.client.cookies).map(([k,v])=>k+'='+v).join('; '),...headers}});}
const session=async u=>(await pool.query('SELECT sess FROM auth_sessions WHERE user_id=$1',[u.id])).rows[0].sess;
const folders=async()=>{try{return (await readdir(settings.uploadRoot)).sort();}catch(e){if(e.code==='ENOENT')return [];throw e;}};

test('post tables preserve account relation and service cannot physically delete posts',async()=>{
  const u=await account(),p=await created(u);await assert.rejects(pool.query('DELETE FROM posts WHERE id=$1',[p.id]),e=>e.code==='42501');
  await assert.rejects(admin.query('UPDATE posts SET author_user_id=$1 WHERE id=$2',[(await account()).id,p.id]),e=>e.code==='23514');
  await assert.rejects(admin.query("INSERT INTO posts(id,author_user_id,author_account_type,restaurant_id) VALUES($1,$2,'operator',NULL)",[randomUUID(),u.id]),e=>['23514','23503'].includes(e.code));
});
test('guest creates persisted personal post and another active user can read',async()=>{
  const a=await account(),b=await account(),p=await created(a);assert.equal(p.author.id,a.id);assert.equal(p.restaurant,null);assert.equal(p.media[0].type,'image');
  assert.equal((await get(b,'/posts/'+p.id)).status,200);assert.equal((await pool.query('SELECT caption FROM posts WHERE id=$1',[p.id])).rows[0].caption,'가상 게시물');assert.ok(!JSON.stringify(p).includes(settings.uploadRoot));
});
for(const role of ['owner','manager'])test(role+' creates official post with real author and restaurant',async()=>{
  const owner=await account('operator'),author=role==='owner'?owner:await account('operator'),id=await store(owner);
  if(role==='manager')await admin.query("INSERT INTO restaurant_members(restaurant_id,user_id,role) VALUES($1,$2,'manager')",[id,author.id]);
  const p=await created(author,{restaurantId:id,caption:'공식 소식'});assert.equal(p.author.id,author.id);assert.equal(p.restaurant.id,id);
  assert.ok((await get(owner,'/restaurants/'+id+'/posts')).body.posts.some(row=>row.id===p.id));
});
test('guest cannot impersonate a restaurant and operator must select one',async()=>{
  const guest=await account(),owner=await account('operator'),id=await store(owner);assert.equal((await post(guest,{restaurantId:id})).status,403);assert.equal((await post(owner)).status,403);
});
test('outsider cannot publish on another restaurant',async()=>{const a=await account('operator'),b=await account('operator'),id=await store(a);assert.equal((await post(b,{restaurantId:id})).status,403);});
for(const state of ['pending_verification','rejected','suspended','closed'])test(state+' restaurant cannot publish',async()=>{const u=await account('operator'),id=await store(u,state);assert.equal((await post(u,{restaurantId:id})).status,403);});
test('anonymous and pending accounts cannot read or upload',async()=>{
  const u=await account('guest','pending');assert.equal((await get(u,'/feed')).status,401);assert.equal((await post(u)).status,401);assert.equal((await fetch(base+'/api/v1/feed')).status,401);
});
for(const state of ['suspended','withdrawn'])test(state+' session cannot read posts or upload',async()=>{const u=await account();await admin.query('UPDATE users SET status=$1 WHERE id=$2',[state,u.id]);assert.equal((await post(u)).status,401);assert.equal((await get(u,'/feed')).status,401);});
test('caption edit persists and another author cannot edit or delete',async()=>{
  const a=await account(),b=await account(),p=await created(a);assert.equal((await write(a,'/posts/'+p.id,{caption:'변경 설명'})).status,200);assert.equal((await get(a,'/posts/'+p.id)).body.caption,'변경 설명');
  assert.equal((await write(b,'/posts/'+p.id,{caption:'위조'})).status,403);assert.equal((await write(b,'/posts/'+p.id,{},'DELETE')).status,403);
});
test('removed restaurant manager cannot modify their former official post',async()=>{
  const u=await account('operator'),id=await store(u),p=await created(u,{restaurantId:id});await admin.query('DELETE FROM restaurant_members WHERE restaurant_id=$1 AND user_id=$2',[id,u.id]);assert.equal((await write(u,'/posts/'+p.id,{caption:'changed'})).status,403);
});
test('soft delete removes feed/detail/media but retains stored bytes',async()=>{
  const u=await account(),p=await created(u),key=(await pool.query('SELECT storage_key FROM post_media WHERE post_id=$1',[p.id])).rows[0].storage_key;
  assert.equal((await write(u,'/posts/'+p.id,{},'DELETE')).status,200);assert.equal((await pool.query('SELECT status FROM posts WHERE id=$1',[p.id])).rows[0].status,'deleted');
  assert.equal((await get(u,'/posts/'+p.id)).status,404);assert.equal((await rawMedia(u,p.media[0].url)).status,404);assert.ok((await stat(join(settings.uploadRoot,key))).size>0);assert.ok(!(await get(u,'/me/posts')).body.posts.some(r=>r.id===p.id));
});
test('hidden posts excluded from feed, detail and media',async()=>{const u=await account(),p=await created(u);await admin.query("UPDATE posts SET status='hidden' WHERE id=$1",[p.id]);assert.equal((await get(u,'/posts/'+p.id)).status,404);assert.equal((await rawMedia(u,p.media[0].url)).status,404);});
test('inactive author and restaurant publications are no longer visible',async()=>{
  const u=await account(),viewer=await account(),p=await created(u);await admin.query("UPDATE users SET status='suspended' WHERE id=$1",[u.id]);assert.equal((await get(viewer,'/posts/'+p.id)).status,404);
  const owner=await account('operator'),id=await store(owner),r=await created(owner,{restaurantId:id});await admin.query("UPDATE restaurants SET status='suspended' WHERE id=$1",[id]);assert.equal((await get(viewer,'/posts/'+r.id)).status,404);
});
test('media sequence follows uploaded order and image metadata is stripped',async()=>{
  const u=await account(),large=await sharp(png).resize(64,48).jpeg().withMetadata().toBuffer(),p=await created(u,{},[{buffer:large,name:'first.jpg',type:'image/jpeg'},{buffer:png,name:'second.png',type:'image/png'}]);assert.deepEqual(p.media.map(m=>m.width),[64,32]);assert.deepEqual(p.media.map(m=>m.sortOrder),[0,1]);
  const meta=await sharp(Buffer.from(await (await rawMedia(u,p.media[0].url)).arrayBuffer())).metadata();assert.equal(meta.format,'webp');assert.equal(meta.exif,undefined);
});
test('MP4 is reencoded to H264/AAC with thumbnail and authorized byte range playback',async()=>{
  const u=await account(),p=await created(u,{},[video()]),m=p.media[0];assert.equal(m.type,'video');assert.ok(m.durationMs<=60000);assert.ok(m.width<=1920&&m.height<=1080);
  const range=await rawMedia(u,m.url,{Range:'bytes=0-99'});assert.equal(range.status,206);assert.equal((await range.arrayBuffer()).byteLength,100);assert.equal(range.headers.get('content-type'),'video/mp4');assert.equal(range.headers.get('cache-control'),'private, no-store');
  assert.equal((await rawMedia(u,m.thumbnailUrl)).status,200);assert.equal((await fetch(base+m.url)).status,401);
  const record=(await pool.query('SELECT storage_key FROM post_media WHERE id=$1',[m.id])).rows[0];const probe=await probeVideo(join(settings.uploadRoot,record.storage_key),config);assert.ok(probe.fps<=30);
});
test('image/video mixed order is preserved',async()=>{const u=await account(),p=await created(u,{},[video(),{buffer:png,name:'pic.png',type:'image/png'}]);assert.deepEqual(p.media.map(m=>m.type),['video','image']);});
test('mismatched media ID cannot expose another post media and paths are not accepted',async()=>{
  const u=await account(),a=await created(u),b=await created(u);assert.equal((await get(u,'/posts/'+a.id+'/media/'+b.media[0].id)).status,404);await assert.rejects(mediaPath(settings.uploadRoot,'../../.env'),e=>e.status===404);
});
for(const payload of [Buffer.from('<svg><script/></svg>'),Buffer.from('not an image'),Buffer.from('0000ftypnot-a-real-video')])test('malformed media rejected '+payload.length,async()=>{const u=await account();assert.equal((await post(u,{},[{buffer:payload,type:'image/png',name:'safe.png'}])).status,422);});
test('too many media and empty post rejected',async()=>{const u=await account();assert.equal((await post(u,{},[])).status,422);assert.equal((await post(u,{},Array.from({length:6},()=>({buffer:png,type:'image/png',name:'p.png'})))).status,413);});
test('caption and body privilege fields validated',async()=>{const u=await account();assert.equal((await post(u,{caption:'x'.repeat(2001)})).status,422);assert.equal((await post(u,{author_user_id:randomUUID(),status:'published'})).status,422);});
test('CSRF remains mandatory for posts',async()=>{const u=await account();assert.equal((await u.client.raw('/api/v1/posts',{method:'POST'})).status,403);});
test('cursor pagination orders newest first without duplicates or equal-time losses',async()=>{
  const u=await account(),rows=[];for(let i=0;i<4;i++)rows.push(await created(u,{caption:'page'+i}));
  await admin.query("UPDATE posts SET updated_at=clock_timestamp() WHERE author_user_id=$1",[u.id]);
  const first=(await get(u,'/me/posts?limit=2')).body,second=(await get(u,'/me/posts?limit=2&cursor='+first.nextCursor)).body;
  assert.deepEqual(first.posts.map(p=>p.id),[rows[3].id,rows[2].id]);assert.deepEqual(second.posts.map(p=>p.id),[rows[1].id,rows[0].id]);assert.equal(new Set([...first.posts,...second.posts].map(p=>p.id)).size,4);assert.equal(second.nextCursor,null);
});
test('invalid cursor and oversized page rejected; scoped empty feed is consistent',async()=>{
  const u=await account('operator'),id=await store(u);assert.deepEqual((await get(u,'/restaurants/'+id+'/posts')).body,{posts:[],nextCursor:null});assert.equal((await get(u,'/feed?cursor=bad')).status,422);assert.equal((await get(u,'/feed?limit=99')).status,422);
});
test('existing private profile photo is exposed only through visible post context',async()=>{
  const author=await account(),viewer=await account();const token=await author.client.csrf();assert.equal((await author.client.raw('/api/v1/me/avatar',{method:'PUT',headers:{'X-CSRF-Token':token,'Content-Type':'image/png'},body:png})).status,200);
  const p=await created(author);assert.ok(p.avatarUrl);assert.equal((await rawMedia(viewer,p.avatarUrl)).status,200);await write(author,'/posts/'+p.id,{},'DELETE');assert.equal((await rawMedia(viewer,p.avatarUrl)).status,404);
});
test('video size, duration and geometry policies enforced by server',async()=>{
  const u=await account(),s=await session(u),file={path:clipPath};
  for(const overrides of [{maxVideoBytes:1},{maxSeconds:.1},{maxInputPixels:10},{maxInputFps:1}])await assert.rejects(createPostService(pool,settings,{...config,...overrides}).create(s,{},[file]),e=>[413,422].includes(e.status));
});
test('FFmpeg timeout terminates processing with safe error',async()=>{await assert.rejects(runTool(config.ffmpeg,['-v','error','-re','-f','lavfi','-i','testsrc=size=32x32:rate=1','-t','30','-f','null','-'],50),e=>e.code==='VIDEO_PROCESSING_TIMEOUT');});
test('DB insert failure rolls back post and removes only new files',async()=>{
  const u=await account(),s=await session(u),input=join(root,randomUUID()+'.png');await writeFile(input,png);const before=await folders();
  const broken={async connect(){const c=await pool.connect();return {release:()=>c.release(),query(sql,args){if(sql.startsWith('INSERT INTO post_media'))throw new Error('synthetic insert failure');return c.query(sql,args);}};}};
  await assert.rejects(createPostService(broken,settings,config).create(s,{},[{path:input}]),/synthetic/);assert.deepEqual(await folders(),before);assert.equal((await pool.query('SELECT 1 FROM posts WHERE author_user_id=$1',[u.id])).rowCount,0);
});
test('commit acknowledgement loss preserves referenced media',async()=>{
  const u=await account(),s=await session(u),input=join(root,randomUUID()+'.png');await writeFile(input,png);
  let commits=0;const broken={async connect(){const c=await pool.connect();return {release:()=>c.release(),async query(sql,args){const r=await c.query(sql,args);if(sql==='COMMIT'&&++commits===2)throw new Error('synthetic lost COMMIT');return r;}};}};
  await assert.rejects(createPostService(broken,settings,config).create(s,{},[{path:input}]),/synthetic/);const key=(await pool.query('SELECT storage_key FROM post_media m JOIN posts p ON p.id=m.post_id WHERE p.author_user_id=$1',[u.id])).rows[0].storage_key;assert.ok((await stat(join(settings.uploadRoot,key))).size);
});
test('authority revoked during media processing is checked again before insert',async()=>{
  const u=await account(),s=await session(u),input=join(root,randomUUID()+'.png');await writeFile(input,png);const before=await folders();let commits=0;
  const wrapped={async connect(){const c=await pool.connect();return {release:()=>c.release(),async query(sql,args){const result=await c.query(sql,args);if(sql==='COMMIT'&&++commits===1)await admin.query("UPDATE users SET status='suspended' WHERE id=$1",[u.id]);return result;}};}};
  await assert.rejects(createPostService(wrapped,settings,config).create(s,{},[{path:input}]),e=>e.status===401);
  assert.equal((await pool.query('SELECT 1 FROM posts WHERE author_user_id=$1',[u.id])).rowCount,0);assert.deepEqual(await folders(),before);
});
test('concurrent caption update and delete cannot resurrect a deleted post',async()=>{
  const u=await account(),p=await created(u),s=await session(u),service=createPostService(pool,settings,config);
  const results=await Promise.allSettled([service.change(s,p.id,{caption:'racing edit'}),service.change(s,p.id,{},true)]);
  assert.equal(results[1].status,'fulfilled');if(results[0].status==='rejected')assert.equal(results[0].reason.status,404);
  assert.equal((await pool.query('SELECT status FROM posts WHERE id=$1',[p.id])).rows[0].status,'deleted');assert.equal((await get(u,'/posts/'+p.id)).status,404);
});
test('storage failure cannot create a post',async()=>{
  const u=await account(),s=await session(u),input=join(root,'input.png'),blocked=join(root,'blocked');await writeFile(input,png);await writeFile(blocked,'not directory');
  await assert.rejects(createPostService(pool,{...settings,uploadRoot:blocked},config).create(s,{},[{path:input}]));assert.equal((await pool.query('SELECT 1 FROM posts WHERE author_user_id=$1',[u.id])).rowCount,0);
});

const ui=(name,fn)=>test(name,{skip:!process.env.PLAYWRIGHT_MODULE,timeout:60000},async()=>{const context=await chrome.newContext({viewport:{width:1280,height:900}}),page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));try{await fn(page);assert.deepEqual(errors,[]);}finally{await context.close();}});
async function loginUI(page,u){await page.goto(base+'/login');await page.locator('#login-email').fill(u.email);await page.locator('#login-password').fill('synthetic posts password');await page.locator('#login-form button').click();await page.waitForURL('**/home');await page.goto(base+'/feed');await page.locator('#all-posts').waitFor();await page.waitForFunction(()=>document.querySelector('#feed-list').children.length>0||!document.querySelector('#feed-empty').hidden);}
ui('Chrome image post upload, refresh, caption edit and soft delete',async page=>{
  const u=await account();await loginUI(page,u);await page.locator('#open-composer').click();await page.locator('#post-files').setInputFiles({name:'test.png',mimeType:'image/png',buffer:png});await page.locator('#post-caption').fill('브라우저 사진 게시물');await page.locator('#publish-post').click();await page.getByText('게시물을 등록했어요.',{exact:true}).waitFor();
  const id=(await pool.query('SELECT id FROM posts WHERE author_user_id=$1',[u.id])).rows[0].id;await page.reload();let card=page.locator('[data-post-id="'+id+'"]');await card.waitFor();await card.getByText('설명 수정',{exact:true}).click();await page.locator('#edit-caption').fill('브라우저 수정 설명');await page.locator('#edit-form button[type=submit]').click();await page.getByText('설명을 저장했어요.',{exact:true}).waitFor();assert.equal((await pool.query('SELECT caption FROM posts WHERE id=$1',[id])).rows[0].caption,'브라우저 수정 설명');
  page.once('dialog',d=>d.accept());await card.getByText('게시물 삭제',{exact:true}).click();await page.getByText('게시물을 삭제했어요.',{exact:true}).waitFor();assert.equal((await pool.query('SELECT status FROM posts WHERE id=$1',[id])).rows[0].status,'deleted');
});
ui('Chrome uploaded MP4 plays, has poster and survives reload',async page=>{
  const u=await account();await loginUI(page,u);await page.locator('#open-composer').click();await page.locator('#post-files').setInputFiles({name:'clip.mp4',mimeType:'video/mp4',buffer:clip});await page.locator('#post-caption').fill('영상 재생 확인');await page.locator('#publish-post').click();await page.getByText('게시물을 등록했어요.',{exact:true}).waitFor();await page.reload();
  const id=(await pool.query('SELECT id FROM posts WHERE author_user_id=$1',[u.id])).rows[0].id,video=page.locator('[data-post-id="'+id+'"] video');await video.waitFor();await video.evaluate(async v=>{v.muted=true;await v.play();});await page.waitForFunction(id=>document.querySelector('[data-post-id="'+id+'"] video')?.currentTime>0.1,id);assert.ok(await video.getAttribute('poster'));
});
ui('Chrome vertical scroll centers next card and pagination avoids duplicates',async page=>{
  const u=await account();for(let i=0;i<7;i++)await created(u,{caption:'scroll '+i});await loginUI(page,u);await page.locator('#my-posts').click();await page.waitForFunction(()=>document.querySelectorAll('.post-card').length===5);
  const second=page.locator('.post-card').nth(1);await second.scrollIntoViewIfNeeded();assert.ok(await page.evaluate(()=>window.scrollY>0));await page.locator('#load-more').click();await page.waitForFunction(()=>document.querySelectorAll('.post-card').length===7);const ids=await page.locator('.post-card').evaluateAll(nodes=>nodes.map(n=>n.dataset.postId));assert.equal(new Set(ids).size,7);
  await page.setViewportSize({width:390,height:844});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await page.screenshot({path:'.local/db7-feed-mobile.png',fullPage:false});
});
ui('Chrome session expiry stops post submission without granting permissions',async page=>{
  const u=await account();await loginUI(page,u);await page.locator('#open-composer').click();await page.locator('#post-files').setInputFiles({name:'p.png',mimeType:'image/png',buffer:png});await admin.query('DELETE FROM auth_sessions WHERE user_id=$1',[u.id]);await page.locator('#publish-post').click();await page.waitForURL('**/login#expired');assert.equal((await pool.query('SELECT 1 FROM posts WHERE author_user_id=$1',[u.id])).rowCount,0);
});
ui('Chrome pending restaurant has no publish target and empty own feed is shown',async page=>{
  const u=await account('operator');await store(u,'pending_verification');await loginUI(page,u);await page.locator('#my-posts').click();await page.locator('#feed-empty').waitFor({state:'visible'});await page.locator('#open-composer').click();await page.locator('#post-composer').waitFor({state:'visible'});assert.equal(await page.locator('#publish-post').isDisabled(),true);
});
