import { Lexer, type Token, type Tokens } from 'marked';
import { HEADING_LEVELS } from '@homejot/shared/editor';

/** ProseMirror JSON, as TipTap reads and writes it. */
export interface PMNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: PMNode[];
  text?: string;
  marks?: PMMark[];
}

export interface PMMark {
  type: string;
  attrs?: Record<string, unknown>;
}

/** What a `:/id` link in a Joplin note points at. */
export type LinkTarget =
  | { kind: 'note'; href: string }
  | { kind: 'resource'; name: string; image: boolean }
  | null;

export interface ConvertContext {
  /** Resolves Joplin's internal links (`:/0123…`) and Markdown export paths (`../_resources/x.png`). */
  resolve(href: string): LinkTarget;
}

export interface Converted {
  doc: PMNode;
  /** Things that did not come across exactly, in words for the person. */
  warnings: string[];
  /** Attachments and images that were replaced by a placeholder. */
  attachments: string[];
}

const MAX_HEADING = HEADING_LEVELS[HEADING_LEVELS.length - 1]!;

/**
 * Converts a Joplin note (Markdown) into a HomeJot note: a title heading, then
 * the body. Joplin turns single line breaks into breaks, so this does too.
 * Tags become hashtags on the last line, which is how HomeJot finds tags.
 */
export function markdownToNote(title: string, markdown: string, tags: string[], ctx: ConvertContext): Converted {
  const state: State = { ctx, warnings: new Set(), attachments: [] };
  const tokens = new Lexer({ gfm: true, breaks: true }).lex(markdown.replace(/\r\n?/g, '\n'));

  let blocks = convertBlocks(tokens, state);
  // Markdown exports start with "# Title"; HomeJot keeps the title as the first line already.
  const first = blocks[0];
  if (first?.type === 'heading' && plainText(first).trim() === title.trim()) blocks = blocks.slice(1);

  const content: PMNode[] = [heading(1, title.trim() ? [textNode(title.trim())] : [])];
  content.push(...blocks);
  if (tags.length) content.push(paragraph([textNode(tags.map((t) => `#${t}`).join(' '))]));
  // The editor always keeps an empty paragraph at the end; adding it here means
  // opening an imported note does not count as an edit.
  if (content[content.length - 1]!.type !== 'paragraph') content.push(paragraph([]));

  return { doc: { type: 'doc', content }, warnings: [...state.warnings], attachments: state.attachments };
}

/** Joplin HTML notes: keep the text, one paragraph per line. */
export function htmlToNote(title: string, html: string, tags: string[], ctx: ConvertContext): Converted {
  const state: State = { ctx, warnings: new Set(['This note was HTML in Joplin. Only its text was kept.']), attachments: [] };
  const withImages = html.replace(/<img\b[^>]*>/gi, (tag) => placeholderFor(tag, state));
  const text = decodeEntities(
    withImages
      .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|h[1-6]|tr|blockquote|pre)>/gi, '\n')
      .replace(/<[^>]+>/g, ''),
  );
  const lines = text
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const md = lines.map(escapeMarkdown).join('\n\n');
  const out = markdownToNote(title, md, tags, ctx);
  return { ...out, warnings: [...state.warnings, ...out.warnings], attachments: [...state.attachments, ...out.attachments] };
}

// ---- Blocks ------------------------------------------------------------------

interface State {
  ctx: ConvertContext;
  warnings: Set<string>;
  attachments: string[];
}

function convertBlocks(tokens: Token[], state: State): PMNode[] {
  const out: PMNode[] = [];
  for (const token of tokens) out.push(...convertBlock(token, state));
  return out;
}

function convertBlock(token: Token, state: State): PMNode[] {
  switch (token.type) {
    case 'space':
    case 'def':
      return [];
    case 'heading': {
      const t = token as Tokens.Heading;
      if (t.depth > MAX_HEADING) state.warnings.add(`Headings smaller than level ${MAX_HEADING} became level ${MAX_HEADING}.`);
      return [heading(Math.min(t.depth, MAX_HEADING), convertInline(t.tokens, [], state))];
    }
    case 'paragraph':
      return [paragraph(convertInline((token as Tokens.Paragraph).tokens, [], state))];
    case 'text': {
      const t = token as Tokens.Text;
      return [paragraph(t.tokens ? convertInline(t.tokens, [], state) : texts(t.text, []))];
    }
    case 'code': {
      const t = token as Tokens.Code;
      return [
        {
          type: 'codeBlock',
          attrs: { language: t.lang?.trim().split(/\s+/)[0] || null },
          content: t.text ? [textNode(t.text)] : [],
        },
      ];
    }
    case 'blockquote': {
      const inner = convertBlocks((token as Tokens.Blockquote).tokens, state);
      return [{ type: 'blockquote', content: inner.length ? inner : [paragraph([])] }];
    }
    case 'hr':
      return [{ type: 'horizontalRule' }];
    case 'list':
      return convertList(token as Tokens.List, state);
    case 'table':
      return [convertTable(token as Tokens.Table, state)];
    case 'html':
      return convertHtmlBlock((token as Tokens.HTML).text, state);
    default:
      // Anything else Markdown can hold is kept as its text.
      if ('raw' in token && typeof token.raw === 'string' && token.raw.trim()) {
        state.warnings.add('Some Markdown the editor has no equivalent for was kept as plain text.');
        return [paragraph(texts(token.raw.trim(), []))];
      }
      return [];
  }
}

