import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
export function postSettings(env=process.env) {
  const n=(key,fallback)=>{const value=Number(env[key]||fallback);if(!Number.isSafeInteger(value)||value<1)throw new Error('Invalid post setting: '+key);return value;};
  let installed={};
  try{installed=JSON.parse(readFileSync(resolve('.local/tools/ffmpeg/install.json'),'utf8').replace(/^\uFEFF/,''));}catch(e){if(e.code!=='ENOENT')throw e;}
  return {maxMedia:n('POST_MAX_MEDIA',5),maxVideoBytes:n('POST_MAX_VIDEO_BYTES',50*1024*1024),
    maxRequestBytes:n('POST_MAX_REQUEST_BYTES',100*1024*1024),maxSeconds:n('POST_MAX_VIDEO_SECONDS',60),
    outputHeight:n('POST_VIDEO_HEIGHT',1080),outputFps:n('POST_VIDEO_FPS',30),maxInputPixels:n('POST_VIDEO_INPUT_PIXELS',3840*2160),processingMs:n('POST_PROCESSING_TIMEOUT_MS',120000),
    maxInputFps:n('POST_VIDEO_INPUT_FPS',120),videoTimeoutMs:n('POST_VIDEO_TIMEOUT_MS',90000),probeTimeoutMs:n('POST_PROBE_TIMEOUT_MS',10000),
    maxConcurrent:n('POST_MAX_CONCURRENT_UPLOADS',1),rateLimit:n('POST_WRITE_LIMIT',10),rateWindowMs:n('POST_RATE_WINDOW_MS',900000),
    threads:n('POST_VIDEO_THREADS',2),maxAllocation:n('POST_VIDEO_MAX_ALLOCATION',64*1024*1024),
    ffmpeg:env.FFMPEG_PATH||installed.ffmpeg,ffprobe:env.FFPROBE_PATH||installed.ffprobe};
}
