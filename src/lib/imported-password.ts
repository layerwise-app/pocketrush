import { timingSafeEqual } from 'node:crypto';
import { argon2d, argon2i, argon2id } from '@noble/hashes/argon2.js';
import { compare } from 'bcryptjs';
import { verifyPassword } from 'better-auth/crypto';

const BCRYPT_HASH = /^\$2[aby]\$\d{2}\$/;
const ARGON2_HASH =
  /^\$(argon2(?:id|i|d))\$v=(\d+)\$m=(\d+),t=(\d+),p=(\d+)\$([^$]+)\$([^$]+)$/;
const ARGON2 = { argon2d, argon2i, argon2id };

// Accounts imported from another platform keep its hashes (bcrypt from
// Supabase, argon2 from Anything), so their old passwords still work.
// Passwords set in this app use Better Auth's own hash.
export async function verifyImportedPassword(input: {
  hash: string;
  password: string;
}): Promise<boolean> {
  if (BCRYPT_HASH.test(input.hash)) return compare(input.password, input.hash);
  const argon2 = ARGON2_HASH.exec(input.hash);
  if (argon2) return verifyArgon2(argon2, input.password);
  return verifyPassword(input);
}

function verifyArgon2(match: RegExpExecArray, password: string): boolean {
  const [, name, version, m, t, p, salt, hash] = match;
  const expected = Buffer.from(hash!, 'base64');
  const actual = ARGON2[name as keyof typeof ARGON2](
    password,
    Buffer.from(salt!, 'base64'),
    {
      version: Number(version),
      m: Number(m),
      t: Number(t),
      p: Number(p),
      dkLen: expected.length
    }
  );
  return timingSafeEqual(actual, expected);
}
