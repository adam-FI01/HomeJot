import * as Y from 'yjs';
import {
  COLORS,
  DEFAULT_FOLDER_ID,
  DEFAULT_FOLDER_NAME,
  isColorKey,
  type ColorKey,
  type Folder,
  type NoteMeta,
  type TaskCount,
} from './model';

/** A short random id that works outside secure contexts too. */
export function newId(): string {
  const bytes = new Uint8Array(12);
  globalThis.crypto.getRandomValues(bytes);
  let out = '';
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  for (const b of bytes) out += alphabet[b & 63];
  return out;
}

type Fields = Y.Map<unknown>;

/**
 * Typed access to a user's index document. Each folder and note is a nested Y.Map,
 * so two devices changing different fields of the same note (one renames, one
 * adds a color) both keep their change.
 */
export class IndexDoc {
  constructor(readonly doc: Y.Doc) {}

  get folders(): Y.Map<Fields> {
    return this.doc.getMap<Fields>('folders');
  }

  get notes(): Y.Map<Fields> {
    return this.doc.getMap<Fields>('notes');
  }

  get settings(): Y.Map<unknown> {
    return this.doc.getMap<unknown>('settings');
  }

  /** Creates the default folder if it is missing. Safe to call on every device. */
  ensureDefaults(now = Date.now()): void {
    if (this.folders.has(DEFAULT_FOLDER_ID)) return;
    this.doc.transact(() => {
      this.folders.set(DEFAULT_FOLDER_ID, fields({ name: DEFAULT_FOLDER_NAME, parentId: null, createdAt: now }));
    });
  }

  // ---- Folders -------------------------------------------------------------

  listFolders(): Folder[] {
    const out: Folder[] = [];
    this.folders.forEach((f, id) => out.push(readFolder(id, f)));
    return out;
  }

  getFolder(id: string): Folder | null {
    const f = this.folders.get(id);
    return f ? readFolder(id, f) : null;
  }

  createFolder(name: string, parentId: string | null, now = Date.now()): string {
    const id = newId();
    const parent = parentId && this.folders.has(parentId) ? parentId : null;
    this.folders.set(id, fields({ name: cleanName(name), parentId: parent, createdAt: now }));
    return id;
  }

  renameFolder(id: string, name: string): void {
    this.folders.get(id)?.set('name', cleanName(name));
  }

  /** Moves a folder under another folder (or to the top with null). Refuses cycles. */
  moveFolder(id: string, parentId: string | null): boolean {
    const f = this.folders.get(id);
    if (!f) return false;
    if (parentId !== null) {
      if (!this.folders.has(parentId)) return false;
      if (parentId === id || this.descendantFolderIds(id).has(parentId)) return false;
    }
    f.set('parentId', parentId);
    return true;
  }

  /** The ids of every folder below the given one, at any depth. */
  descendantFolderIds(id: string): Set<string> {
    const children = new Map<string, string[]>();
    this.folders.forEach((f, fid) => {
      const p = (f.get('parentId') as string | null) ?? null;
      if (p) children.set(p, [...(children.get(p) ?? []), fid]);
    });
    const out = new Set<string>();
    const stack = [...(children.get(id) ?? [])];
    while (stack.length) {
      const next = stack.pop()!;
      if (out.has(next)) continue;
      out.add(next);
      stack.push(...(children.get(next) ?? []));
    }
    return out;
  }

  /**
   * Deletes a folder and its subfolders. Their notes move to Recently deleted and
   * are restored to the default folder. The default folder cannot be deleted.
   */
  deleteFolder(id: string, now = Date.now()): boolean {
    if (id === DEFAULT_FOLDER_ID || !this.folders.has(id)) return false;
    const gone = this.descendantFolderIds(id);
    gone.add(id);
    this.doc.transact(() => {
      this.notes.forEach((n) => {
        if (gone.has(n.get('folderId') as string)) {
          if (!n.get('deletedAt')) n.set('deletedAt', now);
          n.set('folderId', DEFAULT_FOLDER_ID);
        }
      });
      for (const fid of gone) this.folders.delete(fid);
    });
    return true;
  }

  // ---- Notes ---------------------------------------------------------------

  listNotes(): NoteMeta[] {
    const out: NoteMeta[] = [];
    this.notes.forEach((n, id) => out.push(readNote(id, n, this)));
    return out;
  }

