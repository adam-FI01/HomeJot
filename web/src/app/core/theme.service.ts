import { Injectable, effect, signal } from '@angular/core';

export type Appearance = 'system' | 'light' | 'dark';
const KEY = 'homejot.appearance';

/** System (the default) follows the device; Light and Dark override it. */
@Injectable({ providedIn: 'root' })
export class ThemeService {
  readonly appearance = signal<Appearance>(this.load());
  private readonly media = matchMedia('(prefers-color-scheme: dark)');
  readonly systemDark = signal(this.media.matches);

  constructor() {
    this.media.addEventListener('change', (e) => this.systemDark.set(e.matches));
    effect(() => {
      const mode = this.appearance();
      const dark = mode === 'dark' || (mode === 'system' && this.systemDark());
      const root = document.documentElement;
      root.dataset['theme'] = mode;
      root.style.colorScheme = dark ? 'dark' : 'light';
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#232326' : '#F5F5F3');
    });
  }

  set(mode: Appearance): void {
    this.appearance.set(mode);
    if (mode === 'system') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, mode);
  }

  private load(): Appearance {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  }
}
