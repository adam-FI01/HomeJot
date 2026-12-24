import { afterEach, describe, expect, it } from 'vitest';
import { CliError, randomPassword, resetPassword } from '../src/cli';
import { api, removeDir, setup, startServer, type Running } from './helpers';

let s: Running | undefined;
afterEach(async () => {
  await s?.stop();
  if (s) removeDir(s.dataDir);
  s = undefined;
});

describe('reset-password', () => {
  it('sets a new password while the server runs and signs out every device', async () => {
    s = await startServer();
    const { token } = await setup(s.url, 'darb', 'forgotten password');

    const r = await resetPassword(s.dataDir, 'DARB');
    expect(r).toMatchObject({ username: 'darb', devicesSignedOut: 1 });
    expect(r.password).toMatch(/^[a-z2-9]{5}(-[a-z2-9]{5}){3}$/);

    expect((await api(s.url, '/api/me', { token })).status).toBe(401);
    const old = await api(s.url, '/api/auth/login', { body: { username: 'darb', password: 'forgotten password' } });
    expect(old.status).toBe(401);
    const fresh = await api(s.url, '/api/auth/login', { body: { username: 'darb', password: r.password } });
    expect(fresh.status).toBe(200);
  });

  it('explains an unknown user, or a server with no account', async () => {
    s = await startServer();
    await expect(resetPassword(s.dataDir, 'darb')).rejects.toThrow(/no account yet/);
    await setup(s.url);
    await expect(resetPassword(s.dataDir, 'someone')).rejects.toBeInstanceOf(CliError);
  });

  it('makes a different password each time', () => {
    expect(randomPassword()).not.toBe(randomPassword());
  });
});
