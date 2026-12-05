import express from 'express';
import session from 'express-session';
import { rateLimit } from 'express-rate-limit';
import { sessionOptions } from '../database/session.js';
import { ApiError,validateEmail,validatePassword } from '../signup/validation.js';
import { csrfProtection } from './csrf.js';
import { createAuthService,publicUser } from './service.js';
import { authenticatedUser } from './guard.js';

const call=(target,method)=>new Promise((resolve,reject)=>target[method](error=>error?reject(error):resolve()));
function body(req,keys) {
  const value=req.body;
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!keys.includes(k)))throw new ApiError(422,'VALIDATION_ERROR','request');
  return value;
}

export function installAuth(app,pool,config,mailer) {
  const service=createAuthService(pool,config,mailer);
  const cookieName=config.secure?'__Host-hannam-sid':'hannam.sid';
  const clear=res=>res.clearCookie(cookieName,{path:'/',httpOnly:true,sameSite:'lax',secure:config.secure});
  const options=sessionOptions(pool,{secret:config.secret,maxAgeMs:config.idleMs,secure:config.secure});
  app.use('/api/v1',(req,res,next)=>{res.set('Cache-Control','no-store');next();},
    session({...options,name:cookieName,rolling:true}));
  app.use('/api/v1',(req,_res,next)=>{
    if(req.session?.userId) req.session.cookie.maxAge=Math.max(1,Math.min(config.idleMs,Number(req.session.absoluteExpiresAt)-Date.now()||1));
    next();
  });
  const csrf=csrfProtection(config);
  const limiter=max=>rateLimit({windowMs:config.windowMs,limit:max,standardHeaders:'draft-8',legacyHeaders:false,
    handler:(_req,res)=>res.status(429).json({error:{code:'RATE_LIMITED'}})});
  app.get('/api/v1/auth/csrf',limiter(config.csrfLimit),csrf.issue);
  app.use('/api/v1',csrf.check);
  const router=express.Router();
  router.use(express.json({limit:config.bodyBytes,strict:true,inflate:false}));
  let active=0;
  const route=fn=>async(req,res,next)=>{
    if(active>=config.maxConcurrent)return next(new ApiError(429,'RATE_LIMITED'));
    active++;
    try {await fn(req,res);} catch(error){next(error);}finally{active--;}
  };
  const mailLimit=limiter(config.mailLimit),confirmLimit=limiter(config.confirmLimit);
  // Email verification and resend endpoints were retired by the approved policy.
  router.post('/password-reset/request',mailLimit,route(async(req,res)=>{
    const email=validateEmail(body(req,['email']).email).toLowerCase();await service.requestMail(email,'reset_password');res.status(202).json({status:'accepted'});
  }));
  router.post('/password-reset/confirm',confirmLimit,route(async(req,res)=>{
    const value=body(req,['token','password']);await service.reset(value.token,validatePassword(value.password));res.json({status:'password_reset'});
  }));
  router.post('/login',limiter(config.loginLimit),route(async(req,res)=>{
    const value=body(req,['email','password']);const email=validateEmail(value.email).toLowerCase(),password=validatePassword(value.password);
    let created=false;
    try {
      const user=await service.login(email,password,async user=>{
        await call(req.session,'regenerate');created=true;
        req.session.userId=user.id;req.session.authVersion=user.auth_version;
        req.session.authenticatedAt=Date.now();req.session.absoluteExpiresAt=Date.now()+config.absoluteMs;
        req.session.cookie.maxAge=Math.min(config.idleMs,config.absoluteMs);
        await call(req.session,'save');
      });
      res.json({user});
    } catch(error) {
      if(created){try{await call(req.session,'destroy');}catch{}clear(res);}
      throw error;
    }
  }));
  router.post('/logout',route(async(req,res)=>{await call(req.session,'destroy');clear(res);res.json({status:'logged_out'});}));
  router.get('/me',route(async(req,res)=>{
    let user;
    try {user=await authenticatedUser(pool,req.session);} catch(error) {
      if(error.status===401){await call(req.session,'destroy');clear(res);}throw error;
    }
    // Only cookie expiry changes: express-session uses touch (UPDATE), not an upsert.
    // A concurrent logout/reset therefore cannot be undone by a late /me response.
    res.json(publicUser(user));
  }));
  app.use('/api/v1/auth',(req,res,next)=>{
    // Leave the existing signup raw/multipart parser intact.
    if(req.path==='/signups')return next();
    router(req,res,next);
  });
  return service;
}
