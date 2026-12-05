import { randomUUID } from 'node:crypto';
import { authenticatedUser } from '../auth/guard.js';
import { transaction } from '../auth/service.js';
import { requireRestaurantRole,lockRestaurant,uuid } from '../operator/authorization.js';
import { ApiError } from '../signup/validation.js';
import { profilePatch,restaurantPatch,menuPatch } from './validation.js';
import { imageTransaction,readPrivateImage } from './images.js';

const restaurantBase=id=>'/api/v1/operator/restaurants/'+id;
const imageUrl=(key,path)=>key?path:null;
const profileResponse=row=>({userId:row.user_id,nickname:row.nickname,bio:row.bio,avatarUrl:imageUrl(row.avatar_key,'/api/v1/me/avatar'),
  background:row.background,avatarBorder:row.avatar_border,avatarCrop:{zoom:Number(row.crop_zoom),x:row.crop_x,y:row.crop_y}});
const menuResponse=row=>({id:row.id,restaurantId:row.restaurant_id,menuName:row.name,menuPrice:row.price,
  menuDescription:row.description,sortOrder:row.sort_order,imageUrl:imageUrl(row.image_key,restaurantBase(row.restaurant_id)+'/menus/'+row.id+'/image')});
async function update(c,table,where,params,values) {
  const entries=Object.entries(values);if(!entries.length)return;
  // table, where, and column names are fixed by internal callers/validators only.
  await c.query(`UPDATE ${table} SET ${entries.map(([key],i)=>key+'=$'+(params.length+i+1)).join(',')},updated_at=clock_timestamp() WHERE ${where}`,[...params,...entries.map(([,v])=>v)]);
}
export function createManagementService(pool,settings) {
  async function guest(c,session) {
    // Acquire an exclusive user lock before nickname writes; avoid SHARE upgrades.
    if(session?.userId)await c.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[session.userId]);
    const user=await authenticatedUser(c,session);
    if(user.account_type!=='guest')throw new ApiError(403,'FORBIDDEN');
    return user;
  }
  async function profile(c,id) {
    const row=(await c.query('SELECT p.*,u.nickname FROM customer_profiles p JOIN users u ON u.id=p.user_id WHERE p.user_id=$1',[id])).rows[0];
    if(!row)throw new ApiError(404,'PROFILE_NOT_FOUND');return row;
  }
  async function restaurant(c,session,id) {
    const r=await lockRestaurant(c,id);await requireRestaurantRole(c,session,r);return r;
  }
  async function details(c,session,id) {
    const row=(await c.query('SELECT r.*,m.role FROM restaurants r JOIN restaurant_members m ON m.restaurant_id=r.id WHERE r.id=$1 AND m.user_id=$2',[id,session.userId])).rows[0];
    return {id:row.id,restaurantId:row.handle,restaurantName:row.name,restaurantDescription:row.description,status:row.status,role:row.role,
      profileImageUrl:imageUrl(row.profile_image_key,restaurantBase(id)+'/images/profile'),backgroundImageUrl:imageUrl(row.background_image_key,restaurantBase(id)+'/images/background')};
  }
  async function menu(c,id,menuId) {
    const row=(await c.query('SELECT * FROM restaurant_menus WHERE restaurant_id=$1 AND id=$2',[id,uuid(menuId)])).rows[0];
    if(!row)throw new ApiError(404,'MENU_NOT_FOUND');return row;
  }
  function imageColumn(type){if(!['profile','background'].includes(type))throw new ApiError(422,'VALIDATION_ERROR','imageType');return type+'_image_key';}
  return {
    async profile(session,input) {
      const values=input===undefined?null:profilePatch(input);
      try{return await transaction(pool,async c=>{
        const user=await guest(c,session);
        if(values){const {nickname,...other}=values;
          if(nickname!==undefined)await update(c,'users','id=$1',[user.id],{nickname,nickname_key:nickname.toLowerCase()});
          await update(c,'customer_profiles','user_id=$1',[user.id],other);}
        return profileResponse(await profile(c,user.id));
      });}catch(e){if(e.code==='23505')throw new ApiError(409,'NICKNAME_UNAVAILABLE');throw e;}
    },
    async avatar(session,operation,buffer) {
      const authorize=c=>guest(c,session);
      const write=async(c,key)=>{await update(c,'customer_profiles','user_id=$1',[session.userId],{avatar_key:key});return profileResponse(await profile(c,session.userId));};
      if(operation==='put')return imageTransaction(pool,settings,buffer,authorize,write);
      const result=await transaction(pool,async c=>{await authorize(c);return operation==='delete'?write(c,null):(await profile(c,session.userId)).avatar_key;});
      return operation==='get'?readPrivateImage(settings,result):result;
    },
    async restaurant(session,id,input) {
      const values=input===undefined?null:restaurantPatch(input);
      return transaction(pool,async c=>{await restaurant(c,session,id);if(values)await update(c,'restaurants','id=$1',[id],values);return details(c,session,id);});
    },
    async restaurantImage(session,id,type,operation,buffer) {
      const column=imageColumn(type),authorize=c=>restaurant(c,session,id);
      const write=async(c,key)=>{await update(c,'restaurants','id=$1',[id],{[column]:key});return details(c,session,id);};
      if(operation==='put')return imageTransaction(pool,settings,buffer,authorize,write);
      const result=await transaction(pool,async c=>{await authorize(c);return operation==='delete'?write(c,null):(await c.query(`SELECT ${column} AS key FROM restaurants WHERE id=$1`,[id])).rows[0].key;});
      return operation==='get'?readPrivateImage(settings,result):result;
    },
    async menus(session,id) {
      return transaction(pool,async c=>{await restaurant(c,session,id);return (await c.query('SELECT * FROM restaurant_menus WHERE restaurant_id=$1 ORDER BY sort_order,id',[id])).rows.map(menuResponse);});
    },
    async addMenu(session,id,input) {
      const values=menuPatch(input,true);
      return transaction(pool,async c=>{
        await restaurant(c,session,id);
        const existing=(await c.query('SELECT count(*)::int AS count,max(sort_order) AS last FROM restaurant_menus WHERE restaurant_id=$1',[id])).rows[0];
        if(existing.count>=settings.maxMenus)throw new ApiError(409,'MENU_LIMIT_REACHED');
        const order=values.sort_order??Math.min(2147483647,(existing.last??-1)+1),menuId=randomUUID();
        await c.query('INSERT INTO restaurant_menus(id,restaurant_id,name,description,price,sort_order) VALUES($1,$2,$3,$4,$5,$6)',[menuId,id,values.name,values.description,values.price,order]);
        return menuResponse(await menu(c,id,menuId));
      });
    },
    async editMenu(session,id,menuId,input) {
      const values=menuPatch(input);
      return transaction(pool,async c=>{await restaurant(c,session,id);await menu(c,id,menuId);await update(c,'restaurant_menus','restaurant_id=$1 AND id=$2',[id,menuId],values);return menuResponse(await menu(c,id,menuId));});
    },
    async deleteMenu(session,id,menuId) {
      return transaction(pool,async c=>{await restaurant(c,session,id);await menu(c,id,menuId);await c.query('DELETE FROM restaurant_menus WHERE restaurant_id=$1 AND id=$2',[id,menuId]);return {status:'deleted'};});
    },
    async menuImage(session,id,menuId,operation,buffer) {
      const authorize=async c=>{await restaurant(c,session,id);await menu(c,id,menuId);};
      const write=async(c,key)=>{await update(c,'restaurant_menus','restaurant_id=$1 AND id=$2',[id,menuId],{image_key:key});return menuResponse(await menu(c,id,menuId));};
      if(operation==='put')return imageTransaction(pool,settings,buffer,authorize,write);
      const result=await transaction(pool,async c=>{await authorize(c);return operation==='delete'?write(c,null):(await menu(c,id,menuId)).image_key;});
      return operation==='get'?readPrivateImage(settings,result):result;
    }
  };
}
