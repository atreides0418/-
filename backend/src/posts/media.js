import { randomUUID } from 'node:crypto';
import { mkdir,rm,readFile,stat,realpath } from 'node:fs/promises';
import { resolve,join,relative,isAbsolute } from 'node:path';
import { execFile } from 'node:child_process';
import sharp from 'sharp';
import { prepareImages,privateUploadRoot } from '../signup/images.js';
import { ApiError } from '../signup/validation.js';

export function runTool(executable,args,timeout) {
  if(!executable)throw new ApiError(503,'VIDEO_PROCESSOR_UNAVAILABLE');
  return new Promise((resolve,reject)=>execFile(executable,args,{windowsHide:true,timeout,maxBuffer:1024*1024,encoding:'utf8'},(error,stdout)=>{
    if(error)return reject(new ApiError(error.code==='ENOENT'?503:422,error.code==='ENOENT'?'VIDEO_PROCESSOR_UNAVAILABLE':error.killed?'VIDEO_PROCESSING_TIMEOUT':'INVALID_VIDEO'));
    resolve(stdout);
  }));
}
const fraction=value=>{const [a,b]=String(value).split('/').map(Number);return b?a/b:a;};
function timeBudget(config,max){const remaining=config.deadline?config.deadline-Date.now():max;if(remaining<=0)throw new ApiError(422,'VIDEO_PROCESSING_TIMEOUT');return Math.min(max,remaining);}
export async function probeVideo(path,config) {
  const raw=await runTool(config.ffprobe,['-v','error','-max_alloc',String(config.maxAllocation),'-protocol_whitelist','file',
    '-format_whitelist','mov','-enable_drefs','0','-use_absolute_path','0','-probesize','5000000','-analyzeduration','3000000',
    '-show_entries','format=duration,format_name:stream=codec_type,codec_name,width,height,avg_frame_rate,duration,channels','-of','json',path],timeBudget(config,config.probeTimeoutMs));
  let data;try{data=JSON.parse(raw);}catch{throw new ApiError(422,'INVALID_VIDEO');}
  const video=data.streams?.filter(s=>s.codec_type==='video'),audio=data.streams?.filter(s=>s.codec_type==='audio')||[];
  if(video?.length!==1||audio.length>1||data.streams.length!==video.length+audio.length)throw new ApiError(422,'INVALID_VIDEO');
  const v=video[0],seconds=Math.max(Number(data.format?.duration),Number(v.duration||0)),fps=fraction(v.avg_frame_rate);
  if(v.codec_name!=='h264'||audio.some(a=>a.codec_name!=='aac'||a.channels>8)||!Number.isFinite(seconds)||seconds<=0||seconds>config.maxSeconds||
    !Number.isInteger(v.width)||!Number.isInteger(v.height)||v.width<2||v.height<2||v.width*v.height>config.maxInputPixels||!Number.isFinite(fps)||fps<=0||fps>config.maxInputFps)throw new ApiError(422,'INVALID_VIDEO');
  return {width:v.width,height:v.height,seconds,fps};
}
export async function preparePostMedia(files,settings,config) {
  privateUploadRoot(settings);config={...config,deadline:Date.now()+config.processingMs};
  const cleanups=[],media=[];
  const cleanup=async()=>{for(const clean of cleanups.reverse())await clean();};
  try {
    for(const file of files) {
      const data=await readFile(file.path);
      // Do not trust extension or MIME. Only MP4 ftyp input enters the video parser.
      const video=data.length>=12&&data.toString('ascii',4,8)==='ftyp';
      if(!video) {
        const result=await prepareImages([{fieldname:'image',buffer:data,size:data.length}],settings);cleanups.push(result.cleanup);
        const key=result.keys.image,path=join(settings.uploadRoot,key),meta=await sharp(await readFile(path)).metadata(),info=await stat(path);
        media.push({type:'image',key,thumbnail:null,width:meta.width,height:meta.height,bytes:info.size,duration:null});continue;
      }
      if(data.length>config.maxVideoBytes)throw new ApiError(413,'VIDEO_TOO_LARGE');
      await probeVideo(file.path,config);
      const group=randomUUID(),directory=join(settings.uploadRoot,group);await mkdir(directory);
      cleanups.push(()=>rm(directory,{recursive:true,force:true}));
      const key=group+'/'+randomUUID()+'.mp4',thumbnail=group+'/'+randomUUID()+'.webp';
      const target=join(settings.uploadRoot,key),thumb=join(settings.uploadRoot,thumbnail);
      const height=config.outputHeight,width=Math.floor(height*16/9/2)*2;
      await runTool(config.ffmpeg,['-v','error','-nostdin','-xerror','-max_alloc',String(config.maxAllocation),'-threads',String(config.threads),
        '-protocol_whitelist','file','-format_whitelist','mov','-enable_drefs','0','-use_absolute_path','0','-err_detect','explode',
        '-i',file.path,'-map','0:v:0','-map','0:a:0?','-map_metadata','-1','-map_chapters','-1','-sn','-dn',
        '-vf',`scale=${width}:${height}:force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1`,
        '-filter_threads','1','-r',String(config.outputFps),'-t',String(config.maxSeconds+0.1),
        '-c:v','libx264','-threads',String(config.threads),'-preset','veryfast','-pix_fmt','yuv420p','-b:v','3000k','-maxrate','4000k','-bufsize','8000k',
        '-c:a','aac','-ac','2','-b:a','128k','-movflags','+faststart','-fs',String(config.maxVideoBytes),target],timeBudget(config,config.videoTimeoutMs));
      const output=await probeVideo(target,config),info=await stat(target);
      if(output.width>width||output.height>height||output.fps>config.outputFps+0.01||info.size>=config.maxVideoBytes)throw new ApiError(422,'INVALID_VIDEO');
      await runTool(config.ffmpeg,['-v','error','-nostdin','-max_alloc',String(config.maxAllocation),'-threads','1','-protocol_whitelist','file','-format_whitelist','mov',
        '-i',target,'-map_metadata','-1','-frames:v','1','-vf','scale=480:-2','-filter_threads','1','-c:v','libwebp',thumb],timeBudget(config,config.probeTimeoutMs));
      media.push({type:'video',key,thumbnail,width:output.width,height:output.height,bytes:info.size,duration:Math.round(output.seconds*1000)});
    }
    return {media,cleanup};
  }catch(error){await cleanup();throw error;}
}
export async function mediaPath(root,key) {
  if(!/^[0-9a-f-]{36}\/[0-9a-f-]{36}\.(mp4|webp)$/.test(key))throw new ApiError(404,'MEDIA_NOT_FOUND');
  try{const resolvedRoot=await realpath(resolve(root)),path=await realpath(join(resolvedRoot,key)),rel=relative(resolvedRoot,path);
    if(rel.startsWith('..')||isAbsolute(rel))throw new ApiError(404,'MEDIA_NOT_FOUND');return path;
  }catch(e){if(e.code==='ENOENT'||e.code==='ENOTDIR')throw new ApiError(404,'MEDIA_NOT_FOUND');throw e;}
}
