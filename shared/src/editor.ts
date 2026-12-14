import type { Extensions } from '@tiptap/core';
import Document from '@tiptap/extension-document';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { TableKit } from '@tiptap/extension-table';
import StarterKit from '@tiptap/starter-kit';

/** As in Apple Notes, the first line of every note is its title. */
const NoteDocument = Document.extend({ content: 'heading block*' });

/** Heading levels the editor offers: Heading, Subheading and Small heading. */
export const HEADING_LEVELS = [1, 2, 3] as const;

/**
 * The editor extensions that define what a note can hold. The web app adds its
 * own (placeholder, sync) on top; the server uses the same list to build notes
 * that the editor opens unchanged, for example when importing from Joplin.
 */
export function noteSchemaExtensions(opts: { readOnlyTicks?: boolean } = {}): Extensions {
  return [
    NoteDocument,
    StarterKit.configure({
      document: false,
      // Yjs keeps its own undo history, per device.
      undoRedo: false,
      heading: { levels: [...HEADING_LEVELS] },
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
  ];
}
