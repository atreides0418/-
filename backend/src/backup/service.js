import { join } from 'node:path';
import { copyFile,readFile,writeFile,mkdir,lstat,readdir } from 'node:fs/promises';
import { constants } from 'node:fs';
import { randomUUID,createHash } from 'node:crypto';
import pg from 'pg';
import { databaseConfig } from '../database/config.js';
import { run,ensureRoot,privateDirectory,hashFile,jsonFile,safeFile,bundlePath,fail,BackupError,keyPattern } from './common.js';
const qi=value=>'"'+value.replaceAll('"','""')+'"';
export async function inventory(c){
 const names=(await c.query("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename")).rows.map(r=>r.tablename);
 const tables={};
 for(const name of names)tables[name]=(await c.query(`SELECT count(*)::text AS rows,md5(coalesce(string_agg(md5(row_to_json(t)::text),'' ORDER BY md5(row_to_json(t)::text)),'')) AS digest FROM public.${qi(name)} t`)).rows[0];
 const migrations=(await c.query('SELECT name FROM schema_migrations ORDER BY id')).rows.map(r=>r.name);
 const constraints=(await c.query("SELECT c.conname,c.contype,c.convalidated,t.relname,pg_get_constraintdef(c.oid) AS definition FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname='public' ORDER BY t.relname,c.conname")).rows;
 return {tables,migrations,constraints};
}
export async function references(c){return (await c.query(`SELECT key,bool_or(referenced) AS referenced FROM (
 SELECT avatar_key AS key,true AS referenced FROM customer_profiles UNION ALL
 SELECT profile_image_key,true FROM restaurants UNION ALL SELECT background_image_key,true FROM restaurants UNION ALL
 SELECT image_key,true FROM restaurant_menus UNION ALL SELECT storage_key,true FROM post_media UNION ALL
 SELECT thumbnail_key,true FROM post_media UNION ALL SELECT storage_key,false FROM media_ownership
 ) refs WHERE key IS NOT NULL GROUP BY key ORDER BY key`)).rows;}
