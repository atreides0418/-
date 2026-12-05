import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { ApiError } from '../signup/validation.js';
import { requireOperator } from './authorization.js';
import { createOperatorService } from './service.js';

function body(req,keys=[]) {
  const value=req.body??{};
  if(typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!keys.includes(k)))throw new ApiError(422,'VALIDATION_ERROR');
  return value;
}
export function installOperator(app,pool,auth,mailer) {
  const service=createOperatorService(pool,mailer),router=express.Router();
  router.use(rateLimit({windowMs:auth.windowMs,limit:auth.confirmLimit,standardHeaders:'draft-8',legacyHeaders:false,
    handler:(_req,res)=>res.status(429).json({error:{code:'RATE_LIMITED'}})}));
  router.use(express.json({limit:auth.bodyBytes,strict:true,inflate:false}));
  router.use(async(req,_res,next)=>{try{await requireOperator(pool,req.session);next();}catch(e){next(e);}});
  let active=0;
  const route=fn=>async(req,res,next)=>{
    if(active>=auth.maxConcurrent)return next(new ApiError(429,'RATE_LIMITED'));
    active++;try{if(Object.keys(req.query).length)throw new ApiError(422,'VALIDATION_ERROR');await fn(req,res);}catch(e){next(e);}finally{active--;}
  };
  router.get('/restaurants',route(async(req,res)=>res.json({restaurants:await service.restaurants(req.session)})));
  router.get('/restaurants/:restaurantId/members',route(async(req,res)=>res.json({members:await service.members(req.session,req.params.restaurantId)})));
  router.get('/invitations',route(async(req,res)=>res.json({invitations:await service.received(req.session)})));
  router.post('/restaurants/:restaurantId/invitations',route(async(req,res)=>res.status(201).json(await service.invite(req.session,req.params.restaurantId,body(req,['inviteeUserId']).inviteeUserId))));
  router.post('/invitations/:invitationId/accept',route(async(req,res)=>res.json(await service.resolve(req.session,req.params.invitationId,'accepted',body(req,['token']).token))));
  router.post('/invitations/:invitationId/decline',route(async(req,res)=>{body(req);res.json(await service.resolve(req.session,req.params.invitationId,'declined'));}));
  router.post('/restaurants/:restaurantId/invitations/:invitationId/revoke',route(async(req,res)=>{body(req);res.json(await service.resolve(req.session,req.params.invitationId,'revoked',undefined,req.params.restaurantId));}));
  router.delete('/restaurants/:restaurantId/members/:userId',route(async(req,res)=>{body(req);res.json(await service.remove(req.session,req.params.restaurantId,req.params.userId));}));
  app.use('/api/v1/operator',router);
}
