import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { serveStatic } from '@hono/node-server/serve-static';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { newId, type AuthStatus, type SignInResponse } from '@homejot/shared';
import {
  Auth,
  LoginThrottle,
  cleanDeviceName,
  hashPassword,
  validatePassword,
  validateUsername,
  verifyPassword,
  type Session,
} from './auth';
import type { Config, TrustProxy } from './config';
import type { Store } from './store';
import type { Sync } from './sync';
import { Importer } from './import/importer';
import { ImportError } from './import/joplin';
import { TarError } from './import/tar';

/** Plenty for a username, a password and a device name. */
const MAX_AUTH_BODY = 64 * 1024;

type Env = { Variables: { session: Session } };

/** Loopback and private addresses (IPv4, IPv6 and IPv4-mapped IPv6). */
export function isPrivateAddress(address: string): boolean {
  const a = address.toLowerCase().replace(/^::ffff:/, '');
  if (a === '::1') return true;
  const v4 = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(a);
  if (v4) {
    const [x, y] = [Number(v4[1]), Number(v4[2])];
    return x === 127 || x === 10 || (x === 172 && y >= 16 && y <= 31) || (x === 192 && y === 168) || (x === 100 && y >= 64 && y <= 127);
  }
  return /^f[cd][0-9a-f]{2}:/.test(a) || /^fe[89ab][0-9a-f]:/.test(a);
}

/**
 * The address the sign-in limit counts against. X-Forwarded-For is only believed
 * when the request comes from where a reverse proxy would be (see trustProxy),
 * since anyone else can put any address in it.
 */
export function clientKey(c: Context, trust: TrustProxy): string {
  const incoming = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming;
  const socket = incoming?.socket?.remoteAddress || 'unknown';
  if (trust === 'never' || (trust === 'private' && !isPrivateAddress(socket))) return socket;
  // The proxy appends the address it saw, so the last entry is the one it vouches for.
  const forwarded = c.req.header('x-forwarded-for')?.split(',').at(-1)?.trim();
  return forwarded || socket;
}