  getNote(id: string): NoteMeta | null {
    const n = this.notes.get(id);
    return n ? readNote(id, n, this) : null;
  }

  createNote(folderId: string, now = Date.now(), id = newId()): string {
    const folder = this.folders.has(folderId) ? folderId : DEFAULT_FOLDER_ID;
    this.notes.set(
      id,
      fields({
        folderId: folder,
        title: '',
        snippet: '',
        pinned: false,
        colors: [],
        tags: [],
        tasks: { done: 0, total: 0 },
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      }),
    );
    return id;
  }

  /** Writes only the fields that changed, so unchanged fields never conflict. */
  updateNote(id: string, patch: Partial<Omit<NoteMeta, 'id'>>): void {
    const n = this.notes.get(id);
    if (!n) return;
    this.doc.transact(() => {
      for (const [key, value] of Object.entries(patch)) {
        if (!sameValue(n.get(key), value)) n.set(key, value);
      }
    });
  }

  moveNote(id: string, folderId: string): void {
    if (this.folders.has(folderId)) this.updateNote(id, { folderId });
  }

  toggleColor(id: string, color: ColorKey): void {
    const note = this.getNote(id);
    if (!note) return;
    const colors = note.colors.includes(color)
      ? note.colors.filter((c) => c !== color)
      : COLORS.map((c) => c.key).filter((k) => k === color || note.colors.includes(k));
    this.updateNote(id, { colors });
  }

  trashNote(id: string, now = Date.now()): void {
    this.updateNote(id, { deletedAt: now, pinned: false });
  }

  restoreNote(id: string): void {
    const note = this.getNote(id);
    if (!note) return;
    const folderId = this.folders.has(note.folderId) ? note.folderId : DEFAULT_FOLDER_ID;
    this.updateNote(id, { deletedAt: null, folderId });
  }

  /** Removes the note from the index for good. The server deletes its document. */
  purgeNote(id: string): void {
    this.notes.delete(id);
  }

  // ---- Settings ------------------------------------------------------------

  colorName(key: ColorKey): string {
    const custom = this.settings.get(`colorName:${key}`);
    if (typeof custom === 'string' && custom.trim()) return custom;
    return COLORS.find((c) => c.key === key)!.label;
  }

  setColorName(key: ColorKey, name: string): void {
    const trimmed = name.trim().slice(0, 40);
    if (trimmed && trimmed !== COLORS.find((c) => c.key === key)!.label) {
      this.settings.set(`colorName:${key}`, trimmed);
    } else {
      this.settings.delete(`colorName:${key}`);
    }
  }
}

function fields(values: Record<string, unknown>): Fields {
  const m = new Y.Map<unknown>();
  for (const [k, v] of Object.entries(values)) m.set(k, v);
  return m;
}

function cleanName(name: string): string {
  return name.trim().slice(0, 120) || 'Untitled folder';
}

function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a === 'object' && typeof b === 'object' && a && b) return JSON.stringify(a) === JSON.stringify(b);
  return false;
}

function readFolder(id: string, f: Fields): Folder {
  return {
    id,
    name: String(f.get('name') ?? 'Untitled folder'),
    parentId: (f.get('parentId') as string | null) ?? null,
    createdAt: Number(f.get('createdAt') ?? 0),
  };
}

function readNote(id: string, n: Fields, index: IndexDoc): NoteMeta {
  const colors = Array.isArray(n.get('colors')) ? (n.get('colors') as unknown[]).filter(isColorKey) : [];
  const tags = Array.isArray(n.get('tags')) ? (n.get('tags') as unknown[]).map(String) : [];
  const tasks = (n.get('tasks') as TaskCount | undefined) ?? { done: 0, total: 0 };
  let folderId = String(n.get('folderId') ?? DEFAULT_FOLDER_ID);
  if (!index.folders.has(folderId)) folderId = DEFAULT_FOLDER_ID;
  return {
    id,
    folderId,
    title: String(n.get('title') ?? ''),
    snippet: String(n.get('snippet') ?? ''),
    pinned: Boolean(n.get('pinned')),
    colors,
    tags,
    tasks: { done: Number(tasks.done) || 0, total: Number(tasks.total) || 0 },
    createdAt: Number(n.get('createdAt') ?? 0),
    updatedAt: Number(n.get('updatedAt') ?? 0),
    deletedAt: (n.get('deletedAt') as number | null) ?? null,
  };
}
