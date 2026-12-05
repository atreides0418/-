import sharp from 'sharp';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ApiError } from './validation.js';

export function privateUploadRoot(settings) {
  const root = resolve(settings.uploadRoot);
  const publicRoot=resolve(fileURLToPath(new URL('../../../dist',import.meta.url)));
  const a=process.platform==='win32'?root.toLowerCase():root,b=process.platform==='win32'?publicRoot.toLowerCase():publicRoot;
  if(a===b||a.startsWith(b+'/')||a.startsWith(b+'\\'))throw new Error('Unsafe image store');
  return root;
}
export async function prepareImages(files, settings) {
  const root = privateUploadRoot(settings);
  const group = randomUUID(), directory = join(root,group), keys = Object.create(null);
  let created = false;
  const cleanup = async () => { if (created) await rm(directory,{recursive:true,force:true}); };
  try {
    for (const file of files) {
      if (file.size > settings.maxFileBytes) throw new ApiError(413,'IMAGE_TOO_LARGE');
      let encoded;
      try {
        const options = {limitInputPixels:settings.maxPixels,failOn:'warning',animated:true};
        const meta = await sharp(file.buffer,options).metadata();
        if (!['jpeg','png','webp'].includes(meta.format) || (meta.pages ?? 1) !== 1 ||
            !meta.width || !meta.height || meta.width*meta.height > settings.maxPixels) throw new Error('Invalid image');
        encoded = await sharp(file.buffer,options).rotate().webp({quality:85}).toBuffer();
      } catch { throw new ApiError(422,'INVALID_IMAGE','images'); }
      if (!created) { await mkdir(root,{recursive:true}); await mkdir(directory); created=true; }
      const name = randomUUID()+'.webp';
      await writeFile(join(directory,name),encoded,{flag:'wx'});
      keys[file.fieldname] = group+'/'+name;
    }
    return { keys, cleanup };
  } catch (error) { await cleanup(); throw error; }
}
