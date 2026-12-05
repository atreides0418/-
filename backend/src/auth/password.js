import argon2 from 'argon2';
import { randomBytes } from 'node:crypto';
export const hashPassword=password=>argon2.hash(password,{type:argon2.argon2id,memoryCost:19456,timeCost:2,parallelism:1});
let dummy;
export async function verifyPassword(hash,password) {
  dummy ??= hashPassword(randomBytes(32).toString('hex'));
  const fallback=await dummy;
  try {return await argon2.verify(hash || fallback,password) && Boolean(hash);} catch {return false;}
}
