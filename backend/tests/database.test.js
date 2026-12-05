import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';
import { promisify } from 'node:util';
import { createPool } from '../src/database/config.js';
import { migrate } from '../src/database/migrate.js';
import { parseWonPrice } from '../src/database/price.js';
import { createSessionStore, revokeUserSessions, sessionOptions } from '../src/database/session.js';

const database = 'hannamgai_test';
const pool = createPool(database);
const appPool = createPool(database, true);
before(async () => { await migrate(database); });
after(async () => { await pool.end(); await appPool.end(); });

async function transaction(run) {
  const client = await pool.connect();
  await client.query('BEGIN');
  try { await run(client); }
  finally { await client.query('ROLLBACK'); client.release(); }
}

async function user(client, type = 'operator') {
  const id = randomUUID();
  const nickname = id.slice(0, 18);
  await client.query(
    'INSERT INTO users(id,email,email_key,nickname,nickname_key,password_hash,account_type) VALUES($1,$2,$2,$3,$3,$4,$5)',
    [id, id + '@example.invalid', nickname, 'fixture-only-not-a-real-password-hash', type]);
  if (type === 'guest') await client.query('INSERT INTO customer_profiles(user_id) VALUES($1)', [id]);
  return id;
}

async function restaurant(client) {
  const id = randomUUID();
  await client.query('INSERT INTO restaurants(id,handle,handle_key,name) VALUES($1,$2,$2,$3)', [id,id,'가상 식당']);
  return id;
}

async function rejectsSql(client, sql, args, code) {
  await client.query('SAVEPOINT invalid_input');
  await assert.rejects(client.query(sql, args), error => error.code === code);
  await client.query('ROLLBACK TO SAVEPOINT invalid_input');
}

test('migration replay is a no-op and two databases have matching schema', async () => {
  await migrate('hannamgai_migration_verify');
  assert.equal((await migrate(database)).length, 0);
  const other = createPool('hannamgai_migration_verify');
  const schemaQuery = `SELECT table_name,column_name,data_type,is_nullable,column_default,is_generated,generation_expression
    FROM information_schema.columns WHERE table_schema='public' ORDER BY table_name,ordinal_position`;
  const constraintsQuery = `SELECT c.relname, con.conname, pg_get_constraintdef(con.oid) AS definition
    FROM pg_constraint con JOIN pg_class c ON c.oid=con.conrelid
    JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' ORDER BY 1,2`;
  try {
    for (const sql of [schemaQuery, constraintsQuery,
      "SELECT tablename,indexname,indexdef FROM pg_indexes WHERE schemaname='public' ORDER BY 1,2",
      "SELECT event_object_table,trigger_name,action_statement FROM information_schema.triggers WHERE trigger_schema='public' ORDER BY 1,2,event_manipulation"]) {
      assert.deepEqual((await pool.query(sql)).rows, (await other.query(sql)).rows);
    }
    const tables = await pool.query("SELECT tablename FROM pg_tables WHERE schemaname='public'");
    assert.equal(tables.rowCount, 15); // Fourteen application tables plus migration history.
  } finally { await other.end(); }
});

