import { Injectable, computed, inject, signal } from '@angular/core';
import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider';
import { IndexeddbPersistence } from 'y-indexeddb';
import * as Y from 'yjs';
import {
  COLORS,
  IndexDoc,
  NOTE_FRAGMENT,
  indexDocName,
  noteDocName,
  summarizeNote,
  type ColorKey,
  type Folder,
  type NoteMeta,
  type User,
} from '@homejot/shared';
import { ApiService } from './api.service';
import { AuthService } from './auth.service';
import { KvStore, deleteDatabase } from './kv-store';

export type SyncState = 'synced' | 'syncing' | 'offline' | 'unreachable';

export interface NoteHandle {
  id: string;
  doc: Y.Doc;
  provider: HocuspocusProvider;
  /** Resolves once the local copy is loaded, so the editor never waits on the network. */
  loaded: Promise<void>;
  /** True for updates made on this device (not received from the server or loaded from disk). */
  isLocal(origin: unknown): boolean;
}

interface LiveNote extends NoteHandle {
  idb: IndexeddbPersistence;
  refs: number;
  closeTimer?: ReturnType<typeof setTimeout>;
  cacheTimer?: ReturnType<typeof setTimeout>;
}

const BACKGROUND_CONCURRENCY = 3;

function waitUntil(check: () => boolean, subscribe: (fn: () => void) => () => void, timeout: number): Promise<boolean> {
  return new Promise((resolve) => {
    if (check()) return resolve(true);
    const timer = setTimeout(() => {
      unsubscribe();
      resolve(false);
    }, timeout);
    const unsubscribe = subscribe(() => {
      if (!check()) return;
      clearTimeout(timer);
      unsubscribe();
      resolve(true);
    });
  });
}

/**
 * Local-first sync. Every document lives in IndexedDB on this device and is edited
 * there; one WebSocket carries the changes of every open document to the server,
 * which merges them with Yjs. Notes with changes the server has not confirmed yet
 * are remembered, so they are sent after a reload or a long time offline.
 */
