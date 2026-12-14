import { afterEach, describe, expect, it } from 'vitest';
import { getSchema } from '@tiptap/core';
import { Node } from '@tiptap/pm/model';
import { yXmlFragmentToProsemirrorJSON } from '@tiptap/y-tiptap';
import * as Y from 'yjs';
import { DEFAULT_FOLDER_ID, IndexDoc, indexDocName, noteDocName, type ImportPreview, type ImportResult } from '@homejot/shared';
import { noteSchemaExtensions } from '@homejot/shared/editor';
import { readExport, unserializeItem, frontMatter } from '../src/import/joplin';
import { markdownToNote, type PMNode } from '../src/import/markdown';
import { hashtags } from '../src/import/importer';
import { writeTar } from '@homejot/shared';
import { TarReader } from '../src/import/tar';
import { IDS, MEETING_BODY, sampleJex, sampleMarkdownTar } from './fixtures/joplin';
import { TestClient, removeDir, setup, startServer, synced, waitFor } from './helpers';

const schema = getSchema(noteSchemaExtensions());
const noLinks = { resolve: () => null };

async function* chunks(bytes: Uint8Array, size = 700): AsyncIterable<Uint8Array> {
  for (let i = 0; i < bytes.length; i += size) yield bytes.subarray(i, i + size);
}

function find(node: PMNode, type: string): PMNode[] {
  const out = node.type === type ? [node] : [];
  for (const child of node.content ?? []) out.push(...find(child, type));
  return out;
}

describe('tar reader', () => {
  it('reads files split across any chunk boundary and skips the ones not asked for', () => {
    const tar = writeTar([
      { path: 'a.md', data: 'hello' },
      { path: 'resources/big.bin', data: new Uint8Array(5000).fill(7) },
      { path: 'b.md', data: 'x'.repeat(1300) },
    ]);
    for (const size of [1, 511, 512, 513, 4096]) {
      const got: Record<string, string> = {};
      const reader = new TarReader(
        (p) => p.endsWith('.md'),
        (f) => (got[f.path] = new TextDecoder().decode(f.data)),
      );
      for (let i = 0; i < tar.length; i += size) reader.push(tar.subarray(i, i + size));
      reader.end();
      expect(got).toEqual({ 'a.md': 'hello', 'b.md': 'x'.repeat(1300) });
      expect(reader.seen).toEqual(['a.md', 'resources/big.bin', 'b.md']);
    }
  });

  it('refuses a file that is not a tar', () => {
    const reader = new TarReader(() => true, () => {});
    expect(() => reader.push(new TextEncoder().encode('not a tar'.repeat(100)))).toThrow(/not a \.jex/);
  });
});

describe('Joplin items', () => {
  it('reads title, body and properties', () => {
    const item = unserializeItem('My title\n\nLine one\n\nLine three\n\nid: abc\nparent_id: \ntype_: 1')!;
    expect(item.title).toBe('My title');
    expect(item.body).toBe('Line one\n\nLine three');
    expect(item['id']).toBe('abc');
    expect(item['parent_id']).toBe('');
  });

  it('reads front matter with tag lists', () => {
    const { meta, body } = frontMatter('---\ntitle: "A: b"\ntags:\n  - one\n  - two words\n---\n\nBody');
    expect(meta).toEqual({ title: 'A: b', tags: ['one', 'two words'] });
    expect(body).toBe('\nBody');
  });

  it('turns tags into hashtags', () => {
    expect(hashtags(['Important', 'home ideas', 'C++', '2024', 'work/clients'])).toEqual({
      tags: ['important', 'home-ideas', 'c', 'work/clients'],
      rejected: ['2024'],
    });
  });
});

