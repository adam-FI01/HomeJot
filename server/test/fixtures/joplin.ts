import { writeTar } from '../../src/import/tar';

/**
 * A small, made-up Joplin export, written the way Joplin writes a .jex file:
 * one item file per note, notebook, tag, tag link and attachment, plus the
 * attachment files under resources/. No real notes.
 */

export const IDS = {
  work: 'a0000000000000000000000000000001',
  projects: 'a0000000000000000000000000000002',
  home: 'a0000000000000000000000000000003',
  trashedFolder: 'a0000000000000000000000000000004',
  meeting: 'b0000000000000000000000000000001',
  groceries: 'b0000000000000000000000000000002',
  conflict: 'b0000000000000000000000000000003',
  encrypted: 'b0000000000000000000000000000004',
  html: 'b0000000000000000000000000000005',
  todo: 'b0000000000000000000000000000006',
  trashed: 'b0000000000000000000000000000007',
  photo: 'c0000000000000000000000000000001',
  tagImportant: 'd0000000000000000000000000000001',
  tagHome: 'd0000000000000000000000000000002',
  tagYear: 'd0000000000000000000000000000003',
};

const CREATED = '2023-03-04T05:06:07.000Z';
const UPDATED = '2024-05-06T07:08:09.000Z';

function item(title: string | null, body: string | null, props: Record<string, string | number>): string {
  const lines: string[] = [];
  if (title !== null) lines.push(title, '');
  if (body !== null) lines.push(body, '');
  for (const [k, v] of Object.entries(props)) lines.push(`${k}: ${v}`);
  return lines.join('\n');
}

function folder(id: string, title: string, parent: string, extra: Record<string, string | number> = {}) {
  return item(title, null, {
    id,
    created_time: CREATED,
    updated_time: CREATED,
    user_created_time: CREATED,
    user_updated_time: CREATED,
    encryption_cipher_text: '',
    encryption_applied: 0,
    parent_id: parent,
    is_shared: 0,
    share_id: '',
    deleted_time: 0,
    ...extra,
    type_: 2,
  });
}

function note(id: string, title: string, body: string, parent: string, extra: Record<string, string | number> = {}) {
  return item(title, body, {
    id,
    parent_id: parent,
    created_time: CREATED,
    updated_time: UPDATED,
    is_conflict: 0,
    latitude: '0.00000000',
    longitude: '0.00000000',
    altitude: '0.0000',
    author: '',
    source_url: '',
    is_todo: 0,
    todo_due: 0,
    todo_completed: 0,
    source: 'joplin-desktop',
    source_application: 'net.cozic.joplin-desktop',
    application_data: '',
    order: 0,
    user_created_time: CREATED,
    user_updated_time: UPDATED,
    encryption_cipher_text: '',
    encryption_applied: 0,
    markup_language: 1,
    is_shared: 0,
    share_id: '',
    conflict_original_id: '',
    master_key_id: '',
    user_data: '',
    deleted_time: 0,
    ...extra,
    type_: 1,
  });
}

function tag(id: string, title: string) {
  return item(title, null, { id, created_time: CREATED, updated_time: CREATED, encryption_applied: 0, parent_id: '', type_: 5 });
}

function noteTag(id: string, noteId: string, tagId: string) {
  return item(null, null, { id, note_id: noteId, tag_id: tagId, created_time: CREATED, encryption_applied: 0, type_: 6 });
}

export const MEETING_BODY = [
  'Agenda for the **weekly** sync with _the team_.',
  'Second line ~~old~~ and `inline code`.',
  '',
  '## Action items',
  '',
  '- [ ] Send the summary',
  '- [x] Book the room',
  '',
  '| Who | What |',
  '| --- | ---: |',
  '| Sam | Slides |',
  '',
  '```js',
  'const x = 1;',
  '```',
  '',
  `See [the groceries](:/${IDS.groceries}) and ![whiteboard](:/${IDS.photo}).`,
  '',
  '#### Small print',
  '',
  '> Quoted text',
].join('\n');