@Injectable({ providedIn: 'root' })
export class SyncService {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);

  readonly folders = signal<Folder[]>([]);
  readonly notes = signal<NoteMeta[]>([]);
  readonly colorNames = signal<Record<ColorKey, string>>(defaultColorNames());
  /** Plain text of every note on this device, for offline search and Quick view. */
  readonly texts = signal<ReadonlyMap<string, string>>(new Map());
  readonly ready = signal(false);
  readonly connection = signal<'connecting' | 'connected' | 'disconnected'>('connecting');
  readonly online = signal(navigator.onLine);
  readonly waiting = signal(0);
  readonly lastSyncedAt = signal<number | null>(null);
  /** Set when the server no longer accepts this device's token. */
  readonly signedOut = signal(false);

  readonly state = computed<SyncState>(() => {
    if (!this.online()) return 'offline';
    if (this.connection() === 'connected') return this.waiting() > 0 ? 'syncing' : 'synced';
    return this.connection() === 'connecting' && this.waiting() === 0 ? 'syncing' : 'unreachable';
  });

  index!: IndexDoc;
  private user: User | null = null;
  private socket: HocuspocusProviderWebsocket | null = null;
  private indexProvider: HocuspocusProvider | null = null;
  private indexIdb: IndexeddbPersistence | null = null;
  private readonly live = new Map<string, LiveNote>();
  private pending = new Set<string>();
  /** Notes created in this session, which are discarded if left empty. */
  private readonly created = new Set<string>();
  private seen: Record<string, number> = {};
  private textStore: KvStore<string> | null = null;
  private catchingUp = false;
  private catchUpAgain = false;
  private catchUpTimer?: ReturnType<typeof setTimeout>;
  private refreshQueued = false;
  private cleanups: (() => void)[] = [];

  /** Starts syncing for the signed-in user. Safe to call more than once. */
  start(user: User): void {
    if (this.user?.id === user.id) return;
    this.stop();
    this.user = user;
    this.signedOut.set(false);
    this.pending = new Set(JSON.parse(localStorage.getItem(this.key('pending')) ?? '[]') as string[]);
    this.seen = JSON.parse(localStorage.getItem(this.key('seen')) ?? '{}') as Record<string, number>;
    this.updateWaiting();

    const indexDoc = new Y.Doc();
    this.index = new IndexDoc(indexDoc);
    this.indexIdb = new IndexeddbPersistence(this.dbName('index'), indexDoc);
    this.indexIdb.whenSynced.then(() => {
      // The server creates the default folder. Writing it here before the server's
      // copy arrives could undo a rename made on another device (#39).
      this.refresh();
      this.ready.set(true);
    });
    indexDoc.on('update', () => {
      this.queueRefresh();
      this.scheduleCatchUp();
    });

    this.textStore = new KvStore<string>(this.dbName('text'));
    this.textStore
      .entries()
      .then((entries) => this.texts.set(new Map([...entries, ...this.texts()])))
      .catch(() => undefined);

    this.socket = new HocuspocusProviderWebsocket({ url: this.api.syncUrl, maxDelay: 15_000 });
    this.socket.on('status', ({ status }: { status: 'connecting' | 'connected' | 'disconnected' }) => {
      this.connection.set(status);
      if (status === 'connected') this.catchUp();
    });

    this.indexProvider = this.provider(indexDocName(user.id), indexDoc);
    this.indexProvider.on('synced', () => this.catchUp());
    this.indexProvider.on('unsyncedChanges', () => this.updateWaiting());

    const onOnline = () => {
      this.online.set(true);
      void this.socket?.connect();
    };
    // Drop the socket as soon as the device goes offline instead of waiting for it to time out.
    const onOffline = () => {
      this.online.set(false);
      this.socket?.disconnect();
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    this.cleanups.push(() => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    });
  }

  /** Stops syncing. With clearLocalData, removes this user's notes from the device. */
  async stop(clearLocalData = false): Promise<void> {
    const user = this.user;
    if (!user) return;
    clearTimeout(this.catchUpTimer);
    this.cleanups.forEach((fn) => fn());
    this.cleanups = [];
    for (const note of this.live.values()) this.close(note);
    this.indexProvider?.destroy();
    this.indexIdb?.destroy();
    this.socket?.destroy();
    await this.textStore?.close();
    this.indexProvider = this.indexIdb = this.socket = this.textStore = null;
    this.user = null;
    this.ready.set(false);
    this.folders.set([]);
    this.notes.set([]);
    this.texts.set(new Map());
    if (clearLocalData) {
      const prefix = `homejot:${user.id}:`;
      const dbs = (await indexedDB.databases?.()) ?? [];
      await Promise.all(dbs.filter((d) => d.name?.startsWith(prefix)).map((d) => deleteDatabase(d.name!)));
      localStorage.removeItem(`homejot.${user.id}.pending`);
      localStorage.removeItem(`homejot.${user.id}.seen`);
    }
  }

  // ---- Notes ---------------------------------------------------------------

  /** Opens a note's document. Call release() when done with it. */
  open(id: string): NoteHandle {
    let note = this.live.get(id);
    if (!note) {
      const doc = new Y.Doc();
      const idb = new IndexeddbPersistence(this.dbName(`note:${id}`), doc);
      const provider = this.provider(noteDocName(this.user!.id, id), doc);
      const isLocal = (origin: unknown) => origin !== provider && origin !== idb;
      const created: LiveNote = { id, doc, idb, provider, refs: 0, loaded: idb.whenSynced.then(() => undefined), isLocal };
      doc.on('update', (_update: Uint8Array, origin: unknown) => {
        if (isLocal(origin)) this.markPending(id);
        this.scheduleCache(created);
      });
      const settle = () => {
        if (provider.isSynced && !provider.hasUnsyncedChanges) this.clearPending(id);
        this.updateWaiting();
      };
      provider.on('synced', settle);
      provider.on('unsyncedChanges', settle);
      note = created;
      this.live.set(id, note);
    }
    note.refs++;
    clearTimeout(note.closeTimer);
    return note;
  }

  /**
   * Resolves once a note can go into an editor. The editor fills an empty document
   * with a blank title, so opening one before its text has arrived from the server
   * would add that title to the real note, on every device. Notes started on this
   * device have nothing to wait for.
   */
  async readable(handle: NoteHandle): Promise<void> {
    await handle.loaded;
    const { id, doc, provider } = handle;
    const ready = () =>
      doc.getXmlFragment(NOTE_FRAGMENT).length > 0 || provider.isSynced || this.created.has(id) || this.pending.has(id);
    if (ready()) return;
    await new Promise<void>((resolve) => {
      const check = () => {
        if (!ready()) return;
        doc.off('update', check);
        provider.off('synced', check);
        resolve();
      };
      doc.on('update', check);
      provider.on('synced', check);
    });
  }

  /** Lets go of a note. It stays open briefly in case it is opened again. */
  release(handle: NoteHandle, delay = 30_000): void {
    const note = this.live.get(handle.id);
    if (!note) return;
    note.refs = Math.max(0, note.refs - 1);
    if (note.refs > 0) return;
    clearTimeout(note.closeTimer);
    note.closeTimer = setTimeout(() => this.close(note), delay);
  }

  createNote(folderId: string): string {
    const id = this.index.createNote(folderId);
    this.created.add(id);
    this.markPending(id);
    return id;
  }

  /**
   * Removes a note made on this device that was left empty, as Apple Notes does.
   * Notes from other devices are never removed this way, even if their text has
   * not arrived yet.
   */
  discardIfEmpty(id: string, doc: Y.Doc): void {
    if (!this.created.has(id)) return;
    if (summarizeNote(doc).text) {
      this.created.delete(id);
      return;
    }
    const meta = this.index.getNote(id);
    if (meta && !meta.deletedAt) {
      this.index.purgeNote(id);
      this.clearPending(id);
    }
    this.created.delete(id);
  }

  /** Called by the editor after local edits, to keep the note list in step. */
  updateSummary(id: string, doc: Y.Doc): void {
    const s = summarizeNote(doc);
    this.index.updateNote(id, { title: s.title, snippet: s.snippet, tags: s.tags, tasks: s.tasks, updatedAt: Date.now() });
    this.setText(id, s.text);
  }

  textOf(id: string): string {
    return this.texts().get(id) ?? '';
  }

  // ---- Internals -------------------------------------------------------------

  private provider(name: string, doc: Y.Doc): HocuspocusProvider {
    const provider = new HocuspocusProvider({
      name,
      document: doc,
      token: () => this.api.token ?? '',
      websocketProvider: this.socket!,
      onAuthenticationFailed: async () => {
        if (!(await this.auth.verify())) this.signedOut.set(true);
      },
    });
    provider.attach();
    return provider;
  }

  private close(note: LiveNote): void {
    clearTimeout(note.closeTimer);
    clearTimeout(note.cacheTimer);
    if (note.cacheTimer) this.cacheNow(note);
    note.provider.destroy();
    note.idb.destroy();
    note.doc.destroy();
    this.live.delete(note.id);
    this.updateWaiting();
  }

  private scheduleCache(note: LiveNote): void {
    clearTimeout(note.cacheTimer);
    note.cacheTimer = setTimeout(() => this.cacheNow(note), 800);
  }

  private cacheNow(note: LiveNote): void {
    note.cacheTimer = undefined;
    this.setText(note.id, summarizeNote(note.doc).text);
  }

  private setText(id: string, text: string): void {
    if (this.texts().get(id) === text) return;
    const next = new Map(this.texts());
    next.set(id, text);
    this.texts.set(next);
    void this.textStore?.set(id, text).catch(() => undefined);
  }

  private markPending(id: string): void {
    if (this.pending.has(id)) return;
    this.pending.add(id);
    this.savePending();
  }

  private clearPending(id: string): void {
    if (!this.pending.delete(id)) return;
    this.savePending();
  }

  private savePending(): void {
    localStorage.setItem(this.key('pending'), JSON.stringify([...this.pending]));
    this.updateWaiting();
  }

  private updateWaiting(): void {
    const indexWaiting = this.indexProvider?.hasUnsyncedChanges ? 1 : 0;
    const total = this.pending.size + indexWaiting;
    this.waiting.set(total);
    if (total === 0 && this.connection() === 'connected') this.lastSyncedAt.set(Date.now());
  }

  private queueRefresh(): void {
    if (this.refreshQueued) return;
    this.refreshQueued = true;
    queueMicrotask(() => {
      this.refreshQueued = false;
      this.refresh();
    });
  }

  private refresh(): void {
    if (!this.index) return;
    this.folders.set(this.index.listFolders());
    this.notes.set(this.index.listNotes());
    const names = defaultColorNames();
    for (const c of COLORS) names[c.key] = this.index.colorName(c.key);
    this.colorNames.set(names);
  }

  /**
   * Brings every note on this device up to date in the background: notes changed
   * elsewhere since they were last seen, and notes with changes still to send.
   */
  private async catchUp(): Promise<void> {
    if (!this.indexProvider?.isSynced) return;
    if (this.catchingUp) {
      this.catchUpAgain = true;
      return;
    }
    this.catchingUp = true;
    try {
      const metas = new Map(this.index.listNotes().map((n) => [n.id, n]));
      const todo = new Set<string>(this.pending);
      for (const n of metas.values()) {
        if ((this.seen[n.id] ?? 0) < n.updatedAt || !this.texts().has(n.id)) todo.add(n.id);
      }
      const queue = [...todo];
      const worker = async () => {
        while (queue.length && this.connection() === 'connected' && this.user) {
          const id = queue.shift()!;
          const handle = this.open(id);
          const provider = handle.provider;
          await handle.loaded;
          const ok = await waitUntil(
            () => provider.isSynced && !provider.hasUnsyncedChanges,
            (fn) => {
              provider.on('synced', fn);
              provider.on('unsyncedChanges', fn);
              return () => {
                provider.off('synced', fn);
                provider.off('unsyncedChanges', fn);
              };
            },
            20_000,
          );
          if (ok) {
            this.setText(id, summarizeNote(handle.doc).text);
            const meta = metas.get(id);
            if (meta) this.seen[id] = meta.updatedAt;
            if (!meta) this.clearPending(id);
          }
          this.release(handle, 0);
        }
      };
      await Promise.all(Array.from({ length: BACKGROUND_CONCURRENCY }, worker));
      localStorage.setItem(this.key('seen'), JSON.stringify(this.seen));
    } finally {
      this.catchingUp = false;
      if (this.catchUpAgain) {
        this.catchUpAgain = false;
        this.scheduleCatchUp();
      }
    }
  }

  private scheduleCatchUp(): void {
    clearTimeout(this.catchUpTimer);
    this.catchUpTimer = setTimeout(() => void this.catchUp(), 2000);
  }

  private key(name: string): string {
    return `homejot.${this.user!.id}.${name}`;
  }

  private dbName(name: string): string {
    return `homejot:${this.user!.id}:${name}`;
  }
}

function defaultColorNames(): Record<ColorKey, string> {
  return Object.fromEntries(COLORS.map((c) => [c.key, c.label])) as Record<ColorKey, string>;
}
