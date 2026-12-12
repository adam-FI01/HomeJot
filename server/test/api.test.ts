import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { api, removeDir, setup, startServer, type Running } from './helpers';

let s: Running;

beforeEach(async () => {
  s = await startServer();
});

afterEach(async () => {
  await s.stop();
  removeDir(s.dataDir);
});

describe('sign-in', () => {
  it('asks for setup on a new server, then only allows signing in', async () => {
    expect((await api(s.url, '/api/auth/status')).body).toMatchObject({ setupRequired: true });
    const { token, user } = await setup(s.url);
    expect((await api(s.url, '/api/auth/status')).body).toMatchObject({ setupRequired: false });
    expect((await api(s.url, '/api/me', { token })).body).toEqual({ id: user.id, username: 'darb' });

    const again = await api(s.url, '/api/auth/setup', { body: { username: 'eve', password: 'password123' } });
    expect(again.status).toBe(409);
  });

  it('rejects weak passwords and bad usernames at setup', async () => {
    expect((await api(s.url, '/api/auth/setup', { body: { username: 'darb', password: 'short' } })).status).toBe(400);
    expect((await api(s.url, '/api/auth/setup', { body: { username: 'a b', password: 'long enough' } })).status).toBe(
      400,
    );
  });

  it('signs in each device with its own token and can sign one out', async () => {
    await setup(s.url);
    const bad = await api(s.url, '/api/auth/login', { body: { username: 'darb', password: 'nope nope' } });
    expect(bad.status).toBe(401);

    const login = await api<{ token: string }>(s.url, '/api/auth/login', {
      body: { username: 'DARB', password: 'correct horse', deviceName: 'iPhone' },
    });
    expect(login.status).toBe(200);
    const devices = await api<{ id: string; name: string; current: boolean }[]>(s.url, '/api/devices', {
      token: login.body.token,
    });
    expect(devices.body.map((d) => d.name).sort()).toEqual(['Test', 'iPhone']);

    const other = devices.body.find((d) => !d.current)!;
    expect((await api(s.url, `/api/devices/${other.id}`, { method: 'DELETE', token: login.body.token })).status).toBe(
      204,
    );
    expect((await api(s.url, '/api/auth/logout', { method: 'POST', token: login.body.token })).status).toBe(204);
    expect((await api(s.url, '/api/me', { token: login.body.token })).status).toBe(401);
  });

  it('slows down repeated wrong passwords', async () => {
    await setup(s.url);
    for (let i = 0; i < 5; i++) {
      await api(s.url, '/api/auth/login', { body: { username: 'darb', password: 'wrong' } });
    }
    const res = await api(s.url, '/api/auth/login', { body: { username: 'darb', password: 'correct horse' } });
    expect(res.status).toBe(429);
  });

  it('changing the password signs out the other devices', async () => {
    const first = await setup(s.url);
    const second = await api<{ token: string }>(s.url, '/api/auth/login', {
      body: { username: 'darb', password: 'correct horse' },
    });
    const res = await api(s.url, '/api/auth/password', {
      token: first.token,
      body: { currentPassword: 'correct horse', newPassword: 'battery staple' },
    });
    expect(res.status).toBe(204);
    expect((await api(s.url, '/api/me', { token: second.body.token })).status).toBe(401);
    expect((await api(s.url, '/api/me', { token: first.token })).status).toBe(200);
  });

  it('refuses the API without a token', async () => {
    expect((await api(s.url, '/api/me')).status).toBe(401);
    expect((await api(s.url, '/api/search?q=x')).status).toBe(401);
  });
});
