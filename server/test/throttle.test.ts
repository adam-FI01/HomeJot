import { afterEach, describe, expect, it } from 'vitest';
import { LoginThrottle } from '../src/auth';
import { isPrivateAddress } from '../src/http';
import { api, removeDir, setup, startServer, type Running } from './helpers';

const servers: Running[] = [];
afterEach(async () => {
  for (const s of servers.splice(0)) {
    await s.stop();
    removeDir(s.dataDir);
  }
});

async function server(trustProxy: 'private' | 'always' | 'never') {
  const s = await startServer(undefined, { trustProxy });
  servers.push(s);
  await setup(s.url);
  return s;
}

const login = (s: Running, password: string, headers: Record<string, string> = {}, username = 'darb') =>
  api(s.url, '/api/auth/login', { body: { username, password }, headers });

describe('sign-in limit', () => {
  it('ignores a made-up X-Forwarded-For when the proxy is not trusted', async () => {
    const s = await server('never');
    for (let i = 0; i < 5; i++) await login(s, 'wrong', { 'x-forwarded-for': `203.0.113.${i}` });
    expect((await login(s, 'correct horse', { 'x-forwarded-for': '203.0.113.99' })).status).toBe(429);
  });

  it('counts each client of a trusted proxy on its own', async () => {
    const s = await server('private');
    for (let i = 0; i < 5; i++) await login(s, 'wrong', { 'x-forwarded-for': '100.64.0.2' });
    expect((await login(s, 'correct horse', { 'x-forwarded-for': '100.64.0.2' })).status).toBe(429);
    expect((await login(s, 'correct horse', { 'x-forwarded-for': '100.64.0.3' })).status).toBe(200);
  });

  it('uses the address the proxy added, not one the client sent', async () => {
    const s = await server('private');
    for (let i = 0; i < 5; i++) await login(s, 'wrong', { 'x-forwarded-for': `198.51.100.${i}, 100.64.0.2` });
    expect((await login(s, 'correct horse', { 'x-forwarded-for': '198.51.100.50, 100.64.0.2' })).status).toBe(429);
  });

  it('slows down guessing one username from many addresses', async () => {
    const s = await server('always');
    for (let i = 0; i < 20; i++) await login(s, 'wrong', { 'x-forwarded-for': `203.0.113.${i}` }, 'DARB');
    expect((await login(s, 'correct horse', { 'x-forwarded-for': '203.0.113.200' })).status).toBe(429);
  });
});

describe('LoginThrottle', () => {
  it('a flood of made-up keys does not lift a lockout', () => {
    const t = new LoginThrottle();
    for (let i = 0; i < 5; i++) t.fail('guesser', 1000);
    expect(t.retryAfter('guesser', 1000)).toBeGreaterThan(0);
    for (let i = 0; i < 25_000; i++) t.fail(`junk-${i}`, 1000);
    expect(t.retryAfter('guesser', 1000)).toBeGreaterThan(0);
  });
});

describe('isPrivateAddress', () => {
  it.each([
    ['127.0.0.1', true],
    ['::1', true],
    ['::ffff:172.17.0.1', true],
    ['10.1.2.3', true],
    ['192.168.1.20', true],
    ['100.101.102.103', true],
    ['fd7a:115c:a1e0::1', true],
    ['8.8.8.8', false],
    ['172.32.0.1', false],
    ['2001:db8::1', false],
  ])('%s → %s', (address, expected) => {
    expect(isPrivateAddress(address)).toBe(expected);
  });
});
