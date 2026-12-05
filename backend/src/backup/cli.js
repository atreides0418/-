import { options,list,BackupError } from './common.js';
import { backup,verify,restore } from './service.js';
import { signupSettings } from '../signup/settings.js';
try{
 const config=options(),[action,...args]=process.argv.slice(2);let result;
 if(action==='create'&&args.length<=1)result=await backup(config,{database:args[0]||process.env.PGDATABASE,mediaRoot:signupSettings().uploadRoot});
 else if(action==='list'&&!args.length)result=await list(config);
 else if(action==='verify'&&args.length===1){const m=await verify(config,args[0]);result={status:'valid',id:m.id,tables:Object.keys(m.tables).length,media:m.media.length};}
 else if(action==='restore-test'&&args.length===2)result=await restore(config,{id:args[0],target:args[1]});
 else throw new BackupError('USAGE: create [database] | list | verify backup_id | restore-test backup_id hannamgai_restore_unique_name');
 console.log(JSON.stringify(result,null,2));
}catch(e){console.error(e instanceof BackupError?e.code:'BACKUP_OPERATION_FAILED');process.exitCode=1;}