export function sampleJex(): Uint8Array {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
  const files: { path: string; data: Uint8Array | string }[] = [
    { path: `${IDS.work}.md`, data: folder(IDS.work, 'Work', '') },
    { path: `${IDS.projects}.md`, data: folder(IDS.projects, 'Projects', IDS.work) },
    { path: `${IDS.home}.md`, data: folder(IDS.home, 'Home', '') },
    { path: `${IDS.trashedFolder}.md`, data: folder(IDS.trashedFolder, 'Old stuff', '', { deleted_time: 1700000000000 }) },
    { path: `${IDS.meeting}.md`, data: note(IDS.meeting, 'Meeting notes', MEETING_BODY, IDS.projects) },
    {
      path: `${IDS.groceries}.md`,
      data: note(IDS.groceries, 'Groceries', '- [ ] Milk\n- [x] Bread\n- Remember the bags\n\n1. First\n2. Second', IDS.home),
    },
    { path: `${IDS.conflict}.md`, data: note(IDS.conflict, 'Groceries', 'conflict copy', IDS.home, { is_conflict: 1 }) },
    {
      path: `${IDS.encrypted}.md`,
      data: note(IDS.encrypted, '', '', IDS.work, { encryption_applied: 1, encryption_cipher_text: 'JED01…' }),
    },
    {
      path: `${IDS.html}.md`,
      data: note(IDS.html, 'Clipped page', '<h1>Article</h1><p>Some <b>clipped</b> text &amp; more.</p>', IDS.work, {
        markup_language: 2,
      }),
    },
    { path: `${IDS.todo}.md`, data: note(IDS.todo, 'Renew passport', 'Before June.', IDS.home, { is_todo: 1, todo_completed: 1700000000000 }) },
    { path: `${IDS.trashed}.md`, data: note(IDS.trashed, 'Thrown away', 'gone', IDS.home, { deleted_time: 1700000000000 }) },
    {
      path: `${IDS.photo}.md`,
      data: item('whiteboard.png', null, {
        id: IDS.photo,
        mime: 'image/png',
        filename: '',
        created_time: CREATED,
        updated_time: CREATED,
        file_extension: 'png',
        encryption_applied: 0,
        size: png.length,
        type_: 4,
      }),
    },
    { path: `resources/${IDS.photo}.png`, data: png },
    { path: `${IDS.tagImportant}.md`, data: tag(IDS.tagImportant, 'Important') },
    { path: `${IDS.tagHome}.md`, data: tag(IDS.tagHome, 'home ideas') },
    { path: `${IDS.tagYear}.md`, data: tag(IDS.tagYear, '2024') },
    { path: 'e0000000000000000000000000000001.md', data: noteTag('e0000000000000000000000000000001', IDS.meeting, IDS.tagImportant) },
    { path: 'e0000000000000000000000000000002.md', data: noteTag('e0000000000000000000000000000002', IDS.groceries, IDS.tagHome) },
    { path: 'e0000000000000000000000000000003.md', data: noteTag('e0000000000000000000000000000003', IDS.groceries, IDS.tagYear) },
  ];
  return writeTar(files);
}

/** A Markdown + Front Matter export, as the web app packs a picked folder. */
export function sampleMarkdownTar(): Uint8Array {
  return writeTar([
    {
      path: 'joplin-export/Work/Projects/Plan.md',
      data: '---\ntitle: Plan\nupdated: 2024-05-06 07:08:09Z\ncreated: 2023-03-04 05:06:07Z\ntags:\n  - important\n  - q3 goals\n---\n\n# Plan\n\nSee ![diagram](../../_resources/diagram.png) and [notes](../Notes.md).\n',
    },
    { path: 'joplin-export/Work/Notes.md', data: '# Notes\n\nPlain export without front matter.\n' },
    { path: 'joplin-export/_resources/diagram.png', data: new Uint8Array([1, 2, 3]) },
  ]);
}
