import { createHash, randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto';
import { newId } from '@homejot/shared';
import type { Store } from './store';

const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 } as const;
const KEY_LENGTH = 32;

function scryptAsync(password: string, salt: Buffer, opts: ScryptOptions = SCRYPT): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(password, salt, KEY_LENGTH, opts, (err, key) => (err ? reject(err) : resolve(key))),
  );
}

/** scrypt hash in the form scrypt$N$r$p$salt$key (base64url). */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt);
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64url'), key.toString('base64url')].join('$');
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [kind, n, r, p, salt, key] = stored.split('$');
  if (kind !== 'scrypt' || !salt || !key) return false;
  const expected = Buffer.from(key, 'base64url');
  const actual = await scryptAsync(password, Buffer.from(salt, 'base64url'), {
    N: Number(n),
    r: Number(r),
    p: Number(p),
    maxmem: SCRYPT.maxmem,
  });
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('base64url');
}

export interface Session {
  userId: string;
  deviceId: string;
}

export function validateUsername(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const name = value.trim();
  return /^[\p{L}\p{N}._@-]{1,64}$/u.test(name) ? name : null;
}

export function validatePassword(value: unknown): string | null {
  return typeof value === 'string' && value.length >= 8 && value.length <= 256 ? value : null;
}

export function cleanDeviceName(value: unknown): string {
  const name = typeof value === 'string' ? value.trim().slice(0, 80) : '';
  return name || 'Unnamed device';
}

/**
 * Device sign-in: each device gets its own long-lived token, so one can be signed
 * out from Settings without touching the others. Only a hash of the token is stored.
 */
export class Auth {
  constructor(private readonly store: Store) {}

  issueToken(userId: string, deviceName: string): { token: string; deviceId: string } {
    const token = randomBytes(32).toString('base64url');
    const deviceId = newId();
    this.store.createDevice(deviceId, userId, deviceName, hashToken(token));
    return { token, deviceId };
  }

  /** Resolves a bearer token to its session, or null. */
  check(token: string | undefined | null): Session | null {
    if (!token) return null;
    const device = this.store.deviceByTokenHash(hashToken(token));
    if (!device) return null;
    if (Date.now() - device.last_seen_at > 60_000) this.store.touchDevice(device.id);
    return { userId: device.user_id, deviceId: device.id };
  }
}

const MAX_TRACKED = 10_000;

/**
 * Slows down password guessing: after `allowed` failures for one key (an address
 * or a username), each further try waits longer, up to 15 minutes. A success
 * clears the count.
 */
export class LoginThrottle {
  private readonly failures = new Map<string, { count: number; until: number }>();

  constructor(private readonly allowed = 5) {}

  retryAfter(key: string, now = Date.now()): number {
    const entry = this.failures.get(key);
    return entry && entry.until > now ? Math.ceil((entry.until - now) / 1000) : 0;
  }

  fail(key: string, now = Date.now()): void {
    const entry = this.failures.get(key) ?? { count: 0, until: 0 };
    entry.count++;
    if (entry.count >= this.allowed) {
      entry.until = now + Math.min(15 * 60_000, 2 ** Math.min(entry.count - this.allowed, 10) * 30_000);
    }
    // Re-inserting keeps the map in order of last failure, so the oldest goes first.
    this.failures.delete(key);
    this.failures.set(key, entry);
    // Over the cap, drop the oldest entries that aren't waiting out a lockout,
    // never the whole map, so a flood of made-up keys can't unlock anyone.
    if (this.failures.size > MAX_TRACKED) {
      for (const [old, e] of this.failures) {
        if (this.failures.size <= MAX_TRACKED) break;
        if (e.until <= now) this.failures.delete(old);
      }
      for (const old of this.failures.keys()) {
        if (this.failures.size <= MAX_TRACKED) break;
        this.failures.delete(old);
      }
    }
  }

  succeed(key: string): void {
    this.failures.delete(key);
  }
}
