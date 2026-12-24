import { connect } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { api, removeDir, setup, startServer, type Running } from './helpers';

let s: Running;

beforeEach(async () => {
  s = await startServer();
  await setup(s.url);
});

afterEach(async () => {
  await s.stop();
  removeDir(s.dataDir);
});

/** Sends raw bytes, for requests that fetch and WebSocket clients refuse to make. */
function raw(text: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = connect(Number(new URL(s.url).port), '127.0.0.1', () => socket.write(text));
    socket.once('data', (d) => {
      resolve(d.toString('latin1'));
      socket.destroy();
    });
    socket.once('error', reject);
  });
}

describe('requests from someone not signed in', () => {
  it.each(['a b', 'a[b', '%zz', ''])('a sync connection with the Host header "%s" does not stop the server', async (host) => {
    const answer = await raw(
      `GET /sync HTTP/1.1\r\nHost: ${host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
        `Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n`,
    );
    expect(answer).toContain('101 Switching Protocols');
    expect((await api(s.url, '/api/health')).status).toBe(200);
  });

  it.each(['/api/auth/login', '/api/auth/setup', '/api/auth/password'])('%s refuses a large body', async (path) => {
    const res = await api(s.url, path, { body: { username: 'a'.repeat(100_000), password: 'x' } });
    expect(res.status).toBe(413);
  });

  it('refuses a large body sent in chunks without a length', async () => {
    const chunk = new TextEncoder().encode('a'.repeat(50_000));
    let sent = 0;
    const body = new ReadableStream({
      pull(c) {
        if (sent++ < 4) c.enqueue(chunk);
        else c.close();
      },
    });
    const res = await fetch(`${s.url}/api/auth/login`, { method: 'POST', body, duplex: 'half' } as RequestInit);
    expect(res.status).toBe(413);
  });

  it('holds the limit when guesses arrive at the same moment', async () => {
    const tries = await Promise.all(
      Array.from({ length: 40 }, (_, i) =>
        api(s.url, '/api/auth/login', { body: { username: 'darb', password: `wrong-${i}` } }),
      ),
    );
    expect(tries.filter((r) => r.status === 401)).toHaveLength(5);
    expect(tries.filter((r) => r.status === 429)).toHaveLength(35);
  });

  it('a correct password still clears the count', async () => {
    const login = (password: string) => api(s.url, '/api/auth/login', { body: { username: 'darb', password } });
    for (let round = 0; round < 3; round++) {
      for (let i = 0; i < 4; i++) expect((await login('wrong')).status).toBe(401);
      expect((await login('correct horse')).status).toBe(200);
    }
  });
});
