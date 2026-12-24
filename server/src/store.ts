import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Device, NoteMeta, SearchHit } from '@homejot/shared';

/**
 * Everything HomeJot keeps on the server, in one SQLite file. Yjs documents are
 * stored as merged binary states; the notes table and the search index are
 * derived from them so the server can search and clean up.
 */
const MIGRATIONS: string[] = [
  `
  CREATE TABLE users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE devices (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL
  );
  CREATE TABLE documents (
    name TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    state BLOB NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX documents_user ON documents(user_id);
  CREATE TABLE notes (
    user_id TEXT NOT NULL,
    id TEXT NOT NULL,
    folder_id TEXT NOT NULL,
    title TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    PRIMARY KEY (user_id, id)
  );
  CREATE VIRTUAL TABLE note_fts USING fts5(
    title, body, user_id UNINDEXED, note_id UNINDEXED,
    tokenize = 'unicode61 remove_diacritics 2'
  );
  `,
];

export interface UserRow {
  id: string;
  username: string;
  password_hash: string;
}

export class Store {
  readonly db: DatabaseSync;

  constructor(readonly path: string) {
    if (path !== ':memory:') mkdirSync(join(path, '..'), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;
      PRAGMA cache_size = -8000;
    `);
    this.migrate();
  }

  private migrate(): void {
    const { user_version } = this.db.prepare('PRAGMA user_version').get() as { user_version: number };
    for (let v = user_version; v < MIGRATIONS.length; v++) {
      this.db.exec('BEGIN');
      try {
        this.db.exec(MIGRATIONS[v]!);
        this.db.exec(`PRAGMA user_version = ${v + 1}`);
        this.db.exec('COMMIT');
      } catch (e) {
        this.db.exec('ROLLBACK');
        throw e;
      }
    }
  }

  private tx<T>(fn: () => T): T {
    this.db.exec('BEGIN');
    try {
      const out = fn();
      this.db.exec('COMMIT');
      return out;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  close(): void {
    this.db.close();
  }

  // ---- Users and devices ---------------------------------------------------

  countUsers(): number {
    return (this.db.prepare('SELECT count(*) AS n FROM users').get() as { n: number }).n;
  }

  createUser(id: string, username: string, passwordHash: string): void {
    this.db
      .prepare('INSERT INTO users (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)')
      .run(id, username, passwordHash, Date.now());
  }

  userByName(username: string): UserRow | undefined {
    return this.db.prepare('SELECT id, username, password_hash FROM users WHERE username = ?').get(username) as
      | UserRow
      | undefined;
  }

  userById(id: string): UserRow | undefined {
    return this.db.prepare('SELECT id, username, password_hash FROM users WHERE id = ?').get(id) as UserRow | undefined;
  }

  setPassword(userId: string, passwordHash: string): void {
    this.db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(passwordHash, userId);
  }

  createDevice(id: string, userId: string, name: string, tokenHash: string): void {
    const now = Date.now();
    this.db
      .prepare('INSERT INTO devices (id, user_id, name, token_hash, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, userId, name, tokenHash, now, now);
  }

  deviceByTokenHash(tokenHash: string): { id: string; user_id: string; last_seen_at: number } | undefined {
    return this.db.prepare('SELECT id, user_id, last_seen_at FROM devices WHERE token_hash = ?').get(tokenHash) as
      | { id: string; user_id: string; last_seen_at: number }
      | undefined;
  }

  touchDevice(id: string): void {
    this.db.prepare('UPDATE devices SET last_seen_at = ? WHERE id = ?').run(Date.now(), id);
  }

  listDevices(userId: string, currentId: string): Device[] {
    const rows = this.db
      .prepare('SELECT id, name, created_at, last_seen_at FROM devices WHERE user_id = ? ORDER BY last_seen_at DESC')
      .all(userId) as { id: string; name: string; created_at: number; last_seen_at: number }[];
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      createdAt: r.created_at,
      lastSeenAt: r.last_seen_at,
      current: r.id === currentId,
    }));
  }

  deleteDevice(userId: string, id: string): boolean {
    return this.db.prepare('DELETE FROM devices WHERE user_id = ? AND id = ?').run(userId, id).changes > 0;
  }

  deleteAllDevices(userId: string): number {
    return Number(this.db.prepare('DELETE FROM devices WHERE user_id = ?').run(userId).changes);
  }

  deleteOtherDevices(userId: string, keepId: string): void {
    this.db.prepare('DELETE FROM devices WHERE user_id = ? AND id != ?').run(userId, keepId);
  }

  // ---- Yjs documents -------------------------------------------------------

  getDocument(name: string): Uint8Array | null {
    const row = this.db.prepare('SELECT state FROM documents WHERE name = ?').get(name) as
      | { state: Uint8Array }
      | undefined;
    return row ? new Uint8Array(row.state) : null;
  }

  saveDocument(name: string, userId: string, state: Uint8Array): void {
    this.db
      .prepare(
        `INSERT INTO documents (name, user_id, state, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(name) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at`,
      )
      .run(name, userId, state, Date.now());
  }

  deleteDocument(name: string): void {
    this.db.prepare('DELETE FROM documents WHERE name = ?').run(name);
  }

  // ---- Derived note data ---------------------------------------------------

  /** Mirrors the index document's note list, so jobs and search can use SQL. */
  replaceNotes(userId: string, notes: NoteMeta[]): void {
    this.tx(() => {
      this.db.prepare('DELETE FROM notes WHERE user_id = ?').run(userId);
      const insert = this.db.prepare(
        'INSERT INTO notes (user_id, id, folder_id, title, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?)',
      );
      for (const n of notes) insert.run(userId, n.id, n.folderId, n.title, n.updatedAt, n.deletedAt);
    });
  }

  noteIds(userId: string): string[] {
    return (this.db.prepare('SELECT id FROM notes WHERE user_id = ?').all(userId) as { id: string }[]).map((r) => r.id);
  }

  indexNoteText(userId: string, noteId: string, title: string, body: string): void {
    this.tx(() => {
      this.db.prepare('DELETE FROM note_fts WHERE user_id = ? AND note_id = ?').run(userId, noteId);
      this.db.prepare('INSERT INTO note_fts (title, body, user_id, note_id) VALUES (?, ?, ?, ?)').run(
        title,
        body,
        userId,
        noteId,
      );
    });
  }

  removeNoteText(userId: string, noteId: string): void {
    this.db.prepare('DELETE FROM note_fts WHERE user_id = ? AND note_id = ?').run(userId, noteId);
  }

  search(userId: string, query: string, limit = 50): SearchHit[] {
    const match = toFtsQuery(query);
    if (!match) return [];
    const rows = this.db
      .prepare(
        `SELECT f.note_id AS noteId, f.title AS title,
                snippet(note_fts, 1, '[[', ']]', '…', 16) AS excerpt
         FROM note_fts f
         JOIN notes n ON n.user_id = f.user_id AND n.id = f.note_id
         WHERE note_fts MATCH ? AND f.user_id = ? AND n.deleted_at IS NULL
         ORDER BY bm25(note_fts, 4.0, 1.0)
         LIMIT ?`,
      )
      .all(match, userId, limit) as unknown as SearchHit[];
    return rows;
  }

  /** Notes deleted before the cutoff, per user. */
  expiredNotes(cutoff: number): { user_id: string; id: string }[] {
    return this.db
      .prepare('SELECT user_id, id FROM notes WHERE deleted_at IS NOT NULL AND deleted_at < ?')
      .all(cutoff) as { user_id: string; id: string }[];
  }

  run(sql: string, ...params: SQLInputValue[]): void {
    this.db.prepare(sql).run(...params);
  }
}

/** Turns what a person types into a safe FTS5 prefix query: every word must match. */
export function toFtsQuery(input: string): string {
  const words = input
    .normalize('NFKC')
    .split(/[^\p{L}\p{N}_]+/u)
    .filter(Boolean)
    .slice(0, 12);
  return words.map((w) => `"${w.replaceAll('"', '')}"*`).join(' ');
}
