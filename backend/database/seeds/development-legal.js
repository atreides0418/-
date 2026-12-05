import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createPool } from '../../src/database/config.js';

export const developmentVersion='development-only-v1';
export const developmentDocuments=[
  {type:'service_terms',text:'DEVELOPMENT TEST ONLY. Not approved service terms. 가상 데이터 가입 테스트 전용.'},
  {type:'personal_data_collection',text:'DEVELOPMENT TEST ONLY. Not an approved legal basis or consent notice. 개인정보 처리방침 열람 기록이 아님.'},
];
export async function seedDevelopmentLegal(pool) {
  const client=await pool.connect();
  try {
    const db=(await client.query('SELECT current_database() AS name')).rows[0].name;
    if(!['hannamgai_dev','hannamgai_test'].includes(db)) throw new Error('Development database required.');
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(724193,1)');
    for(const doc of developmentDocuments) {
      const conflicting=await client.query('SELECT 1 FROM legal_documents WHERE type=$1 AND version<>$2',[doc.type,developmentVersion]);
      if(conflicting.rowCount) throw new Error('Existing legal version found; refusing to replace it.');
      await client.query(`INSERT INTO legal_documents(type,version,required,content_key,content_sha256,published_at,effective_from)
        VALUES($1,$2,true,$3,$4,now(),now()) ON CONFLICT(type,version) DO NOTHING`,
        [doc.type,developmentVersion,'development-only:'+doc.type,createHash('sha256').update(doc.text).digest()]);
    }
    await client.query('COMMIT');
  } catch(error) {await client.query('ROLLBACK');throw error;} finally {client.release();}
}
if(process.argv[1]===fileURLToPath(import.meta.url)) {
  if(process.env.NODE_ENV!=='development') throw new Error('Development mode required.');
  const pool=createPool();
  try {await seedDevelopmentLegal(pool);console.log('Development-only legal fixtures prepared; not production legal documents.');}
  finally {await pool.end();}
}
