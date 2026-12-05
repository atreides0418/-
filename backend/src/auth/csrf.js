import { randomBytes,createHmac,timingSafeEqual } from 'node:crypto';
import { ApiError } from '../signup/validation.js';

export function csrfProtection(config) {
  const name=config.secure?'__Host-hannam-csrf':'hannam.csrf';
  const cookie={httpOnly:true,secure:config.secure,sameSite:'lax',path:'/',maxAge:config.csrfMs};
  const binding=req=>req.session?.userId?req.sessionID:'anonymous';
  const mac=(req,payload)=>createHmac('sha256',config.secret).update('csrf|'+binding(req)+'|'+payload).digest('hex');
  const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.length<=256&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
  const reject=()=>new ApiError(403,'CSRF_INVALID');
  function originAllowed(req,required) {
    if(req.get('sec-fetch-site')==='cross-site')return false;
    const origin=req.get('origin');
    return origin ? config.origins.includes(origin) : !required;
  }
  function issue(req,res,next) {
    if(!originAllowed(req,false))return next(reject());
    const payload=randomBytes(32).toString('hex')+'.'+(Date.now()+config.csrfMs);
    const token=payload+'.'+mac(req,payload);
    res.set('Cache-Control','no-store');res.cookie(name,token,cookie);res.json({csrfToken:token});
  }
  function check(req,_res,next) {
    if(['GET','HEAD','OPTIONS'].includes(req.method))return next();
    if(!originAllowed(req,true))return next(reject());
    const values=(req.headers.cookie || '').split(';').map(s=>s.trim()).filter(s=>s.startsWith(name+'='));
    if(values.length!==1)return next(reject());
    const token=values[0].slice(name.length+1),header=req.get('x-csrf-token');
    const parts=token.split('.');
    if(parts.length!==3||!/^[a-f0-9]{64}$/.test(parts[0])||!/^\d{13}$/.test(parts[1])||!/^[a-f0-9]{64}$/.test(parts[2]))return next(reject());
    const expiry=Number(parts[1]);
    if(expiry<=Date.now()||expiry>Date.now()+config.csrfMs||!same(token,header)||!same(parts[2],mac(req,parts[0]+'.'+parts[1])))return next(reject());
    next();
  }
  return {issue,check};
}
