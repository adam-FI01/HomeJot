import { afterEach, describe, expect, it } from 'vitest';
import { copyFileSync, existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IndexDoc, DEFAULT_FOLDER_ID, indexDocName, noteDocName } from '@homejot/shared';
import { backupNow, purgeExpiredNotes } from '../src/jobs';
import {
  TestClient,
  api,
  paragraphs,
  removeDir,
  setup,
  startServer,
  synced,
  waitFor,
  writeParagraph,
  type Running,
} from './helpers';

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  while (cleanup.length) await cleanup.pop()!();
});

async function server(dataDir?: string) {
  const s = await startServer(dataDir);
  cleanup.push(() => s.stop());
  return s;
}

function client(s: Running, token: string) {
  const c = new TestClient(s.url, token);
  cleanup.push(() => c.destroy());
  return c;
}

describe('sync', () => {
  it('sends a change from one device to another', async () => {
    const s = await server();
    cleanup.push(() => removeDir(s.dataDir));
    const { token, user } = await setup(s.url);
    const name = noteDocName(user.id, 'n1');

    const a = client(s, token).open(name);
    const b = client(s, token).open(name);
    await Promise.all([synced(a), synced(b)]);

    writeParagraph(a.document, 'Hello from the Mac');
    await waitFor(() => paragraphs(b.document).includes('Hello from the Mac'));
  });

  it('keeps a renamed default folder when a new device signs in', async () => {
    const s = await server();
    cleanup.push(() => removeDir(s.dataDir));
    const { token, user } = await setup(s.url);
    const name = indexDocName(user.id);

    const a = client(s, token).open(name);
    await synced(a);
    const ia = new IndexDoc(a.document);
    await waitFor(() => ia.getFolder(DEFAULT_FOLDER_ID) !== null);
    ia.renameFolder(DEFAULT_FOLDER_ID, 'Inbox');

    for (let i = 0; i < 10; i++) {
      const b = client(s, token).open(name);
      await synced(b);
      const ib = new IndexDoc(b.document);
      await waitFor(() => ib.getFolder(DEFAULT_FOLDER_ID)?.name === 'Inbox');
    }
    expect(ia.getFolder(DEFAULT_FOLDER_ID)?.name).toBe('Inbox');
  });

  it('merges edits made on two devices while both were offline, with no conflict copy', async () => {
    const s = await server();
    cleanup.push(() => removeDir(s.dataDir));
    const { token, user } = await setup(s.url);
    const name = noteDocName(user.id, 'n1');

    const ca = client(s, token);
    const cb = client(s, token);
    const a = ca.open(name);
    const b = cb.open(name);
    await Promise.all([synced(a), synced(b)]);
    writeParagraph(a.document, 'Shared start');
    await waitFor(() => paragraphs(b.document).length === 1);

    await ca.goOffline();
    await cb.goOffline();
    writeParagraph(a.document, 'Written on the train');
    writeParagraph(b.document, 'Written on the PC', 0);

    await ca.goOnline();
    await cb.goOnline();
    const expected = ['Written on the PC', 'Shared start', 'Written on the train'];
    await waitFor(() => JSON.stringify(paragraphs(a.document)) === JSON.stringify(expected));
    await waitFor(() => JSON.stringify(paragraphs(b.document)) === JSON.stringify(expected));
  });

  it('keeps notes across a server restart and makes them searchable', async () => {
    const s1 = await startServer();
    cleanup.push(() => removeDir(s1.dataDir));
    const { token, user } = await setup(s1.url);

    const c1 = new TestClient(s1.url, token);
    const index = c1.open(indexDocName(user.id));
    const note = c1.open(noteDocName(user.id, 'n1'));
    await Promise.all([synced(index), synced(note)]);
    const idx = new IndexDoc(index.document);
    idx.ensureDefaults();
    idx.createNote(DEFAULT_FOLDER_ID, Date.now(), 'n1');
    writeParagraph(note.document, 'Tailscale ports');
    writeParagraph(note.document, '443 OMV, 8443 Joplin, 10000 Vaultwarden');
    await Promise.all([synced(index), synced(note)]);
    c1.destroy();
    await s1.stop();

    const s2 = await server(s1.dataDir);
    const c2 = client(s2, token);
    const again = c2.open(noteDocName(user.id, 'n1'));
    await synced(again);
    expect(paragraphs(again.document)).toEqual(['Tailscale ports', '443 OMV, 8443 Joplin, 10000 Vaultwarden']);

    const hits = await api<{ noteId: string; excerpt: string }[]>(s2.url, '/api/search?q=vaultw', { token });
    expect(hits.body.map((h) => h.noteId)).toEqual(['n1']);
    expect(hits.body[0]!.excerpt).toContain('[[Vaultwarden]]');
  });

  it('cuts off a device that is signed out, so it has to sign in again', async () => {
    const s = await server();
    cleanup.push(() => removeDir(s.dataDir));
    const { token, user } = await setup(s.url);
    const other = await api<{ token: string }>(s.url, '/api/auth/login', {
      body: { username: 'darb', password: 'correct horse', deviceName: 'Phone' },
    });
    const name = noteDocName(user.id, 'n1');
    const ca = client(s, token);
    const cb = client(s, other.body.token);
    const a = ca.open(name);
    const b = cb.open(name);
    let refused = 0;
    b.on('authenticationFailed', () => refused++);
    await Promise.all([synced(a), synced(b)]);

    const devices = await api<{ id: string; current: boolean }[]>(s.url, '/api/devices', { token });
    const phone = devices.body.find((d) => !d.current)!;
    expect((await api(s.url, `/api/devices/${phone.id}`, { method: 'DELETE', token })).status).toBe(204);
    await waitFor(() => refused > 0, 10_000);

    // The device that did the signing out keeps syncing.
    expect(ca.socket.status).toBe('connected');
    writeParagraph(a.document, 'Still here');
    const c = client(s, token).open(name);
    await waitFor(() => paragraphs(c.document).includes('Still here'));
    expect(paragraphs(b.document)).not.toContain('Still here');
  });

  it('never lets one user open another user’s documents', async () => {
    const s = await server();
    cleanup.push(() => removeDir(s.dataDir));
    const { token } = await setup(s.url);
    const p = client(s, token).open('someone-else/index');
    let failed = false;
    p.on('authenticationFailed', () => (failed = true));
    await waitFor(() => failed);
    expect(p.isSynced).toBe(false);

    const bad = client(s, 'not-a-token').open('x/index');
    let badFailed = false;
    bad.on('authenticationFailed', () => (badFailed = true));
    await waitFor(() => badFailed);
  });

  it('removes notes deleted more than 30 days ago, and writes backups', async () => {
    const s = await server();
    cleanup.push(() => removeDir(s.dataDir));
    const { token, user } = await setup(s.url);
    const c = client(s, token);
    const index = c.open(indexDocName(user.id));
    const note = c.open(noteDocName(user.id, 'old'));
    await Promise.all([synced(index), synced(note)]);
    const idx = new IndexDoc(index.document);
    idx.ensureDefaults();
    idx.createNote(DEFAULT_FOLDER_ID, 1, 'old');
    idx.createNote(DEFAULT_FOLDER_ID, 1, 'recent');
    writeParagraph(note.document, 'Old note');
    idx.trashNote('old', Date.now() - 31 * 24 * 3600 * 1000);
    idx.trashNote('recent', Date.now());
    await Promise.all([synced(index), synced(note)]);
    await waitFor(() => s.store.expiredNotes(Date.now() - 30 * 24 * 3600 * 1000).length === 1);

    expect(await purgeExpiredNotes(s.store, s.sync)).toBe(1);
    await waitFor(() => !idx.getNote('old'));
    expect(idx.getNote('recent')).not.toBeNull();
    expect(s.store.getDocument(noteDocName(user.id, 'old'))).toBeNull();

    const file = backupNow(s.store, { ...baseConfig(s.dataDir) });
    expect(file && existsSync(file)).toBe(true);
  });

  it('restores from a nightly backup: sign-in, folders and notes come back', async () => {
    const s = await startServer();
    cleanup.push(() => removeDir(s.dataDir));
    const { token, user } = await setup(s.url);
    const c = new TestClient(s.url, token);
    const index = c.open(indexDocName(user.id));
    const note = c.open(noteDocName(user.id, 'kept'));
    await Promise.all([synced(index), synced(note)]);
    const idx = new IndexDoc(index.document);
    idx.ensureDefaults();
    idx.createNote(DEFAULT_FOLDER_ID, 1, 'kept');
    writeParagraph(note.document, 'Worth keeping');
    await Promise.all([synced(index), synced(note)]);
    await waitFor(() => s.store.search(user.id, 'keeping').length === 1);
    const file = backupNow(s.store, baseConfig(s.dataDir))!;
    c.destroy();
    await s.stop();

    // The restore steps from the docs: put the backup in place of homejot.db and start.
    const restored = mkdtempSync(join(tmpdir(), 'homejot-restore-'));
    cleanup.push(() => removeDir(restored));
    copyFileSync(file, join(restored, 'homejot.db'));
    const r = await server(restored);
    const login = await api<{ token: string }>(r.url, '/api/auth/login', {
      body: { username: 'darb', password: 'correct horse', deviceName: 'After restore' },
    });
    expect(login.status).toBe(200);
    expect(r.store.search(user.id, 'keeping')).toHaveLength(1);

    const d = client(r, login.body.token);
    const index2 = d.open(indexDocName(user.id));
    const note2 = d.open(noteDocName(user.id, 'kept'));
    await Promise.all([synced(index2), synced(note2)]);
    expect(new IndexDoc(index2.document).getNote('kept')).not.toBeNull();
    expect(paragraphs(note2.document)).toContain('Worth keeping');
  });
});

function baseConfig(dataDir: string) {
  return { port: 0, host: '', dataDir, webDir: '', version: 'test', backupHour: 3, backupKeep: 7, trustProxy: 'private' as const };
}