test('account uniqueness, immutable type, statuses and profile defaults', () => transaction(async client => {
  const guest = await user(client,'guest');
  const operator = await user(client);
  const profile = (await client.query('SELECT * FROM customer_profiles WHERE user_id=$1',[guest])).rows[0];
  assert.equal(profile.background,'tomato');
  assert.equal(profile.avatar_border,'color');
  assert.equal((await client.query('SELECT status FROM users WHERE id=$1',[guest])).rows[0].status,'active');
  await rejectsSql(client,'UPDATE users SET email_key=(SELECT email_key FROM users WHERE id=$1) WHERE id=$2',[guest,operator],'23505');
  await rejectsSql(client,'UPDATE users SET nickname_key=(SELECT nickname_key FROM users WHERE id=$1) WHERE id=$2',[guest,operator],'23505');
  await rejectsSql(client,"UPDATE users SET account_type='operator' WHERE id=$1",[guest],'23514');
  await rejectsSql(client,"UPDATE users SET status='unknown' WHERE id=$1",[guest],'23514');
  await client.query("UPDATE users SET status='active' WHERE id=$1",[guest]);
  await rejectsSql(client,'INSERT INTO customer_profiles(user_id) VALUES($1)',[operator],'23503');
  await rejectsSql(client,"UPDATE customer_profiles SET bio=repeat('가',151) WHERE user_id=$1",[guest],'23514');
  await rejectsSql(client,"UPDATE customer_profiles SET background='invalid' WHERE user_id=$1",[guest],'23514');
  await rejectsSql(client,"UPDATE customer_profiles SET avatar_border='invalid' WHERE user_id=$1",[guest],'23514');
  await rejectsSql(client,"UPDATE customer_profiles SET crop_zoom=3 WHERE user_id=$1",[guest],'23514');
  await client.query('SET CONSTRAINTS ALL IMMEDIATE');
  await rejectsSql(client,'DELETE FROM customer_profiles WHERE user_id=$1',[guest],'23514');
  await client.query('DELETE FROM users WHERE id=$1',[guest]);
  assert.equal((await client.query('SELECT 1 FROM customer_profiles WHERE user_id=$1',[guest])).rowCount,0);
}));

test('guest without profile is rejected at transaction boundary', () => transaction(async client => {
  const id = await user(client);
  await client.query('INSERT INTO users(id,email,email_key,nickname,nickname_key,password_hash,account_type) SELECT $1,$2,$2,$3,$3,password_hash,\'guest\' FROM users WHERE id=$4',
    [randomUUID(),'missing@example.invalid','프로필없음',id]);
  await rejectsSql(client,'SET CONSTRAINTS ALL IMMEDIATE',[],'23514');
}));

test('restaurant memberships, menus, ordering, price and cascades', () => transaction(async client => {
  const store = await restaurant(client);
  const owner = await user(client);
  const guest = await user(client,'guest');
  await client.query("INSERT INTO restaurant_members(restaurant_id,user_id,role) VALUES($1,$2,'owner')",[store,owner]);
  await rejectsSql(client,"INSERT INTO restaurant_members(restaurant_id,user_id,role) VALUES($1,$2,'manager')",[store,guest],'23503');
  await rejectsSql(client,"INSERT INTO restaurant_members(restaurant_id,user_id,role) VALUES($1,$2,'manager')",[randomUUID(),owner],'23503');
  await rejectsSql(client,"INSERT INTO restaurant_members(restaurant_id,user_id,role) VALUES($1,$2,'manager')",[store,randomUUID()],'23503');
  await rejectsSql(client,'DELETE FROM users WHERE id=$1',[owner],'23503');
  await rejectsSql(client,"INSERT INTO restaurants(id,handle,handle_key,name) VALUES($1,$2,$2,'중복')",[randomUUID(),store],'23505');
  await rejectsSql(client,"UPDATE restaurants SET status='invalid' WHERE id=$1",[store],'23514');
  for (const [price,order] of [[12000,2],[0,1],[null,3]]) {
    await client.query("INSERT INTO restaurant_menus(id,restaurant_id,name,price,sort_order) VALUES($1,$2,'가상 메뉴',$3,$4)",
      [randomUUID(),store,parseWonPrice(price),order]);
  }
  const prices = (await client.query('SELECT price FROM restaurant_menus WHERE restaurant_id=$1 ORDER BY sort_order',[store])).rows;
  assert.deepEqual(prices.map(row=>row.price),['0','12000',null]);
  await rejectsSql(client,"INSERT INTO restaurant_menus(id,restaurant_id,name,price) VALUES($1,$2,'오류',-1)",[randomUUID(),store],'23514');
  await rejectsSql(client,"INSERT INTO restaurant_menus(id,restaurant_id,name,price) VALUES($1,$2,'오류',$3)",[randomUUID(),store,'1.5'],'22P02');
  await client.query('DELETE FROM restaurants WHERE id=$1',[store]);
  assert.equal((await client.query('SELECT 1 FROM restaurant_members WHERE restaurant_id=$1',[store])).rowCount,0);
  assert.equal((await client.query('SELECT 1 FROM restaurant_menus WHERE restaurant_id=$1',[store])).rowCount,0);
}));

