import type { Folder } from '@homejot/shared';
import { DEFAULT_FOLDER_ID } from '@homejot/shared';

export interface FolderNode {
  folder: Folder;
  depth: number;
  children: FolderNode[];
}

/** Builds the sidebar tree: the default folder first, then A to Z at each level. */
export function buildTree(folders: Folder[]): FolderNode[] {
  const byParent = new Map<string | null, Folder[]>();
  const ids = new Set(folders.map((f) => f.id));
  for (const f of folders) {
    const parent = f.parentId && ids.has(f.parentId) ? f.parentId : null;
    byParent.set(parent, [...(byParent.get(parent) ?? []), f]);
  }
  const sort = (list: Folder[]) =>
    [...list].sort((a, b) =>
      a.id === DEFAULT_FOLDER_ID ? -1 : b.id === DEFAULT_FOLDER_ID ? 1 : a.name.localeCompare(b.name, undefined, { numeric: true }),
    );
  const seen = new Set<string>();
  const build = (parent: string | null, depth: number): FolderNode[] =>
    sort(byParent.get(parent) ?? [])
      .filter((f) => !seen.has(f.id) && seen.add(f.id))
      .map((folder) => ({ folder, depth, children: build(folder.id, depth + 1) }));
  return build(null, 0);
}

/** Every folder in tree order, for "Move to" pickers. */
export function flatten(nodes: FolderNode[]): FolderNode[] {
  return nodes.flatMap((n) => [n, ...flatten(n.children)]);
}