describe('Markdown to note', () => {
  it('converts formatting, checklists, tables and code into a valid note', () => {
    const { doc, warnings, attachments } = markdownToNote('Meeting notes', MEETING_BODY, ['important'], {
      resolve: (href) =>
        href === `:/${IDS.photo}` ? { kind: 'resource', name: 'whiteboard.png', image: true } : null,
    });
    // Valid for the editor, so it opens without being changed.
    expect(() => Node.fromJSON(schema, doc).check()).not.toThrow();
    expect(doc.content![0]).toMatchObject({ type: 'heading', attrs: { level: 1 }, content: [{ text: 'Meeting notes' }] });
    expect(find(doc, 'taskItem').map((n) => n.attrs!['checked'])).toEqual([false, true]);
    expect(find(doc, 'table')).toHaveLength(1);
    expect(find(doc, 'tableHeader')).toHaveLength(2);
    expect(find(doc, 'codeBlock')[0]).toMatchObject({ attrs: { language: 'js' }, content: [{ text: 'const x = 1;' }] });
    expect(find(doc, 'hardBreak').length).toBeGreaterThan(0);
    expect(find(doc, 'blockquote')).toHaveLength(1);
    const text = JSON.stringify(doc);
    expect(text).toContain('"type":"bold"');
    expect(text).toContain('"type":"strike"');
    expect(text).toContain('[Picture not imported: whiteboard.png]');
    expect(attachments).toEqual(['whiteboard.png']);
    // A link to a note that is not in the export stays as its text.
    expect(text).not.toContain(`:/${IDS.groceries}`);
    expect(warnings.join(' ')).toMatch(/small headings/);
    // Tags are a line of hashtags at the end, which is also the paragraph the editor keeps last.
    expect(doc.content!.at(-1)).toMatchObject({ type: 'paragraph', content: [{ text: '#important' }] });
  });

  it('drops a first heading that repeats the title, and ends with a paragraph', () => {
    const { doc } = markdownToNote('Plan', '# Plan\n\n- a\n- b', [], noLinks);
    expect(doc.content!.map((n) => n.type)).toEqual(['heading', 'bulletList', 'paragraph']);
    expect(() => Node.fromJSON(schema, doc).check()).not.toThrow();
  });

  it('splits a list that mixes checkboxes and bullets', () => {
    const { doc, warnings } = markdownToNote('T', '- [ ] a\n- b\n- [x] c', [], noLinks);
    expect(doc.content!.map((n) => n.type)).toEqual(['heading', 'taskList', 'bulletList', 'taskList', 'paragraph']);
    expect(warnings.join(' ')).toMatch(/split/);
  });

  it('keeps every odd input valid', () => {
    const inputs = [
      '',
      '- \n-\n',
      '1. ## heading in a list',
      '> - [ ] task in a quote',
      '<div>raw <b>html</b></div>\n\nafter',
      '| a |\n|---|\n|  |',
      '```\n```',
      'text with <span style="color:red">span</span> and <u>underline</u>',
      '$$\nx^2\n$$',
      '- a\n\n  para\n\n  - b',
    ];
    for (const md of inputs) {
      const { doc } = markdownToNote('Odd', md, [], noLinks);
      expect(() => Node.fromJSON(schema, doc).check(), md).not.toThrow();
    }
  });
});

describe('reading exports', () => {
  it('reads a JEX export, leaving out what cannot be imported', async () => {
    const parsed = await readExport(chunks(sampleJex()));
    expect(parsed.format).toBe('jex');
    expect(parsed.folders.map((f) => f.title).sort()).toEqual(['Home', 'Projects', 'Work']);
    expect(parsed.folders.find((f) => f.title === 'Projects')!.parentKey).toBe(IDS.work);
    expect(parsed.notes.map((n) => n.title).sort()).toEqual(['Clipped page', 'Groceries', 'Meeting notes', 'Renew passport']);
    expect(parsed.notes.find((n) => n.title === 'Groceries')!.tags.sort()).toEqual(['2024', 'home ideas']);
    expect(parsed.skipped.map((s) => s.reason)).toEqual(
      expect.arrayContaining([expect.stringMatching(/conflict/), expect.stringMatching(/Encrypted/), expect.stringMatching(/trash/)]),
    );
    expect(parsed.resources.get(IDS.photo)).toMatchObject({ name: 'whiteboard.png', image: true });
  });

  it('reads a Markdown export folder', async () => {
    const parsed = await readExport(chunks(sampleMarkdownTar()));
    expect(parsed.format).toBe('markdown');
    expect(parsed.folders.map((f) => [f.key, f.parentKey])).toEqual([
      ['Work', null],
      ['Work/Projects', 'Work'],
    ]);
    const plan = parsed.notes.find((n) => n.title === 'Plan')!;
    expect(plan.tags).toEqual(['important', 'q3 goals']);
    expect(plan.createdAt).toBe(Date.parse('2023-03-04T05:06:07Z'));
    expect(parsed.notes.find((n) => n.title === 'Notes')!.folderKey).toBe('Work');
  });
});