function convertList(list: Tokens.List, state: State): PMNode[] {
  // A list that mixes checklist items and plain items becomes one list of each, in order.
  const groups: { task: boolean; items: Tokens.ListItem[] }[] = [];
  for (const item of list.items) {
    const last = groups[groups.length - 1];
    if (last && last.task === item.task) last.items.push(item);
    else groups.push({ task: item.task, items: [item] });
  }
  if (groups.length > 1) state.warnings.add('A list that mixed checkboxes and bullets was split into separate lists.');

  let start = typeof list.start === 'number' ? list.start : 1;
  return groups.map((group) => {
    const items = group.items.map((item) => convertListItem(item, group.task, state));
    if (group.task) return { type: 'taskList', content: items };
    if (list.ordered) {
      const node: PMNode = { type: 'orderedList', attrs: { start }, content: items };
      start += items.length;
      return node;
    }
    return { type: 'bulletList', content: items };
  });
}

function convertListItem(item: Tokens.ListItem, task: boolean, state: State): PMNode {
  const tokens = item.tokens.filter((t) => t.type !== 'checkbox');
  const blocks = convertBlocks(tokens, state);
  // A list item must start with a paragraph.
  if (blocks[0]?.type !== 'paragraph') {
    const lead = blocks[0]?.type === 'heading' ? paragraph(blocks.shift()!.content ?? []) : paragraph([]);
    blocks.unshift(lead);
  }
  return task
    ? { type: 'taskItem', attrs: { checked: Boolean(item.checked) }, content: blocks }
    : { type: 'listItem', content: blocks };
}

function convertTable(table: Tokens.Table, state: State): PMNode {
  const cell = (c: Tokens.TableCell, type: 'tableHeader' | 'tableCell'): PMNode => ({
    type,
    attrs: c.align ? { align: c.align } : {},
    content: [paragraph(convertInline(c.tokens, [], state))],
  });
  const rows: PMNode[] = [{ type: 'tableRow', content: table.header.map((c) => cell(c, 'tableHeader')) }];
  for (const row of table.rows) rows.push({ type: 'tableRow', content: row.map((c) => cell(c, 'tableCell')) });
  return { type: 'table', content: rows };
}

function convertHtmlBlock(html: string, state: State): PMNode[] {
  if (/^<!--[\s\S]*-->\s*$/.test(html.trim())) return [];
  const inline: PMNode[] = [];
  const withImages = html.replace(/<img\b[^>]*>/gi, (tag) => `\u0000${placeholderFor(tag, state)}\u0000`);
  const stripped = withImages.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n').replace(/<[^>]+>/g, '');
  if (stripped.replace(/\u0000[^\u0000]*\u0000/g, '').trim() && /<[a-z]/i.test(html.replace(/<img\b[^>]*>/gi, ''))) {
    state.warnings.add('HTML in the note was removed; its text was kept.');
  }
  const lines = decodeEntities(stripped)
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  return lines.map((line) => {
    inline.length = 0;
    line.split('\u0000').forEach((part, i) => {
      if (!part) return;
      inline.push(i % 2 ? textNode(part, [{ type: 'italic' }]) : textNode(part));
    });
    return paragraph([...inline]);
  });
}

// ---- Inline ------------------------------------------------------------------

function convertInline(tokens: Token[] | undefined, marks: PMMark[], state: State): PMNode[] {
  const out: PMNode[] = [];
  let underline = false;
  for (const token of tokens ?? []) {
    const active = underline ? [...marks, { type: 'underline' }] : marks;
    switch (token.type) {
      case 'text':
      case 'escape': {
        const t = token as Tokens.Text;
        if (t.tokens?.length) out.push(...convertInline(t.tokens, active, state));
        else out.push(...texts(decodeEntities(t.text), active));
        break;
      }
      case 'strong':
        out.push(...convertInline((token as Tokens.Strong).tokens, withMark(active, { type: 'bold' }), state));
        break;
      case 'em':
        out.push(...convertInline((token as Tokens.Em).tokens, withMark(active, { type: 'italic' }), state));
        break;
      case 'del':
        out.push(...convertInline((token as Tokens.Del).tokens, withMark(active, { type: 'strike' }), state));
        break;
      case 'codespan':
        // Code cannot carry other formatting in the editor.
        out.push(...texts(decodeEntities((token as Tokens.Codespan).text), [{ type: 'code' }]));
        break;
      case 'br':
        out.push({ type: 'hardBreak' });
        break;
      case 'link':
        out.push(...convertLink(token as Tokens.Link, active, state));
        break;
      case 'image': {
        const t = token as Tokens.Image;
        out.push(textNode(placeholder(t.href, t.text, state), withMark(active, { type: 'italic' })));
        break;
      }
      case 'html': {
        const raw = (token as Tokens.HTML).text;
        if (/^<u>$/i.test(raw)) underline = true;
        else if (/^<\/u>$/i.test(raw)) underline = false;
        else if (/^<br\s*\/?>$/i.test(raw)) out.push({ type: 'hardBreak' });
        else if (/^<img\b/i.test(raw)) out.push(textNode(placeholderFor(raw, state), withMark(active, { type: 'italic' })));
        else if (!/^<\/?(span|font|mark|sup|sub|small|kbd|ins|s|b|i|em|strong)\b/i.test(raw)) {
          state.warnings.add('HTML in the note was removed; its text was kept.');
        }
        break;
      }
      default:
        if ('raw' in token && typeof token.raw === 'string') out.push(...texts(token.raw, active));
    }
  }
  return mergeTexts(out);
}