async function body(c: Context): Promise<Record<string, unknown>> {
  try {
    const value = await c.req.json();
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function createApp(config: Config, store: Store, auth: Auth, sync: Sync | null) {
  const app = new Hono<Env>();
  const throttle = new LoginThrottle();
  // Per username, whatever the address, with more room so a stranger can't
  // easily lock the owner out.
  const userThrottle = new LoginThrottle(20);
  const importer = sync ? new Importer(sync) : null;

  app.use('/api/*', async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store');
  });

  // These endpoints answer before sign-in, so a stranger must not be able to fill
  // the server's memory with a huge body.
  app.use(
    '/api/auth/*',
    bodyLimit({ maxSize: MAX_AUTH_BODY, onError: (c) => c.json({ error: 'That request is too large.' }, 413) }),
  );

  app.onError((err, c) => {
    console.error(err);
    return c.json({ error: 'Something went wrong on the server.' }, 500);
  });

  // ---- Public ----------------------------------------------------------------

  app.get('/api/health', (c) => c.json({ ok: true, version: config.version }));

  app.get('/api/auth/status', (c) => {
    const status: AuthStatus = { setupRequired: store.countUsers() === 0, version: config.version };
    return c.json(status);
  });

  app.post('/api/auth/setup', async (c) => {
    const b = await body(c);
    const username = validateUsername(b['username']);
    const password = validatePassword(b['password']);
    if (!username) return c.json({ error: 'Choose a username of letters, numbers, dots or dashes.' }, 400);
    if (!password) return c.json({ error: 'Use a password of at least 8 characters.' }, 400);
    const hash = await hashPassword(password);
    // Checked after hashing so two simultaneous setups cannot both pass.
    if (store.countUsers() > 0) return c.json({ error: 'This server already has an account. Sign in instead.' }, 409);
    const userId = newId();
    store.createUser(userId, username, hash);
    const { token } = auth.issueToken(userId, cleanDeviceName(b['deviceName']));
    const res: SignInResponse = { token, user: { id: userId, username } };
    return c.json(res, 201);
  });

  app.post('/api/auth/login', async (c) => {
    const key = clientKey(c, config.trustProxy);
    const b = await body(c);
    const name = typeof b['username'] === 'string' ? b['username'].trim() : '';
    const userKey = name.toLowerCase();
    const wait = Math.max(throttle.retryAfter(key), name ? userThrottle.retryAfter(userKey) : 0);
    if (wait > 0) {
      c.header('Retry-After', String(wait));
      return c.json({ error: `Too many tries. Wait ${wait} seconds and try again.` }, 429);
    }
    // Counted before the slow password check, so guesses sent at the same moment
    // can't all get in ahead of the limit. A correct password clears the count.
    throttle.fail(key);
    if (name) userThrottle.fail(userKey);
    const user = name ? store.userByName(name) : undefined;
    const ok =
      user && typeof b['password'] === 'string' ? await verifyPassword(b['password'], user.password_hash) : false;
    if (!user || !ok) return c.json({ error: 'Wrong username or password.' }, 401);
    throttle.succeed(key);
    userThrottle.succeed(userKey);
    const { token } = auth.issueToken(user.id, cleanDeviceName(b['deviceName']));
    const res: SignInResponse = { token, user: { id: user.id, username: user.username } };
    return c.json(res);
  });

  // ---- Signed in -------------------------------------------------------------

  const requireSession = async (c: Context<Env>, next: () => Promise<void>) => {
    const header = c.req.header('authorization') ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    const session = auth.check(token);
    if (!session) return c.json({ error: 'Signed out. Sign in again.' }, 401);
    c.set('session', session);
    await next();
  };

  app.use('/api/me', requireSession);
  app.use('/api/devices/*', requireSession);
  app.use('/api/devices', requireSession);
  app.use('/api/search', requireSession);
  app.use('/api/auth/logout', requireSession);
  app.use('/api/auth/password', requireSession);
  app.use('/api/import/*', requireSession);

  app.get('/api/me', (c) => {
    const user = store.userById(c.get('session').userId);
    if (!user) return c.json({ error: 'Signed out. Sign in again.' }, 401);
    return c.json({ id: user.id, username: user.username });
  });

  app.post('/api/auth/logout', (c) => {
    const { userId, deviceId } = c.get('session');
    store.deleteDevice(userId, deviceId);
    sync?.closeDeviceConnections(userId, deviceId);
    return c.body(null, 204);
  });

  app.post('/api/auth/password', async (c) => {
    const { userId, deviceId } = c.get('session');
    const b = await body(c);
    const user = store.userById(userId);
    const next = validatePassword(b['newPassword']);
    if (!user || typeof b['currentPassword'] !== 'string') return c.json({ error: 'Enter your current password.' }, 400);
    if (!(await verifyPassword(b['currentPassword'], user.password_hash))) {
      return c.json({ error: 'Your current password is not right.' }, 403);
    }
    if (!next) return c.json({ error: 'Use a new password of at least 8 characters.' }, 400);
    store.setPassword(userId, await hashPassword(next));
    // A new password signs out every other device.
    store.deleteOtherDevices(userId, deviceId);
    sync?.closeUserConnections(userId, deviceId);
    return c.body(null, 204);
  });

  app.get('/api/devices', (c) => {
    const { userId, deviceId } = c.get('session');
    return c.json(store.listDevices(userId, deviceId));
  });

  app.delete('/api/devices/:id', (c) => {
    const { userId } = c.get('session');
    const id = c.req.param('id');
    if (!store.deleteDevice(userId, id)) return c.json({ error: 'No such device.' }, 404);
    sync?.closeDeviceConnections(userId, id);
    return c.body(null, 204);
  });

  app.get('/api/search', (c) => {
    const q = c.req.query('q') ?? '';
    return c.json(store.search(c.get('session').userId, q));
  });

  // ---- Import from Joplin -------------------------------------------------------
  // The body is the export as a tar (a .jex file as is, or a Markdown export folder
  // packed by the web app). It is read as it arrives; attachments are not kept.

  app.post('/api/import/joplin/preview', async (c) => {
    if (!importer || !c.req.raw.body) return c.json({ error: 'Choose a Joplin export to import.' }, 400);
    try {
      const preview = await importer.preview(c.get('session').userId, c.req.raw.body);
      return c.json(preview);
    } catch (err) {
      if (err instanceof ImportError || err instanceof TarError) return c.json({ error: err.message }, 400);
      throw err;
    }
  });

  app.post('/api/import/joplin/:id', async (c) => {
    if (!importer) return c.json({ error: 'Import is not available.' }, 400);
    const result = await importer.run(c.get('session').userId, c.req.param('id'));
    if (!result) return c.json({ error: 'This preview has expired. Choose the file again.' }, 404);
    return c.json(result);
  });

  app.all('/api/*', (c) => c.json({ error: 'Not found.' }, 404));

  // ---- The web app -----------------------------------------------------------

  if (config.webDir && existsSync(join(config.webDir, 'index.html'))) {
    const root = config.webDir;
    app.use(
      '/*',
      serveStatic({
        root,
        onFound: (path, c) => {
          // Hashed build files never change; everything else is checked on each load.
          const hashed = /-[A-Z0-9]{8}\.(js|css|woff2?)$/.test(path);
          c.header('Cache-Control', hashed ? 'public, max-age=31536000, immutable' : 'no-cache');
        },
      }),
    );
    let indexHtml: string | null = null;
    app.get('*', async (c) => {
      indexHtml ??= await readFile(join(root, 'index.html'), 'utf8');
      c.header('Cache-Control', 'no-cache');
      return c.html(indexHtml);
    });
  } else {
    app.get('/', (c) => c.text('HomeJot server is running. The web app was not found next to it.'));
  }

  return app;
}
