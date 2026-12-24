import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { Editor } from '@tiptap/core';
import { COLORS, summarizeNote, type ColorKey } from '@homejot/shared';
import { buildTree, flatten } from '../core/folders';
import { longDate } from '../core/notes-query';
import { SyncService, type NoteHandle } from '../core/sync.service';
import { ViewStateService } from '../core/view-state.service';
import { IconComponent } from '../ui/icon.component';
import { MenuService, type MenuItem } from '../ui/menu';
import { noteExtensions } from './extensions';

const HEX = Object.fromEntries(COLORS.map((c) => [c.key, c.hex])) as Record<string, string>;

@Component({
  selector: 'hj-note-editor',
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="note" [class.deleted]="isDeleted()">
      <div class="note-bar" role="toolbar" aria-label="Note tools">
        @if (state.layout() === 'phone') {
          <button type="button" class="back-btn" (click)="back.emit()" aria-label="Back to notes">
            <hj-icon name="chevron-left" [size]="20" /> Notes
          </button>
        } @else if (sidebarHidden()) {
          <button type="button" class="icon-btn" (click)="showSidebar.emit()" aria-label="Show sidebar" title="Show sidebar">
            <hj-icon name="sidebar" />
          </button>
        }
        @if (!isDeleted()) {
          <div class="tools">
            <button type="button" class="tool text-style" (click)="styleMenu($event)" aria-label="Text style" title="Text style">Aa</button>
            <button type="button" class="tool" [class.on]="active('taskList')" (click)="run('taskList')" aria-label="Checklist" title="Checklist">
              <hj-icon name="checklist" />
            </button>
            <button type="button" class="tool" (click)="run('table')" aria-label="Table" title="Insert table">
              <hj-icon name="table" />
            </button>
            <button type="button" class="tool colors-tool" (click)="colorMenu($event)" [attr.aria-label]="colorButtonLabel()" title="Color labels">
              @for (c of meta()?.colors ?? []; track c) {
                <span class="dot" [style.background]="hex[c]"></span>
              } @empty {
                <span class="dot none"></span>
              }
              <hj-icon name="chevron-down" [size]="12" />
            </button>
          </div>
        }
        <span class="spacer"></span>
        @if (!isDeleted()) {
          @if (state.layout() === 'wide') {
            <button type="button" class="tool" [class.on]="infoOpen()" (click)="toggleInfo.emit()" aria-label="Note info" title="Note info">
              <hj-icon name="info" />
            </button>
          }
          <button
            type="button"
            class="tool"
            [class.on]="meta()?.pinned"
            (click)="togglePin()"
            [attr.aria-label]="meta()?.pinned ? 'Unpin note' : 'Pin note'"
            [title]="meta()?.pinned ? 'Unpin' : 'Pin'"
          >
            <hj-icon name="pin" />
          </button>
        }
        <button type="button" class="tool" (click)="moreMenu($event)" aria-label="More" title="More">
          <hj-icon name="more" />
        </button>
      </div>

      @if (isDeleted()) {
        <div class="deleted-banner" role="status">
          <span>This note is in Recently deleted.</span>
          <button type="button" class="btn" (click)="restore()">Restore</button>
        </div>
      }

      <article class="note-scroll">
        <div class="note-body">
          @if (meta(); as m) {
            <div class="note-meta">
              <span>Edited {{ edited() }}</span>
              <span aria-hidden="true">·</span>
              <span>{{ folderName() }}</span>
              @for (c of m.colors; track c) {
                <span class="meta-color"><span class="dot small" [style.background]="hex[c]"></span>{{ sync.colorNames()[c] }}</span>
              }
              @for (t of m.tags; track t) {
                <button type="button" class="meta-tag" (click)="state.showView({ kind: 'tag', tag: t })">#{{ t }}</button>
              }
            </div>
          }
          @if (downloading()) {
            <p class="note-downloading" role="status">
              {{ sync.online() ? 'Downloading this note…' : 'This note is not on this device yet. It will show when you are back online.' }}
            </p>
          }
          <div #host class="editor-host"></div>
        </div>
      </article>
    </main>
  `,
  host: { class: 'note-host' },
})
export class NoteEditorComponent implements OnDestroy {
  protected readonly sync = inject(SyncService);
  protected readonly state = inject(ViewStateService);
  private readonly menu = inject(MenuService);

  readonly noteId = input.required<string>();
  readonly sidebarHidden = input(false);
  readonly infoOpen = input(false);
  readonly back = output();
  readonly showSidebar = output();
  readonly toggleInfo = output();
  readonly openSettings = output();

  private readonly host = viewChild.required<ElementRef<HTMLElement>>('host');
  protected readonly hex = HEX;
  /** Bumped on every editor transaction so toolbar states refresh. */
  private readonly tick = signal(0);
  /** True while the note's text has not reached this device yet. */
  protected readonly downloading = signal(false);
  private editor: Editor | null = null;
  private handle: NoteHandle | null = null;
  private summaryTimer?: ReturnType<typeof setTimeout>;
  private detach: (() => void) | null = null;

  protected readonly meta = computed(() => this.sync.notes().find((n) => n.id === this.noteId()) ?? null);
  protected readonly isDeleted = computed(() => this.meta()?.deletedAt != null);
  protected readonly folderName = computed(() => {
    const id = this.meta()?.folderId;
    return this.sync.folders().find((f) => f.id === id)?.name ?? '';
  });
  protected readonly edited = computed(() => {
    const m = this.meta();
    if (!m) return '';
    const d = new Date(m.updatedAt);
    const today = new Date();
    const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    return d.toDateString() === today.toDateString() ? `today at ${time}` : longDate(m.updatedAt);
  });
  protected readonly colorButtonLabel = computed(() => {
    const colors = this.meta()?.colors ?? [];
    return colors.length ? `Color labels: ${colors.map((c) => this.sync.colorNames()[c]).join(', ')}` : 'Color labels';
  });

  constructor() {
    effect(() => {
      const id = this.noteId();
      untracked(() => void this.load(id));
    });
    effect(() => {
      const deleted = this.isDeleted();
      this.editor?.setEditable(!deleted);
    });
  }

  ngOnDestroy(): void {
    this.unload();
  }

  private async load(id: string): Promise<void> {
    this.unload();
    const handle = this.sync.open(id);
    this.handle = handle;
    this.downloading.set(true);
    await this.sync.readable(handle);
    if (this.handle !== handle) return;
    this.downloading.set(false);
    const isNew = !summarizeNote(handle.doc).text;

    this.editor = new Editor({
      element: this.host().nativeElement,
      extensions: noteExtensions(handle.doc),
      editable: !this.isDeleted(),
      editorProps: { attributes: { class: 'prose', 'aria-label': 'Note text', spellcheck: 'true' } },
      onTransaction: () => this.tick.update((n) => n + 1),
    });

    const onUpdate = (_u: Uint8Array, origin: unknown) => {
      if (!handle.isLocal(origin)) return;
      clearTimeout(this.summaryTimer);
      this.summaryTimer = setTimeout(() => this.sync.updateSummary(id, handle.doc), 400);
    };
    handle.doc.on('update', onUpdate);
    this.detach = () => handle.doc.off('update', onUpdate);

    if (isNew && this.state.layout() !== 'phone') this.editor.commands.focus('start');
    else if (isNew) setTimeout(() => this.editor?.commands.focus('start'), 50);
  }

  private unload(): void {
    const handle = this.handle;
    const editor = this.editor;
    this.handle = null;
    this.editor = null;
    this.detach?.();
    this.detach = null;
    if (handle) {
      if (this.summaryTimer) {
        clearTimeout(this.summaryTimer);
        this.summaryTimer = undefined;
        this.sync.updateSummary(handle.id, handle.doc);
      }
      this.sync.discardIfEmpty(handle.id, handle.doc);
    }
    editor?.destroy();
    if (handle) this.sync.release(handle);
  }

  // ---- Toolbar ---------------------------------------------------------------

  protected active(name: string, attrs?: Record<string, unknown>): boolean {
    this.tick();
    return this.editor?.isActive(name, attrs) ?? false;
  }

  protected run(command: string): void {
    const chain = this.editor?.chain().focus();
    if (!chain) return;
    switch (command) {
      case 'taskList':
        chain.toggleTaskList().run();
        break;
      case 'table':
        chain.insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();
        break;
    }
  }

  protected styleMenu(event: Event): void {
    const e = this.editor;
    if (!e) return;
    const c = () => e.chain().focus();
    const items: MenuItem[] = [
      { label: 'Heading', checked: e.isActive('heading', { level: 1 }), action: () => c().toggleHeading({ level: 1 }).run() },
      { label: 'Subheading', checked: e.isActive('heading', { level: 2 }), action: () => c().toggleHeading({ level: 2 }).run() },
      { label: 'Small heading', checked: e.isActive('heading', { level: 3 }), action: () => c().toggleHeading({ level: 3 }).run() },
      { label: 'Body', checked: e.isActive('paragraph'), action: () => c().setParagraph().run() },
      { label: 'Bold', icon: 'bold', checked: e.isActive('bold'), separatorBefore: true, action: () => c().toggleBold().run() },
      { label: 'Italic', icon: 'italic', checked: e.isActive('italic'), action: () => c().toggleItalic().run() },
      { label: 'Strikethrough', icon: 'strike', checked: e.isActive('strike'), action: () => c().toggleStrike().run() },
      { label: 'Code', icon: 'code', checked: e.isActive('code'), action: () => c().toggleCode().run() },
      { label: 'Bulleted list', icon: 'list', checked: e.isActive('bulletList'), separatorBefore: true, action: () => c().toggleBulletList().run() },
      { label: 'Numbered list', icon: 'list-ordered', checked: e.isActive('orderedList'), action: () => c().toggleOrderedList().run() },
      { label: 'Quote', icon: 'quote', checked: e.isActive('blockquote'), action: () => c().toggleBlockquote().run() },
      { label: 'Code block', icon: 'code', checked: e.isActive('codeBlock'), action: () => c().toggleCodeBlock().run() },
    ];
    this.menu.open(event.currentTarget, items, 'Text style');
  }

  protected colorMenu(event: Event): void {
    const m = this.meta();
    if (!m) return;
    const items: MenuItem[] = COLORS.map((c) => ({
      label: this.sync.colorNames()[c.key],
      swatch: c.hex,
      checked: m.colors.includes(c.key),
      action: () => this.sync.index.toggleColor(m.id, c.key as ColorKey),
    }));
    items.push({ label: 'Rename colors…', icon: 'edit', separatorBefore: true, action: () => this.openSettings.emit() });
    this.menu.open(event.currentTarget, items, 'Color labels');
  }

  protected togglePin(): void {
    const m = this.meta();
    if (m) this.sync.index.updateNote(m.id, { pinned: !m.pinned });
  }

  protected moreMenu(event: Event): void {
    const anchor = event.currentTarget;
    const m = this.meta();
    if (!m) return;
    if (m.deletedAt) {
      this.menu.open(
        event.currentTarget,
        [
          { label: 'Restore', icon: 'restore', action: () => this.restore() },
          { label: 'Delete now', icon: 'trash', danger: true, action: () => this.purge() },
        ],
        'Note options',
      );
      return;
    }
    const items: MenuItem[] = [
      { label: 'Copy as text', icon: 'copy', action: () => void this.copy() },
      { label: 'Move to folder…', icon: 'move', action: () => this.moveMenu(anchor) },
      { label: 'Delete note', icon: 'trash', danger: true, separatorBefore: true, action: () => this.trash() },
    ];
    this.menu.open(event.currentTarget, items, 'Note options');
  }

  private moveMenu(anchor: EventTarget | null): void {
    const m = this.meta();
    if (!m) return;
    const items: MenuItem[] = flatten(buildTree(this.sync.folders())).map((n) => ({
      label: n.folder.name,
      icon: 'folder',
      depth: n.depth,
      checked: n.folder.id === m.folderId,
      action: () => this.sync.index.moveNote(m.id, n.folder.id),
    }));
    this.menu.open(anchor, items, 'Move to folder');
  }

  async copy(): Promise<void> {
    const doc = this.handle?.doc;
    if (doc) await navigator.clipboard.writeText(summarizeNote(doc).text);
  }

  private trash(): void {
    const m = this.meta();
    if (!m) return;
    this.sync.index.trashNote(m.id);
    this.state.openNote(null);
  }

  protected restore(): void {
    const m = this.meta();
    if (m) this.sync.index.restoreNote(m.id);
  }

  private purge(): void {
    const m = this.meta();
    if (!m || !confirm('Delete this note now? This cannot be undone.')) return;
    this.state.openNote(null);
    this.sync.index.purgeNote(m.id);
  }
}
