import type { NoteMeta } from '@homejot/shared';
import { groupNotes, inView, paramToView, searchNotes, viewToParam } from './notes-query';
import { buildTree } from './folders';

function note(id: string, patch: Partial<NoteMeta> = {}): NoteMeta {
  return {
    id,
    folderId: 'notes',
    title: id,
    snippet: '',
    pinned: false,
    colors: [],
    tags: [],
    tasks: { done: 0, total: 0 },
    createdAt: 0,
    updatedAt: 0,
    deletedAt: null,
    ...patch,
  };
}

describe('views', () => {
  it('round-trips through the URL', () => {
    for (const v of ['all', 'deleted', 'f:abc', 'c:red', 't:todo']) {
      expect(viewToParam(paramToView(v)!)).toBe(v);
    }
    expect(paramToView('x:1')).toBeNull();
  });

  it('keeps deleted notes out of every view but Recently deleted', () => {
    const gone = note('a', { deletedAt: 1, colors: ['red'] });
    expect(inView(gone, { kind: 'color', color: 'red' })).toBe(false);
    expect(inView(gone, { kind: 'deleted' })).toBe(true);
  });
});

describe('searchNotes', () => {
  it('needs every word, ranks title matches first and ignores accents', () => {
    const texts = new Map([['b', 'Café on the corner, Joplin notes']]);
    const notes = [note('a', { title: 'Joplin export' }), note('b', { title: 'Lunch' }), note('c', { title: 'Other' })];
    expect(searchNotes(notes, texts, 'joplin').map((n) => n.id)).toEqual(['a', 'b']);
    expect(searchNotes(notes, texts, 'cafe joplin').map((n) => n.id)).toEqual(['b']);
  });
});

describe('groupNotes', () => {
  it('puts pinned notes first, then by date', () => {
    const now = new Date(2026, 11, 12, 12);
    const day = 86_400_000;
    const groups = groupNotes(
      [
        note('today', { updatedAt: now.getTime() - 1000 }),
        note('pinned', { pinned: true, updatedAt: now.getTime() - 40 * day }),
        note('yesterday', { updatedAt: now.getTime() - day }),
        note('week', { updatedAt: now.getTime() - 3 * day }),
      ],
      now,
    );
    expect(groups.map((g) => g.label)).toEqual(['Pinned', 'Today', 'Yesterday', 'Previous 7 days']);
  });
});

describe('buildTree', () => {
  it('nests folders, Notes first then A to Z, and survives a broken parent link', () => {
    const tree = buildTree([
      { id: 'b', name: 'Beta', parentId: null, createdAt: 0 },
      { id: 'notes', name: 'Notes', parentId: null, createdAt: 0 },
      { id: 'a', name: 'Alpha', parentId: null, createdAt: 0 },
      { id: 'a1', name: 'Child', parentId: 'a', createdAt: 0 },
      { id: 'lost', name: 'Orphan', parentId: 'missing', createdAt: 0 },
    ]);
    expect(tree.map((n) => n.folder.id)).toEqual(['notes', 'a', 'b', 'lost']);
    expect(tree[1]!.children[0]!.folder.id).toBe('a1');
  });
});
