import { createHash } from 'node:crypto';
import { TarReader, type TarFile } from './tar';

/**
 * Reads a Joplin export into a plain list of notebooks and notes. Two kinds of
 * export are understood:
 *
 * - **JEX** (File › Export all › JEX): a tar of Joplin's own item files, one per
 *   note, notebook, tag, tag link and attachment, plus the attachment files.
 * - **Markdown** (File › Export all › MD or MD + Front Matter): a folder per
 *   notebook with a `.md` file per note. The web app packs the chosen folder
 *   into a tar before sending it.
 */

export interface SourceFolder {
  key: string;
  title: string;
  parentKey: string | null;
  createdAt: number;
}

export interface SourceNote {
  key: string;
  title: string;
  body: string;
  html: boolean;
  folderKey: string | null;
  tags: string[];
  createdAt: number;
  updatedAt: number;
  todo: { done: boolean } | null;
  /** The file inside the export, for messages. */
  path: string;
}

export interface SourceResource {
  id: string;
  name: string;
  image: boolean;
}

export interface Skipped {
  title: string;
  reason: string;
}

export interface ParsedExport {
  format: 'jex' | 'markdown';
  folders: SourceFolder[];
  notes: SourceNote[];
  /** Joplin attachments by id (JEX) or by path (Markdown). */
  resources: Map<string, SourceResource>;
  skipped: Skipped[];
}

export class ImportError extends Error {}

/** Text of the export kept in memory at most. Bodies only; attachments are skipped. */
const MAX_TEXT_BYTES = 96 * 1024 * 1024;
const MAX_NOTE_BYTES = 8 * 1024 * 1024;

/** Reads an export from a stream of tar bytes. */
export async function readExport(stream: AsyncIterable<Uint8Array>): Promise<ParsedExport> {
  const files: TarFile[] = [];
  let total = 0;
  let tooBig = 0;
  const reader = new TarReader(
    (path, size) => {
      if (!/\.md$/i.test(path)) return false;
      if (size > MAX_NOTE_BYTES) {
        tooBig++;
        return false;
      }
      total += size;
      if (total > MAX_TEXT_BYTES) throw new ImportError('This export has more text than HomeJot can import at once (96 MB).');
      return true;
    },
    (file) => files.push(file),
  );
  for await (const chunk of stream) reader.push(chunk);
  reader.end();
  if (!reader.seen.length) throw new ImportError('The file is empty, or it is not a Joplin export.');

  const decoder = new TextDecoder();
  const entries = files.map((f) => ({ path: f.path, text: decoder.decode(f.data) }));
  const parsed = isJex(entries) ? parseJex(entries, reader.seen) : parseMarkdownExport(entries, reader.seen);
  if (tooBig) parsed.skipped.push({ title: `${tooBig} file${tooBig === 1 ? '' : 's'}`, reason: 'Larger than 8 MB of text.' });
  return parsed;
}

function isJex(entries: { path: string; text: string }[]): boolean {
  return entries.some((e) => /^[0-9a-f]{32}\.md$/.test(e.path) && /\ntype_: *\d+\s*$/.test(e.text));
}

// ---- JEX -----------------------------------------------------------------------

const enum ItemType {
  Note = 1,
  Folder = 2,
  Resource = 4,
  Tag = 5,
  NoteTag = 6,
}

type Item = Record<string, string> & { title?: string; body?: string };

/** Joplin's own item format: title, a blank line, the body, a blank line, then `key: value` lines. */
export function unserializeItem(text: string): Item | null {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  while (lines.length && lines[lines.length - 1]!.trim() === '') lines.pop();
  const props: Item = {};
  let i = lines.length - 1;
  for (; i >= 0; i--) {
    const line = lines[i]!.trim();
    if (line === '') break;
    const colon = line.indexOf(':');
    if (colon < 0) return null;
    props[line.slice(0, colon).trim()] = line.slice(colon + 1).trim();
  }
  if (!props['type_']) return null;
  const body = lines.slice(0, Math.max(0, i));
  if (body.length) {
    props.title = unescape(body.shift()!);
    if (body.length && body[0] === '') body.shift();
  }
  props.body = body.join('\n');
  return props;
}

function unescape(value: string): string {
  return value.replace(/\\(n|r|\\)/g, (_m, c: string) => (c === 'n' ? '\n' : c === 'r' ? '\r' : '\\'));
}

