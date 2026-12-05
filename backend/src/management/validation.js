import { ApiError,object,text,nickname,number,backgrounds,avatarBorders } from '../signup/validation.js';
import { parseWonPrice } from '../database/price.js';

export function profilePatch(input) {
  object(input,['nickname','bio','background','avatarBorder','avatarCrop'],'profile');
  const result={};
  if('nickname' in input)result.nickname=nickname(input.nickname);
  if('bio' in input)result.bio=text(input.bio,0,150,'bio');
  if('background' in input){if(!backgrounds.includes(input.background))throw new ApiError(422,'VALIDATION_ERROR','background');result.background=input.background;}
  if('avatarBorder' in input){if(!avatarBorders.includes(input.avatarBorder))throw new ApiError(422,'VALIDATION_ERROR','avatarBorder');result.avatar_border=input.avatarBorder;}
  if('avatarCrop' in input) {
    const crop=input.avatarCrop;object(crop,['zoom','x','y'],'avatarCrop');
    if('zoom' in crop){const zoom=number(crop.zoom,1,2.5,'avatarCrop.zoom');if(Math.abs(zoom*100-Math.round(zoom*100))>1e-8)throw new ApiError(422,'VALIDATION_ERROR','avatarCrop.zoom');result.crop_zoom=zoom;}
    for(const key of ['x','y'])if(key in crop)result['crop_'+key]=number(crop[key],-50,50,'avatarCrop.'+key,true);
  }
  return result;
}
export function restaurantPatch(input) {
  object(input,['restaurantName','restaurantDescription'],'restaurant');const result={};
  if('restaurantName' in input)result.name=text(input.restaurantName,1,200,'restaurantName');
  if('restaurantDescription' in input)result.description=text(input.restaurantDescription,0,5000,'restaurantDescription');
  return result;
}
export function menuPatch(input,create=false) {
  object(input,['menuName','menuPrice','menuDescription','sortOrder'],'menu');const result={};
  if(create||'menuName' in input)result.name=text(input.menuName,1,200,'menuName');
  if(create||'menuPrice' in input){try{result.price=parseWonPrice(input.menuPrice);}catch{throw new ApiError(422,'VALIDATION_ERROR','menuPrice');}}
  if(create||'menuDescription' in input)result.description=text(input.menuDescription??(create?'':null),0,2000,'menuDescription');
  if('sortOrder' in input)result.sort_order=number(input.sortOrder,0,2147483647,'sortOrder',true);
  return result;
}
