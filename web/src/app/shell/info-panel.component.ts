import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { COLORS } from '@homejot/shared';
import { longDate } from '../core/notes-query';
import { SyncService } from '../core/sync.service';
import { IconComponent } from '../ui/icon.component';

const HEX = Object.fromEntries(COLORS.map((c) => [c.key, c.hex])) as Record<string, string>;

/** The side panel on wide screens: facts about the open note. */
@Component({
  selector: 'hj-info-panel',
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aside class="info" aria-label="Note info">
      <div class="info-head">
        <h2>Info</h2>
        <button type="button" class="icon-btn" (click)="closed.emit()" aria-label="Close info"><hj-icon name="close" /></button>
      </div>
      @if (meta(); as m) {
        <dl>
          <dt>Folder</dt>
          <dd>{{ folder() }}</dd>
          <dt>Edited</dt>
          <dd>{{ date(m.updatedAt) }}</dd>
          <dt>Created</dt>
          <dd>{{ date(m.createdAt) }}</dd>
          <dt>Length</dt>
          <dd>{{ words() }} words · {{ chars() }} characters</dd>
          @if (m.tasks.total) {
            <dt>Checklist</dt>
            <dd>{{ m.tasks.done }} of {{ m.tasks.total }} done</dd>
          }
          @if (m.colors.length) {
            <dt>Colors</dt>
            <dd class="chips">
              @for (c of m.colors; track c) {
                <span class="meta-color"><span class="dot small" [style.background]="hex[c]"></span>{{ sync.colorNames()[c] }}</span>
              }
            </dd>
          }
          @if (m.tags.length) {
            <dt>Hashtags</dt>
            <dd class="chips">
              @for (t of m.tags; track t) {
                <span class="meta-tag">#{{ t }}</span>
              }
            </dd>
          }
        </dl>
      } @else {
        <p class="muted small">Open a note to see its details.</p>
      }
    </aside>
  `,
  host: { class: 'info-host' },
})
export class InfoPanelComponent {
  protected readonly sync = inject(SyncService);
  readonly noteId = input<string | null>(null);
  readonly closed = output();
  protected readonly hex = HEX;

  protected readonly meta = computed(() => this.sync.notes().find((n) => n.id === this.noteId()) ?? null);
  protected readonly folder = computed(() => this.sync.folders().find((f) => f.id === this.meta()?.folderId)?.name ?? '');
  private readonly text = computed(() => (this.noteId() ? (this.sync.texts().get(this.noteId()!) ?? '') : ''));
  protected readonly words = computed(() => this.text().split(/\s+/).filter(Boolean).length);
  protected readonly chars = computed(() => this.text().replace(/\n/g, '').length);

  protected date(t: number): string {
    return longDate(t);
  }
}
