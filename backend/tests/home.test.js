import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import sharp from 'sharp';
import {createPool} from '../src/database/config.js';
import {migrate} from '../src/database/migrate.js';
import {createApp} from '../src/app.js';
import {signupSettings} from '../src/signup/settings.js';
import {postSettings} from '../src/posts/settings.js';
import {runTool} from '../src/posts/media.js';
import {hashPassword} from '../src/auth/password.js';
import {transaction} from '../src/auth/service.js';
import {testAuth,browser} from './auth-helpers.js';
const admin=createPool('hannamgai_test'),pool=createPool('hannamgai_test',true),users=[],stores=[];
let server,base,root,chrome,png,passwordHash;
before(async()=>{
  await migrate('hannamgai_test');root=await mkdtemp(join(tmpdir(),'hannam-home-'));png=await sharp({create:{width:80,height:60,channels:3,background:'#ff7c52'}}).png().toBuffer();passwordHash=await hashPassword('synthetic home password');
  const auth=testAuth(),app=createApp({pool,auth,settings:{...signupSettings({...process.env,NODE_ENV:'test'}),uploadRoot:root},posts:{...postSettings(),rateLimit:1000}});
  // Reference keeps the imported home markup/CSS but excludes integration scripts and overrides.
  const html=await readFile(new URL('../../dist/home.html',import.meta.url),'utf8');
  app.get('/reference-home',(_req,res)=>res.type('html').send(html.replace(/<script[^>]*>[\s\S]*?<\/script>/g,'').replace(/<link[^>]*home-integration.css[^>]*>/,'')));
  server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));base='http://127.0.0.1:'+server.address().port;auth.origins.push(base);
  if(process.env.PLAYWRIGHT_MODULE){const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);chrome=await chromium.launch({executablePath:process.env.BROWSER_EXECUTABLE,headless:true});}
});
after(async()=>{if(chrome)await chrome.close();if(server)await new Promise(r=>server.close(r));await admin.query('DELETE FROM posts WHERE author_user_id=ANY($1::uuid[])',[users]);await admin.query('DELETE FROM restaurants WHERE id=ANY($1::uuid[])',[stores]);await admin.query('DELETE FROM users WHERE id=ANY($1::uuid[])',[users]);await pool.end();await admin.end();if(root)await rm(root,{recursive:true,force:true});});
async function account(type='guest'){
  const id=randomUUID(),email=id+'@example.invalid',nickname='홈'+id.slice(0,12);users.push(id);
  await transaction(admin,async c=>{await c.query("INSERT INTO users(id,email,email_key,nickname,nickname_key,password_hash,account_type,status,email_verified_at) VALUES($1,$2,$2,$3,$3,$4,$5,'active',NULL)",[id,email,nickname,passwordHash,type]);
  if(type==='guest')await c.query('INSERT INTO customer_profiles(user_id) VALUES($1)',[id]);});
  const client=browser(base);assert.equal((await client.post('/login',{email,password:'synthetic home password'})).status,200);return {id,email,nickname,client};
}
async function store(u,name){const id=randomUUID();stores.push(id);await admin.query("INSERT INTO restaurants(id,handle,handle_key,name,status,verified_at) VALUES($1,$2,$2,$3,'active',now())",[id,id,name]);await admin.query("INSERT INTO restaurant_members(restaurant_id,user_id,role) VALUES($1,$2,'owner')",[id,u.id]);return id;}
async function createPost(u){const body=new FormData();body.append('post',JSON.stringify({caption:'홈 실제 DB 게시물'}));body.append('media',new Blob([png],{type:'image/png'}),'image.png');const token=await u.client.csrf();const r=await u.client.raw('/api/v1/posts',{method:'POST',headers:{'X-CSRF-Token':token},body});assert.equal(r.status,201);return r.body;}
test('home and signup are distinct and all home static dependencies load',async()=>{
  for(const path of ['/','/home','/signup','/index.html','/feed','/home.css','/home-integration.css','/home.js','/api.js','/styles.css'])assert.equal((await fetch(base+path)).status,200,path);
  const home=await (await fetch(base+'/home')).text(),signup=await (await fetch(base+'/signup')).text();assert.match(home,/id="home-screen"/);assert.doesNotMatch(home,/id="signup-form"|src=".*restaurant.js|src=".*app.js/);assert.match(signup,/id="signup-form"/);assert.doesNotMatch(signup,/home.js/);
});
test('imported home CSS matches the pinned source digest',async()=>{
  const provenance=JSON.parse(await readFile(new URL('../../docs/home-source.json',import.meta.url),'utf8'));
  const bytes=await readFile(new URL('../../dist/home.css',import.meta.url));assert.equal(createHash('sha256').update(bytes).digest('hex'),provenance.homeCssSha256);
  const source=await readFile(new URL('../../dist/home.js',import.meta.url),'utf8');assert.doesNotMatch(source,/localStorage|sessionStorage|showHomeScreen\(createGuest|accountType\s*:\s*["']restaurant/);
});
const ui=(name,fn)=>test(name,{skip:!process.env.PLAYWRIGHT_MODULE,timeout:60000},async()=>{const context=await chrome.newContext({viewport:{width:1440,height:1000}}),page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));try{await fn(page);assert.deepEqual(errors,[]);}finally{await context.close();}});
async function login(page,u){await page.goto(base+'/login');await page.locator('#login-email').fill(u.email);await page.locator('#login-password').fill('synthetic home password');await page.locator('#login-form button').click();await page.waitForURL('**/home');await page.locator('#home-profile-name').getByText(u.nickname,{exact:true}).waitFor();await page.waitForLoadState('networkidle');}
ui('Chrome anonymous home preserves original layout and legacy signup route',async page=>{
  const measure=()=>Object.fromEntries(['.home-sidebar','.home-logo','.home-main-column','.home-aside','.category-tabs'].map(s=>{const e=document.querySelector(s),r=e.getBoundingClientRect(),c=getComputedStyle(e);return[s,{x:r.x,width:r.width,color:c.color,font:c.fontFamily}];}));
  await page.goto(base+'/reference-home');await page.evaluate(()=>document.fonts.ready);const reference=await page.evaluate(measure);await page.screenshot({path:'.local/home-reference-desktop.png'});
  await page.goto(base+'/home');await page.locator('#home-profile-name').getByText('로그인',{exact:true}).waitFor();await page.evaluate(()=>document.fonts.ready);const actual=await page.evaluate(measure);for(const selector of Object.keys(reference)){assert.equal(actual[selector].color,reference[selector].color);assert.equal(actual[selector].font,reference[selector].font);assert.ok(Math.abs(actual[selector].x-reference[selector].x)<8,selector);assert.ok(Math.abs(actual[selector].width-reference[selector].width)<8,selector);}await page.screenshot({path:'.local/home-integrated-desktop.png'});
  await page.locator('.category-button').nth(1).click();assert.match(await page.locator('#home-status').innerText(),/준비 중/);
  await page.goto(base+'/home#signup');await page.waitForURL('**/signup#signup');await page.locator('#email').waitFor();
});
ui('Chrome guest DB nickname/avatar, profile navigation and relogin persist',async page=>{
  const u=await account(),token=await u.client.csrf();assert.equal((await u.client.raw('/api/v1/me/avatar',{method:'PUT',headers:{'X-CSRF-Token':token,'Content-Type':'image/png'},body:png})).status,200);
  await login(page,u);const avatar=page.locator('#home-profile-image');await avatar.waitFor({state:'visible'});await page.waitForFunction(()=>document.querySelector('#home-profile-image').naturalWidth>0);
  assert.equal(await page.locator('#home-screen').getAttribute('data-account-type'),'guest');await page.reload();await avatar.waitFor({state:'visible'});
  await page.locator('.home-profile-button').click();await page.getByRole('link',{name:'프로필 설정',exact:true}).click();await page.waitForURL('**/account');await page.locator('#profile-nickname').waitFor();assert.equal(await page.locator('#profile-nickname').inputValue(),u.nickname);
  await page.goto(base+'/home');await page.locator('#home-profile-name').getByText(u.nickname,{exact:true}).waitFor();await page.locator('.home-profile-button').click();await page.locator('#home-logout').click();await page.waitForURL('**/login');await login(page,u);await avatar.waitFor({state:'visible'});
});
ui('Chrome operator menu includes only own stores and management remains protected',async page=>{
  const u=await account('operator'),other=await account('operator'),own=await store(u,'내 관리 식당'),foreign=await store(other,'다른 운영자 식당');
  await login(page,u);await page.locator('.home-profile-button').click();await page.locator('[data-restaurant-id="'+own+'"]').waitFor();assert.equal(await page.locator('[data-restaurant-id="'+foreign+'"]').count(),0);assert.equal(await page.locator('#home-screen').getAttribute('data-account-type'),'operator');
  await page.getByRole('link',{name:'식당 관리',exact:true}).click();await page.waitForURL('**/account');await page.locator('#restaurant-list').getByText(/내 관리 식당/).waitFor();assert.equal((await u.client.raw('/api/v1/operator/restaurants/'+foreign)).status,403);
});
ui('Chrome home renders persisted posts, detail and preserves existing feed',async page=>{
  const u=await account(),p=await createPost(u);await login(page,u);const card=page.locator('[data-post-id="'+p.id+'"]');await card.waitFor();await page.waitForFunction(id=>document.querySelector('[data-post-id="'+id+'"] .home-post-media img')?.naturalWidth>0,p.id);
  await card.getByRole('link',{name:'게시물 상세'}).click();await page.waitForURL('**/home?postId='+p.id);await page.getByText('홈 실제 DB 게시물',{exact:true}).waitFor();await page.reload();await page.getByText('홈 실제 DB 게시물',{exact:true}).waitFor();
  await page.locator('.create-post-button').click();await page.waitForURL('**/feed');await page.locator('#open-composer').click();await page.locator('#post-composer').waitFor({state:'visible'});
});
ui('Chrome home logout and revoked session cannot expose protected data',async page=>{
  const u=await account();await login(page,u);await page.locator('.home-profile-button').click();await page.locator('#home-logout').click();await page.waitForURL('**/login');await page.goto(base+'/home');await page.getByText('로그인 후 게시물을 확인해 보세요',{exact:true}).waitFor();assert.equal(await page.locator('.home-post').count(),0);
  await login(page,u);await admin.query('DELETE FROM auth_sessions WHERE user_id=$1',[u.id]);await page.locator('.create-post-button').click();await page.waitForURL('**/login#expired');
});
ui('Chrome mobile home loads inline icons without horizontal overflow',async page=>{
  await page.setViewportSize({width:390,height:844});await page.goto(base+'/home');await page.locator('#home-profile-name').getByText('로그인',{exact:true}).waitFor({state:'attached'});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));assert.ok(await page.locator('.home-logo svg').isVisible());await page.screenshot({path:'.local/home-integrated-mobile.png',fullPage:true});
});
ui('Chrome home video playback and cursor loading preserve real media and unique posts',async page=>{
  const u=await account();for(let i=0;i<5;i++)await createPost(u);
  const path=join(root,'home-fixture.mp4');await runTool(postSettings().ffmpeg,['-v','error','-nostdin','-f','lavfi','-i','color=c=orange:s=320x240:r=24','-t','1','-c:v','libx264','-threads','1','-pix_fmt','yuv420p',path],10000);
  const body=new FormData();body.append('post',JSON.stringify({caption:'홈 영상 재생'}));body.append('media',new Blob([await readFile(path)],{type:'video/mp4'}),'clip.mp4');
  const token=await u.client.csrf(),result=await u.client.raw('/api/v1/posts',{method:'POST',headers:{'X-CSRF-Token':token},body});assert.equal(result.status,201);
  await login(page,u);const video=page.locator('[data-post-id="'+result.body.id+'"] video');await video.waitFor();await video.evaluate(async v=>{v.muted=true;await v.play();});await page.waitForFunction(id=>document.querySelector('[data-post-id="'+id+'"] video')?.currentTime>0.1,result.body.id);
  await page.locator('#home-more').click();await page.waitForFunction(()=>document.querySelectorAll('.home-post').length>5);const ids=await page.locator('.home-post').evaluateAll(nodes=>nodes.map(n=>n.dataset.postId));assert.equal(new Set(ids).size,ids.length);
  await page.locator('.home-post').nth(1).scrollIntoViewIfNeeded();assert.ok(await page.evaluate(()=>scrollY>0));await page.screenshot({path:'.local/home-posts-desktop.png'});
});
