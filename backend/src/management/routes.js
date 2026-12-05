import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { authenticatedUser } from '../auth/guard.js';
import { ApiError,object } from '../signup/validation.js';
import { createManagementService } from './service.js';

export function installManagement(app,pool,settings,auth) {
  const service=createManagementService(pool,settings),router=express.Router();
  // Operator paths already pass through the DB-4 router's authentication/limiter.
  router.use('/me',rateLimit({windowMs:auth.windowMs,limit:auth.confirmLimit,standardHeaders:'draft-8',legacyHeaders:false,
    handler:(_req,res)=>res.status(429).json({error:{code:'RATE_LIMITED'}})}),async(req,_res,next)=>{
      try{await authenticatedUser(pool,req.session);next();}catch(e){next(e);}
    });
  const json=express.json({limit:auth.bodyBytes,strict:true,inflate:false});
  const raw=express.raw({type:()=>true,limit:Math.min(settings.maxFileBytes,settings.maxRequestBytes),inflate:false});
  let active=0;
  const route=(parse,run)=>async(req,res,next)=>{
    if(active>=auth.maxConcurrent)return next(new ApiError(429,'RATE_LIMITED'));
    active++;
    try {
      if(Object.keys(req.query).length)throw new ApiError(422,'VALIDATION_ERROR');
      if(parse==='json') {
        if(!req.is('application/json'))throw new ApiError(415,'UNSUPPORTED_MEDIA_TYPE');
        await new Promise((resolve,reject)=>json(req,res,e=>e?reject(e):resolve()));
      }else if(parse==='image') {
        if(!req.is(['image/jpeg','image/png','image/webp']))throw new ApiError(415,'UNSUPPORTED_MEDIA_TYPE');
        await new Promise((resolve,reject)=>raw(req,res,e=>e?reject(e):resolve()));
        if(!Buffer.isBuffer(req.body)||!req.body.length)throw new ApiError(422,'INVALID_IMAGE');
      }else if(req.method==='DELETE') {
        await new Promise((resolve,reject)=>json(req,res,e=>e?reject(e):resolve()));
        object(req.body??{},[],'request');
      }
      await run(req,res);
    }catch(e){next(e);}finally{active--;}
  };
  const sendImage=(res,buffer)=>res.set({'Content-Type':'image/webp','X-Content-Type-Options':'nosniff','Cache-Control':'private, no-store'}).send(buffer);
  router.get('/me/profile',route(null,async(req,res)=>res.json(await service.profile(req.session))));
  router.patch('/me/profile',route('json',async(req,res)=>res.json(await service.profile(req.session,req.body))));
  for(const [method,operation] of [['get','get'],['put','put'],['delete','delete']]) {
    router[method]('/me/avatar',route(operation==='put'?'image':null,async(req,res)=>{
      const result=await service.avatar(req.session,operation,req.body);operation==='get'?sendImage(res,result):res.json(result);
    }));
    router[method]('/operator/restaurants/:restaurantId/images/:imageType',route(operation==='put'?'image':null,async(req,res)=>{
      const result=await service.restaurantImage(req.session,req.params.restaurantId,req.params.imageType,operation,req.body);operation==='get'?sendImage(res,result):res.json(result);
    }));
    router[method]('/operator/restaurants/:restaurantId/menus/:menuId/image',route(operation==='put'?'image':null,async(req,res)=>{
      const result=await service.menuImage(req.session,req.params.restaurantId,req.params.menuId,operation,req.body);operation==='get'?sendImage(res,result):res.json(result);
    }));
  }
  router.get('/operator/restaurants/:restaurantId',route(null,async(req,res)=>res.json(await service.restaurant(req.session,req.params.restaurantId))));
  router.patch('/operator/restaurants/:restaurantId',route('json',async(req,res)=>res.json(await service.restaurant(req.session,req.params.restaurantId,req.body))));
  router.get('/operator/restaurants/:restaurantId/menus',route(null,async(req,res)=>res.json({menus:await service.menus(req.session,req.params.restaurantId)})));
  router.post('/operator/restaurants/:restaurantId/menus',route('json',async(req,res)=>res.status(201).json(await service.addMenu(req.session,req.params.restaurantId,req.body))));
  router.patch('/operator/restaurants/:restaurantId/menus/:menuId',route('json',async(req,res)=>res.json(await service.editMenu(req.session,req.params.restaurantId,req.params.menuId,req.body))));
  router.delete('/operator/restaurants/:restaurantId/menus/:menuId',route(null,async(req,res)=>res.json(await service.deleteMenu(req.session,req.params.restaurantId,req.params.menuId))));
  app.use('/api/v1',router);
}
