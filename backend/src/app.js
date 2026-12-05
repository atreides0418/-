import express from 'express';
import multer from 'multer';
import { rateLimit } from 'express-rate-limit';
import { Readable } from 'node:stream';
import { ApiError } from './signup/validation.js';
import { createSignupService } from './signup/service.js';
import { authSettings } from './auth/settings.js';
import { createMemoryMailer } from './auth/mailer.js';
import { installAuth } from './auth/routes.js';
import { installOperator } from './operator/routes.js';
import { installManagement } from './management/routes.js';
import { installWeb } from './web.js';
import { installPosts } from './posts/routes.js';
import { postSettings } from './posts/settings.js';
import { installAccountDeletion } from './account-deletion/routes.js';

export function createApp({pool,settings,auth=authSettings(),mailer=createMemoryMailer(auth.mailboxLimit),posts=postSettings()}) {
  const app=express();
  app.disable('x-powered-by');
  // Apply to early authentication/error responses as well as static/media routes.
  app.use((_req,res,next)=>{res.set('X-Content-Type-Options','nosniff');res.set('Referrer-Policy','no-referrer');next();});
  app.set('trust proxy',false);
  app.locals.auth=auth;
  const authService=installAuth(app,pool,auth,mailer);
  installAccountDeletion(app,pool,settings,auth);
  installOperator(app,pool,auth,mailer);
  installManagement(app,pool,settings,auth);
  installPosts(app,pool,settings,auth,posts);
  const signup=createSignupService(pool,settings,authService);
  const parseFiles=multer({storage:multer.memoryStorage(),limits:{fileSize:settings.maxFileBytes,
    files:settings.maxMenus+2,fields:1,fieldSize:128*1024,parts:settings.maxMenus+3}}).any();
  let active=0;
  app.post('/api/v1/auth/signups',rateLimit({windowMs:settings.rateWindowMs,limit:settings.rateLimit,
    standardHeaders:'draft-8',legacyHeaders:false,handler:(_req,res)=>res.status(429).json({error:{code:'RATE_LIMITED'}})}),
    (req,res,next)=>{
      if (active>=settings.maxConcurrent) return res.status(429).json({error:{code:'RATE_LIMITED'}});
      active++;
      let released=false;
      const release=()=>{if(!released){active--;released=true;}};
      // Keep the slot until work finishes, even if the client disconnects.
      req.signupRelease=release;
      next();
    },
    express.raw({type:()=>true,limit:settings.maxRequestBytes,inflate:false}),
    async(req,res,next)=>{
      try {
        let input,files=[];
        if (req.is('application/json')) {
          try { input=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(req.body)); }
          catch { throw new ApiError(400,'INVALID_JSON'); }
        } else if(req.is('multipart/form-data')) {
          // Parse only after the entire request has passed the bounded raw-body limit.
          const stream=Readable.from([req.body]);
          stream.headers={...req.headers,'content-length':String(req.body.length)};
          stream.method='POST';
          await new Promise((resolve,reject)=>parseFiles(stream,res,error=>error?reject(error instanceof multer.MulterError ? error : new ApiError(400,'INVALID_MULTIPART')):resolve()));
          if (Object.keys(stream.body ?? {}).length!==1 || typeof stream.body.signup!=='string') throw new ApiError(422,'VALIDATION_ERROR','signup');
          try { input=JSON.parse(stream.body.signup); } catch { throw new ApiError(400,'INVALID_JSON'); }
          files=stream.files ?? [];
        } else throw new ApiError(415,'UNSUPPORTED_MEDIA_TYPE');
        const result=await signup(input,files);
        res.status(201).json(result);
      } catch(error) { next(error); }
      finally { req.signupRelease?.(); }
    });
  installWeb(app,pool,posts,settings);
  app.use((error,req,res,_next)=>{
    req.signupRelease?.();
    req.postRelease?.();
    let status=500,code='INTERNAL_ERROR',field;
    if(error instanceof ApiError){status=error.status;code=error.code;field=error.field;}
    else if(error.type==='entity.too.large'||error instanceof multer.MulterError){status=413;code='REQUEST_LIMIT_EXCEEDED';}
    else if(error.status===415){status=415;code='UNSUPPORTED_MEDIA_TYPE';}
    else if(error.type==='request.aborted'){status=400;code='INVALID_REQUEST';}
    else if(error.status===400){status=400;code='INVALID_REQUEST';}
    if(!res.headersSent) res.status(status).json({error:{code,...(field?{fields:{[field]:'invalid'}}:{})}});
  });
  return app;
}
