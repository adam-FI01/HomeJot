import { ChangeDetectionStrategy, Component, Injector, afterNextRender, computed, inject, output, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { COLORS, DEFAULT_FOLDER_ID, type ColorKey } from '@homejot/shared';
import { AuthService } from '../core/auth.service';
import { buildTree, type FolderNode } from '../core/folders';
import { sameView, type View } from '../core/notes-query';
import { SyncService } from '../core/sync.service';
import { ViewStateService } from '../core/view-state.service';
import { IconComponent } from '../ui/icon.component';
import { MenuService } from '../ui/menu';
import { SyncStatusComponent } from './sync-status.component';

const EXPANDED_KEY = 'homejot.collapsed';
export const NOTE_DRAG = 'application/x-homejot-note';
const FOLDER_DRAG = 'application/x-homejot-folder';

@Component({
  selector: 'hj-sidebar',
  imports: [IconComponent, SyncStatusComponent, NgTemplateOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <nav class="sidebar" aria-label="Folders">
      <div class="side-head">
        <span class="brand">HomeJot</span>
        <div class="row-actions">
          <button class="icon-btn" type="button" (click)="quickView.emit()" aria-label="Quick view (Ctrl+K)" title="Quick view (Ctrl+K)">
            <hj-icon name="search" [size]="17" />
          </button>
          @if (state.layout() !== 'phone') {
            <button class="icon-btn" type="button" (click)="hide.emit()" aria-label="Hide sidebar" title="Hide sidebar">
              <hj-icon name="sidebar" [size]="17" />
            </button>
          }
        </div>
      </div>

      <div class="side-scroll">
        <div class="tree" role="tree" aria-label="Folders" (dragover)="allowFolderDrop($event, null)" (drop)="drop($event, null)">
          <div class="tree-row" role="treeitem" [class.selected]="isView({ kind: 'all' })" [attr.aria-selected]="isView({ kind: 'all' })">
            <span class="twisty"></span>
            <button type="button" class="tree-link" (click)="show({ kind: 'all' })">
              <hj-icon name="note" [size]="16" />
              <span class="label">All notes</span>
              <span class="count">{{ counts().all }}</span>
            </button>
          </div>
          <ng-template #branch let-nodes>
            @for (node of nodes; track node.folder.id) {
              <div
                class="tree-row"
                role="treeitem"
                [style.padding-left.px]="2 + node.depth * 16"
                [class.selected]="isFolder(node.folder.id)"
                [class.drop-target]="dropTarget() === node.folder.id"
                [attr.aria-selected]="isFolder(node.folder.id)"
                [attr.aria-expanded]="node.children.length ? !collapsed().has(node.folder.id) : null"
                [attr.draggable]="node.folder.id !== defaultId && renaming() !== node.folder.id"
                (dragstart)="dragFolder($event, node.folder.id)"
                (dragover)="allowDrop($event, node.folder.id)"
                (dragleave)="dropTarget.set(null)"
                (drop)="drop($event, node.folder.id)"
              >
                @if (node.children.length) {
                  <button
                    type="button"
                    class="twisty"
                    (click)="toggle(node.folder.id)"
                    [attr.aria-label]="(collapsed().has(node.folder.id) ? 'Show' : 'Hide') + ' folders in ' + node.folder.name"
                  >
                    <hj-icon [name]="collapsed().has(node.folder.id) ? 'chevron-right' : 'chevron-down'" [size]="13" />
                  </button>
                } @else {
                  <span class="twisty"></span>
                }
                @if (renaming() === node.folder.id) {
                  <input
                    class="rename"
                    [value]="node.folder.name"
                    aria-label="Folder name"
                    (keydown.enter)="finishRename(node.folder.id, $any($event.target).value)"
                    (keydown.escape)="renaming.set(null)"
                    (blur)="finishRename(node.folder.id, $any($event.target).value)"
                  />
                } @else {
                  <button type="button" class="tree-link" (click)="show({ kind: 'folder', id: node.folder.id })" (dblclick)="startRename(node.folder.id)">
                    <hj-icon name="folder" [size]="16" />
                    <span class="label">{{ node.folder.name }}</span>
                    <span class="count">{{ counts().byFolder.get(node.folder.id) ?? 0 }}</span>
                  </button>
                  <button type="button" class="icon-btn small row-more" (click)="folderMenu($event, node)" [attr.aria-label]="'Folder options for ' + node.folder.name">
                    <hj-icon name="more" [size]="16" />
                  </button>
                }
              </div>
              @if (node.children.length && !collapsed().has(node.folder.id)) {
                <div role="group">
                  <ng-container *ngTemplateOutlet="branch; context: { $implicit: node.children }" />
                </div>
              }
            }
          </ng-template>
          <ng-container *ngTemplateOutlet="branch; context: { $implicit: tree() }" />
        </div>

        <div class="side-label">Colors</div>
        <div class="color-row">
          @for (c of colors; track c.key) {
            <button
              type="button"
              class="color-btn"
              [class.on]="isView({ kind: 'color', color: c.key })"
              [attr.aria-pressed]="isView({ kind: 'color', color: c.key })"
              [attr.aria-label]="'Show notes labeled ' + sync.colorNames()[c.key]"
              [title]="sync.colorNames()[c.key]"
              (click)="toggleColor(c.key)"
            >
              <span class="dot" [style.background]="c.hex"></span>
            </button>
          }
        </div>

        @if (tags().length) {
          <div class="side-label">Hashtags</div>
          @for (t of tags(); track t.tag) {
            <button type="button" class="side-link" [class.selected]="isView({ kind: 'tag', tag: t.tag })" (click)="show({ kind: 'tag', tag: t.tag })">
              <hj-icon name="hash" [size]="15" />
              <span class="label">{{ t.tag }}</span>
              <span class="count">{{ t.count }}</span>
            </button>
          }
        }

        <button type="button" class="side-link deleted-link" [class.selected]="isView({ kind: 'deleted' })" (click)="show({ kind: 'deleted' })">
          <hj-icon name="trash" [size]="16" />
          <span class="label">Recently deleted</span>
          @if (counts().deleted) {
            <span class="count">{{ counts().deleted }}</span>
          }
        </button>
      </div>

      <div class="side-foot">
        <hj-sync-status />
        <div class="row-actions">
          <button class="icon-btn" type="button" (click)="newFolder(null)" aria-label="New folder" title="New folder">
            <hj-icon name="folder-plus" [size]="17" />
          </button>
          <button class="icon-btn" type="button" (click)="settings.emit()" aria-label="Settings" title="Settings">
            <hj-icon name="settings" [size]="17" />
          </button>
        </div>
      </div>
      @if (version(); as v) {
        <div class="app-version">HomeJot {{ v }}</div>
      }
    </nav>
  `,
  host: { class: 'sidebar-host' },
})
export class SidebarComponent {
  protected readonly sync = inject(SyncService);
  protected readonly state = inject(ViewStateService);
  private readonly menu = inject(MenuService);
  private readonly injector = inject(Injector);
  private readonly auth = inject(AuthService);

  readonly quickView = output();
  readonly settings = output();
  readonly hide = output();
  /** Fired after a list is chosen, so the tablet drawer can close. */
  readonly picked = output();

  /** "v1.0.0" for a release, the raw value (such as "dev") otherwise. */
  protected readonly version = computed(() => {
    const v = this.auth.version();
    return /^\d/.test(v) ? `v${v}` : v;
  });

  constructor() {
    this.auth.loadVersion();
  }

  protected readonly colors = COLORS;
  protected readonly defaultId = DEFAULT_FOLDER_ID;
  protected readonly tree = computed(() => buildTree(this.sync.folders()));
  protected readonly collapsed = signal(new Set<string>(JSON.parse(localStorage.getItem(EXPANDED_KEY) ?? '[]') as string[]));
  protected readonly renaming = signal<string | null>(null);
  protected readonly dropTarget = signal<string | null>(null);

  protected readonly counts = computed(() => {
    const byFolder = new Map<string, number>();
    let all = 0;
    let deleted = 0;
    for (const n of this.sync.notes()) {
      if (n.deletedAt !== null) {
        deleted++;
        continue;
      }
      all++;
      byFolder.set(n.folderId, (byFolder.get(n.folderId) ?? 0) + 1);
    }
    return { all, deleted, byFolder };
  });

  protected readonly tags = computed(() => {
    const counts = new Map<string, number>();
    for (const n of this.sync.notes()) {
      if (n.deletedAt !== null) continue;
      for (const t of n.tags) counts.set(t, (counts.get(t) ?? 0) + 1);
    }
    return [...counts].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
  });

  protected isView(view: View): boolean {
    return sameView(this.state.view(), view) && (this.state.hasView() || view.kind === 'all');
  }

  protected isFolder(id: string): boolean {
    return this.isView({ kind: 'folder', id });
  }

  protected show(view: View): void {
    this.state.showView(view);
    this.picked.emit();
  }

  protected toggleColor(color: ColorKey): void {
    this.show(this.isView({ kind: 'color', color }) ? { kind: 'all' } : { kind: 'color', color });
  }

  protected toggle(id: string): void {
    const next = new Set(this.collapsed());
    if (next.has(id)) next.delete(id);
    else next.add(id);
    this.collapsed.set(next);
    localStorage.setItem(EXPANDED_KEY, JSON.stringify([...next]));
  }

  newFolder(parentId: string | null): void {
    const id = this.sync.index.createFolder('New folder', parentId);
    if (parentId && this.collapsed().has(parentId)) this.toggle(parentId);
    this.startRename(id);
  }

  protected startRename(id: string): void {
    this.renaming.set(id);
    afterNextRender(
      () => {
        const input = document.querySelector<HTMLInputElement>('.tree input.rename');
        input?.focus();
        input?.select();
      },
      { injector: this.injector },
    );
  }

  protected finishRename(id: string, name: string): void {
    if (this.renaming() !== id) return;
    this.renaming.set(null);
    this.sync.index.renameFolder(id, name);
  }

  protected folderMenu(event: Event, node: FolderNode): void {
    const f = node.folder;
    const isDefault = f.id === DEFAULT_FOLDER_ID;
    this.menu.open(
      event.currentTarget,
      [
        { label: 'New note here', icon: 'compose', action: () => this.newNoteIn(f.id) },
        { label: 'New folder inside', icon: 'folder-plus', action: () => this.newFolder(f.id) },
        { label: 'Rename', icon: 'edit', action: () => this.startRename(f.id) },
        {
          label: 'Move to top level',
          icon: 'move',
          disabled: !f.parentId,
          action: () => this.sync.index.moveFolder(f.id, null),
        },
        {
          label: 'Delete folder',
          icon: 'trash',
          danger: true,
          disabled: isDefault,
          separatorBefore: true,
          action: () => this.deleteFolder(f.id, f.name),
        },
      ],
      `Options for ${f.name}`,
    );
  }

  private newNoteIn(folderId: string): void {
    const id = this.sync.createNote(folderId);
    this.state.openNote(id, { kind: 'folder', id: folderId });
    this.picked.emit();
  }

  private deleteFolder(id: string, name: string): void {
    const ids = this.sync.index.descendantFolderIds(id).add(id);
    const notes = this.sync.notes().filter((n) => n.deletedAt === null && ids.has(n.folderId)).length;
    const message = notes
      ? `Delete “${name}”? Its ${notes} note${notes === 1 ? '' : 's'} move to Recently deleted for 30 days.`
      : `Delete “${name}”?`;
    if (!confirm(message)) return;
    if (this.isFolder(id)) this.state.showView({ kind: 'all' });
    this.sync.index.deleteFolder(id);
  }

  // ---- Drag and drop: notes onto folders, folders into folders ----

  protected dragFolder(e: DragEvent, id: string): void {
    e.dataTransfer?.setData(FOLDER_DRAG, id);
    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
  }

  protected allowDrop(e: DragEvent, folderId: string): void {
    const types = e.dataTransfer?.types ?? [];
    if (!types.includes(NOTE_DRAG) && !types.includes(FOLDER_DRAG)) return;
    e.preventDefault();
    e.stopPropagation();
    this.dropTarget.set(folderId);
  }

  protected allowFolderDrop(e: DragEvent, _parent: null): void {
    if (e.dataTransfer?.types.includes(FOLDER_DRAG)) e.preventDefault();
  }

  protected drop(e: DragEvent, folderId: string | null): void {
    e.preventDefault();
    e.stopPropagation();
    this.dropTarget.set(null);
    const note = e.dataTransfer?.getData(NOTE_DRAG);
    const folder = e.dataTransfer?.getData(FOLDER_DRAG);
    if (note && folderId) this.sync.index.moveNote(note, folderId);
    else if (folder && folder !== folderId) this.sync.index.moveFolder(folder, folderId);
  }
}