function time(value: string | undefined): number {
  if (!value) return 0;
  const t = Date.parse(value);
  return Number.isFinite(t) ? t : 0;
}

function parseJex(entries: { path: string; text: string }[], allPaths: string[]): ParsedExport {
  const out: ParsedExport = { format: 'jex', folders: [], notes: [], resources: new Map(), skipped: [] };
  const tags = new Map<string, string>();
  const noteTags: { noteId: string; tagId: string }[] = [];
  const items: Item[] = [];
  const resourceFiles = new Set(allPaths.filter((p) => p.startsWith('resources/')).map((p) => p.slice(10).replace(/\.[^.]*$/, '')));

  for (const e of entries) {
    if (e.path.includes('/')) continue;
    const item = unserializeItem(e.text);
    if (!item) {
      out.skipped.push({ title: e.path, reason: 'Not a Joplin item.' });
      continue;
    }
    items.push(item);
  }

  for (const item of items) {
    const type = Number(item['type_']);
    const encrypted = item['encryption_applied'] === '1';
    const deleted = Number(item['deleted_time'] || 0) > 0;
    if (type === ItemType.Folder) {
      if (encrypted) out.skipped.push({ title: 'A notebook', reason: 'Encrypted in Joplin. Turn off encryption and export again.' });
      else if (deleted) out.skipped.push({ title: item.title || 'Untitled notebook', reason: "In Joplin's trash." });
      else
        out.folders.push({
          key: item['id']!,
          title: item.title || 'Untitled notebook',
          parentKey: item['parent_id'] || null,
          createdAt: time(item['user_created_time'] || item['created_time']),
        });
    } else if (type === ItemType.Tag) {
      if (!encrypted && !deleted) tags.set(item['id']!, item.title ?? '');
    } else if (type === ItemType.NoteTag) {
      if (item['note_id'] && item['tag_id']) noteTags.push({ noteId: item['note_id'], tagId: item['tag_id'] });
    } else if (type === ItemType.Resource) {
      const id = item['id']!;
      const mime = item['mime'] ?? '';
      const ext = item['file_extension'] ? `.${item['file_extension']}` : '';
      const name = item.title && item.title !== id ? item.title : `${id.slice(0, 8)}${ext}`;
      out.resources.set(id, { id, name, image: mime.startsWith('image/') || resourceFiles.has(id) && /\.(png|jpe?g|gif|webp|svg)$/i.test(name) });
    }
  }

  const folderIds = new Set(out.folders.map((f) => f.key));
  for (const f of out.folders) if (f.parentKey && !folderIds.has(f.parentKey)) f.parentKey = null;

  const tagsByNote = new Map<string, string[]>();
  for (const { noteId, tagId } of noteTags) {
    const tag = tags.get(tagId);
    if (tag === undefined) continue;
    tagsByNote.set(noteId, [...(tagsByNote.get(noteId) ?? []), tag]);
  }

  for (const item of items) {
    if (Number(item['type_']) !== ItemType.Note) continue;
    const title = item.title ?? '';
    if (item['encryption_applied'] === '1') {
      out.skipped.push({ title: 'A note', reason: 'Encrypted in Joplin. Turn off encryption and export again.' });
      continue;
    }
    if (Number(item['deleted_time'] || 0) > 0) {
      out.skipped.push({ title: title || 'Untitled', reason: "In Joplin's trash." });
      continue;
    }
    if (item['is_conflict'] === '1') {
      out.skipped.push({ title: title || 'Untitled', reason: 'A Joplin sync conflict copy.' });
      continue;
    }
    const created = time(item['user_created_time'] || item['created_time']);
    const isTodo = item['is_todo'] === '1';
    out.notes.push({
      key: item['id']!,
      title,
      body: item.body ?? '',
      html: item['markup_language'] === '2',
      folderKey: item['parent_id'] && folderIds.has(item['parent_id']) ? item['parent_id'] : null,
      tags: tagsByNote.get(item['id']!) ?? [],
      createdAt: created,
      updatedAt: time(item['user_updated_time'] || item['updated_time']) || created,
      todo: isTodo ? { done: Number(item['todo_completed'] || 0) > 0 } : null,
      path: `${item['id']}.md`,
    });
  }
  return out;
}

// ---- Markdown export -------------------------------------------------------------