function convertLink(link: Tokens.Link, marks: PMMark[], state: State): PMNode[] {
  const target = resolveHref(link.href, state);
  const label = convertInline(link.tokens, marks, state);
  if (target?.kind === 'resource') {
    return [textNode(attachmentPlaceholder(target.name || plainText({ type: 'p', content: label }), target.image, state), withMark(marks, { type: 'italic' }))];
  }
  let href = link.href;
  if (target?.kind === 'note') href = target.href;
  else if (link.href.startsWith(':/')) {
    state.warnings.add('A link to a note that is not in the export was kept as text.');
    return label;
  }
  const mark: PMMark = { type: 'link', attrs: { href } };
  return label.map((n) => (n.type === 'text' ? { ...n, marks: withMark(n.marks ?? [], mark) } : n));
}

function resolveHref(href: string, state: State): LinkTarget {
  try {
    return state.ctx.resolve(decodeURI(href));
  } catch {
    return state.ctx.resolve(href);
  }
}

function placeholderFor(tag: string, state: State): string {
  const src = /\bsrc\s*=\s*["']([^"']*)["']/i.exec(tag)?.[1] ?? '';
  const alt = /\balt\s*=\s*["']([^"']*)["']/i.exec(tag)?.[1] ?? '';
  return placeholder(src, alt, state);
}

function placeholder(href: string, alt: string, state: State): string {
  const target = resolveHref(href, state);
  if (target?.kind === 'resource') return attachmentPlaceholder(target.name, true, state);
  if (/^(https?:|data:)/i.test(href) && !href.startsWith('data:')) {
    state.warnings.add('Pictures from the web were replaced by their link.');
    return `[Picture: ${href}]`;
  }
  return attachmentPlaceholder(alt || href.split('/').pop() || 'picture', true, state);
}

function attachmentPlaceholder(name: string, image: boolean, state: State): string {
  state.attachments.push(name);
  return image ? `[Picture not imported: ${name}]` : `[Attachment not imported: ${name}]`;
}

// ---- Helpers -----------------------------------------------------------------

function heading(level: number, content: PMNode[]): PMNode {
  return { type: 'heading', attrs: { level }, content };
}

function paragraph(content: PMNode[]): PMNode {
  return { type: 'paragraph', content };
}

function textNode(text: string, marks: PMMark[] = []): PMNode {
  return marks.length ? { type: 'text', text, marks } : { type: 'text', text };
}

/** Text with newlines turned into breaks, and no empty text nodes. */
function texts(text: string, marks: PMMark[]): PMNode[] {
  const out: PMNode[] = [];
  text.split('\n').forEach((part, i) => {
    if (i > 0) out.push({ type: 'hardBreak' });
    if (part) out.push(textNode(part, marks));
  });
  return out;
}

function withMark(marks: PMMark[], mark: PMMark): PMMark[] {
  return marks.some((m) => m.type === mark.type) ? marks : [...marks, mark];
}

/** Joins neighbouring text with the same formatting, as the editor stores it. */
function mergeTexts(nodes: PMNode[]): PMNode[] {
  const out: PMNode[] = [];
  for (const n of nodes) {
    const prev = out[out.length - 1];
    if (n.type === 'text' && prev?.type === 'text' && JSON.stringify(prev.marks ?? []) === JSON.stringify(n.marks ?? [])) {
      out[out.length - 1] = { ...prev, text: prev.text! + n.text! };
    } else out.push(n);
  }
  return out;
}

export function plainText(node: PMNode): string {
  if (node.type === 'text') return node.text ?? '';
  return (node.content ?? []).map(plainText).join('');
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', '#39': "'" };

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (whole, name: string) => {
    if (name[0] === '#') {
      const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[name.toLowerCase()] ?? whole;
  });
}

function escapeMarkdown(line: string): string {
  return line.replace(/([\\`*_[\]#<>|~])/g, '\\$1').replace(/^(\d+)\./, '$1\\.').replace(/^([-+])\s/, '\\$1 ');
}
