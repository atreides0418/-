import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { createDeletionService } from './service.js';

export function installAccountDeletion(app,pool,settings,auth) {
  const service=createDeletionService(pool,settings);
  app.locals.accountDeletion=service;
  let active=0;
  app.delete('/api/v1/me/account',rateLimit({windowMs:15*60*1000,limit:settings.deletionRateLimit??10,standardHeaders:'draft-8',legacyHeaders:false,
    handler:(_req,res)=>res.status(429).json({error:{code:'RATE_LIMITED'}})}),express.json({limit:'2kb',inflate:false}),async(req,res,next)=>{
    if(active>=2)return res.status(429).json({error:{code:'RATE_LIMITED'}});
    active++;
    try {
      const result=await service.remove(req.session,req.body);
      await new Promise((resolve,reject)=>req.session.destroy(e=>e?reject(e):resolve()));
      res.clearCookie(auth.secure?'__Host-hannam-sid':'hannam.sid',{path:'/',httpOnly:true,sameSite:'lax',secure:auth.secure});
      if(result.status==='pending')return res.status(202).json({status:'pending',code:result.code});
      res.json(result);
    }catch(e){next(e);}finally{active--;}
  });
}
