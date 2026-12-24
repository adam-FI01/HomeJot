import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  afterNextRender,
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
import { COLORS, summarizeNote, type NoteMeta } from '@homejot/shared';
import { searchNotes, shortDate } from '../core/notes-query';
import { SyncService, type NoteHandle } from '../core/sync.service';
import { noteExtensions } from '../editor/extensions';
import { IconComponent } from '../ui/icon.component';

const HEX = Object.fromEntries(COLORS.map((c) => [c.key, c.hex])) as Record<string, string>;

/** A read-only view of one note in which checklist items can still be ticked. */
@Component({
  selector: 'hj-quick-preview',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<div #host class="qv-preview-body"></div>`,
})
export class QuickPreviewComponent implements OnDestroy {
  private readonly sync = inject(SyncService);
  readonly noteId = input.required<string>();
  private readonly host = viewChild.required<ElementRef<HTMLElement>>('host');
  private editor: Editor | null = null;
  private handle: NoteHandle | null = null;
  private summaryTimer?: ReturnType<typeof setTimeout>;
  private detach: (() => void) | null = null;

  constructor() {
    effect(() => {
      const id = this.noteId();
      untracked(() => void this.load(id));
    });
  }

  ngOnDestroy(): void {
    this.unload();
  }

  text(): string {
    return this.handle ? summarizeNote(this.handle.doc).text : this.sync.textOf(this.noteId());
  }

  private async load(id: string): Promise<void> {
    this.unload();
    const handle = this.sync.open(id);
    this.handle = handle;
    await this.sync.readable(handle);
    if (this.handle !== handle) return;
    this.editor = new Editor({
      element: this.host().nativeElement,
      extensions: noteExtensions(handle.doc, { readOnlyTicks: true }),
      editable: false,
      editorProps: { attributes: { class: 'prose', 'aria-label': 'Note preview' } },
    });
    const onUpdate = (_u: Uint8Array, origin: unknown) => {
      if (!handle.isLocal(origin)) return;
      clearTimeout(this.summaryTimer);
      this.summaryTimer = setTimeout(() => this.sync.updateSummary(id, handle.doc), 300);
    };
    handle.doc.on('update', onUpdate);
    this.detach = () => handle.doc.off('update', onUpdate);
  }

  private unload(): void {
    if (this.summaryTimer && this.handle) {
      clearTimeout(this.summaryTimer);
      this.sync.updateSummary(this.handle.id, this.handle.doc);
    }
    this.summaryTimer = undefined;
    this.detach?.();
    this.detach = null;
    this.editor?.destroy();
    this.editor = null;
    if (this.handle) this.sync.release(this.handle);
    this.handle = null;
  }
}

/**
 * Quick view: "I need to look at one thing fast". Type a few letters, read the
 * note, tick a checklist item, press Esc. Enter opens the note in the full app.
 * It searches this device's copy, so it works offline.
 */
@Component({
  selector: 'hj-quick-view',
  imports: [IconComponent, QuickPreviewComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="qv-backdrop" (click)="closed.emit()"></div>
    <div class="qv" role="dialog" aria-modal="true" aria-label="Quick view" (keydown)="keys($event)">
      <div class="qv-search">
        <hj-icon name="search" [size]="18" />
        <input
          #search
          type="search"
          placeholder="Find a note"
          aria-label="Find a note"
          role="combobox"
          aria-controls="qv-results"
          [attr.aria-activedescendant]="selected() ? 'qv-' + selected()!.id : null"
          aria-expanded="true"
          [value]="query()"
          (input)="setQuery($any($event.target).value)"
        />
        <kbd>Esc</kbd>
      </div>
      <div class="qv-main">
        <div class="qv-results" id="qv-results" role="listbox" aria-label="Notes">
          @if (!query()) {
            <div class="group-label">Pinned and recent</div>
          }
          @for (note of results(); track note.id; let i = $index) {
            <button
              type="button"
              class="qv-result"
              role="option"
              [id]="'qv-' + note.id"
              [class.selected]="i === index()"
              [attr.aria-selected]="i === index()"
              (click)="index.set(i)"
              (dblclick)="openInApp()"
            >
              <span class="qv-title">
                @if (note.pinned) {
                  <hj-icon name="pin" [size]="13" />
                }
                {{ note.title || 'New note' }}
                @for (c of note.colors; track c) {
                  <span class="dot small" [style.background]="hex[c]"></span>
                }
              </span>
              <span class="qv-sub">{{ date(note) }} · {{ note.snippet || 'No additional text' }}</span>
            </button>
          } @empty {
            <p class="empty">No notes match “{{ query() }}”.</p>
          }
        </div>
        <div class="qv-preview">
          @if (selected(); as note) {
            <hj-quick-preview [noteId]="note.id" />
          }
        </div>
      </div>
      <div class="qv-foot">
        <span><kbd>↑</kbd><kbd>↓</kbd> move</span>
        <span><kbd>Enter</kbd> open in HomeJot</span>
        <span><kbd>{{ mod }}C</kbd> copy text</span>
        @if (copied()) {
          <span class="qv-copied" role="status">Copied</span>
        }
      </div>
    </div>
  `,
  host: { class: 'qv-host' },
})
export class QuickViewComponent {
  private readonly sync = inject(SyncService);
  readonly closed = output();
  readonly opened = output<string>();

  private readonly search = viewChild.required<ElementRef<HTMLInputElement>>('search');
  private readonly preview = viewChild(QuickPreviewComponent);
  protected readonly hex = HEX;
  protected readonly mod = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl+';
  protected readonly query = signal('');
  protected readonly index = signal(0);
  protected readonly copied = signal(false);

  protected readonly results = computed(() => {
    const live = this.sync.notes().filter((n) => n.deletedAt === null);
    const q = this.query().trim();
    if (q) return searchNotes(live, this.sync.texts(), q).slice(0, 50);
    return [...live].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt).slice(0, 12);
  });

  protected readonly selected = computed<NoteMeta | null>(() => this.results()[this.index()] ?? null);

  constructor() {
    afterNextRender(() => this.search().nativeElement.focus());
  }

  protected setQuery(value: string): void {
    this.query.set(value);
    this.index.set(0);
  }

  protected date(note: NoteMeta): string {
    return shortDate(note.updatedAt);
  }

  protected openInApp(): void {
    const note = this.selected();
    if (note) this.opened.emit(note.id);
  }

  protected keys(e: KeyboardEvent): void {
    const n = this.results().length;
    if (e.key === 'Escape') {
      e.preventDefault();
      this.closed.emit();
    } else if (e.key === 'ArrowDown' && n) {
      e.preventDefault();
      this.index.set((this.index() + 1) % n);
      this.scrollToSelected();
    } else if (e.key === 'ArrowUp' && n) {
      e.preventDefault();
      this.index.set((this.index() - 1 + n) % n);
      this.scrollToSelected();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      this.openInApp();
    } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'c') {
      const input = this.search().nativeElement;
      const hasSelection = input.selectionStart !== input.selectionEnd || !!getSelection()?.toString();
      if (hasSelection || !this.selected()) return;
      e.preventDefault();
      void navigator.clipboard.writeText(this.preview()?.text() ?? '').then(() => {
        this.copied.set(true);
        setTimeout(() => this.copied.set(false), 1500);
      });
    }
  }

  private scrollToSelected(): void {
    setTimeout(() => document.querySelector('.qv-result.selected')?.scrollIntoView({ block: 'nearest' }));
  }
}
