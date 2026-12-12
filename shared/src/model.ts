/**
 * The HomeJot data model, shared by the web app, the desktop app and the server.
 *
 * Each user has one small "index" Yjs document that holds the folder tree, the
 * metadata of every note (title, folder, colors, pin, dates) and settings. The
 * body of each note is its own Yjs document, so the list loads without fetching
 * every note.
 */

/** The seven Finder-style color labels, in sidebar order. */
export const COLORS = [
  { key: 'red', label: 'Red', hex: '#E5484D' },
  { key: 'orange', label: 'Orange', hex: '#F76B15' },
  { key: 'yellow', label: 'Yellow', hex: '#E2A800' },
  { key: 'green', label: 'Green', hex: '#30A46C' },
  { key: 'blue', label: 'Blue', hex: '#3E7BFA' },
  { key: 'purple', label: 'Purple', hex: '#8E4EC6' },
  { key: 'gray', label: 'Gray', hex: '#8B8D98' },
] as const;

export type ColorKey = (typeof COLORS)[number]['key'];

export const COLOR_KEYS: readonly ColorKey[] = COLORS.map((c) => c.key);

export function isColorKey(value: unknown): value is ColorKey {
  return typeof value === 'string' && (COLOR_KEYS as readonly string[]).includes(value);
}

/**
 * The folder every user has from the start. It has a fixed id so two devices that
 * set up offline at the same time still end up with one default folder.
 */
export const DEFAULT_FOLDER_ID = 'notes';
export const DEFAULT_FOLDER_NAME = 'Notes';

/** Notes in Recently deleted are removed for good after this many days. */
export const DELETED_RETENTION_DAYS = 30;

export interface Folder {
  id: string;
  name: string;
  /** null for a top-level folder. */
  parentId: string | null;
  createdAt: number;
}

export interface TaskCount {
  done: number;
  total: number;
}

export interface NoteMeta {
  id: string;
  folderId: string;
  /** The first line of the note. */
  title: string;
  /** The start of the text after the title, for the note list. */
  snippet: string;
  pinned: boolean;
  colors: ColorKey[];
  /** Hashtags typed in the note, lower case, without the #. */
  tags: string[];
  tasks: TaskCount;
  createdAt: number;
  updatedAt: number;
  /** Set when the note is in Recently deleted. */
  deletedAt: number | null;
}

/** Yjs document names. The user id prefix keeps users apart on the server. */
export function indexDocName(userId: string): string {
  return `${userId}/index`;
}

export function noteDocName(userId: string, noteId: string): string {
  return `${userId}/note/${noteId}`;
}

export type ParsedDocName =
  | { kind: 'index'; userId: string }
  | { kind: 'note'; userId: string; noteId: string };

const ID = '[A-Za-z0-9_-]{1,64}';
const INDEX_RE = new RegExp(`^(${ID})/index$`);
const NOTE_RE = new RegExp(`^(${ID})/note/(${ID})$`);

export function parseDocName(name: string): ParsedDocName | null {
  const index = INDEX_RE.exec(name);
  if (index) return { kind: 'index', userId: index[1]! };
  const note = NOTE_RE.exec(name);
  if (note) return { kind: 'note', userId: note[1]!, noteId: note[2]! };
  return null;
}

/** The ProseMirror fragment name used by the TipTap collaboration extension. */
export const NOTE_FRAGMENT = 'default';
