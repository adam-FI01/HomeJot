import { ChangeDetectionStrategy, Component, inject, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { COLORS, type ColorKey, type Device } from '@homejot/shared';
import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { SyncService } from '../core/sync.service';
import { ThemeService, type Appearance } from '../core/theme.service';
import { IconComponent } from '../ui/icon.component';
import { ImportJoplinComponent } from './import-joplin.component';

@Component({
  selector: 'hj-settings',
  imports: [FormsModule, IconComponent, ImportJoplinComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="dialog-backdrop" (click)="closed.emit()"></div>
    <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="settings-title" (keydown.escape)="closed.emit()">
      <div class="dialog-head">
        <h2 id="settings-title">Settings</h2>
        <button type="button" class="icon-btn" (click)="closed.emit()" aria-label="Close settings">
          <hj-icon name="close" />
        </button>
      </div>
      <div class="dialog-body">
        <section>
          <h3>Appearance</h3>
          <div class="segmented" role="radiogroup" aria-label="Appearance">
            @for (opt of appearances; track opt.value) {
              <button
                type="button"
                role="radio"
                [attr.aria-checked]="theme.appearance() === opt.value"
                [class.on]="theme.appearance() === opt.value"
                (click)="theme.set(opt.value)"
              >
                {{ opt.label }}
              </button>
            }
          </div>
          <p class="muted small">System follows this device's light or dark setting.</p>
        </section>

        <section>
          <h3>Color labels</h3>
          <p class="muted small">Rename a color to say what it means to you, such as Red = Urgent.</p>
          <div class="color-names">
            @for (c of colors; track c.key) {
              <label class="color-name">
                <span class="dot" [style.background]="c.hex"></span>
                <input
                  [value]="sync.colorNames()[c.key]"
                  [attr.aria-label]="c.label + ' label name'"
                  [placeholder]="c.label"
                  maxlength="40"
                  (change)="rename(c.key, $any($event.target).value)"
                />
              </label>
            }
          </div>
        </section>

        <section>
          <h3>Devices</h3>
          <p class="muted small">Each device signs in once. Sign out one you no longer use.</p>
          <ul class="devices">
            @for (d of devices(); track d.id) {
              <li>
                <div>
                  <div class="device-name">{{ d.name }} @if (d.current) {<span class="badge">This device</span>}</div>
                  <div class="muted small">Last used {{ date(d.lastSeenAt) }}</div>
                </div>
                @if (!d.current) {
                  <button type="button" class="btn" (click)="revoke(d)">Sign out</button>
                }
              </li>
            } @empty {
              <li class="muted small">{{ devicesError() || 'Loading…' }}</li>
            }
          </ul>
        </section>

        <section>
          <hj-import-joplin />
        </section>

        <section>
          <h3>Account</h3>
          <p class="small">Signed in as <strong>{{ auth.user()?.username }}</strong> on {{ server }}.</p>
          <form class="password-form" (ngSubmit)="changePassword()">
            <label class="field">
              <span>Current password</span>
              <input type="password" name="current" [(ngModel)]="currentPassword" autocomplete="current-password" />
            </label>
            <label class="field">
              <span>New password</span>
              <input type="password" name="next" [(ngModel)]="newPassword" autocomplete="new-password" />
            </label>
            @if (passwordMessage()) {
              <p class="small" [class.error]="passwordFailed()" role="status">{{ passwordMessage() }}</p>
            }
            <button type="submit" class="btn" [disabled]="!currentPassword || !newPassword">Change password</button>
          </form>
          <button type="button" class="btn danger" (click)="signOut()">Sign out of this device</button>
        </section>

        <section>
          <h3>About</h3>
          <p class="muted small">HomeJot {{ version() }}. Notes are kept on this device and on your server.</p>
        </section>
      </div>
    </div>
  `,
  host: { class: 'dialog-host' },
})
export class SettingsComponent {
  protected readonly theme = inject(ThemeService);
  protected readonly sync = inject(SyncService);
  protected readonly auth = inject(AuthService);
  private readonly api = inject(ApiService);
  readonly closed = output();
  readonly signedOut = output();

  protected readonly colors = COLORS;
  protected readonly appearances: { value: Appearance; label: string }[] = [
    { value: 'system', label: 'System' },
    { value: 'light', label: 'Light' },
    { value: 'dark', label: 'Dark' },
  ];
  protected readonly server = this.api.baseUrl.replace(/^https?:\/\//, '');
  protected readonly devices = signal<Device[]>([]);
  protected readonly devicesError = signal('');
  protected readonly version = signal('');
  protected currentPassword = '';
  protected newPassword = '';
  protected readonly passwordMessage = signal('');
  protected readonly passwordFailed = signal(false);

  constructor() {
    void this.loadDevices();
    this.auth
      .status()
      .then((s) => this.version.set(s.version))
      .catch(() => undefined);
  }

  private async loadDevices(): Promise<void> {
    try {
      this.devices.set(await this.api.request<Device[]>('/api/devices'));
    } catch (e) {
      this.devicesError.set((e as Error).message);
    }
  }

  protected rename(key: ColorKey, name: string): void {
    this.sync.index.setColorName(key, name);
  }

  protected date(t: number): string {
    return new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  }

  protected async revoke(d: Device): Promise<void> {
    if (!confirm(`Sign out “${d.name}”? It will need the password to sign in again.`)) return;
    await this.api.request(`/api/devices/${d.id}`, { method: 'DELETE' }).catch(() => undefined);
    await this.loadDevices();
  }

  protected async changePassword(): Promise<void> {
    this.passwordMessage.set('');
    try {
      await this.api.request('/api/auth/password', {
        body: { currentPassword: this.currentPassword, newPassword: this.newPassword },
      });
      this.currentPassword = this.newPassword = '';
      this.passwordFailed.set(false);
      this.passwordMessage.set('Password changed. Your other devices were signed out.');
      await this.loadDevices();
    } catch (e) {
      this.passwordFailed.set(true);
      this.passwordMessage.set((e as Error).message);
    }
  }

  protected signOut(): void {
    const waiting = this.sync.waiting();
    const msg = waiting
      ? `${waiting} change${waiting === 1 ? ' has' : 's have'} not reached the server yet and will be lost. Sign out anyway?`
      : 'Sign out of this device? Notes stay on the server.';
    if (confirm(msg)) this.signedOut.emit();
  }
}
