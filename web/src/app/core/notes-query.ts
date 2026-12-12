import type { ColorKey, NoteMeta } from '@homejot/shared';

/** What the notes list shows. */
export type View =
  | { kind: 'all' }
  | { kind: 'folder'; id: string }
  | { kind: 'color'; color: ColorKey }
  | { kind: 'tag'; tag: string }
  | { kind: 'deleted' };

export function viewToParam(view: View): string {
  switch (view.kind) {
    case 'all':
      return 'all';
    case 'deleted':
      return 'deleted';
    case 'folder':
      return `f:${view.id}`;
    case 'color':
      return `c:${view.color}`;
    case 'tag':
      return `t:${view.tag}`;
  }
}

export function paramToView(param: string | null): View | null {
  if (!param) return null;
  if (param === 'all') return { kind: 'all' };
  if (param === 'deleted') return { kind: 'deleted' };
  const [kind, ...rest] = param.split(':');
  const value = rest.join(':');
  if (!value) return null;
  if (kind === 'f') return { kind: 'folder', id: value };
  if (kind === 'c') return { kind: 'color', color: value as ColorKey };
  if (kind === 't') return { kind: 'tag', tag: value };
  return null;
}

export function sameView(a: View, b: View): boolean {
  return viewToParam(a) === viewToParam(b);
}

export function inView(note: NoteMeta, view: View): boolean {
  if (view.kind === 'deleted') return note.deletedAt !== null;
  if (note.deletedAt !== null) return false;
  switch (view.kind) {
    case 'all':
      return true;
    case 'folder':
      return note.folderId === view.id;
    case 'color':
      return note.colors.includes(view.color);
    case 'tag':
      return note.tags.includes(view.tag);
  }
}

function words(query: string): string[] {
  return query
    .toLocaleLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .split(/\s+/)
    .filter(Boolean);
}

function fold(text: string): string {
  return text.toLocaleLowerCase().normalize('NFKD').replace(/\p{M}/gu, '');
}

/**
 * Searches this device's copy: every word must appear in the title or text.
 * Title matches rank first, then the most recently edited.
 */
export function searchNotes(notes: NoteMeta[], texts: ReadonlyMap<string, string>, query: string): NoteMeta[] {
  const terms = words(query);
  if (!terms.length) return notes;
  const scored: { note: NoteMeta; score: number }[] = [];
  for (const note of notes) {
    const title = fold(note.title);
    const body = fold(`${note.snippet}\n${texts.get(note.id) ?? ''}\n${note.tags.map((t) => '#' + t).join(' ')}`);
    let score = 0;
    let all = true;
    for (const t of terms) {
      if (title.includes(t)) score += title.startsWith(t) ? 3 : 2;
      else if (body.includes(t)) score += 1;
      else {
        all = false;
        break;
      }
    }
    if (all) scored.push({ note, score });
  }
  return scored.sort((a, b) => b.score - a.score || b.note.updatedAt - a.note.updatedAt).map((s) => s.note);
}

export interface NoteGroup {
  label: string;
  pinned?: boolean;
  notes: NoteMeta[];
}

const DAY = 86_400_000;

/** Pinned first, then Today, Yesterday, Previous 7 days, Previous 30 days, months, years. */
export function groupNotes(notes: NoteMeta[], now = new Date(), byDeleted = false): NoteGroup[] {
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const date = (n: NoteMeta) => (byDeleted ? (n.deletedAt ?? n.updatedAt) : n.updatedAt);
  const sorted = [...notes].sort((a, b) => date(b) - date(a));
  const groups: NoteGroup[] = [];
  const add = (label: string, note: NoteMeta, pinned = false) => {
    let g = groups.find((x) => x.label === label);
    if (!g) groups.push((g = { label, pinned, notes: [] }));
    g.notes.push(note);
  };
  for (const n of sorted) {
    if (n.pinned && !byDeleted) {
      add('Pinned', n, true);
      continue;
    }
    const t = date(n);
    const d = new Date(t);
    if (t >= startOfToday) add('Today', n);
    else if (t >= startOfToday - DAY) add('Yesterday', n);
    else if (t >= startOfToday - 7 * DAY) add('Previous 7 days', n);
    else if (t >= startOfToday - 30 * DAY) add('Previous 30 days', n);
    else if (d.getFullYear() === now.getFullYear()) add(d.toLocaleString(undefined, { month: 'long' }), n);
    else add(String(d.getFullYear()), n);
  }
  const pinned = groups.filter((g) => g.pinned);
  return [...pinned, ...groups.filter((g) => !g.pinned)];
}

/** "7:42 PM", "Yesterday", "Friday", "Nov 28", "Nov 28, 2025", as in the note list. */
export function shortDate(time: number, now = new Date()): string {
  const d = new Date(time);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (time >= startOfToday) return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  if (time >= startOfToday - DAY) return 'Yesterday';
  if (time >= startOfToday - 6 * DAY) return d.toLocaleDateString(undefined, { weekday: 'long' });
  if (d.getFullYear() === now.getFullYear()) return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function longDate(time: number): string {
  return new Date(time).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}
