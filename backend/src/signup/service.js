import { hashPassword } from '../auth/password.js';
import { randomUUID } from 'node:crypto';
import { ApiError, validateSignup, imageReferences } from './validation.js';
import { prepareImages } from './images.js';

async function validateConsents(client, data) {
  // The future legal publisher must take the matching exclusive advisory lock.
  await client.query('SELECT pg_advisory_xact_lock_shared(724193, 1)');
  const {rows} = await client.query(`SELECT type,version,required FROM legal_documents
    WHERE audience IN ('all',$1) AND published_at IS NOT NULL AND published_at<=now()
    AND effective_from<=now() AND (effective_until IS NULL OR effective_until>now())`,[data.type]);
  if (!rows.some(r=>r.required && r.type==='service_terms')) throw new ApiError(503,'LEGAL_DOCUMENTS_UNAVAILABLE');
  const current = new Map();
  for (const row of rows) {
    if (current.has(row.type)) throw new ApiError(503,'LEGAL_DOCUMENTS_UNAVAILABLE');
    current.set(row.type,row);
  }
  for (const consent of data.consents) {
    const doc=current.get(consent.type);
    if (!doc || doc.version !== consent.version || consent.type === 'privacy_policy') throw new ApiError(409,'CONSENT_VERSION_CHANGED');
  }
  if (rows.some(r=>r.required && !data.consents.some(c=>c.type===r.type && c.agreed))) throw new ApiError(422,'VALIDATION_ERROR','consents');
}

export function createSignupService(pool, settings, auth) {
  return async (input, files=[]) => {
    const data=validateSignup(input,settings);
    imageReferences(data,files);
    const hash=await hashPassword(data.password);
    delete data.password;
    const images=await prepareImages(files,settings);
    const userId=randomUUID();
    let client, committed=false, commitAttempted=false;
    try {
      client=await pool.connect();
      await client.query('BEGIN');
      await client.query("SET LOCAL lock_timeout='5s'");
      await client.query("SET LOCAL statement_timeout='10s'");
      await validateConsents(client,data);
      await client.query(`INSERT INTO users(id,email,email_key,nickname,nickname_key,password_hash,account_type,status)
        VALUES($1,$2,$3,$4,$5,$6,$7,'active')`,[userId,data.email,data.emailKey,data.nickname,data.nicknameKey,hash,data.type]);
      if (data.type==='guest') {
        const p=data.profile;
        await client.query(`INSERT INTO customer_profiles(user_id,bio,avatar_key,background,avatar_border,crop_zoom,crop_x,crop_y)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,[userId,p.bio,images.keys.avatar ?? null,p.background,p.border,p.zoom,p.x,p.y]);
      } else {
        const r=data.restaurant, restaurantId=randomUUID();
        await client.query(`INSERT INTO restaurants(id,handle,handle_key,name,description,profile_image_key,background_image_key)
          VALUES($1,$2,$2,$3,$4,$5,$6)`,[restaurantId,r.handle,r.name,r.description,images.keys[r.profile] ?? null,images.keys[r.background] ?? null]);
        await client.query("INSERT INTO restaurant_members(restaurant_id,user_id,role) VALUES($1,$2,'owner')",[restaurantId,userId]);
        for (const m of r.menus) await client.query(`INSERT INTO restaurant_menus(id,restaurant_id,name,description,price,image_key,sort_order)
          VALUES($1,$2,$3,$4,$5,$6,$7)`,[randomUUID(),restaurantId,m.name,m.description,m.price,images.keys[m.image] ?? null,m.order]);
      }
      const operation=randomUUID();
      for (const consent of data.consents) await client.query(`INSERT INTO user_consents(user_id,document_type,document_version,agreed,source,operation_id)
        VALUES($1,$2,$3,$4,$5,$6)`,[userId,consent.type,consent.version,consent.agreed,data.type+'_signup',operation]);
      commitAttempted=true;
      await client.query('COMMIT');
      committed=true;
      return {status:'active',nextAction:'login',emailVerificationAvailable:false,externalEmailDeliveryAvailable:false};
    } catch (error) {
      if (client) { try { await client.query('ROLLBACK'); } catch { /* Connection may already be closed. */ } }
      if (error.code==='23505') throw new ApiError(409,'ACCOUNT_UNAVAILABLE',{
        users_email_key_key:'email',users_nickname_key_key:'nickname',restaurants_handle_key_key:'restaurant.restaurantId'
      }[error.constraint]);
      throw error;
    } finally {
      client?.release();
      if (!committed) {
        // A lost COMMIT response is ambiguous: never delete a possibly committed image.
        if (commitAttempted) {
          let result;
          try { result=await pool.query('SELECT id FROM users WHERE id=$1',[userId]); }
          catch { console.error('SIGNUP_IMAGE_RECONCILIATION_REQUIRED'); }
          if (result?.rowCount===0) await images.cleanup();
        } else await images.cleanup();
      }
    }
  };
}
