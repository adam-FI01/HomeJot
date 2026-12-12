import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, viewChild } from '@angular/core';
import { Router } from '@angular/router';
import { AuthService } from '../core/auth.service';
import { SyncService } from '../core/sync.service';
import { ViewStateService } from '../core/view-state.service';
import { NoteEditorComponent } from '../editor/note-editor.component';
import { QuickViewComponent } from '../quick-view/quick-view.component';
import { SettingsComponent } from '../settings/settings.component';
import { IconComponent } from '../ui/icon.component';
import { MenuHostComponent } from '../ui/menu';
import { InfoPanelComponent } from './info-panel.component';
import { NotesListComponent } from './notes-list.component';
import { SidebarComponent } from './sidebar.component';

const SIDEBAR_KEY = 'homejot.sidebarHidden';
const INFO_KEY = 'homejot.infoOpen';

/**
 * The app frame. Phone: one pane at a time. Tablet: list and note, folders in a
 * drawer. Laptop: sidebar, list and note. Wide: the same plus the info panel.
 */
@Component({
  selector: 'hj-shell',
  imports: [
    SidebarComponent,
    NotesListComponent,
    NoteEditorComponent,
    QuickViewComponent,
    SettingsComponent,
    MenuHostComponent,
    InfoPanelComponent,
    IconComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'shell',
    '[attr.data-layout]': 'state.layout()',
    '[attr.data-pane]': 'phonePane()',
    '[class.sidebar-hidden]': 'sidebarHidden()',
    '[class.drawer-open]': 'drawerOpen()',
    '(document:keydown)': 'shortcuts($event)',
  },
  template: `
    @if (showSidebar()) {
      @if (state.layout() === 'tablet') {
        <div class="drawer-backdrop" (click)="drawerOpen.set(false)"></div>
      }
      <hj-sidebar
        (quickView)="quickViewOpen.set(true)"
        (settings)="settingsOpen.set(true)"
        (hide)="hideSidebar()"
        (picked)="drawerOpen.set(false)"
      />
    }
    @if (showList()) {
      <hj-notes-list (back)="back()" (folders)="drawerOpen.set(true)" />
    }
    @if (showNote()) {
      @if (state.noteId(); as id) {
        <hj-note-editor
          [noteId]="id"
          [sidebarHidden]="sidebarHidden() && state.layout() !== 'tablet'"
          [infoOpen]="infoOpen()"
          (back)="back()"
          (showSidebar)="showSidebarAgain()"
          (toggleInfo)="toggleInfo()"
          (openSettings)="settingsOpen.set(true)"
        />
      } @else {
        <main class="note empty-note">
          @if (sidebarHidden() && state.layout() !== 'tablet') {
            <div class="note-bar">
              <button type="button" class="icon-btn" (click)="showSidebarAgain()" aria-label="Show sidebar"><hj-icon name="sidebar" /></button>
            </div>
          }
          <div class="empty">
            @if (sync.ready()) {
              <p>Pick a note, or start a new one.</p>
              <button type="button" class="btn primary" (click)="list()?.newNote()">New note</button>
              <p class="muted small">Press {{ mod }}K to find a note fast.</p>
            }
          </div>
        </main>
      }
    }
    @if (state.layout() === 'wide' && infoOpen() && state.noteId()) {
      <hj-info-panel [noteId]="state.noteId()" (closed)="toggleInfo()" />
    }
    @if (quickViewOpen()) {
      <hj-quick-view (closed)="quickViewOpen.set(false)" (opened)="openFromQuickView($event)" />
    }
    @if (settingsOpen()) {
      <hj-settings (closed)="settingsOpen.set(false)" (signedOut)="signOut()" />
    }
    <hj-menu-host />
  `,
})
export class ShellComponent {
  protected readonly state = inject(ViewStateService);
  protected readonly sync = inject(SyncService);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  protected readonly list = viewChild(NotesListComponent);

  protected readonly mod = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl+';
  protected readonly quickViewOpen = signal(false);
  protected readonly settingsOpen = signal(false);
  protected readonly drawerOpen = signal(false);
  protected readonly sidebarHidden = signal(localStorage.getItem(SIDEBAR_KEY) === '1');
  protected readonly infoOpen = signal(localStorage.getItem(INFO_KEY) !== '0');

  protected readonly phonePane = computed(() => {
    if (this.state.layout() !== 'phone') return null;
    if (this.state.noteId()) return 'note';
    return this.state.hasView() ? 'list' : 'folders';
  });

  protected readonly showSidebar = computed(() => {
    switch (this.state.layout()) {
      case 'phone':
        return this.phonePane() === 'folders';
      case 'tablet':
        return this.drawerOpen();
      default:
        return !this.sidebarHidden();
    }
  });
  protected readonly showList = computed(() => this.state.layout() !== 'phone' || this.phonePane() === 'list');
  protected readonly showNote = computed(() => this.state.layout() !== 'phone' || this.phonePane() === 'note');

  constructor() {
    // The home screen shortcut opens Quick view straight away.
    if (new URLSearchParams(location.search).has('quick')) {
      this.quickViewOpen.set(true);
      void this.router.navigate([], { queryParams: { quick: null }, queryParamsHandling: 'merge', replaceUrl: true });
    }
    const user = this.auth.user();
    if (user) this.sync.start(user);
    void this.auth.verify().then((ok) => {
      if (!ok) this.sync.signedOut.set(true);
    });
    effect(() => {
      if (this.sync.signedOut()) void this.signOut(false);
    });
    // A note that no longer exists (deleted elsewhere) closes.
    effect(() => {
      const id = this.state.noteId();
      if (id && this.sync.ready() && !this.sync.notes().some((n) => n.id === id)) this.state.openNote(null);
    });
  }

  /** Back within the app, or up one level when the page was opened directly. */
  protected back(): void {
    if ((history.state?.navigationId ?? 1) > 1) {
      history.back();
    } else if (this.state.noteId()) {
      this.state.openNote(null);
    } else {
      void this.router.navigate([]);
    }
  }

  protected hideSidebar(): void {
    this.sidebarHidden.set(true);
    localStorage.setItem(SIDEBAR_KEY, '1');
  }

  protected showSidebarAgain(): void {
    if (this.state.layout() === 'tablet') {
      this.drawerOpen.set(true);
      return;
    }
    this.sidebarHidden.set(false);
    localStorage.removeItem(SIDEBAR_KEY);
  }

  protected toggleInfo(): void {
    this.infoOpen.update((v) => !v);
    localStorage.setItem(INFO_KEY, this.infoOpen() ? '1' : '0');
  }

  protected openFromQuickView(id: string): void {
    this.quickViewOpen.set(false);
    const note = this.sync.notes().find((n) => n.id === id);
    this.state.openNote(id, note ? { kind: 'folder', id: note.folderId } : undefined);
  }

  protected shortcuts(e: KeyboardEvent): void {
    const mod = e.metaKey || e.ctrlKey;
    if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      this.quickViewOpen.update((v) => !v);
    } else if (e.key === 'Escape' && this.drawerOpen()) {
      this.drawerOpen.set(false);
    }
  }

  protected async signOut(tellServer = true): Promise<void> {
    this.settingsOpen.set(false);
    await this.sync.stop(true);
    await this.auth.signOut(tellServer);
    await this.router.navigateByUrl('/signin', { state: tellServer ? {} : { reason: 'signed-out' } });
  }
}
