import { randomBytes,randomUUID,timingSafeEqual } from 'node:crypto';
import { transaction,digestToken } from '../auth/service.js';
import { ApiError } from '../signup/validation.js';
import { uuid,requireOperator,lockRestaurant,requireRestaurantRole } from './authorization.js';

const conflict=()=>new ApiError(409,'INVITATION_UNAVAILABLE');
export const invitationLifetimeMs=72*60*60*1000;
export function createOperatorService(pool,mailer) {
  // The store row serializes membership changes and all invitation transitions.
  // User locks in UUID order prevent reciprocal-invitation deadlocks across stores.
  async function lockUsers(c,ids){await c.query('SELECT id FROM users WHERE id=ANY($1::uuid[]) ORDER BY id FOR SHARE',[ids]);}
  async function storeTask(session,id,roles,run,extra=[]) {
    return transaction(pool,async c=>{
      const restaurant=await lockRestaurant(c,id);
      await lockUsers(c,[session.userId,...extra].filter(Boolean));
      const user=await requireRestaurantRole(c,session,restaurant,roles);
      return run(c,restaurant,user);
    });
  }
  return {
    async restaurants(session) {
      return transaction(pool,async c=>{const user=await requireOperator(c,session,true);
        return (await c.query(`SELECT r.id,r.name,r.handle,r.status,m.role FROM restaurants r
          JOIN restaurant_members m ON m.restaurant_id=r.id WHERE m.user_id=$1 ORDER BY r.id LIMIT 200`,[user.id])).rows;});
    },
    async members(session,id) {
      return storeTask(session,id,['owner','manager'],async c=>(await c.query(`SELECT u.id,u.nickname,m.role,m.created_at FROM restaurant_members m
        JOIN users u ON u.id=m.user_id WHERE m.restaurant_id=$1 ORDER BY m.created_at,u.id LIMIT 200`,[id])).rows);
    },
    async received(session) {
      return transaction(pool,async c=>{const user=await requireOperator(c,session,true);
        return (await c.query(`SELECT i.id,r.name AS restaurant_name,
          CASE WHEN i.status='pending' AND i.expires_at<=clock_timestamp() THEN 'expired' ELSE i.status END AS status,
          i.created_at,i.expires_at FROM restaurant_invitations i JOIN restaurants r ON r.id=i.restaurant_id
          WHERE i.invitee_user_id=$1 ORDER BY i.created_at DESC,i.id LIMIT 200`,[user.id])).rows;});
    },
    async invite(session,id,target) {
      uuid(target);
      const result=await storeTask(session,id,['owner'],async(c,restaurant,user)=>{
        const invitee=(await c.query("SELECT id,email_key FROM users WHERE id=$1 AND account_type='operator' AND status='active'",[target])).rows[0];
        if(!invitee)throw new ApiError(422,'INVITEE_UNAVAILABLE');
        if((await c.query('SELECT 1 FROM restaurant_members WHERE restaurant_id=$1 AND user_id=$2',[id,target])).rowCount)throw conflict();
        await c.query("UPDATE restaurant_invitations SET status='expired',resolved_at=clock_timestamp() WHERE restaurant_id=$1 AND invitee_user_id=$2 AND status='pending' AND expires_at<=clock_timestamp()",[id,target]);
        if((await c.query("SELECT 1 FROM restaurant_invitations WHERE restaurant_id=$1 AND invitee_user_id=$2 AND status='pending'",[id,target])).rowCount)throw conflict();
        const token=randomBytes(32).toString('hex'),invitationId=randomUUID();
        const row=(await c.query(`INSERT INTO restaurant_invitations(id,restaurant_id,invited_by,invitee_user_id,token_digest,created_at,expires_at)
          VALUES($1,$2,$3,$4,$5,statement_timestamp(),statement_timestamp()+($6::bigint*interval '1 millisecond')) RETURNING id,status,created_at,expires_at`,
        [invitationId,id,user.id,target,digestToken(token),invitationLifetimeMs])).rows[0];
        return {row,message:{email:invitee.email_key,purpose:'restaurant_invitation',token,invitationId,restaurantName:restaurant.name}};
      },[target]);
      let delivery='development_capture';
      try{await mailer.send(result.message);}catch{delivery='failed';}
      return {...result.row,delivery,externalEmailDeliveryAvailable:false};
    },
    async resolve(session,invitationId,action,token,restaurantId) {
      uuid(invitationId);if(restaurantId)uuid(restaurantId);
      return transaction(pool,async c=>{
        const locator=(await c.query('SELECT restaurant_id FROM restaurant_invitations WHERE id=$1',[invitationId])).rows[0];
        if(!locator||restaurantId&&locator.restaurant_id!==restaurantId)throw new ApiError(403,'FORBIDDEN');
        const restaurant=await lockRestaurant(c,locator.restaurant_id);
        const inv=(await c.query('SELECT *,expires_at>clock_timestamp() AS unexpired FROM restaurant_invitations WHERE id=$1 FOR UPDATE',[invitationId])).rows[0];
        if(!inv)throw conflict();
        await lockUsers(c,[session.userId,inv.invited_by,inv.invitee_user_id].filter(Boolean));
        const user=await requireOperator(c,session,true);
        if(action==='revoked')await requireRestaurantRole(c,session,restaurant,['owner']);
        else if(user.id!==inv.invitee_user_id)throw new ApiError(403,'FORBIDDEN');
        const stillValid=(await c.query('SELECT $1::timestamptz>clock_timestamp() AS valid',[inv.expires_at])).rows[0].valid;
        if(inv.status!=='pending'||!stillValid)throw conflict();
        if(action==='accepted') {
          if(typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token)||!timingSafeEqual(digestToken(token),inv.token_digest))throw new ApiError(400,'TOKEN_INVALID_OR_EXPIRED');
          if(restaurant.status!=='active')throw new ApiError(403,'RESTAURANT_INACTIVE');
          const owner=(await c.query(`SELECT m.role FROM restaurant_members m JOIN users u ON u.id=m.user_id
            WHERE m.restaurant_id=$1 AND m.user_id=$2 AND m.role='owner' AND u.status='active' AND u.account_type='operator' FOR SHARE OF m`,[restaurant.id,inv.invited_by])).rows[0];
          if(!owner)throw conflict();
          if((await c.query('SELECT 1 FROM restaurant_members WHERE restaurant_id=$1 AND user_id=$2',[restaurant.id,user.id])).rowCount)throw conflict();
          await c.query("INSERT INTO restaurant_members(restaurant_id,user_id,role) VALUES($1,$2,'manager')",[restaurant.id,user.id]);
        }
        await c.query('UPDATE restaurant_invitations SET status=$1,resolved_at=clock_timestamp() WHERE id=$2',[action,invitationId]);
        return {id:invitationId,status:action};
      });
    },
    async remove(session,id,target) {
      uuid(target);
      return storeTask(session,id,['owner'],async c=>{
        const result=await c.query("DELETE FROM restaurant_members WHERE restaurant_id=$1 AND user_id=$2 AND role='manager' RETURNING user_id",[id,target]);
        if(!result.rowCount)throw new ApiError(403,'FORBIDDEN');
        return {status:'removed'};
      },[target]);
    }
  };
}
