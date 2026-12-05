import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,mkdir,writeFile,readFile,rm,cp,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {once} from 'node:events';
import pg from 'pg';
import sharp from 'sharp';
import {postSettings} from '../src/posts/settings.js';
import {runTool,probeVideo} from '../src/posts/media.js';
import {createPool,databaseConfig} from '../src/database/config.js';
import {migrate} from '../src/database/migrate.js';
import {transaction} from '../src/auth/service.js';
import {hashPassword} from '../src/auth/password.js';
import {createApp} from '../src/app.js';
import {signupSettings} from '../src/signup/settings.js';
import {testAuth,browser} from './auth-helpers.js';
import {options,privateDirectory,hashFile,jsonFile,list} from '../src/backup/common.js';
import {backup,verify,restore,inventory,validateTarget} from '../src/backup/service.js';
const pool=createPool('hannamgai_test'),appPool=createPool('hannamgai_test',true),uid=randomUUID(),opid=randomUUID(),post=randomUUID();
const password='synthetic security password',unique=randomUUID().replaceAll('-','').slice(0,12);
let config,mediaRoot,bundle,restored,server,base;
const imageKey=randomUUID()+'/'+randomUUID()+'.webp',videoKey=randomUUID()+'/'+randomUUID()+'.mp4',thumbKey=randomUUID()+'/'+randomUUID()+'.webp';
before(async()=>{
 await migrate('hannamgai_test');mediaRoot=await mkdtemp(join(tmpdir(),'hannam-backup-source-'));
 config={...options(),root:join(options().root,'test_run_'+unique)};await privateDirectory(config.root);
 const hash=await hashPassword(password);
 await transaction(pool,async c=>{for(const [id,type] of [[uid,'guest'],[opid,'operator']])await c.query("INSERT INTO users(id,email,email_key,nickname,nickname_key,password_hash,account_type) VALUES($1,$2,$2,$3,$3,$4,$5)",[id,id+'@example.invalid',id.slice(0,18),hash,type]);await c.query('INSERT INTO customer_profiles(user_id,avatar_key) VALUES($1,$2)',[uid,imageKey]);await c.query("INSERT INTO posts(id,author_user_id,author_account_type) VALUES($1,$2,'guest')",[post,uid]);await c.query("INSERT INTO post_media(id,post_id,media_type,storage_key,thumbnail_key,sort_order,width,height,byte_size,duration_ms) VALUES($1,$2,'video',$3,$4,0,2,2,16,1000)",[randomUUID(),post,videoKey,thumbKey]);});
 const image=await sharp({create:{width:2,height:2,channels:3,background:'#ff8877'}}).webp().toBuffer();
 for(const [key,data] of [[imageKey,image],[thumbKey,image],[videoKey,null]]){await mkdir(join(mediaRoot,key.split('/')[0]));if(data)await writeFile(join(mediaRoot,key),data);}
 const video=postSettings();await runTool(video.ffmpeg,['-v','error','-nostdin','-f','lavfi','-i','color=c=red:s=16x16:r=10','-t','1','-c:v','libx264','-pix_fmt','yuv420p',join(mediaRoot,videoKey)],10000);
 await writeFile(join(mediaRoot,'in-flight.upload'),'uncommitted');
 const app=createApp({pool:appPool,settings:{...signupSettings({...process.env,NODE_ENV:'test'}),uploadRoot:mediaRoot},auth:testAuth()});server=app.listen(0,'127.0.0.1');await once(server,'listening');base='http://127.0.0.1:'+server.address().port;app.locals.auth.origins.push(base);
});
after(async()=>{
 if(server)await new Promise(r=>server.close(r));
 await pool.query('DELETE FROM posts WHERE id=$1',[post]);await pool.query('DELETE FROM users WHERE id=ANY($1::uuid[])',[[uid,opid]]);await pool.query('DELETE FROM media_ownership WHERE owner_id=ANY($1::uuid[])',[[uid,opid]]);
 await pool.end();await appPool.end();if(mediaRoot)await rm(mediaRoot,{recursive:true,force:true});
 // Backup bundles and isolated restore databases intentionally retained. No DROP.
});
test('custom-format backup includes migration history and confirmed media only',async()=>{bundle=await backup(config,{database:'hannamgai_test',mediaRoot});const m=await verify(config,bundle.id);assert.equal(m.media.length,3);assert.equal(m.excluded.temporaryUploads,1);assert.equal(Object.keys(m.tables).length,15);assert.ok(m.migrations.includes('1796500001000_deletion_permissions'));assert.ok(!m.media.some(f=>f.key.endsWith('.upload')));assert.deepEqual((await readFile(join(bundle.path,'database.dump'))).subarray(0,5),Buffer.from('PGDMP'));});
test('backup listing reports complete bundles',async()=>{assert.equal((await list(config)).find(b=>b.id===bundle.id).status,'complete');});
test('restore validates table fingerprints, constraints, history and media in separate DB',async()=>{restored=await restore(config,{id:bundle.id,target:'hannamgai_restore_test_'+unique});assert.equal(restored.status,'verified');assert.equal(restored.tables,15);assert.equal(restored.media,3);assert.ok((await probeVideo(join(restored.mediaRoot,videoKey),postSettings())).seconds>0);for(const key of [imageKey,videoKey,thumbKey])assert.equal(await hashFile(join(restored.mediaRoot,key)),await hashFile(join(mediaRoot,key)));});
test('restored database is read-only and app role cannot connect',async()=>{const c=new pg.Client(databaseConfig(restored.target));await c.connect();try{assert.equal((await c.query('SHOW default_transaction_read_only')).rows[0].default_transaction_read_only,'on');assert.equal((await c.query("SELECT has_database_privilege('hannamgai_app',current_database(),'CONNECT') AS allowed")).rows[0].allowed,false);await assert.rejects(c.query("UPDATE users SET nickname='tamper' WHERE id=$1",[uid]),{code:'25006'});}finally{await c.end();}});
for(const target of ['hannamgai_dev','hannamgai_test','hannamgai_migration_verify','postgres','hannamgai_restore_x;DROP DATABASE anything'])test('protected restore target rejected: '+target,()=>{assert.throws(()=>validateTarget(target));});
test('existing restore database and directory never overwritten',async()=>{await assert.rejects(restore(config,{id:bundle.id,target:restored.target}));assert.equal((await pool.query('SELECT 1 FROM users WHERE id=$1',[uid])).rowCount,1);});
async function corruptCopy(kind){const id='backup_2026-12-05T00-00-00Z_'+randomUUID().slice(0,8),dir=join(config.root,id);await privateDirectory(dir);await cp(bundle.path,dir,{recursive:true,force:false,errorOnExist:false});const manifest=JSON.parse(await readFile(join(dir,'manifest.json'),'utf8'));manifest.id=id;await writeFile(join(dir,'manifest.json'),JSON.stringify(manifest));await writeFile(join(dir,'manifest.sha256'),await hashFile(join(dir,'manifest.json')));if(kind==='dump')await writeFile(join(dir,'database.dump'),'corrupted');if(kind==='media')await writeFile(join(dir,'media',imageKey),'corrupted');return {id,dir,manifest};}
test('damaged dump rejected before restore DB creation',async()=>{const copy=await corruptCopy('dump');await assert.rejects(restore(config,{id:copy.id,target:'hannamgai_restore_bad_'+unique}),{code:'DUMP_CHECKSUM_MISMATCH'});assert.equal((await pool.query('SELECT 1 FROM pg_database WHERE datname=$1',['hannamgai_restore_bad_'+unique])).rowCount,0);});
test('damaged media rejected',async()=>{const copy=await corruptCopy('media');await assert.rejects(verify(config,copy.id),{code:'MEDIA_CHECKSUM_MISMATCH'});});
test('manifest modification rejected',async()=>{const copy=await corruptCopy('none');await writeFile(join(copy.dir,'manifest.json'),'{}');await assert.rejects(verify(config,copy.id),{code:'MANIFEST_CHECKSUM_MISMATCH'});});
test('restore validation failure leaves source unchanged and target retained/quarantined',async()=>{
 const before=await inventory(pool);const broken={...config,bin:config.bin};
 // A valid dump with deliberately mismatched table expectation exercises rollback-free validation failure after restoring only a new target.
 const copy=await corruptCopy('none');copy.manifest.tables.users.rows='999999';await writeFile(join(copy.dir,'manifest.json'),JSON.stringify(copy.manifest));await writeFile(join(copy.dir,'manifest.sha256'),await hashFile(join(copy.dir,'manifest.json')));
 const name='hannamgai_restore_fail_'+unique;await assert.rejects(restore(broken,{id:copy.id,target:name}),{code:'RESTORE_TABLES_MISMATCH'});assert.deepEqual(await inventory(pool),before);assert.equal((await pool.query('SELECT 1 FROM pg_database WHERE datname=$1',[name])).rowCount,1);
});
test('backup tool failure keeps source and media intact and records failed result',async()=>{const before=await inventory(pool),digest=await hashFile(join(mediaRoot,imageKey));await assert.rejects(backup({...config,bin:join(config.root,'missing-tools')},{database:'hannamgai_test',mediaRoot}));assert.deepEqual(await inventory(pool),before);assert.equal(await hashFile(join(mediaRoot,imageKey)),digest);const rows=await list(config);assert.ok(rows.some(r=>r.status==='incomplete'));});
test('missing referenced media cannot produce a complete backup',async()=>{await assert.rejects(backup(config,{database:'hannamgai_test',mediaRoot:join(mediaRoot,'missing')}),{code:'REFERENCED_MEDIA_MISSING'});});
test('anonymous auth errors carry no-store/nosniff and no credential fields',async()=>{const r=await browser(base).me();assert.equal(r.status,401);assert.equal(r.headers.get('x-content-type-options'),'nosniff');assert.equal(r.headers.get('referrer-policy'),'no-referrer');assert.match(r.headers.get('cache-control'),/no-store/);assert.deepEqual(r.body,{error:{code:'UNAUTHENTICATED'}});});
test('switching guest to operator regenerates session and cannot retain guest profile access',async()=>{const b=browser(base);assert.equal((await b.post('/login',{email:uid+'@example.invalid',password})).status,200);const old={...b.cookies};assert.equal((await b.raw('/api/v1/me/profile')).status,200);assert.equal((await b.post('/login',{email:opid+'@example.invalid',password})).status,200);assert.notEqual(b.cookies['hannam.sid'],old['hannam.sid']);assert.equal((await b.me()).body.id,opid);assert.equal((await b.raw('/api/v1/me/profile')).status,403);assert.equal((await browser(base,old).me()).status,401);});
