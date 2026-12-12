import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injectable,
  afterRenderEffect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { IconComponent } from './icon.component';

export interface MenuItem {
  label: string;
  icon?: string;
  /** A colour dot instead of an icon. */
  swatch?: string;
  checked?: boolean;
  danger?: boolean;
  disabled?: boolean;
  /** Indent level, for folder pickers. */
  depth?: number;
  separatorBefore?: boolean;
  action: () => void;
}

interface OpenMenu {
  items: MenuItem[];
  x: number;
  y: number;
  anchor: HTMLElement;
  label: string;
}

/** One popup menu at a time, placed next to the button that opened it. */
@Injectable({ providedIn: 'root' })
export class MenuService {
  readonly current = signal<OpenMenu | null>(null);

  open(anchor: EventTarget | null, items: MenuItem[], label = 'Menu'): void {
    const el = anchor as HTMLElement;
    const rect = el.getBoundingClientRect();
    if (this.current()?.anchor === el) return this.close();
    this.current.set({ items, x: rect.left, y: rect.bottom + 4, anchor: el, label });
  }

  close(): void {
    const open = this.current();
    this.current.set(null);
    open?.anchor.focus?.();
  }
}

@Component({
  selector: 'hj-menu-host',
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown.escape)': 'menu.close()' },
  template: `
    @if (menu.current(); as m) {
      <div class="menu-backdrop" (click)="menu.close()" (contextmenu)="$event.preventDefault(); menu.close()"></div>
      <div
        #panel
        class="menu"
        role="menu"
        [attr.aria-label]="m.label"
        [style.left.px]="m.x"
        [style.top.px]="m.y"
        (keydown)="keys($event)"
      >
        @for (item of m.items; track $index) {
          @if (item.separatorBefore) {
            <div class="menu-sep" role="separator"></div>
          }
          <button
            type="button"
            role="menuitem"
            class="menu-item"
            [class.danger]="item.danger"
            [disabled]="item.disabled"
            [style.padding-left.px]="12 + (item.depth ?? 0) * 16"
            (click)="choose(item)"
          >
            @if (item.swatch) {
              <span class="swatch" [style.background]="item.swatch"></span>
            } @else if (item.icon) {
              <hj-icon [name]="item.icon" [size]="16" />
            }
            <span class="menu-label">{{ item.label }}</span>
            @if (item.checked) {
              <hj-icon name="check" [size]="16" />
            }
          </button>
        }
      </div>
    }
  `,
})
export class MenuHostComponent {
  protected readonly menu = inject(MenuService);
  private readonly panel = viewChild<ElementRef<HTMLElement>>('panel');

  constructor() {
    // Keep the menu on screen and move focus into it.
    afterRenderEffect(() => {
      const el = this.panel()?.nativeElement;
      if (!el) return;
      const r = el.getBoundingClientRect();
      if (r.right > innerWidth - 8) el.style.left = `${Math.max(8, innerWidth - r.width - 8)}px`;
      if (r.bottom > innerHeight - 8) {
        const anchor = this.menu.current()!.anchor.getBoundingClientRect();
        el.style.top = `${Math.max(8, anchor.top - r.height - 4)}px`;
      }
      (el.querySelector('button:not([disabled])') as HTMLElement | null)?.focus();
    });
  }

  protected choose(item: MenuItem): void {
    this.menu.close();
    item.action();
  }

  protected keys(e: KeyboardEvent): void {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const buttons = [...(this.panel()?.nativeElement.querySelectorAll<HTMLElement>('button:not([disabled])') ?? [])];
    const i = buttons.indexOf(document.activeElement as HTMLElement);
    const next = e.key === 'ArrowDown' ? (i + 1) % buttons.length : (i - 1 + buttons.length) % buttons.length;
    buttons[next]?.focus();
  }
}
