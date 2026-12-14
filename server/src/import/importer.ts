import { getSchema } from '@tiptap/core';
import { Node as PMNodeClass, type Schema } from '@tiptap/pm/model';
import { prosemirrorToYXmlFragment } from '@tiptap/y-tiptap';
import { posix } from 'node:path';
import * as Y from 'yjs';
import {
  DEFAULT_FOLDER_ID,
  IndexDoc,
  NOTE_FRAGMENT,
  indexDocName,
  newId,
  noteDocName,
  summarizeNote,
  type ImportNoteIssue,
  type ImportPreview,
  type ImportResult,
} from '@homejot/shared';
import { noteSchemaExtensions } from '@homejot/shared/editor';
import { readExport, stableKey, type ParsedExport, type SourceNote } from './joplin';
import { htmlToNote, markdownToNote, type ConvertContext, type Converted, type LinkTarget } from './markdown';
import type { Sync } from '../sync';

/** How long a preview waits for the person to press Import. */
const PREVIEW_TTL = 30 * 60_000;

let schema: Schema | null = null;
function noteSchema(): Schema {
  schema ??= getSchema(noteSchemaExtensions());
  return schema;
}

interface Pending {
  userId: string;
  parsed: ParsedExport;
  expiresAt: number;
}

/** What one note becomes in HomeJot. */
export interface PlannedNote {
  id: string;
  folderId: string;
  source: SourceNote;
  exists: boolean;
}

/**
 * Imports a Joplin export into a user's notes. A preview reads the export and
 * says what would happen; nothing is saved until the person runs it. HomeJot ids
 * are derived from Joplin's, so running the same import again skips notes that
 * are already here instead of copying them twice.
 */
export class Importer {
  private readonly pending = new Map<string, Pending>();

  constructor(private readonly sync: Sync) {}

  async preview(userId: string, stream: AsyncIterable<Uint8Array>): Promise<ImportPreview> {
    this.prune();
    const parsed = await readExport(stream);
    const id = newId();
    const expiresAt = Date.now() + PREVIEW_TTL;
    // One preview per person at a time.
    for (const [key, p] of this.pending) if (p.userId === userId) this.pending.delete(key);
    this.pending.set(id, { userId, parsed, expiresAt });

    const index = await this.readIndex(userId);
    const plan = planImport(parsed, index);
    const issues: ImportNoteIssue[] = [];
    let attachments = 0;
    const tags = new Set<string>();
    for (const note of plan.notes) {
      if (note.exists) continue;
      const converted = convertNote(note.source, plan);
      attachments += converted.attachments.length;
      for (const t of hashtags(note.source.tags).tags) tags.add(t);
      if (converted.warnings.length) issues.push({ title: displayTitle(note.source), messages: converted.warnings });
    }
    return {
      id,
      format: parsed.format,
      expiresAt,
      folders: { new: plan.newFolders.length, existing: plan.folderCount - plan.newFolders.length },
      notes: { new: plan.notes.filter((n) => !n.exists).length, existing: plan.notes.filter((n) => n.exists).length },
      tags: tags.size,
      attachments,
      issues,
      skipped: parsed.skipped,
    };
  }

  async run(userId: string, previewId: string): Promise<ImportResult | null> {
    this.prune();
    const pending = this.pending.get(previewId);
    if (!pending || pending.userId !== userId) return null;
    this.pending.delete(previewId);
    return this.apply(userId, pending.parsed);
  }

  /** Writes the notes, then adds them and their folders to the index in one change. */
  async apply(userId: string, parsed: ParsedExport): Promise<ImportResult> {
    const plan = planImport(parsed, await this.readIndex(userId));
    const toWrite = plan.notes.filter((n) => !n.exists);
    const metas: { id: string; folderId: string; createdAt: number; updatedAt: number; summary: ReturnType<typeof summarizeNote> }[] =
      [];
    for (const note of toWrite) {
      const converted = convertNote(note.source, plan);
      const node = PMNodeClass.fromJSON(noteSchema(), converted.doc);
      node.check();
      const conn = await this.sync.hocuspocus.openDirectConnection(noteDocName(userId, note.id), {
        userId,
        deviceId: 'import',
      });
      let summary!: ReturnType<typeof summarizeNote>;
      try {
        await conn.transact((doc) => {
          const fragment = (doc as unknown as Y.Doc).getXmlFragment(NOTE_FRAGMENT);
          prosemirrorToYXmlFragment(node, fragment);
          summary = summarizeNote(doc as unknown as Y.Doc);
        });
      } finally {
        await conn.disconnect();
      }
      const now = Date.now();
      const createdAt = note.source.createdAt || now;
      metas.push({ id: note.id, folderId: note.folderId, createdAt, updatedAt: note.source.updatedAt || createdAt, summary });
    }

    const conn = await this.sync.hocuspocus.openDirectConnection(indexDocName(userId), { userId, deviceId: 'import' });
    try {
      await conn.transact((doc) => {
        const index = new IndexDoc(doc as unknown as Y.Doc);
        index.ensureDefaults();
        for (const f of plan.newFolders) {
          index.folders.set(f.id, fields({ name: f.name, parentId: f.parentId, createdAt: f.createdAt }));
        }
        for (const m of metas) {
          if (index.notes.has(m.id)) continue;
          index.createNote(m.folderId, m.createdAt, m.id);
          index.updateNote(m.id, {
            title: m.summary.title,
            snippet: m.summary.snippet,
            tags: m.summary.tags,
            tasks: m.summary.tasks,
            createdAt: m.createdAt,
            updatedAt: m.updatedAt,
          });
        }
      });
    } finally {
      await conn.disconnect();
    }

    return {
      folders: plan.newFolders.length,
      notes: metas.length,
      alreadyImported: plan.notes.length - toWrite.length,
      skipped: parsed.skipped.length,
    };
  }

