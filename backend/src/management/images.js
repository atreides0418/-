import { readFile,realpath } from 'node:fs/promises';
import { resolve,relative,isAbsolute } from 'node:path';
import { prepareImages } from '../signup/images.js';
import { ApiError } from '../signup/validation.js';

// Each upload owns a new UUID directory. Never remove a previous user's image.
export async function imageTransaction(pool,settings,buffer,authorize,write) {
  // Reject unauthorized callers before spending image decoding/storage work.
  let c,images,commitAttempted=false,committed=false;
  try {
    c=await pool.connect();await c.query('BEGIN');
    await c.query("SET LOCAL lock_timeout='5s'");await c.query("SET LOCAL statement_timeout='10s'");
    await authorize(c);
    images=await prepareImages([{fieldname:'image',buffer,size:buffer.length}],settings);
    const result=await write(c,images.keys.image);
    commitAttempted=true;await c.query('COMMIT');committed=true;
    return result;
  } catch(error) {
    if(c)try{await c.query('ROLLBACK');}catch{}
    throw error;
  } finally {
    c?.release();
    // A lost COMMIT acknowledgement is not proof of rollback. Retain that file
    // for later reconciliation, including when a later request replaced its key.
    if(images&&!committed&&!commitAttempted)await images.cleanup();
  }
}
export async function readPrivateImage(settings,key) {
  if(!key)throw new ApiError(404,'IMAGE_NOT_FOUND');
  const id='[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
  if(!new RegExp('^'+id+'/'+id+'\\.webp$').test(key))throw new ApiError(404,'IMAGE_NOT_FOUND');
  try {
    const root=await realpath(settings.uploadRoot),path=await realpath(resolve(root,key)),rel=relative(root,path);
    if(rel.startsWith('..')||isAbsolute(rel))throw new ApiError(404,'IMAGE_NOT_FOUND');
    return await readFile(path);
  }catch(error){if(error instanceof ApiError)throw error;if(['ENOENT','ENOTDIR'].includes(error.code))throw new ApiError(404,'IMAGE_NOT_FOUND');throw error;}
}
