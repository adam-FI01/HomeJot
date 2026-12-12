import { ChangeDetectionStrategy, Component, computed, inject, output } from '@angular/core';
import { COLORS, DEFAULT_FOLDER_ID, type NoteMeta } from '@homejot/shared';
import { groupNotes, inView, searchNotes, shortDate } from '../core/notes-query';
import { SyncService } from '../core/sync.service';
import { ViewStateService } from '../core/view-state.service';
import { IconComponent } from '../ui/icon.component';
import { NOTE_DRAG } from './sidebar.component';
import { SyncStatusComponent } from './sync-status.component';

const HEX = Object.fromEntries(COLORS.map((c) => [c.key, c.hex])) as Record<string, string>;

@Component({
  selector: 'hj-notes-list',
  imports: [IconComponent, SyncStatusComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="list" [attr.aria-label]="'Notes in ' + title()">
      <div class="list-head">
        @if (state.layout() === 'phone') {
          <button type="button" class="back-btn" (click)="back.emit()" aria-label="Back to folders">
            <hj-icon name="chevron-left" [size]="20" /> Folders
          </button>
        } @else if (showFoldersButton()) {
          <button type="button" class="icon-btn" (click)="folders.emit()" aria-label="Show folders" title="Show folders">
            <hj-icon name="sidebar" [size]="18" />
          </button>
        }
        <h2 class="list-title">{{ title() }}</h2>
        <span class="list-count">{{ count() }}</span>
        @if (!deletedView()) {
          <button type="button" class="icon-btn accent" (click)="newNote()" aria-label="New note" title="New note">
            <hj-icon name="compose" [size]="18" />
          </button>
        }
      </div>
      @if (state.layout() === 'tablet') {
        <div class="list-sync"><hj-sync-status /></div>
      }
      <div class="list-search">
        <input
          type="search"
          [placeholder]="'Search ' + title()"
          aria-label="Search notes"
          [value]="state.query()"
          (input)="state.query.set($any($event.target).value)"
        />
      </div>
      @if (deletedView() && count()) {
        <p class="list-note">Notes are removed for good 30 days after they are deleted.</p>
      }
      <div class="list-scroll" role="list">
        @for (group of groups(); track group.label) {
          <div class="group-label">
            @if (group.pinned) {
              <hj-icon name="pin" [size]="13" />
            }
            {{ group.label }}
          </div>
          @for (note of group.notes; track note.id) {
            <a
              class="note-row"
              role="listitem"
              [class.selected]="note.id === state.noteId()"
              [attr.aria-current]="note.id === state.noteId() ? 'true' : null"
              [href]="'?n=' + note.id"
              draggable="true"
              (dragstart)="drag($event, note)"
              (click)="open($event, note)"
            >
              <div class="note-row-top">
                <span class="note-row-title">{{ note.title || 'New note' }}</span>
                @if (note.colors.length) {
                  <span class="note-dots" role="img" [attr.aria-label]="'Color: ' + colorLabel(note)">
                    @for (c of note.colors; track c) {
                      <span class="dot small" [style.background]="hex[c]"></span>
                    }
                  </span>
                }
              </div>
              <div class="note-row-meta">
                <span class="note-row-date">{{ date(note) }}</span>
                <span class="note-row-snippet">{{ note.snippet || 'No additional text' }}</span>
              </div>
              @if (note.tasks.total || showFolder()) {
                <div class="note-row-extra">
                  @if (note.tasks.total) {
                    <span><hj-icon name="checklist" [size]="13" />{{ note.tasks.done }} of {{ note.tasks.total }}</span>
                  }
                  @if (showFolder()) {
                    <span><hj-icon name="folder" [size]="13" />{{ folderName(note.folderId) }}</span>
                  }
                </div>
              }
            </a>
          }
        } @empty {
          <div class="empty">
            @if (state.query()) {
              <p>No notes match “{{ state.query() }}”.</p>
            } @else if (deletedView()) {
              <p>Nothing in Recently deleted.</p>
            } @else {
              <p>No notes here yet.</p>
              <button type="button" class="btn" (click)="newNote()">New note</button>
            }
          </div>
        }
      </div>
    </section>
  `,
  host: { class: 'list-host' },
})
export class NotesListComponent {
  protected readonly sync = inject(SyncService);
  protected readonly state = inject(ViewStateService);
  readonly back = output();
  readonly folders = output();

  protected readonly hex = HEX;
  protected readonly deletedView = computed(() => this.state.view().kind === 'deleted');
  protected readonly showFolder = computed(() => this.state.view().kind !== 'folder');
  protected readonly showFoldersButton = computed(() => this.state.layout() === 'tablet');

  private readonly folderNames = computed(() => new Map(this.sync.folders().map((f) => [f.id, f.name])));

  protected readonly title = computed(() => {
    const v = this.state.view();
    switch (v.kind) {
      case 'all':
        return 'All notes';
      case 'deleted':
        return 'Recently deleted';
      case 'folder':
        return this.folderNames().get(v.id) ?? 'Folder';
      case 'color':
        return this.sync.colorNames()[v.color] ?? v.color;
      case 'tag':
        return `#${v.tag}`;
    }
  });

  private readonly visible = computed(() => {
    const view = this.state.view();
    const notes = this.sync.notes().filter((n) => inView(n, view));
    return searchNotes(notes, this.sync.texts(), this.state.query());
  });

  protected readonly count = computed(() => {
    const n = this.visible().length;
    return `${n} ${n === 1 ? 'note' : 'notes'}`;
  });

  protected readonly groups = computed(() => {
    const notes = this.visible();
    if (this.state.query()) return notes.length ? [{ label: 'Results', notes }] : [];
    return groupNotes(notes, new Date(), this.deletedView());
  });

  protected date(note: NoteMeta): string {
    return shortDate(this.deletedView() ? (note.deletedAt ?? note.updatedAt) : note.updatedAt);
  }

  protected folderName(id: string): string {
    return this.folderNames().get(id) ?? '';
  }

  protected colorLabel(note: NoteMeta): string {
    return note.colors.map((c) => this.sync.colorNames()[c]).join(' and ');
  }

  protected open(e: MouseEvent, note: NoteMeta): void {
    if (e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    this.state.openNote(note.id);
  }

  newNote(): void {
    // Typing goes to the new note once it opens, never to this button.
    (document.activeElement as HTMLElement | null)?.blur();
    const view = this.state.view();
    const folder = view.kind === 'folder' ? view.id : DEFAULT_FOLDER_ID;
    const id = this.sync.createNote(folder);
    if (view.kind === 'color') this.sync.index.updateNote(id, { colors: [view.color] });
    this.state.openNote(id, view.kind === 'tag' || view.kind === 'deleted' ? { kind: 'folder', id: folder } : view);
  }

  protected drag(e: DragEvent, note: NoteMeta): void {
    e.dataTransfer?.setData(NOTE_DRAG, note.id);
    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
  }
}
