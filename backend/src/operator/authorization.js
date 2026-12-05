import { authenticatedUser } from '../auth/guard.js';
import { ApiError } from '../signup/validation.js';

export function uuid(value) {
  if(typeof value!=='string'||! /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value))throw new ApiError(422,'VALIDATION_ERROR');
  return value;
}
export async function requireOperator(db,session,lock=false) {
  const user=await authenticatedUser(db,session,lock);
  if(user.account_type!=='operator')throw new ApiError(403,'FORBIDDEN');
  return user;
}
// All management mutations lock restaurant first and retain locks until commit.
// Future menu writes must run inside this same transaction, not after this check.
export async function lockRestaurant(db,id) {
  const restaurant=(await db.query('SELECT id,name,status FROM restaurants WHERE id=$1 FOR UPDATE',[uuid(id)])).rows[0];
  if(!restaurant)throw new ApiError(403,'FORBIDDEN');
  return restaurant;
}
export async function requireRestaurantRole(db,session,restaurant,roles=['owner','manager']) {
  const user=await requireOperator(db,session,true);
  const member=(await db.query('SELECT role FROM restaurant_members WHERE restaurant_id=$1 AND user_id=$2 FOR SHARE',[restaurant.id,user.id])).rows[0];
  if(!member||!roles.includes(member.role))throw new ApiError(403,'FORBIDDEN');
  if(restaurant.status!=='active')throw new ApiError(403,'RESTAURANT_INACTIVE');
  return user;
}
