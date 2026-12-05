import { createPool } from './database/config.js';
import { signupSettings } from './signup/settings.js';
import { createApp } from './app.js';
import { authSettings } from './auth/settings.js';
import { createMemoryMailer } from './auth/mailer.js';

const settings=signupSettings();
const pool=createPool(undefined,true);
const identity=(await pool.query('SELECT current_user, current_database() AS database')).rows[0];
if(identity.current_user!=='hannamgai_app' || !['hannamgai_dev','hannamgai_test'].includes(identity.database)) {
  await pool.end();
  throw new Error('The development signup server requires a dedicated development database and application role.');
}
const port=Number(process.env.PORT || 3001);
const auth=authSettings(),mailer=createMemoryMailer(auth.mailboxLimit);
const app=createApp({pool,settings,auth,mailer});
const server=app.listen(port,'127.0.0.1',()=>console.log('Development website and API listening on http://127.0.0.1:'+port));
let cleaning=false;
const retryCleanup=async()=>{if(cleaning)return;cleaning=true;try{await app.locals.accountDeletion.retry();}catch{console.error('Account cleanup retry unavailable');}finally{cleaning=false;}};
const cleanupTimer=setInterval(retryCleanup,60000);cleanupTimer.unref();
void retryCleanup();
server.on('close',()=>clearInterval(cleanupTimer));
server.requestTimeout=30000;
server.headersTimeout=15000;
for(const signal of ['SIGINT','SIGTERM']) process.on(signal,()=>server.close(()=>pool.end()));
