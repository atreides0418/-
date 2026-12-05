import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir,readFile,writeFile,lstat,realpath,chmod,readdir } from 'node:fs/promises';
import { resolve,relative,isAbsolute,join } from 'node:path';
import { fileURLToPath } from 'node:url';
export const projectRoot=fileURLToPath(new URL('../../../',import.meta.url));
export const keyPattern=/^[0-9a-f-]{36}\/[0-9a-f-]{36}\.(webp|mp4)$/;
export class BackupError extends Error {constructor(code){super(code);this.code=code;}}
export const fail=code=>{throw new BackupError(code);};
export function within(base,path){const rel=relative(resolve(base),resolve(path));return rel===''||(!rel.startsWith('..')&&!isAbsolute(rel));}
export function options(env=process.env){
 const root=resolve(env.HANNAMGAI_BACKUP_ROOT||'C:/Users/hanky/hannamgai-backups');
 if(process.platform==='win32'&&!/^[A-Za-z]:\\/.test(root))fail('LOCAL_BACKUP_DIRECTORY_REQUIRED');
 if(within(projectRoot,root)||within(root,projectRoot))fail('BACKUP_ROOT_MUST_BE_OUTSIDE_PROJECT');
 if(!['127.0.0.1','localhost','::1'].includes(env.PGHOST))fail('LOCAL_DATABASE_ONLY');
 return {root,bin:resolve(env.HANNAMGAI_PG_ROOT||'C:/Users/hanky/hannamgai-postgres','postgresql/pgsql/bin'),timeout:120000};
}
export function run(executable,args,{env=process.env,timeout=120000}={}){
 return new Promise((ok,no)=>execFile(executable,args,{env,timeout,windowsHide:true,encoding:'utf8',maxBuffer:4*1024*1024},(error,stdout,stderr)=>{
  if(error)return no(new BackupError(error.killed?'TOOL_TIMEOUT':'POSTGRES_TOOL_FAILED'));
  // Do not emit command arguments, tool stderr, or connection secrets.
  ok({stdout,warnings:Boolean(stderr.trim())});
 }));
}
export async function privateDirectory(path){
 await mkdir(path,{recursive:false,mode:0o700});
 if(process.platform==='win32'){
  const {stdout}=await run('whoami.exe',['/user','/fo','csv','/nh']);const sid=stdout.match(/S-1-5-[0-9-]+/)?.[0];if(!sid)fail('ACL_IDENTITY_UNAVAILABLE');
  await run('icacls.exe',[path,'/inheritance:r','/grant:r','*'+sid+':(OI)(CI)F','*S-1-5-18:(OI)(CI)F']);
 }else await chmod(path,0o700);
}
export async function ensureRoot(config){
 try {await privateDirectory(config.root);}catch(e){if(e.code!=='EEXIST')throw e;}
 const info=await lstat(config.root);if(info.isSymbolicLink()||!info.isDirectory())fail('UNSAFE_BACKUP_ROOT');
 const real=await realpath(config.root);if(within(projectRoot,real)||within(real,projectRoot))fail('UNSAFE_BACKUP_ROOT');
 // Every backup/restore subdirectory gets its own restrictive ACL even if the
 // parent preexisted. Never change permissions on an existing user directory.
 return real;
}
export async function hashFile(path){const hash=createHash('sha256');for await(const chunk of createReadStream(path))hash.update(chunk);return hash.digest('hex');}
export async function jsonFile(path,data){await writeFile(path,JSON.stringify(data,null,2)+'\n',{flag:'wx',mode:0o600});}
export async function safeFile(root,key){
 if(!keyPattern.test(key))fail('UNSAFE_MEDIA_KEY');
 const path=join(root,key),realRoot=await realpath(root);
 for(const candidate of [root,join(root,key.split('/')[0]),path])if((await lstat(candidate)).isSymbolicLink())fail('SYMLINK_REJECTED');
 if(!within(realRoot,await realpath(path))||!(await lstat(path)).isFile())fail('UNSAFE_MEDIA_FILE');return path;
}
export async function bundlePath(config,id){
 if(!/^backup_[0-9TZ_-]+_[0-9a-f]{8}$/.test(id))fail('INVALID_BACKUP_ID');
 const dir=join(config.root,id);if((await lstat(dir)).isSymbolicLink()||!within(await realpath(config.root),await realpath(dir)))fail('UNSAFE_BACKUP_PATH');return dir;
}
export async function list(config){
 await ensureRoot(config);const output=[];
 for(const entry of await readdir(config.root,{withFileTypes:true}))if(entry.isDirectory()&&/^backup_/.test(entry.name)){
  try{const path=await bundlePath(config,entry.name),m=JSON.parse(await readFile(join(path,'manifest.json'),'utf8'));output.push({id:entry.name,createdAt:m.createdAt,database:m.database,status:'complete',media:m.media.length});}
  catch{output.push({id:entry.name,status:'incomplete'});}
 }
 return output.sort((a,b)=>b.id.localeCompare(a.id));
}
