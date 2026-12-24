import { Hocuspocus } from '@hocuspocus/server';
import { Database } from '@hocuspocus/extension-database';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import * as Y from 'yjs';
import { IndexDoc, parseDocName, summarizeNote } from '@homejot/shared';
import type { Auth, Session } from './auth';
import type { Store } from './store';

export const SYNC_PATH = '/sync';

/**
 * The Yjs sync server. Each note and each user's index is a Yjs document; the
 * Hocuspocus server merges updates from every device and stores the merged state
 * in SQLite a moment after the last change.
 */
export function createSync(store: Store, auth: Auth) {
  /** Open sockets by device, so signing a device out can cut it off at once. */
  const deviceSockets = new Map<string, { userId: string; sockets: Set<WebSocket> }>();

  function track(session: Session, ws: WebSocket): void {
    let entry = deviceSockets.get(session.deviceId);
    if (!entry) deviceSockets.set(session.deviceId, (entry = { userId: session.userId, sockets: new Set() }));
    if (entry.sockets.has(ws)) return;
    entry.sockets.add(ws);
    ws.once('close', () => {
      entry.sockets.delete(ws);
      if (!entry.sockets.size) deviceSockets.delete(session.deviceId);
    });
  }

  const hocuspocus = new Hocuspocus<Session>({
    name: 'homejot',
    quiet: true,
    // Store one second after typing stops, and at least every five seconds while typing.
    debounce: 1000,
    maxDebounce: 5000,
    timeout: 30_000,

    async onAuthenticate({ token, documentName, context }) {
      const session = auth.check(token);
      const doc = parseDocName(documentName);
      if (!session || !doc || doc.userId !== session.userId) {
        throw new Error('Not authorized');
      }
      const ws = (context as { socket?: WebSocket } | undefined)?.socket;
      if (ws) track(session, ws);
      return session;
    },

    // The default folder is created here, once, rather than on each device: a new
    // device that wrote its own copy before the server's arrived could overwrite a
    // renamed default folder (#39).
    async afterLoadDocument({ documentName, document }) {
      if (parseDocName(documentName)?.kind === 'index') {
        new IndexDoc(document as unknown as Y.Doc).ensureDefaults();
      }
    },

    extensions: [
      new Database({
        fetch: async ({ documentName }) => store.getDocument(documentName),
        store: async ({ documentName, state, document }) => {
          const doc = parseDocName(documentName);
          if (!doc) return;
          store.saveDocument(documentName, doc.userId, state);
          if (doc.kind === 'note') {
            const summary = summarizeNote(document);
            store.indexNoteText(doc.userId, doc.noteId, summary.title, summary.body);
          } else {
            const notes = new IndexDoc(document).listNotes();
            // A note that leaves the index was deleted for good: drop its body and search entry.
            const kept = new Set(notes.map((n) => n.id));
            for (const id of store.noteIds(doc.userId)) {
              if (!kept.has(id)) {
                store.deleteDocument(`${doc.userId}/note/${id}`);
                store.removeNoteText(doc.userId, id);
              }
            }
            store.replaceNotes(doc.userId, notes);
          }
        },
      }),
    ],
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: 32 * 1024 * 1024 });

  // Pings keep idle connections alive through proxies and let Hocuspocus see dead ones.
  const alive = new WeakMap<WebSocket, boolean>();
  const pinger = setInterval(() => {
    for (const ws of wss.clients) {
      if (alive.get(ws) === false) {
        ws.terminate();
        continue;
      }
      alive.set(ws, false);
      ws.ping();
    }
  }, 20_000);
  pinger.unref();

  function handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    wss.handleUpgrade(req, socket, head, (ws) => {
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) {
        if (typeof v === 'string') headers.set(k, v);
        else if (Array.isArray(v)) headers.set(k, v.join(', '));
      }
      // A fixed host: the Host header can hold text that isn't a valid URL, and an
      // error thrown here would stop the whole server.
      const request = new Request(new URL(SYNC_PATH, 'http://localhost'), { headers });
      const connection = hocuspocus.handleConnection(ws, request, { socket: ws } as unknown as Session);
      alive.set(ws, true);
      ws.on('pong', () => {
        alive.set(ws, true);
        connection.touch();
      });
      ws.on('message', (data: Buffer | ArrayBuffer | Buffer[]) => {
        const bytes = Array.isArray(data) ? Buffer.concat(data) : data;
        connection.handleMessage(new Uint8Array(bytes as ArrayBuffer));
      });
      ws.on('close', (code, reason) => connection.handleClose({ code, reason: reason.toString() }));
      ws.on('error', () => ws.terminate());
    });
  }

  /** Removes notes from a user's index and deletes their documents and search entries. */
  async function purgeNotes(userId: string, noteIds: string[]): Promise<void> {
    if (!noteIds.length) return;
    const conn = await hocuspocus.openDirectConnection(`${userId}/index`, { userId, deviceId: 'server' });
    try {
      await conn.transact((doc) => {
        const index = new IndexDoc(doc as unknown as Y.Doc);
        for (const id of noteIds) index.purgeNote(id);
      });
    } finally {
      await conn.disconnect();
    }
    for (const id of noteIds) {
      store.deleteDocument(`${userId}/note/${id}`);
      store.removeNoteText(userId, id);
    }
  }

  /**
   * Closes the sockets of signed-out devices. Closing the socket itself (not just
   * its documents) makes the device reconnect, fail to sign in with its old token,
   * and show the sign-in page instead of sitting there looking connected.
   */
  function closeDevices(match: (deviceId: string, userId: string) => boolean): void {
    for (const [deviceId, entry] of deviceSockets) {
      if (!match(deviceId, entry.userId)) continue;
      for (const ws of entry.sockets) ws.close(4401, 'Signed out');
    }
  }

  /** Cuts off one device that was signed out. */
  function closeDeviceConnections(userId: string, deviceId: string): void {
    closeDevices((id, user) => id === deviceId && user === userId);
  }

  /** Cuts off every device of a user except one, after a password change. */
  function closeUserConnections(userId: string, exceptDeviceId?: string): void {
    closeDevices((id, user) => user === userId && id !== exceptDeviceId);
  }

  async function close(): Promise<void> {
    clearInterval(pinger);
    for (const ws of wss.clients) ws.close(1001, 'Server shutting down');
    hocuspocus.flushPendingStores();
    // Let the flushed stores finish writing.
    await new Promise((r) => setTimeout(r, 200));
  }

  return { hocuspocus, handleUpgrade, purgeNotes, closeDeviceConnections, closeUserConnections, close };
}

export type Sync = ReturnType<typeof createSync>;