test('price parser rejects fractions before PostgreSQL conversion', () => {
  for (const value of [1.2,'1.2',-1,'-1','1e3','NaN',NaN,Infinity,{},true,Number.MAX_SAFE_INTEGER+1,'9223372036854775808']) {
    assert.throws(()=>parseWonPrice(value),RangeError);
  }
  assert.equal(parseWonPrice('9223372036854775807'),'9223372036854775807');
  assert.equal(parseWonPrice(null),null);
});

test('legal references, immutable content and restricted deletion', () => transaction(async client => {
  const id = await user(client);
  const version = randomUUID();
  await client.query("INSERT INTO legal_documents(type,version,required,content_key,content_sha256) VALUES('test_terms',$1,true,'fixture',$2)",[version,randomBytes(32)]);
  await client.query("INSERT INTO user_consents(user_id,document_type,document_version,agreed,source,operation_id) VALUES($1,'test_terms',$2,true,'operator_signup',$3)",[id,version,randomUUID()]);
  await rejectsSql(client,"INSERT INTO user_consents(user_id,document_type,document_version,agreed,source,operation_id) VALUES($1,'test_terms','missing',true,'operator_signup',$2)",[id,randomUUID()],'23503');
  await rejectsSql(client,"UPDATE legal_documents SET content_key='tampered' WHERE version=$1",[version],'23514');
  await rejectsSql(client,"DELETE FROM legal_documents WHERE version=$1",[version],'23503');
  await rejectsSql(client,'DELETE FROM users WHERE id=$1',[id],'23503');
}));

test('tokens and invitation uniqueness, resolution and expiry constraints', () => transaction(async client => {
  const owner=await user(client), target=await user(client), store=await restaurant(client);
  const digest=randomBytes(32);
  await client.query("INSERT INTO auth_tokens(token_digest,user_id,purpose,target_email_key,expires_at) VALUES($1,$2,'verify_email','test@example.invalid',now()+interval '1 hour')",[digest,target]);
  await rejectsSql(client,"INSERT INTO auth_tokens(token_digest,user_id,purpose,target_email_key,expires_at) VALUES($1,$2,'reset_password','test@example.invalid',now()+interval '1 hour')",[digest,owner],'23505');
  await rejectsSql(client,"INSERT INTO auth_tokens(token_digest,user_id,purpose,target_email_key,expires_at) VALUES($1,$2,'reset_password','test@example.invalid',now()-interval '1 hour')",[randomBytes(32),owner],'23514');
  await rejectsSql(client,"UPDATE auth_tokens SET consumed_at=now(),revoked_at=now() WHERE token_digest=$1",[digest],'23514');
  await rejectsSql(client,"INSERT INTO auth_tokens(token_digest,user_id,purpose,target_email_key,expires_at) VALUES($1,$2,'verify_email','test@example.invalid',now()+interval '1 hour')",[randomBytes(32),target],'23505');
  const invitation=randomUUID();
  await client.query("INSERT INTO restaurant_invitations(id,restaurant_id,invited_by,invitee_user_id,token_digest,expires_at) VALUES($1,$2,$3,$4,$5,now()+interval '1 hour')",[invitation,store,owner,target,randomBytes(32)]);
  await rejectsSql(client,"INSERT INTO restaurant_invitations(id,restaurant_id,invited_by,invitee_user_id,token_digest,expires_at) VALUES($1,$2,$3,$4,$5,now()+interval '1 hour')",[randomUUID(),store,owner,target,randomBytes(32)],'23505');
  const sql="UPDATE restaurant_invitations SET status='accepted',resolved_at=now() WHERE id=$1 AND status='pending' AND expires_at>now()";
  assert.equal((await client.query(sql,[invitation])).rowCount,1);
  assert.equal((await client.query(sql,[invitation])).rowCount,0);
  await rejectsSql(client,"UPDATE restaurant_invitations SET status='pending',resolved_at=NULL WHERE id=$1",[invitation],'23514');
}));