function toolEnv(db){const c=databaseConfig(db);return {...process.env,PGHOST:c.host,PGPORT:String(c.port),PGDATABASE:c.database,PGUSER:c.user,PGPASSWORD:c.password,PGCONNECT_TIMEOUT:'5'};}
const tool=(config,name)=>join(config.bin,name+(process.platform==='win32'?'.exe':''));
async function excludedMedia(root,known){
 const summary={temporaryUploads:0,untrackedFiles:0,symlinks:0,rootUnavailable:false};
 async function scan(dir,prefix=''){
  let entries;try{entries=await readdir(dir,{withFileTypes:true});}catch(e){if(e.code==='ENOENT'){if(!prefix)summary.rootUnavailable=true;return;}throw e;}
  for(const e of entries){const key=prefix+e.name;if(e.isSymbolicLink()){summary.symlinks++;continue;}
   if(e.isDirectory()&&!prefix)await scan(join(dir,e.name),e.name+'/');
   else if(e.isFile()&&!known.has(key)){if(e.name.endsWith('.upload'))summary.temporaryUploads++;else summary.untrackedFiles++;}
  }
 }
 await scan(root);return summary;
}
export async function backup(config,{database,mediaRoot}){
 if(!['hannamgai_dev','hannamgai_test'].includes(database))fail('SOURCE_DATABASE_NOT_ALLOWED');
 await ensureRoot(config);
 const id='backup_'+new Date().toISOString().replaceAll(':','-').replace(/\.\d{3}/,'')+'_'+randomUUID().slice(0,8),dir=join(config.root,id);
 await privateDirectory(dir);await mkdir(join(dir,'media'));
 const c=new pg.Client(databaseConfig(database));let connected=false;
 try{
  await c.connect();connected=true;await c.query('BEGIN');await c.query("SET LOCAL lock_timeout='5s'");await c.query("SET LOCAL statement_timeout='120s'");await c.query("SET LOCAL idle_in_transaction_session_timeout='180s'");
  const tables=(await c.query("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename")).rows.map(r=>r.tablename);
  if(!tables.includes('account_deletions')||!tables.includes('schema_migrations'))fail('UNSUPPORTED_SCHEMA');
  // SHARE prevents writes/new deletion jobs. Row locks additionally prevent a
  // cleanup worker from unlinking files before its next UPDATE. Existing workers
  // finish first; lock timeout/deadlock aborts this backup instead of bypassing it.
  await c.query('LOCK TABLE '+tables.map(t=>'public.'+qi(t)).join(',')+' IN SHARE MODE');
  await c.query('SELECT id FROM account_deletions ORDER BY id FOR UPDATE');
  const snapshot=(await c.query('SELECT pg_export_snapshot() AS id')).rows[0].id;
  const metadata=await inventory(c),refs=await references(c),media=[],missing=[];
  for(const ref of refs){
   try{
    const source=await safeFile(mediaRoot,ref.key),dest=join(dir,'media',ref.key);await mkdir(join(dir,'media',ref.key.split('/')[0]),{recursive:true});
    const before=await hashFile(source);await copyFile(source,dest,constants.COPYFILE_EXCL);
    const digest=await hashFile(dest);if(digest!==before||await hashFile(source)!==before)fail('MEDIA_CHANGED_DURING_BACKUP');
    media.push({key:ref.key,referenced:ref.referenced,sha256:digest,bytes:(await lstat(dest)).size});
   }catch(e){if(e.code==='ENOENT'&&!ref.referenced){missing.push(ref.key);continue;}if(e.code==='ENOENT')fail('REFERENCED_MEDIA_MISSING');throw e;}
  }
  const result=await run(tool(config,'pg_dump'),['--format=custom','--compress=6','--no-password','--snapshot='+snapshot,'--file='+join(dir,'database.dump'),database],{env:toolEnv(database),timeout:config.timeout});
  const info=await run(tool(config,'pg_restore'),['--list',join(dir,'database.dump')],{timeout:config.timeout});if(!info.stdout.includes('TABLE DATA'))fail('EMPTY_DUMP');
  const excluded=await excludedMedia(mediaRoot,new Set(refs.map(r=>r.key)));
  const manifest={version:1,id,createdAt:new Date().toISOString(),database,serverVersion:(await c.query('SHOW server_version')).rows[0].server_version,
   dumpSha256:await hashFile(join(dir,'database.dump')),dumpBytes:(await lstat(join(dir,'database.dump'))).size,...metadata,media,missingUnreferenced:missing,
   excluded,untrackedFiles:'Excluded: only committed references and registered historical files are copied; in-flight uploads and unowned orphan files are not restored.',toolWarnings:result.warnings};
  await c.query('ROLLBACK');
  await jsonFile(join(dir,'manifest.json'),manifest);
  await writeFile(join(dir,'manifest.sha256'),await hashFile(join(dir,'manifest.json')),{flag:'wx',mode:0o600});
  await jsonFile(join(dir,'result.json'),{status:'complete',createdAt:manifest.createdAt,database,files:media.length});
  return {id,path:dir,database,media:media.length,missingUnreferenced:missing.length,warnings:result.warnings};
 }catch(e){if(connected)try{await c.query('ROLLBACK');}catch{}await jsonFile(join(dir,'failure.json'),{status:'failed',code:e instanceof BackupError?e.code:'BACKUP_FAILED',time:new Date().toISOString()});throw new BackupError(e instanceof BackupError?e.code:'BACKUP_FAILED');}
 finally{await c.end();}
}
export async function verify(config,id){
 const dir=await bundlePath(config,id);
 for(const name of ['manifest.json','manifest.sha256','database.dump'])if((await lstat(join(dir,name))).isSymbolicLink())fail('SYMLINK_REJECTED');
 const raw=await readFile(join(dir,'manifest.json'));if(createHash('sha256').update(raw).digest('hex')!==(await readFile(join(dir,'manifest.sha256'),'utf8')).trim())fail('MANIFEST_CHECKSUM_MISMATCH');
 let m;try{m=JSON.parse(raw);}catch{fail('INVALID_MANIFEST');}
 if(m.version!==1||m.id!==id||!Array.isArray(m.media)||!m.tables||!Array.isArray(m.migrations)||!Array.isArray(m.constraints))fail('INVALID_MANIFEST');
 if(await hashFile(join(dir,'database.dump'))!==m.dumpSha256)fail('DUMP_CHECKSUM_MISMATCH');
 const seen=new Set();for(const f of m.media){if(!keyPattern.test(f.key)||seen.has(f.key))fail('INVALID_MANIFEST');seen.add(f.key);const path=await safeFile(join(dir,'media'),f.key);if(await hashFile(path)!==f.sha256||(await lstat(path)).size!==f.bytes)fail('MEDIA_CHECKSUM_MISMATCH');}
 await run(tool(config,'pg_restore'),['--list',join(dir,'database.dump')],{timeout:config.timeout});
 return m;
}
export function validateTarget(name){if(typeof name!=='string'||!/^hannamgai_restore_[a-z0-9_]{1,38}$/.test(name))fail('UNSAFE_RESTORE_TARGET');return name;}
export async function restore(config,{id,target}){
 validateTarget(target);const m=await verify(config,id),source=await bundlePath(config,id);
 const root=await ensureRoot(config),restoreDir=join(root,target);
 try{await privateDirectory(restoreDir);}catch(e){if(e.code==='EEXIST')fail('RESTORE_DIRECTORY_EXISTS');throw e;}
 await mkdir(join(restoreDir,'media'));
 const auth=JSON.parse(await readFile(join(config.bin,'../../..','admin.json'),'utf8'));
 const setup=new pg.Client({...auth,host:'127.0.0.1',port:databaseConfig().port,database:'postgres'});let c,created=false;
 try{
  await setup.connect();if((await setup.query('SELECT 1 FROM pg_database WHERE datname=$1',[target])).rowCount)fail('TARGET_ALREADY_EXISTS');
  await setup.query('CREATE DATABASE '+qi(target)+' OWNER '+qi(databaseConfig().user)+' TEMPLATE template0');created=true;
  await setup.query('REVOKE ALL ON DATABASE '+qi(target)+' FROM PUBLIC');
  c=new pg.Client(databaseConfig(target));await c.connect();
  if((await c.query("SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%' AND c.relkind IN ('r','p','v','m','S')")).rowCount)fail('TARGET_NOT_EMPTY');
  // Quarantined validation database: never --clean, never existing DB, never
  // source owner/ACL restoration. Application role receives no CONNECT privilege.
  await run(tool(config,'pg_restore'),['--exit-on-error','--single-transaction','--no-owner','--no-acl','--no-password','--dbname='+target,join(source,'database.dump')],{env:toolEnv(target),timeout:config.timeout});
  for(const f of m.media){const src=await safeFile(join(source,'media'),f.key),dest=join(restoreDir,'media',f.key);await mkdir(join(restoreDir,'media',f.key.split('/')[0]),{recursive:true});await copyFile(src,dest,constants.COPYFILE_EXCL);if(await hashFile(dest)!==f.sha256)fail('RESTORED_MEDIA_MISMATCH');}
  const actual=await inventory(c);for(const field of ['tables','migrations','constraints'])if(JSON.stringify(actual[field])!==JSON.stringify(m[field]))fail('RESTORE_'+field.toUpperCase()+'_MISMATCH');
  if(actual.constraints.some(x=>!x.convalidated))fail('UNVALIDATED_CONSTRAINT');
  const refs=await references(c),files=new Map(m.media.map(f=>[f.key,f]));
  for(const ref of refs)if(ref.referenced){if(!files.has(ref.key))fail('RESTORED_REFERENCE_MISSING');await safeFile(join(restoreDir,'media'),ref.key);}
  await setup.query('ALTER DATABASE '+qi(target)+' SET default_transaction_read_only=on');
  const report={status:'verified',target,backup:id,tables:Object.keys(actual.tables).length,media:m.media.length,referenced:refs.filter(r=>r.referenced).length,readOnly:true,applicationAccess:false,mediaRoot:join(restoreDir,'media')};
  await jsonFile(join(restoreDir,'result.json'),report);return report;
 }catch(e){if(created)try{await setup.query('ALTER DATABASE '+qi(target)+' SET default_transaction_read_only=on');}catch{}await jsonFile(join(restoreDir,'failure.json'),{status:'failed',target,created,code:e instanceof BackupError?e.code:'RESTORE_FAILED'});throw new BackupError(e instanceof BackupError?e.code:'RESTORE_FAILED');}
 finally{await c?.end();await setup.end();}
}
