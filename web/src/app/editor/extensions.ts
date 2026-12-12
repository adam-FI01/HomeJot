import type { Extensions } from '@tiptap/core';
import Collaboration from '@tiptap/extension-collaboration';
import Document from '@tiptap/extension-document';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { TableKit } from '@tiptap/extension-table';
import { Placeholder } from '@tiptap/extensions';
import StarterKit from '@tiptap/starter-kit';
import { NOTE_FRAGMENT } from '@homejot/shared';
import type * as Y from 'yjs';

/** As in Apple Notes, the first line of every note is its title. */
const NoteDocument = Document.extend({ content: 'heading block*' });

export function noteExtensions(doc: Y.Doc, opts: { readOnlyTicks?: boolean } = {}): Extensions {
  return [
    NoteDocument,
    StarterKit.configure({
      document: false,
      // Yjs keeps its own undo history, per device.
      undoRedo: false,
      heading: { levels: [1, 2, 3] },
      trailingNode: { node: 'paragraph' },
      link: { openOnClick: true, autolink: true, defaultProtocol: 'https' },
    }),
    TaskList,
    TaskItem.configure({
      nested: true,
      // Quick view is read-only but still lets you tick a checklist.
      onReadOnlyChecked: opts.readOnlyTicks ? () => true : undefined,
    }),
    TableKit.configure({ table: { resizable: false } }),
    Placeholder.configure({
      placeholder: ({ pos }) => (pos === 0 ? 'Title' : 'Start writing'),
      includeChildren: false,
    }),
    Collaboration.configure({ document: doc, field: NOTE_FRAGMENT }),
  ];
}