test('failed transaction leaves no partial user', async () => {
  const client=await pool.connect();
  let id;
  try {
    await client.query('BEGIN');
    id=await user(client);
    await assert.rejects(client.query('INSERT INTO customer_profiles(user_id) VALUES($1)',[id]),{code:'23503'});
    await client.query('ROLLBACK');
    assert.equal((await pool.query('SELECT 1 FROM users WHERE id=$1',[id])).rowCount,0);
  } finally { client.release(); }
});

test('application permissions block schema and consent mutation', async () => {
  const result=await appPool.query(`SELECT
    has_schema_privilege(current_user,'public','CREATE') AS ddl,
    has_table_privilege(current_user,'user_consents','UPDATE') AS consent_update,
    has_table_privilege(current_user,'user_consents','DELETE') AS consent_delete,
    has_table_privilege(current_user,'legal_documents','INSERT') AS legal_insert`);
  assert.deepEqual(result.rows[0],{ddl:false,consent_update:false,consent_delete:false,legal_insert:false});
});

test('session payload requires an existing user', () => transaction(async client => {
  await rejectsSql(client,"INSERT INTO auth_sessions(sid,sess,expire) VALUES($1,$2,now()+interval '1 minute')",
    [randomUUID(),JSON.stringify({cookie:{}})],'23514');
  await rejectsSql(client,"INSERT INTO auth_sessions(sid,sess,expire) VALUES($1,$2,now()+interval '1 minute')",
    [randomUUID(),JSON.stringify({userId:randomUUID()})],'23503');
}));

test('real connect-pg-simple set/get/touch/destroy and user-wide revocation', async () => {
  assert.throws(()=>createSessionStore(appPool,undefined));
  const store=createSessionStore(appPool,60000);
  const set=promisify(store.set.bind(store)), get=promisify(store.get.bind(store));
  const destroy=promisify(store.destroy.bind(store)), touch=promisify(store.touch.bind(store));
  const client=await pool.connect();
  let id;
  const sid=randomBytes(32).toString('hex');
  try {
    // Committed synthetic fixture is needed for the adapter's separate connection.
    await client.query('BEGIN');
    id=await user(client);
    await client.query("UPDATE users SET status='active',email_verified_at=now() WHERE id=$1",[id]);
    await client.query('COMMIT');
    const payload={userId:id,cookie:{expires:new Date(Date.now()+60000),maxAge:60000}};
    await set(sid,payload);
    assert.equal((await get(sid)).userId,id);
    await touch(sid,payload);
    assert.equal((await appPool.query('SELECT user_id FROM auth_sessions WHERE sid=$1',[sid])).rows[0].user_id,id);
    await destroy(sid);
    assert.equal(await get(sid),undefined);
    await set(sid,payload);
    await revokeUserSessions(appPool,id);
    assert.equal(await get(sid),undefined);
    await set(sid,{...payload,cookie:{expires:new Date(Date.now()-10000)}});
    assert.equal(await get(sid),undefined);
    const options=sessionOptions(appPool,{secret:randomBytes(32).toString('hex'),maxAgeMs:60000});
    assert.deepEqual(options.cookie,{httpOnly:true,secure:true,sameSite:'lax',maxAge:60000});
    options.store.close();
  } finally {
    await destroy(sid);
    if (id) await client.query('DELETE FROM users WHERE id=$1',[id]);
    client.release();
    store.close();
  }
});
