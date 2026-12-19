import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as Y from 'yjs';
import type { Config } from '../src/config';
import { start } from '../src/main';

export type Running = Awaited<ReturnType<typeof start>> & { url: string; dataDir: string };

export async function startServer(
  dataDir = mkdtempSync(join(tmpdir(), 'homejot-')),
  overrides: Partial<Config> = {},
): Promise<Running> {
  const config: Config = {
    port: 0,
    host: '127.0.0.1',
    dataDir,
    webDir: '',
    version: 'test',
    backupHour: 3,
    backupKeep: 7,
    trustProxy: 'private',
    ...overrides,
  };
  const running = await start(config, { jobs: false });
  const address = running.server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return { ...running, url: `http://127.0.0.1:${port}`, dataDir };
}

export function removeDir(dir: string) {
  rmSync(dir, { recursive: true, force: true });
}

export async function api<T = unknown>(
  base: string,
  path: string,
  init: { method?: string; body?: unknown; token?: string; headers?: Record<string, string> } = {},
): Promise<{ status: number; body: T }> {
  const res = await fetch(base + path, {
    method: init.method ?? (init.body ? 'POST' : 'GET'),
    headers: {
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
      ...init.headers,
    },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : null) as T };
}

export async function setup(base: string, username = 'darb', password = 'correct horse') {
  const res = await api<{ token: string; user: { id: string } }>(base, '/api/auth/setup', {
    body: { username, password, deviceName: 'Test' },
  });
  if (res.status !== 201) throw new Error(`setup failed: ${res.status}`);
  return res.body;
}

/** A client device: one socket, any number of documents, like the web app. */
export class TestClient {
  readonly socket: HocuspocusProviderWebsocket;
  readonly providers = new Map<string, HocuspocusProvider>();

  constructor(base: string, private readonly token: string) {
    this.socket = new HocuspocusProviderWebsocket({ url: base.replace('http', 'ws') + '/sync' });
  }

  open(name: string, doc = new Y.Doc()): HocuspocusProvider {
    const provider = new HocuspocusProvider({ name, document: doc, token: this.token, websocketProvider: this.socket });
    provider.attach();
    this.providers.set(name, provider);
    return provider;
  }

  async goOffline() {
    this.socket.disconnect();
    await waitFor(() => this.socket.status === 'disconnected');
  }

  async goOnline() {
    await this.socket.connect();
  }

  destroy() {
    for (const p of this.providers.values()) p.destroy();
    this.socket.destroy();
  }
}

export function waitFor(check: () => boolean, timeout = 5000): Promise<void> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const tick = () => {
      if (check()) return resolve();
      if (Date.now() - started > timeout) return reject(new Error('Timed out waiting'));
      setTimeout(tick, 20);
    };
    tick();
  });
}

export function synced(provider: HocuspocusProvider): Promise<void> {
  return waitFor(() => provider.isSynced && !provider.hasUnsyncedChanges);
}

/** Writes a paragraph the way TipTap stores it. */
export function writeParagraph(doc: Y.Doc, text: string, index?: number) {
  const frag = doc.getXmlFragment('default');
  const p = new Y.XmlElement('paragraph');
  p.insert(0, [new Y.XmlText(text)]);
  frag.insert(index ?? frag.length, [p]);
}

export function paragraphs(doc: Y.Doc): string[] {
  return doc
    .getXmlFragment('default')
    .toArray()
    .map((el) => ((el as Y.XmlElement).firstChild as Y.XmlText | null)?.toString() ?? '');
}
