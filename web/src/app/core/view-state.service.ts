import { Injectable, computed, inject, signal } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { filter } from 'rxjs';
import { paramToView, viewToParam, type View } from './notes-query';

export type Layout = 'phone' | 'tablet' | 'laptop' | 'wide';

/**
 * Which list and note are showing. Kept in the URL (?v=f:abc&n=xyz), so the back
 * button, reloads and links all work, and a phone moves between panes with Back.
 */
@Injectable({ providedIn: 'root' })
export class ViewStateService {
  private readonly router = inject(Router);
  private readonly params = signal(new URLSearchParams(location.search));

  readonly layout = signal<Layout>('laptop');
  readonly view = computed<View>(() => paramToView(this.params().get('v')) ?? { kind: 'all' });
  /** True when a list was picked, which on a phone means the list pane shows. */
  readonly hasView = computed(() => this.params().has('v'));
  readonly noteId = computed(() => this.params().get('n'));
  readonly query = signal('');

  constructor() {
    this.router.events.pipe(filter((e) => e instanceof NavigationEnd)).subscribe(() => {
      this.params.set(new URLSearchParams(location.search));
    });
    const media = (q: string) => matchMedia(q);
    const queries: [Layout, MediaQueryList][] = [
      ['wide', media('(min-width: 1600px)')],
      ['laptop', media('(min-width: 1024px)')],
      ['tablet', media('(min-width: 600px)')],
    ];
    const update = () => this.layout.set(queries.find(([, q]) => q.matches)?.[0] ?? 'phone');
    for (const [, q] of queries) q.addEventListener('change', update);
    update();
  }

  /** Shows a list. On a phone this moves from folders to the list. */
  showView(view: View, opts: { keepNote?: boolean } = {}): void {
    this.query.set('');
    this.navigate({ v: viewToParam(view), n: opts.keepNote ? this.noteId() : null });
  }

  openNote(id: string | null, view?: View): void {
    const v = view ? viewToParam(view) : (this.params().get('v') ?? 'all');
    // On a phone each step is its own history entry so Back returns to the list.
    this.navigate({ v, n: id }, this.layout() !== 'phone' && !!this.noteId() && !!id);
  }

  private navigate(params: Record<string, string | null>, replaceUrl = false): void {
    const queryParams: Record<string, string> = {};
    for (const [k, v] of Object.entries(params)) if (v) queryParams[k] = v;
    void this.router.navigate([], { queryParams, replaceUrl });
  }
}
