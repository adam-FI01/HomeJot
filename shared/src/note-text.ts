import * as Y from 'yjs';
import { NOTE_FRAGMENT, type TaskCount } from './model';

/** What the note list, search and hashtags need from a note's body. */
export interface NoteSummary {
  title: string;
  snippet: string;
  /** All text, one block per line, for full-text search and copying. */
  text: string;
  /** The text after the title. */
  body: string;
  tags: string[];
  tasks: TaskCount;
}

const SNIPPET_LENGTH = 160;
/** Block nodes whose text starts a new line. */
const BLOCKS = new Set(['paragraph', 'heading', 'codeBlock', 'blockquote', 'tableCell', 'tableHeader']);
const TAG_RE = /(?:^|[\s(])#([\p{L}\p{N}_][\p{L}\p{N}_/-]{0,49})/gu;

/** Reads a note document's ProseMirror fragment into plain text and counts. */
export function summarizeNote(doc: Y.Doc): NoteSummary {
  return summarizeFragment(doc.getXmlFragment(NOTE_FRAGMENT));
}

export function summarizeFragment(fragment: Y.XmlFragment): NoteSummary {
  const lines: string[] = [];
  const tagSource: string[] = [];
  const tasks: TaskCount = { done: 0, total: 0 };

  const walk = (node: Y.XmlElement | Y.XmlText | Y.XmlHook, inCode: boolean): string => {
    if (node instanceof Y.XmlText) {
      return node
        .toDelta()
        .map((op: { insert?: unknown }) => (typeof op.insert === 'string' ? op.insert : ''))
        .join('');
    }
    if (!(node instanceof Y.XmlElement)) return '';
    const name = node.nodeName;
    if (name === 'taskItem') {
      tasks.total++;
      const checked: unknown = node.getAttribute('checked');
      if (checked === true || checked === 'true') tasks.done++;
    }
    if (name === 'hardBreak') return '\n';
    const code = inCode || name === 'codeBlock';
    if (BLOCKS.has(name)) {
      const text = node
        .toArray()
        .map((child) => walk(child as Y.XmlElement | Y.XmlText, code))
        .join('');
      for (const line of text.split('\n')) {
        lines.push(line);
        if (!code) tagSource.push(line);
      }
      return '';
    }
    for (const child of node.toArray()) walk(child as Y.XmlElement | Y.XmlText, code);
    return '';
  };

  for (const child of fragment.toArray()) walk(child as Y.XmlElement | Y.XmlText, false);

  const nonEmpty = lines.map((l) => l.trim()).filter(Boolean);
  const title = (nonEmpty[0] ?? '').slice(0, 200);
  const bodyLines = nonEmpty.slice(1);
  const body = bodyLines.join('\n');
  const snippet = bodyLines.join(' ').slice(0, SNIPPET_LENGTH);
  return { title, snippet, text: nonEmpty.join('\n'), body, tags: extractTags(tagSource.join('\n')), tasks };
}

/** Hashtags in text: lower case, without the #, in first-seen order. Pure numbers (#1) are not tags. */
export function extractTags(text: string): string[] {
  const seen = new Set<string>();
  for (const match of text.matchAll(TAG_RE)) {
    const tag = match[1]!.toLowerCase().replace(/[/-]+$/, '');
    if (!tag || /^\d+$/.test(tag)) continue;
    seen.add(tag);
  }
  return [...seen];
}
