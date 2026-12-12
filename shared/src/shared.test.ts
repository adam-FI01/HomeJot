import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { DEFAULT_FOLDER_ID, IndexDoc, extractTags, parseDocName, summarizeNote } from './index';

function sync(a: Y.Doc, b: Y.Doc) {
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a, Y.encodeStateVector(b)));
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b, Y.encodeStateVector(a)));
}

describe('IndexDoc', () => {
  it('creates one default folder even when two devices set up offline', () => {
    const a = new Y.Doc();
    const b = new Y.Doc();
    new IndexDoc(a).ensureDefaults(1);
    new IndexDoc(b).ensureDefaults(2);
    sync(a, b);
    expect(new IndexDoc(a).listFolders().filter((f) => f.id === DEFAULT_FOLDER_ID)).toHaveLength(1);
  });

  it('keeps both changes when two devices edit different fields of a note', () => {
    const a = new Y.Doc();
    const ia = new IndexDoc(a);
    ia.ensureDefaults();
    const id = ia.createNote(DEFAULT_FOLDER_ID, 1);
    const b = new Y.Doc();
    sync(a, b);
    const ib = new IndexDoc(b);
    ia.updateNote(id, { title: 'Groceries' });
    ib.toggleColor(id, 'red');
    sync(a, b);
    expect(ia.getNote(id)).toMatchObject({ title: 'Groceries', colors: ['red'] });
    expect(ib.getNote(id)).toMatchObject({ title: 'Groceries', colors: ['red'] });
  });

  it('builds a folder tree of any depth and refuses cycles', () => {
    const idx = new IndexDoc(new Y.Doc());
    idx.ensureDefaults();
    const a = idx.createFolder('A', null);
    const b = idx.createFolder('B', a);
    const c = idx.createFolder('C', b);
    expect(idx.descendantFolderIds(a)).toEqual(new Set([b, c]));
    expect(idx.moveFolder(a, c)).toBe(false);
    expect(idx.moveFolder(c, null)).toBe(true);
  });

  it('moves notes of a deleted folder tree to Recently deleted and restores them to Notes', () => {
    const idx = new IndexDoc(new Y.Doc());
    idx.ensureDefaults();
    const a = idx.createFolder('A', null);
    const b = idx.createFolder('B', a);
    const n = idx.createNote(b, 1);
    expect(idx.deleteFolder(a, 5)).toBe(true);
    expect(idx.getFolder(b)).toBeNull();
    expect(idx.getNote(n)).toMatchObject({ deletedAt: 5, folderId: DEFAULT_FOLDER_ID });
    idx.restoreNote(n);
    expect(idx.getNote(n)?.deletedAt).toBeNull();
    expect(idx.deleteFolder(DEFAULT_FOLDER_ID)).toBe(false);
  });

  it('renames colors and falls back to the default name', () => {
    const idx = new IndexDoc(new Y.Doc());
    idx.setColorName('red', 'Urgent');
    expect(idx.colorName('red')).toBe('Urgent');
    idx.setColorName('red', '  ');
    expect(idx.colorName('red')).toBe('Red');
  });
});

describe('summarizeNote', () => {
  it('reads the title, snippet, tags and checklist counts', () => {
    const doc = new Y.Doc();
    const frag = doc.getXmlFragment('default');
    const heading = new Y.XmlElement('heading');
    heading.insert(0, [new Y.XmlText('Switch to HomeJot')]);
    const para = new Y.XmlElement('paragraph');
    para.insert(0, [new Y.XmlText('Run both apps #todo and #Pi for #2 weeks')]);
    const list = new Y.XmlElement('taskList');
    const done = new Y.XmlElement('taskItem');
    done.setAttribute('checked', true as unknown as string);
    const p1 = new Y.XmlElement('paragraph');
    p1.insert(0, [new Y.XmlText('Export')]);
    done.insert(0, [p1]);
    const open = new Y.XmlElement('taskItem');
    const p2 = new Y.XmlElement('paragraph');
    p2.insert(0, [new Y.XmlText('Import')]);
    open.insert(0, [p2]);
    list.insert(0, [done, open]);
    const code = new Y.XmlElement('codeBlock');
    code.insert(0, [new Y.XmlText('# not a tag')]);
    frag.insert(0, [heading, para, list, code]);

    const s = summarizeNote(doc);
    expect(s.title).toBe('Switch to HomeJot');
    expect(s.snippet).toContain('Run both apps');
    expect(s.tags).toEqual(['todo', 'pi']);
    expect(s.tasks).toEqual({ done: 1, total: 2 });
    expect(s.text.split('\n')).toEqual(['Switch to HomeJot', 'Run both apps #todo and #Pi for #2 weeks', 'Export', 'Import', '# not a tag']);
  });

  it('ignores URL fragments and pure numbers', () => {
    expect(extractTags('see https://x.y/#anchor and #1 but #ok-tag')).toEqual(['ok-tag']);
  });
});

describe('parseDocName', () => {
  it('accepts only index and note names', () => {
    expect(parseDocName('u1/index')).toEqual({ kind: 'index', userId: 'u1' });
    expect(parseDocName('u1/note/abc')).toEqual({ kind: 'note', userId: 'u1', noteId: 'abc' });
    expect(parseDocName('u1/../index')).toBeNull();
    expect(parseDocName('u1/other')).toBeNull();
  });
});
