import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { AuthService } from '../core/auth.service';

@Component({
  selector: 'hj-signin',
  imports: [FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="signin">
      <form class="signin-card" (ngSubmit)="submit()">
        <div class="signin-brand">
          <img src="icons/icon.svg" width="48" height="48" alt="" />
          <h1>HomeJot</h1>
        </div>
        @if (loading()) {
          <p class="muted">Connecting to the server…</p>
        } @else {
          <p class="muted">
            @if (firstRun()) {
              Welcome. Create the account for this server. You will use it to sign in on every device.
            } @else {
              Sign in to your HomeJot server.
            }
          </p>
          <label class="field">
            <span>Username</span>
            <input name="username" [(ngModel)]="username" autocomplete="username" autocapitalize="none" required />
          </label>
          <label class="field">
            <span>Password</span>
            <input
              name="password"
              type="password"
              [(ngModel)]="password"
              [attr.autocomplete]="firstRun() ? 'new-password' : 'current-password'"
              required
            />
            @if (firstRun()) {
              <small class="muted">At least 8 characters.</small>
            }
          </label>
          @if (error()) {
            <p class="error" role="alert">{{ error() }}</p>
          }
          <button class="btn primary wide" type="submit" [disabled]="busy()">
            {{ firstRun() ? 'Create account' : 'Sign in' }}
          </button>
          @if (!firstRun()) {
            <small class="muted forgot">
              Forgot your password? Whoever runs the server can set a new one:
              <a href="https://github.com/adam-FI01/homejot/blob/main/docs/raspberry-pi.md#forgot-your-password" target="_blank" rel="noopener">how</a>.
            </small>
          }
        }
      </form>
    </main>
  `,
})
export class SignInComponent {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  protected username = '';
  protected password = '';
  protected readonly firstRun = signal(false);
  protected readonly loading = signal(true);
  protected readonly busy = signal(false);
  protected readonly error = signal('');

  constructor() {
    if (history.state?.reason === 'signed-out') this.error.set('This device was signed out. Sign in again.');
    this.auth
      .status()
      .then((s) => this.firstRun.set(s.setupRequired))
      .catch((e: Error) => this.error.set(e.message))
      .finally(() => this.loading.set(false));
  }

  protected async submit(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      await this.auth.signIn(this.username.trim(), this.password, this.firstRun());
      await this.router.navigateByUrl('/');
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      this.busy.set(false);
    }
  }
}
