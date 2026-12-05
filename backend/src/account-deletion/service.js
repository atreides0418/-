import { randomUUID } from 'node:crypto';
import { lstat,realpath,unlink } from 'node:fs/promises';
import { resolve,relative,isAbsolute,dirname } from 'node:path';
import { transaction } from '../auth/service.js';
import { authenticatedUser } from '../auth/guard.js';
import { verifyPassword } from '../auth/password.js';
import { ApiError } from '../signup/validation.js';

// Never recursively remove directories. Each exact key is owned, unreferenced,
// confined to the private root, and checked against symlinks before unlinking.
export async function removeOwnedFile(root,key) {
  if(!/^[0-9a-f-]{36}\/[0-9a-f-]{36}\.(webp|mp4)$/.test(key))throw new Error('UNSAFE_FILE');
  const base=resolve(root),path=resolve(base,key),rel=relative(base,path);
  if(rel.startsWith('..')||isAbsolute(rel))throw new Error('UNSAFE_FILE');
  // An unavailable volume/root is not evidence that its files were deleted.
  const rootInfo=await lstat(base);
  if(rootInfo.isSymbolicLink()||!rootInfo.isDirectory())throw new Error('UNSAFE_FILE');
  try {
    const [parentInfo,fileInfo]=await Promise.all([lstat(dirname(path)),lstat(path)]);
    if(parentInfo.isSymbolicLink()||fileInfo.isSymbolicLink()||!fileInfo.isFile())throw new Error('UNSAFE_FILE');
    const realRoot=await realpath(base),realFile=await realpath(path),actual=relative(realRoot,realFile);
    if(actual.startsWith('..')||isAbsolute(actual))throw new Error('UNSAFE_FILE');
    await unlink(path);
  }catch(e){if(e.code!=='ENOENT')throw e;}
}
const referenced=`SELECT EXISTS(
  SELECT 1 FROM customer_profiles WHERE avatar_key=$1 UNION ALL
  SELECT 1 FROM restaurants WHERE profile_image_key=$1 OR background_image_key=$1 UNION ALL
  SELECT 1 FROM restaurant_menus WHERE image_key=$1 UNION ALL
  SELECT 1 FROM post_media WHERE storage_key=$1 OR thumbnail_key=$1) AS used`;

export function createDeletionService(pool,settings,{removeFile=removeOwnedFile}={}) {
  const root=resolve(settings.uploadRoot);
  async function finish(id) {
    try {
      return await transaction(pool,async c=>{
        const job=(await c.query('SELECT * FROM account_deletions WHERE id=$1 AND upload_root=$2 FOR UPDATE',[id,root])).rows[0];
        if(!job)throw new Error('UNKNOWN_JOB');
        if(job.status==='complete')return {status:'deleted'};
        const user=(await c.query('SELECT status FROM users WHERE id=$1 FOR UPDATE',[job.user_id])).rows[0];
        if(user?.status!=='withdrawn')throw new Error('UNSAFE_STATE');
        const files=(await c.query("SELECT storage_key FROM media_ownership WHERE owner_kind='user' AND owner_id=$1 ORDER BY storage_key",[job.user_id])).rows;
        for(const file of files) {
          if((await c.query(referenced,[file.storage_key])).rows[0].used)throw new Error('FILE_REFERENCED');
          await removeFile(root,file.storage_key);
        }
        await c.query("DELETE FROM media_ownership WHERE owner_kind='user' AND owner_id=$1",[job.user_id]);
        await c.query("UPDATE account_deletions SET user_id=NULL,status='complete',completed_at=clock_timestamp(),last_error=NULL,attempts=attempts+1 WHERE id=$1",[id]);
        await c.query('DELETE FROM users WHERE id=$1 AND status=\'withdrawn\'',[job.user_id]);
        return {status:'deleted'};
      });
    }catch {
      // No paths, passwords, SQL, or exception details are persisted/exposed.
      await pool.query("UPDATE account_deletions SET attempts=attempts+1,last_error='CLEANUP_RETRY_REQUIRED' WHERE id=$1 AND status='pending' AND upload_root=$2",[id,root]);
      return {status:'pending',code:'ACCOUNT_DELETION_PENDING'};
    }
  }
  async function remove(session,input) {
    if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>k!=='password')||typeof input.password!=='string'||input.password.length>256)
      throw new ApiError(422,'VALIDATION_ERROR');
    const active=await authenticatedUser(pool,session);
    const snapshot=(await pool.query('SELECT password_hash FROM users WHERE id=$1',[active.id])).rows[0];
    if(!await verifyPassword(snapshot?.password_hash,input.password))throw new ApiError(403,'INVALID_PASSWORD');
    const id=randomUUID();
    await transaction(pool,async c=>{
      // Same restaurant -> user lock order as invitations and management.
      await c.query(`SELECT id FROM restaurants WHERE id IN (
        SELECT restaurant_id FROM restaurant_members WHERE user_id=$1 UNION
        SELECT restaurant_id FROM restaurant_invitations WHERE invited_by=$1 OR invitee_user_id=$1
      ) ORDER BY id FOR UPDATE`,[active.id]);
      const row=(await c.query('SELECT password_hash FROM users WHERE id=$1 FOR UPDATE',[active.id])).rows[0];
      await authenticatedUser(c,session);
      if(row.password_hash!==snapshot.password_hash)throw new ApiError(403,'INVALID_PASSWORD');
      if((await c.query("SELECT 1 FROM restaurant_members WHERE user_id=$1 AND role='owner'",[active.id])).rowCount)
        throw new ApiError(409,'RESTAURANT_OWNERSHIP_REQUIRED');
      if((await c.query('SELECT 1 FROM posts WHERE author_user_id=$1 AND restaurant_id IS NOT NULL',[active.id])).rowCount)
        throw new ApiError(409,'OFFICIAL_POSTS_BLOCK_DELETION');
      await c.query('INSERT INTO account_deletions(id,user_id,upload_root) VALUES($1,$2,$3)',[id,active.id,root]);
      // Keep unique identifiers reserved only while physical cleanup is pending.
      await c.query("UPDATE users SET status='withdrawn',password_hash='!deleted',email_verified_at=NULL,updated_at=clock_timestamp() WHERE id=$1",[active.id]);
      await c.query('DELETE FROM auth_sessions WHERE user_id=$1',[active.id]);
      await c.query('DELETE FROM auth_tokens WHERE user_id=$1',[active.id]);
      await c.query('SELECT purge_withdrawn_content($1)',[active.id]);
      await c.query('DELETE FROM restaurant_invitations WHERE invited_by=$1 OR invitee_user_id=$1',[active.id]);
      await c.query('DELETE FROM restaurant_members WHERE user_id=$1',[active.id]);
      await c.query("UPDATE customer_profiles SET bio='',avatar_key=NULL,background='tomato',avatar_border='color',crop_zoom=1,crop_x=0,crop_y=0 WHERE user_id=$1",[active.id]);
    });
    return finish(id);
  }
  async function retry() {
    const jobs=(await pool.query("SELECT id FROM account_deletions WHERE status='pending' AND upload_root=$1 ORDER BY attempts,created_at LIMIT 20",[root])).rows;
    for(const job of jobs)await finish(job.id);
    return jobs.length;
  }
  return {remove,finish,retry};
}