describe('import API', () => {
  const cleanup: (() => Promise<void> | void)[] = [];
  afterEach(async () => {
    while (cleanup.length) await cleanup.pop()!();
  });

  async function upload<T>(url: string, token: string, path: string, body?: Uint8Array) {
    const res = await fetch(url + path, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/x-tar' },
      body,
    });
    return { status: res.status, body: (await res.json()) as T };
  }

  async function readIndex(url: string, token: string, userId: string) {
    const client = new TestClient(url, token);
    cleanup.push(() => client.destroy());
    const p = client.open(indexDocName(userId));
    await synced(p);
    return { index: new IndexDoc(p.document), client };
  }

  it('previews, imports, and skips what is already there on a second run', async () => {
    const s = await startServer();
    cleanup.push(() => removeDir(s.dataDir));
    cleanup.push(() => s.stop());
    const { token, user } = await setup(s.url);

    const preview = await upload<ImportPreview>(s.url, token, '/api/import/joplin/preview', sampleJex());
    expect(preview.status).toBe(200);
    expect(preview.body).toMatchObject({
      format: 'jex',
      folders: { new: 3, existing: 0 },
      notes: { new: 4, existing: 0 },
      tags: 2,
      attachments: 1,
    });
    expect(preview.body.skipped).toHaveLength(4);
    expect(preview.body.issues.map((i) => i.title)).toEqual(expect.arrayContaining(['Clipped page', 'Renew passport', 'Groceries']));

    // A preview saves nothing.
    expect(s.store.noteIds(user.id)).toEqual([]);

    const run = await upload<ImportResult>(s.url, token, `/api/import/joplin/${preview.body.id}`);
    expect(run.status).toBe(200);
    expect(run.body).toEqual({ folders: 3, notes: 4, alreadyImported: 0, skipped: 4 });

    const { index, client } = await readIndex(s.url, token, user.id);
    const folders = index.listFolders();
    const byName = (n: string) => folders.find((f) => f.name === n)!;
    expect(byName('Projects').parentId).toBe(byName('Work').id);
    expect(byName('Home').parentId).toBeNull();
    expect(folders.find((f) => f.id === DEFAULT_FOLDER_ID)).toBeTruthy();

    const notes = index.listNotes();
    const meeting = notes.find((n) => n.title === 'Meeting notes')!;
    expect(meeting).toMatchObject({
      folderId: byName('Projects').id,
      tags: ['important'],
      tasks: { done: 1, total: 2 },
      createdAt: Date.parse('2023-03-04T05:06:07.000Z'),
      updatedAt: Date.parse('2024-05-06T07:08:09.000Z'),
      deletedAt: null,
    });
    expect(meeting.snippet).toMatch(/^Agenda for the weekly sync/);
    const groceries = notes.find((n) => n.title === 'Groceries')!;
    expect(groceries.tags).toEqual(['home-ideas']);
    expect(groceries.folderId).toBe(byName('Home').id);

    // The note body is there, and the link to Groceries points at the imported note.
    const doc = client.open(noteDocName(user.id, meeting.id), new Y.Doc());
    await synced(doc);
    await waitFor(() => doc.document.getXmlFragment('default').length > 0);
    const json = yXmlFragmentToProsemirrorJSON(doc.document.getXmlFragment('default'));
    expect(() => Node.fromJSON(schema, json).check()).not.toThrow();
    expect(JSON.stringify(json)).toContain(`"href":"/?v=all&n=${groceries.id}"`);

    // Searchable once stored.
    await waitFor(() => s.store.search(user.id, 'whiteboard').length > 0);

    // Running the same export again changes nothing.
    const again = await upload<ImportPreview>(s.url, token, '/api/import/joplin/preview', sampleJex());
    expect(again.body).toMatchObject({ folders: { new: 0, existing: 3 }, notes: { new: 0, existing: 4 } });
    const rerun = await upload<ImportResult>(s.url, token, `/api/import/joplin/${again.body.id}`);
    expect(rerun.body).toEqual({ folders: 0, notes: 0, alreadyImported: 4, skipped: 4 });
    await waitFor(() => index.listNotes().length === 4);
    expect(index.listFolders()).toHaveLength(4);
  });

  it('imports a Markdown export into nested folders', async () => {
    const s = await startServer();
    cleanup.push(() => removeDir(s.dataDir));
    cleanup.push(() => s.stop());
    const { token, user } = await setup(s.url);
    const preview = await upload<ImportPreview>(s.url, token, '/api/import/joplin/preview', sampleMarkdownTar());
    expect(preview.body).toMatchObject({ format: 'markdown', folders: { new: 2 }, notes: { new: 2 }, tags: 2, attachments: 1 });
    await upload(s.url, token, `/api/import/joplin/${preview.body.id}`);
    const { index } = await readIndex(s.url, token, user.id);
    const plan = index.listNotes().find((n) => n.title === 'Plan')!;
    expect(plan.tags).toEqual(['important', 'q3-goals']);
    expect(index.getFolder(plan.folderId)!.name).toBe('Projects');
  });

  it('says why a bad file cannot be imported, and needs a signed-in device', async () => {
    const s = await startServer();
    cleanup.push(() => removeDir(s.dataDir));
    cleanup.push(() => s.stop());
    const { token } = await setup(s.url);
    const bad = await upload<{ error: string }>(s.url, token, '/api/import/joplin/preview', new Uint8Array(2048).fill(65));
    expect(bad.status).toBe(400);
    expect(bad.body.error).toMatch(/not a \.jex/);
    const expired = await upload<{ error: string }>(s.url, token, '/api/import/joplin/nope');
    expect(expired.status).toBe(404);
    const anon = await upload(s.url, 'wrong', '/api/import/joplin/preview', sampleJex());
    expect(anon.status).toBe(401);
  });
});

describe('tar writer', () => {
  it('keeps long and non-English paths through a pax header', () => {
    const long = `Notebook/${'Sub notebook with a long name/'.repeat(5)}Café ☕ notes.md`;
    const tar = writeTar([{ path: long, data: 'hi' }, { path: 'short.md', data: 'yo' }]);
    const got: string[] = [];
    const reader = new TarReader(() => true, (f) => got.push(`${f.path}=${new TextDecoder().decode(f.data)}`));
    reader.push(tar);
    reader.end();
    expect(got).toEqual([`${long}=hi`, 'short.md=yo']);
  });
});
