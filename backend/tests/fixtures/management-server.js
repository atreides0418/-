import { createPool } from '../../src/database/config.js';
import { createApp } from '../../src/app.js';
import { signupSettings } from '../../src/signup/settings.js';
import { testAuth } from '../auth-helpers.js';
const pool=createPool('hannamgai_test',true);
const app=createApp({pool,settings:signupSettings({...process.env,NODE_ENV:'test'}),auth:testAuth()});
const server=app.listen(0,'127.0.0.1',()=>{
  const url='http://127.0.0.1:'+server.address().port;app.locals.auth.origins.push(url);process.send({url});
});
process.on('message',message=>{if(message==='stop')server.close(async()=>{await pool.end();process.disconnect();});});
