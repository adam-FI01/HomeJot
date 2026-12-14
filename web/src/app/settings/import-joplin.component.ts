import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { writeTar, type ImportPreview, type ImportResult } from '@homejot/shared';
import { ApiService } from '../core/api.service';

type Step =
  | { kind: 'idle' }
  | { kind: 'reading'; name: string }
  | { kind: 'preview'; preview: ImportPreview; name: string }
  | { kind: 'importing'; preview: ImportPreview }
  | { kind: 'done'; result: ImportResult };

/**
 * Settings › Import from Joplin. The person picks a .jex file (or a Markdown
 * export folder), sees what would come across, then imports. The server does
 * the work; the notes arrive through sync like any other change.
 */
@Component({
  selector: 'hj-import-joplin',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h3>Import from Joplin</h3>
    @switch (step().kind) {
      @case ('idle') {
        <p class="muted small">
          In Joplin, choose <strong>File › Export all › JEX</strong>, then pick that file here. You
          will see what comes across before anything is saved, and importing the same export again
          never makes copies.
        </p>
        <div class="import-actions">
          <label class="btn primary">
            Choose .jex file
            <input
              type="file"
              accept=".jex,application/x-tar"
              (change)="pickFile($event)"
              hidden
              data-testid="import-jex"
            />
          </label>
          <label class="btn">
            Choose Markdown folder
            <input
              type="file"
              webkitdirectory
              multiple
              (change)="pickFolder($event)"
              hidden
              data-testid="import-folder"
            />
          </label>
        </div>
      }
      @case ('reading') {
        <p class="small" role="status">Reading {{ name() }}…</p>
      }
      @case ('preview') {
        @if (preview(); as p) {
          <p class="small" role="status">
            <strong>{{ name() }}</strong> has {{ summary(p) }}
          </p>
          <ul class="import-summary small">
            @if (p.notes.existing) {
              <li>
                {{ count(p.notes.existing, 'note') }} imported before will be left as they are.
              </li>
            }
            @if (p.attachments) {
              <li>
                {{ count(p.attachments, 'picture or file') }} will show as a placeholder such as
                <em>[Picture not imported: photo.png]</em>. HomeJot can't store attachments yet.
              </li>
            }
            @if (p.skipped.length) {
              <li>
                <details>
                  <summary>{{ count(p.skipped.length, 'item') }} left out</summary>
                  <ul>
                    @for (s of p.skipped; track $index) {
                      <li>
                        <strong>{{ s.title }}</strong
                        >: {{ s.reason }}
                      </li>
                    }
                  </ul>
                </details>
              </li>
            }
            @if (p.issues.length) {
              <li>
                <details>
                  <summary>{{ count(p.issues.length, 'note') }} won't come across exactly</summary>
                  <ul>
                    @for (i of p.issues; track $index) {
                      <li>
                        <strong>{{ i.title }}</strong>: {{ i.messages.join(' ') }}
                      </li>
                    }
                  </ul>
                </details>
              </li>
            }
          </ul>
          <div class="import-actions">
            <button
              type="button"
              class="btn primary"
              (click)="run(p)"
              [disabled]="!p.notes.new && !p.folders.new"
            >
              Import {{ count(p.notes.new, 'note') }}
            </button>
            <button type="button" class="btn" (click)="reset()">Cancel</button>
          </div>
        }
      }
      @case ('importing') {
        <p class="small" role="status">Importing…</p>
      }
      @case ('done') {
        @if (result(); as r) {
          <p class="small" role="status">{{ done(r) }}</p>
          <button type="button" class="btn" (click)="reset()">Import another</button>
        }
      }
    }
    @if (error()) {
      <p class="small error" role="alert">{{ error() }}</p>
    }
  `,
})
export class ImportJoplinComponent {
  private readonly api = inject(ApiService);
  protected readonly step = signal<Step>({ kind: 'idle' });
  protected readonly error = signal('');

  protected name(): string {
    const s = this.step();
    return s.kind === 'reading' || s.kind === 'preview' ? s.name : '';
  }

  protected preview(): ImportPreview | null {
    const s = this.step();
    return s.kind === 'preview' ? s.preview : null;
  }

  protected result(): ImportResult | null {
    const s = this.step();
    return s.kind === 'done' ? s.result : null;
  }

  protected summary(p: ImportPreview): string {
    const tags = p.tags ? `, with ${this.count(p.tags, 'tag')}` : '';
    return `${this.count(p.notes.new, 'new note')} in ${this.count(p.folders.new, 'new folder')}${tags}.`;
  }

  protected done(r: ImportResult): string {
    const before = r.alreadyImported
      ? ` ${this.count(r.alreadyImported, 'note')} ${r.alreadyImported === 1 ? 'was' : 'were'} already here.`
      : '';
    return `Imported ${this.count(r.notes, 'note')} and ${this.count(r.folders, 'folder')}.${before} They appear in the sidebar as they sync.`;
  }

  protected count(n: number, word: string): string {
    if (n === 1) return `1 ${word}`;
    const plural = word === 'picture or file' ? 'pictures or files' : `${word}s`;
    return `${n.toLocaleString()} ${plural}`;
  }

  protected async pickFile(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file) await this.read(file.name, file);
  }

  /** Packs the .md files of a Markdown export into one tar. Attachments go as names only. */
  protected async pickFolder(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const files = [...(input.files ?? [])];
    input.value = '';
    if (!files.length) return;
    const notes = files.filter((f) => /\.md$/i.test(f.name));
    if (!notes.length) {
      this.error.set('That folder has no Markdown (.md) files. Pick the folder Joplin exported.');
      return;
    }
    const folder = (files[0]!.webkitRelativePath || files[0]!.name).split('/')[0] ?? 'folder';
    this.step.set({ kind: 'reading', name: folder });
    const entries = await Promise.all(
      files.map(async (f) => ({
        path: f.webkitRelativePath || f.name,
        data: /\.md$/i.test(f.name) ? new Uint8Array(await f.arrayBuffer()) : new Uint8Array(0),
        mtime: f.lastModified,
      })),
    );
    await this.read(folder, new Blob([writeTar(entries)], { type: 'application/x-tar' }));
  }

  private async read(name: string, file: Blob): Promise<void> {
    this.error.set('');
    this.step.set({ kind: 'reading', name });
    try {
      const preview = await this.api.upload<ImportPreview>('/api/import/joplin/preview', file);
      this.step.set({ kind: 'preview', preview, name });
    } catch (e) {
      this.error.set((e as Error).message);
      this.step.set({ kind: 'idle' });
    }
  }

  protected async run(preview: ImportPreview): Promise<void> {
    this.error.set('');
    this.step.set({ kind: 'importing', preview });
    try {
      const result = await this.api.request<ImportResult>(`/api/import/joplin/${preview.id}`, {
        method: 'POST',
      });
      this.step.set({ kind: 'done', result });
    } catch (e) {
      this.error.set((e as Error).message);
      this.step.set({ kind: 'idle' });
    }
  }

  protected reset(): void {
    this.error.set('');
    this.step.set({ kind: 'idle' });
  }
}
