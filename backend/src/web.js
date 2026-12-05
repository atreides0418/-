import express from 'express';
import { fileURLToPath } from 'node:url';
import { developmentDocuments,developmentVersion } from '../database/seeds/development-legal.js';

export function installWeb(app,pool,posts,settings) {
  app.get('/api/v1/client-config',async(_req,res,next)=>{
    try {
      const rows=(await pool.query(`SELECT type,version,audience,required FROM legal_documents WHERE published_at<=now()
        AND effective_from<=now() AND (effective_until IS NULL OR effective_until>now()) ORDER BY type,version`)).rows;
      const consents=rows.map(r=>({...r,text:r.version===developmentVersion?developmentDocuments.find(d=>d.type===r.type)?.text:null}));
      res.set('Cache-Control','no-store').json({development:true,externalEmailDeliveryAvailable:false,consents,
        postLimits:posts?{maxMedia:posts.maxMedia,maxVideoBytes:posts.maxVideoBytes,maxRequestBytes:posts.maxRequestBytes,maxSeconds:posts.maxSeconds,maxImageBytes:settings.maxFileBytes}:undefined});
    }catch(e){next(e);}
  });
  const root=fileURLToPath(new URL('../../dist/',import.meta.url));
  app.get('/home',(_req,res)=>res.sendFile('home.html',{root,headers:{'Cache-Control':'no-store','Referrer-Policy':'no-referrer'}}));
  app.get('/verify-email',(_req,res)=>res.redirect(303,'/login'));
  app.get(['/','/signup'],(_req,res)=>res.sendFile('index.html',{root,headers:{'Cache-Control':'no-store','Referrer-Policy':'no-referrer'}}));
  app.get('/feed',(_req,res)=>res.sendFile('feed.html',{root,headers:{'Cache-Control':'no-store','Referrer-Policy':'no-referrer'}}));
  for(const route of ['/login','/account','/reset-password','/invitation'])app.get(route,(_req,res)=>res.sendFile('account.html',{root,headers:{'Cache-Control':'no-store','Referrer-Policy':'no-referrer'}}));
  app.use((req,res,next)=>{res.set('Referrer-Policy','no-referrer');res.set('X-Content-Type-Options','nosniff');next();});
  app.use(express.static(root,{dotfiles:'deny',index:'index.html',maxAge:0}));
}
