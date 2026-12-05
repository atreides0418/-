import { parseWonPrice } from '../database/price.js';

export class ApiError extends Error {
  constructor(status, code, field) { super(code); this.status = status; this.code = code; this.field = field; }
}
const invalid = field => { throw new ApiError(422, 'VALIDATION_ERROR', field); };
export function object(value, keys, field) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(k => !keys.includes(k))) invalid(field);
}
export function text(value, min, max, field, trim = true) {
  if (typeof value !== 'string' || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff]/u.test(value)) invalid(field);
  const result = trim ? value.trim() : value;
  if ([...result].length < min || [...result].length > max) invalid(field);
  return result;
}
export function nickname(value) { return text(typeof value === 'string' ? value.normalize('NFC') : value, 2, 20, 'nickname'); }
export const backgrounds=['tomato','peach','sage','plum'];
export const avatarBorders=['color','double','basic','pink','none'];
export function validateEmail(value) {
  const email=text(value,3,254,'email');
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email))invalid('email');
  return email;
}
export const validatePassword=value=>text(value,8,128,'password',false);
export function number(value, min, max, field, integer = false) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) invalid(field);
  return value;
}
function fileKey(value, field) {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(value)) invalid(field);
  return value;
}

export function validateSignup(input, limits) {
  object(input, ['accountType','email','nickname','password','consents','profile','restaurant'], 'request');
  if (!['guest','operator'].includes(input.accountType)) invalid('accountType');
  const email = validateEmail(input.email);
  // Deliberately no provider-specific dot/plus rewriting.
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email)) invalid('email');
  const name = nickname(input.nickname);
  const password = validatePassword(input.password);
  if (!Array.isArray(input.consents) || input.consents.length > 20) invalid('consents');
  const seen = new Set();
  const consents = input.consents.map(c => {
    object(c, ['type','version','agreed','agreedAt','source'], 'consents');
    const type = text(c.type, 1, 80, 'consents');
    const version = text(c.version, 1, 80, 'consents');
    if (seen.has(type) || typeof c.agreed !== 'boolean') invalid('consents');
    seen.add(type);
    // Client timestamps and source are accepted for compatibility, never trusted.
    return { type, version, agreed:c.agreed };
  });
  const result = { type:input.accountType, email, emailKey:email.toLowerCase(), nickname:name, nicknameKey:name.toLowerCase(), password, consents };
  if (input.accountType === 'guest') {
    if (input.restaurant !== undefined) invalid('restaurant');
    const p = input.profile ?? {};
    object(p, ['nickname','bio','background','avatarBorder','avatarCrop'], 'profile');
    if (p.nickname !== undefined && nickname(p.nickname) !== name) invalid('profile.nickname');
    const background = p.background ?? 'tomato', border = p.avatarBorder ?? 'color';
    if (!backgrounds.includes(background)) invalid('profile.background');
    if (!avatarBorders.includes(border)) invalid('profile.avatarBorder');
    const crop = p.avatarCrop ?? {zoom:1,x:0,y:0};
    object(crop, ['zoom','x','y'], 'profile.avatarCrop');
    const zoom = number(crop.zoom,1,2.5,'profile.avatarCrop.zoom');
    if (Math.abs(zoom * 100 - Math.round(zoom * 100)) > 1e-8) invalid('profile.avatarCrop.zoom');
    result.profile = {bio:text(p.bio ?? '',0,150,'profile.bio'),background,border,zoom,
      x:number(crop.x,-50,50,'profile.avatarCrop.x',true),y:number(crop.y,-50,50,'profile.avatarCrop.y',true)};
  } else {
    if (input.profile !== undefined) invalid('profile');
    const r = input.restaurant;
    object(r,['restaurantName','restaurantId','restaurantDescription','profileFileKey','backgroundFileKey','menus'],'restaurant');
    const handle = text(r.restaurantId,3,30,'restaurant.restaurantId').toLowerCase();
    if (!/^[a-z0-9_-]+$/.test(handle)) invalid('restaurant.restaurantId');
    if (!Array.isArray(r.menus) || r.menus.length > limits.maxMenus) invalid('restaurant.menus');
    const ids = new Set();
    const menus = r.menus.map((m,index) => {
      object(m,['clientId','menuName','menuPrice','menuDescription','imageFileKey'],'restaurant.menus');
      const clientId = fileKey(m.clientId,'restaurant.menus.clientId');
      if (!clientId || ids.has(clientId)) invalid('restaurant.menus.clientId');
      ids.add(clientId);
      let price;
      try { price = parseWonPrice(m.menuPrice); } catch { invalid('restaurant.menus.menuPrice'); }
      return {name:text(m.menuName,1,200,'restaurant.menus.menuName'),price,
        description:text(m.menuDescription ?? '',0,2000,'restaurant.menus.menuDescription'),
        image:fileKey(m.imageFileKey,'restaurant.menus.imageFileKey'),order:index};
    });
    result.restaurant = {name:text(r.restaurantName,1,200,'restaurant.restaurantName'),handle,
      description:text(r.restaurantDescription ?? '',0,5000,'restaurant.restaurantDescription'),
      profile:fileKey(r.profileFileKey,'restaurant.profileFileKey'),background:fileKey(r.backgroundFileKey,'restaurant.backgroundFileKey'),menus};
  }
  return result;
}

export function imageReferences(data, files) {
  const expected = data.type === 'guest' ? (files.length ? ['avatar'] : []) :
    [data.restaurant.profile,data.restaurant.background,...data.restaurant.menus.map(m=>m.image)].filter(Boolean);
  if (new Set(expected).size !== expected.length || files.length !== expected.length ||
      new Set(files.map(f=>f.fieldname)).size !== files.length || files.some(f=>!expected.includes(f.fieldname))) invalid('images');
  return expected;
}
