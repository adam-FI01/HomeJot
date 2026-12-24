import type { Extensions } from '@tiptap/core';
import Collaboration from '@tiptap/extension-collaboration';
import { Placeholder } from '@tiptap/extensions';
import { NOTE_FRAGMENT } from '@homejot/shared';
import { noteSchemaExtensions } from '@homejot/shared/editor';
import type * as Y from 'yjs';

export function noteExtensions(doc: Y.Doc, opts: { readOnlyTicks?: boolean } = {}): Extensions {
  return [
    ...noteSchemaExtensions(opts),
    Placeholder.configure({
      placeholder: ({ pos }) => (pos === 0 ? 'Title' : 'Start writing'),
      includeChildren: false,
    }),
    Collaboration.configure({ document: doc, field: NOTE_FRAGMENT }),
  ];
}