function parseMarkdownExport(entries: { path: string; text: string }[], allPaths: string[]): ParsedExport {
  const out: ParsedExport = { format: 'markdown', folders: [], notes: [], resources: new Map(), skipped: [] };
  // The web app keeps the name of the folder that was picked; drop it.
  const firstParts = new Set(allPaths.map((p) => (p.includes('/') ? p.split('/')[0] : '')));
  const strip = firstParts.size === 1 && !firstParts.has('') ? [...firstParts][0]!.length + 1 : 0;

  for (const p of allPaths) {
    const rel = p.slice(strip);
    if (/(^|\/)_resources\//.test(rel)) {
      const name = rel.split('/').pop()!;
      out.resources.set(rel, { id: rel, name, image: /\.(png|jpe?g|gif|webp|svg|bmp|heic|avif)$/i.test(name) });
    }
  }

  const folders = new Map<string, SourceFolder>();
  const folderFor = (dir: string): string | null => {
    if (!dir) return null;
    const existing = folders.get(dir);
    if (existing) return existing.key;
    const parts = dir.split('/');
    const parentKey = folderFor(parts.slice(0, -1).join('/'));
    const folder: SourceFolder = { key: dir, title: parts[parts.length - 1]!, parentKey, createdAt: 0 };
    folders.set(dir, folder);
    return folder.key;
  };

  for (const e of entries) {
    const rel = e.path.slice(strip);
    if (/(^|\/)_resources\//.test(rel) || rel.split('/').some((part) => part.startsWith('.'))) continue;
    const dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
    const fileTitle = rel.split('/').pop()!.replace(/\.md$/i, '');
    const { meta, body } = frontMatter(e.text);
    const title = (typeof meta['title'] === 'string' && meta['title']) || fileTitle;
    const created = time(dateString(meta['created']));
    const updated = time(dateString(meta['updated']));
    const tags = Array.isArray(meta['tags']) ? meta['tags'] : typeof meta['tags'] === 'string' ? [meta['tags']] : [];
    const isTodo = meta['completed?'] !== undefined;
    out.notes.push({
      key: rel,
      title,
      body,
      html: false,
      folderKey: folderFor(dir),
      tags: tags.map(String),
      createdAt: created,
      updatedAt: updated || created,
      todo: isTodo ? { done: meta['completed?'] === 'yes' } : null,
      path: rel,
    });
  }
  out.folders = [...folders.values()];
  return out;
}

/** The small YAML subset Joplin writes in front matter: `key: value` and lists of tags. */
export function frontMatter(text: string): { meta: Record<string, string | string[]>; body: string } {
  const normalized = text.replace(/\r\n?/g, '\n').replace(/^﻿/, '');
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(normalized);
  if (!m) return { meta: {}, body: normalized };
  const meta: Record<string, string | string[]> = {};
  let listKey: string | null = null;
  for (const line of m[1]!.split('\n')) {
    const item = /^\s+-\s+(.*)$/.exec(line);
    if (item && listKey) {
      (meta[listKey] as string[]).push(yamlValue(item[1]!));
      continue;
    }
    const kv = /^([^:\s][^:]*):\s*(.*)$/.exec(line);
    if (!kv) continue;
    const key = kv[1]!.trim();
    const value = kv[2]!.trim();
    if (value === '') {
      meta[key] = [];
      listKey = key;
    } else if (value.startsWith('[') && value.endsWith(']')) {
      meta[key] = value.slice(1, -1).split(',').map(yamlValue).filter(Boolean);
      listKey = null;
    } else {
      meta[key] = yamlValue(value);
      listKey = null;
    }
  }
  return { meta, body: normalized.slice(m[0].length) };
}

function yamlValue(value: string): string {
  const v = value.trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
    return v.slice(1, -1).replace(/\\"/g, '"').replace(/''/g, "'");
  }
  return v;
}

/** Joplin writes "2024-01-31 09:15:00Z"; Date.parse wants a T. */
function dateString(value: string | string[] | undefined): string | undefined {
  if (typeof value !== 'string') return undefined;
  return value.replace(/^(\d{4}-\d{2}-\d{2}) (\d)/, '$1T$2');
}

/** A short stable id for Markdown exports, which carry no Joplin ids. */
export function stableKey(text: string): string {
  return createHash('sha256').update(text).digest('base64url').slice(0, 24);
}
