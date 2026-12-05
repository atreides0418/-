import express from 'express';
import multer from 'multer';
import { Readable } from 'node:stream';
import { randomUUID } from 'node:crypto';
import { mkdir,rm,stat } from 'node:fs/promises';
import { join } from 'node:path';
import { rateLimit } from 'express-rate-limit';
import { authenticatedUser } from '../auth/guard.js';
import { ApiError,object } from '../signup/validation.js';
import { createPostService } from './service.js';
import { privateUploadRoot } from '../signup/images.js';

export async function sendMedia(req,res,result) {
  res.set({'Content-Type':result.type,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Accept-Ranges':'bytes'});
  // sendFile implements RFC byte ranges, HEAD and backpressure without buffering video.
  await stat(result.path);
  return new Promise((resolve,reject)=>res.sendFile(result.path,{cacheControl:false,lastModified:false},error=>error?reject(error.status===416?new ApiError(416,'INVALID_RANGE'):error):resolve()));
}
export function installPosts(app,pool,settings,auth,config) {
  const service=createPostService(pool,settings,config),router=express.Router();
  router.use(async(req,_res,next)=>{try{await authenticatedUser(pool,req.session);next();}catch(e){next(e);}});
  const limiter=max=>rateLimit({windowMs:config.rateWindowMs,limit:max,standardHeaders:'draft-8',legacyHeaders:false,handler:(_req,res)=>res.status(429).json({error:{code:'RATE_LIMITED'}})});
  router.use(limiter(600));
  const writeLimit=limiter(config.rateLimit);let uploads=0;
  const route=fn=>async(req,res,next)=>{try{await fn(req,res);}catch(e){next(e);}};
  router.post('/posts',writeLimit,(req,res,next)=>{
    if(uploads>=config.maxConcurrent)return next(new ApiError(429,'UPLOAD_BUSY'));
    uploads++;let released=false;req.postRelease=()=>{if(!released){released=true;uploads--;}};next();
  },express.raw({type:()=>true,limit:config.maxRequestBytes,inflate:false}),route(async(req,res)=>{
    let directory;
    try {
      if(!req.is('multipart/form-data'))throw new ApiError(415,'UNSUPPORTED_MEDIA_TYPE');
      directory=join(privateUploadRoot(settings),randomUUID());await mkdir(directory,{recursive:true});
      const parser=multer({storage:multer.diskStorage({destination:directory,filename:(_req,_file,done)=>done(null,randomUUID()+'.upload')}),
        limits:{fileSize:config.maxVideoBytes,files:config.maxMedia,fields:1,fieldSize:32*1024,parts:config.maxMedia+1}}).array('media',config.maxMedia);
      const stream=Readable.from([req.body]);stream.headers={...req.headers,'content-length':String(req.body.length)};stream.method='POST';
      await new Promise((resolve,reject)=>parser(stream,res,e=>e?reject(e):resolve()));
      if(Object.keys(stream.body??{}).length!==1||typeof stream.body.post!=='string')throw new ApiError(422,'VALIDATION_ERROR');
      let input;try{input=JSON.parse(stream.body.post);}catch{throw new ApiError(400,'INVALID_JSON');}
      const result=await service.create(req.session,input,stream.files||[]);res.status(201).json(result);
    }finally{try{if(directory)await rm(directory,{recursive:true,force:true});}finally{req.postRelease();}}
  }));
  router.get('/posts/:postId',route(async(req,res)=>res.json(await service.detail(req.session,req.params.postId))));
  router.patch('/posts/:postId',writeLimit,express.json({limit:16384,inflate:false}),route(async(req,res)=>res.json(await service.change(req.session,req.params.postId,req.body))));
  router.delete('/posts/:postId',writeLimit,express.json({limit:16384,inflate:false}),route(async(req,res)=>res.json(await service.change(req.session,req.params.postId,req.body??{},true))));
  const list=(scope)=>route(async(req,res)=>{object(req.query,['cursor','limit'],'query');res.json(await service.list(req.session,{...req.query,scope,restaurantId:req.params.restaurantId}));});
  router.get('/feed',list());router.get('/me/posts',list('me'));router.get('/restaurants/:restaurantId/posts',list());
  router.get('/posts/:postId/avatar',route(async(req,res)=>sendMedia(req,res,await service.avatar(req.session,req.params.postId))));
  router.get('/posts/:postId/media/:mediaId',route(async(req,res)=>sendMedia(req,res,await service.media(req.session,req.params.postId,req.params.mediaId))));
  router.get('/posts/:postId/media/:mediaId/thumbnail',route(async(req,res)=>sendMedia(req,res,await service.media(req.session,req.params.postId,req.params.mediaId,true))));
  // Only these namespaces pass through post authentication; other APIs retain their handlers.
  app.use('/api/v1',(req,res,next)=>{
    if(/^\/(posts(?:\/|$)|feed$|me\/posts$|restaurants\/[^/]+\/posts$)/.test(req.path))return router(req,res,next);next();
  });
}
