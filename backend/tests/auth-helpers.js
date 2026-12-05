import { authSettings } from '../src/auth/settings.js';
export function testAuth(overrides={}) {
  return {...authSettings({...process.env,NODE_ENV:'test'}),origins:[],loginLimit:1000,accountLoginLimit:1000,mailLimit:1000,
    confirmLimit:1000,csrfLimit:10000,mailCooldownMs:0,mailAddressLimit:1000,maxConcurrent:8,...overrides};
}
export async function csrfFetch(url,options={}) {
  const origin=new URL(url).origin;
  const initial=await fetch(origin+'/api/v1/auth/csrf');
  const {csrfToken}=await initial.json();
  const cookie=initial.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ');
  return fetch(url,{...options,headers:{...options.headers,Origin:origin,Cookie:cookie,'X-CSRF-Token':csrfToken}});
}
export function browser(base,initialCookies={}) {
  const cookies={...initialCookies};
  function update(response) {
    for(const item of response.headers.getSetCookie()) {
      const pair=item.split(';')[0],index=pair.indexOf('=');
      const name=pair.slice(0,index),value=pair.slice(index+1);
      if(value)cookies[name]=value;else delete cookies[name];
    }
  }
  const cookie=()=>Object.entries(cookies).map(([k,v])=>k+'='+v).join('; ');
  async function raw(path,options={}) {
    const r=await fetch(base+path,{...options,headers:{Origin:base,Cookie:cookie(),...options.headers}});
    update(r);let data;try{data=await r.json();}catch{data=null;}return {status:r.status,body:data,headers:r.headers};
  }
  async function csrf(){const r=await raw('/api/v1/auth/csrf');if(r.status!==200)throw new Error('CSRF setup failed: '+r.status);return r.body.csrfToken;}
  async function post(path,body){const token=await csrf();return raw('/api/v1/auth'+path,{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':token},body:JSON.stringify(body)});}
  return {cookies,raw,csrf,post,me:()=>raw('/api/v1/auth/me')};
}
