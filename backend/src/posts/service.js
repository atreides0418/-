import { randomUUID } from 'node:crypto';
import { authenticatedUser } from '../auth/guard.js';
import { transaction } from '../auth/service.js';
import { lockRestaurant,requireRestaurantRole,uuid } from '../operator/authorization.js';
import { ApiError,object,text } from '../signup/validation.js';
import { preparePostMedia,mediaPath } from './media.js';

const visible="p.status='published' AND u.status='active' AND (p.restaurant_id IS NULL OR r.status='active')";
const select=`SELECT p.id,p.caption,p.status,p.author_user_id,p.author_account_type,p.restaurant_id,
  to_char(p.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at,p.updated_at,u.nickname,
  r.name AS restaurant_name,r.handle AS restaurant_handle,
  CASE WHEN p.restaurant_id IS NULL THEN cp.avatar_key ELSE r.profile_image_key END AS avatar_key
  FROM posts p JOIN users u ON u.id=p.author_user_id LEFT JOIN restaurants r ON r.id=p.restaurant_id
  LEFT JOIN customer_profiles cp ON cp.user_id=p.author_user_id`;
export function createPostService(pool,settings,config) {
  async function authorize(c,session,restaurantId) {
    if(restaurantId){const r=await lockRestaurant(c,restaurantId);return requireRestaurantRole(c,session,r);}
    const user=await authenticatedUser(c,session,true);if(user.account_type!=='guest')throw new ApiError(403,'RESTAURANT_REQUIRED');return user;
  }
  async function format(c,rows) {
    if(!rows.length)return [];
    const media=(await c.query('SELECT id,post_id,media_type,sort_order,width,height,duration_ms FROM post_media WHERE post_id=ANY($1::uuid[]) ORDER BY post_id,sort_order',[rows.map(r=>r.id)])).rows;
    return rows.map(row=>({id:row.id,caption:row.caption,status:row.status,createdAt:row.created_at,updatedAt:row.updated_at,
      author:{id:row.author_user_id,nickname:row.nickname,accountType:row.author_account_type},
      restaurant:row.restaurant_id?{id:row.restaurant_id,name:row.restaurant_name,handle:row.restaurant_handle}:null,
      avatarUrl:row.avatar_key?'/api/v1/posts/'+row.id+'/avatar':null,
      media:media.filter(m=>m.post_id===row.id).map(m=>({id:m.id,type:m.media_type,sortOrder:m.sort_order,width:m.width,height:m.height,durationMs:m.duration_ms,
        url:'/api/v1/posts/'+row.id+'/media/'+m.id,thumbnailUrl:m.media_type==='video'?'/api/v1/posts/'+row.id+'/media/'+m.id+'/thumbnail':null}))}));
  }
  async function row(c,id) {
    const result=(await c.query(select+` WHERE p.id=$1 AND ${visible}`,[uuid(id)])).rows[0];
    if(!result)throw new ApiError(404,'POST_NOT_FOUND');return result;
  }
  return {
    async create(session,input,files) {
      object(input,['caption','restaurantId'],'post');const caption=text(input.caption??'',0,2000,'caption');
      const restaurantId=input.restaurantId==null?null:uuid(input.restaurantId);
      if(!files.length||files.length>config.maxMedia)throw new ApiError(422,'MEDIA_REQUIRED');
      await transaction(pool,c=>authorize(c,session,restaurantId));
      const prepared=await preparePostMedia(files,settings,config);let commitAttempted=false,committed=false;
      try {
        const postId=randomUUID();
        const result=await transaction(pool,async c=>{
          const user=await authorize(c,session,restaurantId);
          await c.query('INSERT INTO posts(id,author_user_id,author_account_type,restaurant_id,caption) VALUES($1,$2,$3,$4,$5)',[postId,user.id,user.account_type,restaurantId,caption]);
          for(const [index,m] of prepared.media.entries())await c.query(`INSERT INTO post_media(id,post_id,media_type,storage_key,thumbnail_key,sort_order,width,height,byte_size,duration_ms)
            VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,[randomUUID(),postId,m.type,m.key,m.thumbnail,index,m.width,m.height,m.bytes,m.duration]);
          return (await format(c,[await row(c,postId)]))[0];
        },()=>{commitAttempted=true;});
        committed=true;return result;
      }finally{if(!committed&&!commitAttempted)await prepared.cleanup();}
    },
    async detail(session,id){await authenticatedUser(pool,session);return (await format(pool,[await row(pool,id)]))[0];},
    async list(session,{cursor,limit='10',scope,restaurantId}={}) {
      const user=await authenticatedUser(pool,session);
      if(typeof limit!=='string'||!/^\d{1,2}$/.test(limit)||Number(limit)<1||Number(limit)>30)throw new ApiError(422,'VALIDATION_ERROR','limit');
      const args=[],conditions=[visible];
      if(scope==='me'){args.push(user.id);conditions.push('p.author_user_id=$'+args.length);}
      if(restaurantId){args.push(uuid(restaurantId));conditions.push('p.restaurant_id=$'+args.length);}
      if(cursor!==undefined) {
        let value;try{if(typeof cursor!=='string'||cursor.length>256)throw new Error();value=JSON.parse(Buffer.from(cursor,'base64url').toString());
          if(!/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{6}Z$/.test(value.time)||!Number.isFinite(Date.parse(value.time)))throw new Error();uuid(value.id);
        }catch{throw new ApiError(422,'INVALID_CURSOR');}
        args.push(value.time,value.id);conditions.push(`(p.created_at,p.id)<($${args.length-1}::timestamptz,$${args.length}::uuid)`);
      }
      args.push(Number(limit)+1);
      const rows=(await pool.query(select+' WHERE '+conditions.join(' AND ')+` ORDER BY p.created_at DESC,p.id DESC LIMIT $${args.length}`,args)).rows;
      const hasMore=rows.length>Number(limit);if(hasMore)rows.pop();const last=rows.at(-1);
      return {posts:await format(pool,rows),nextCursor:hasMore?Buffer.from(JSON.stringify({time:last.created_at,id:last.id})).toString('base64url'):null};
    },
    async change(session,id,input,remove=false) {
      object(input,remove?[]:['caption'],'post');const caption=remove?undefined:text(input.caption,0,2000,'caption');
      return transaction(pool,async c=>{
        const original=(await c.query('SELECT author_user_id,restaurant_id FROM posts WHERE id=$1',[uuid(id)])).rows[0];
        if(!original)throw new ApiError(404,'POST_NOT_FOUND');
        const user=await authorize(c,session,original.restaurant_id);
        if(user.id!==original.author_user_id)throw new ApiError(403,'FORBIDDEN');
        const post=(await c.query('SELECT status FROM posts WHERE id=$1 FOR UPDATE',[id])).rows[0];
        if(!post||post.status==='deleted')throw new ApiError(404,'POST_NOT_FOUND');
        if(remove){await c.query("UPDATE posts SET status='deleted',updated_at=clock_timestamp() WHERE id=$1",[id]);return {status:'deleted'};}
        await c.query('UPDATE posts SET caption=$1,updated_at=clock_timestamp() WHERE id=$2',[caption,id]);return {id,caption};
      });
    },
    async media(session,postId,mediaId,thumbnail=false) {
      await authenticatedUser(pool,session);await row(pool,postId);
      const m=(await pool.query('SELECT media_type,storage_key,thumbnail_key FROM post_media WHERE post_id=$1 AND id=$2',[postId,uuid(mediaId)])).rows[0];
      const key=thumbnail?m?.thumbnail_key:m?.storage_key;if(!key)throw new ApiError(404,'MEDIA_NOT_FOUND');
      return {path:await mediaPath(settings.uploadRoot,key),type:!thumbnail&&m.media_type==='video'?'video/mp4':'image/webp'};
    },
    async avatar(session,postId){await authenticatedUser(pool,session);const post=await row(pool,postId);if(!post.avatar_key)throw new ApiError(404,'MEDIA_NOT_FOUND');return {path:await mediaPath(settings.uploadRoot,post.avatar_key),type:'image/webp'};}
  };
}