  private async readIndex(userId: string): Promise<IndexDoc> {
    const conn = await this.sync.hocuspocus.openDirectConnection(indexDocName(userId), { userId, deviceId: 'import' });
    try {
      const copy = new Y.Doc();
      await conn.transact((doc) => {
        Y.applyUpdate(copy, Y.encodeStateAsUpdate(doc as unknown as Y.Doc));
      });
      return new IndexDoc(copy);
    } finally {
      await conn.disconnect();
    }
  }

  private prune(): void {
    const now = Date.now();
    for (const [key, p] of this.pending) if (p.expiresAt < now) this.pending.delete(key);
  }
}

// ---- Planning --------------------------------------------------------------------

export interface Plan {
  parsed: ParsedExport;
  notes: PlannedNote[];
  noteIds: Map<string, string>;
  newFolders: { id: string; name: string; parentId: string | null; createdAt: number }[];
  folderCount: number;
}

export function noteIdFor(parsed: ParsedExport, key: string): string {
  return parsed.format === 'jex' ? `jop-${key}` : `jmd-${stableKey(key)}`;
}

export function folderIdFor(parsed: ParsedExport, key: string): string {
  return parsed.format === 'jex' ? `jopf-${key}` : `jmdf-${stableKey(key)}`;
}

/** Works out ids and which folders and notes are new, without changing anything. */
export function planImport(parsed: ParsedExport, index: IndexDoc): Plan {
  const newFolders: Plan['newFolders'] = [];
  const folderIds = new Map<string, string>();
  for (const f of parsed.folders) folderIds.set(f.key, folderIdFor(parsed, f.key));
  for (const f of parsed.folders) {
    const id = folderIds.get(f.key)!;
    if (index.folders.has(id)) continue;
    // A folder the person already has keeps its place; a new one goes under its Joplin parent.
    const parentId = f.parentKey ? folderIds.get(f.parentKey)! : null;
    newFolders.push({ id, name: f.title.trim().slice(0, 120) || 'Untitled folder', parentId, createdAt: f.createdAt || Date.now() });
  }
  const noteIds = new Map<string, string>();
  for (const n of parsed.notes) noteIds.set(n.key, noteIdFor(parsed, n.key));
  const notes = parsed.notes.map((source) => ({
    id: noteIds.get(source.key)!,
    folderId: source.folderKey ? folderIds.get(source.folderKey)! : DEFAULT_FOLDER_ID,
    source,
    exists: index.notes.has(noteIds.get(source.key)!),
  }));
  return { parsed, notes, noteIds, newFolders, folderCount: parsed.folders.length };
}

export function convertNote(note: SourceNote, plan: Plan): Converted {
  const { tags, rejected } = hashtags(note.tags);
  const ctx = linkContext(note, plan);
  const title = displayTitle(note);
  const out = note.html ? htmlToNote(title, note.body, tags, ctx) : markdownToNote(title, note.body, tags, ctx);
  if (rejected.length) out.warnings.push(`Tags that could not become hashtags: ${rejected.join(', ')}.`);
  if (note.todo) out.warnings.push(`This was a to-do in Joplin (${note.todo.done ? 'done' : 'not done'}). HomeJot has no to-do notes, so that was not kept.`);
  return out;
}

function displayTitle(note: SourceNote): string {
  return note.title.replace(/\s+/g, ' ').trim() || 'Untitled';
}

function linkContext(note: SourceNote, plan: Plan): ConvertContext {
  const { parsed, noteIds } = plan;
  const noteHref = (id: string) => `/?v=all&n=${encodeURIComponent(id)}`;
  return {
    resolve(href: string): LinkTarget {
      if (parsed.format === 'jex') {
        const m = /^:\/([0-9a-f]{32})(?:#.*)?$/.exec(href);
        if (!m) return null;
        const id = noteIds.get(m[1]!);
        if (id) return { kind: 'note', href: noteHref(id) };
        const r = parsed.resources.get(m[1]!);
        return r ? { kind: 'resource', name: r.name, image: r.image } : null;
      }
      if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('#')) return null;
      const dir = posix.dirname(note.path);
      const path = posix.normalize(posix.join(dir, href.split('#')[0]!));
      const r = parsed.resources.get(path);
      if (r) return { kind: 'resource', name: r.name, image: r.image };
      const id = noteIds.get(path);
      return id ? { kind: 'note', href: noteHref(id) } : null;
    },
  };
}

/** Joplin tags can hold spaces and most characters; hashtags are one word, lower case. */
export function hashtags(tags: string[]): { tags: string[]; rejected: string[] } {
  const out = new Set<string>();
  const rejected: string[] = [];
  for (const raw of tags) {
    const tag = raw
      .trim()
      .toLowerCase()
      .replace(/\s+/g, '-')
      .replace(/[^\p{L}\p{N}_/-]/gu, '')
      .replace(/^[/-]+|[/-]+$/g, '')
      .slice(0, 50);
    if (!tag || /^\d+$/.test(tag)) rejected.push(raw);
    else out.add(tag);
  }
  return { tags: [...out], rejected };
}

function fields(values: Record<string, unknown>): Y.Map<unknown> {
  const m = new Y.Map<unknown>();
  for (const [k, v] of Object.entries(values)) m.set(k, v);
  return m;
}
