import { Injectable, inject, signal } from '@angular/core';
import type { AuthStatus, SignInResponse, User } from '@homejot/shared';
import { ApiFailure, ApiService } from './api.service';

const USER_KEY = 'homejot.user';
const VERSION_KEY = 'homejot.serverVersion';

function guessDeviceName(): string {
  const ua = navigator.userAgent;
  const os = /iPhone/.test(ua)
    ? 'iPhone'
    : /iPad/.test(ua)
      ? 'iPad'
      : /Android/.test(ua)
        ? 'Android'
        : /Mac/.test(ua)
          ? 'Mac'
          : /Windows/.test(ua)
            ? 'Windows'
            : /Linux/.test(ua)
              ? 'Linux'
              : 'Device';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Firefox\//.test(ua)
      ? 'Firefox'
      : /Chrome\//.test(ua)
        ? 'Chrome'
        : /Safari\//.test(ua)
          ? 'Safari'
          : 'browser';
  return `${browser} on ${os}`;
}

/**
 * The signed-in user. The user is remembered on the device, so the app opens and
 * works offline without asking the server first.
 */
@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly api = inject(ApiService);
  readonly user = signal<User | null>(this.load());
  /** The server's version, remembered so it still shows offline. */
  readonly version = signal(localStorage.getItem(VERSION_KEY) ?? '');
  private versionLoaded = false;

  private load(): User | null {
    if (!this.api.token) return null;
    try {
      return JSON.parse(localStorage.getItem(USER_KEY) ?? 'null') as User | null;
    } catch {
      return null;
    }
  }

  status(): Promise<AuthStatus> {
    return this.api.request<AuthStatus>('/api/auth/status');
  }

  /** Asks the server for its version once per app start. Offline keeps the last one. */
  loadVersion(): void {
    if (this.versionLoaded) return;
    this.versionLoaded = true;
    this.status()
      .then((s) => {
        this.version.set(s.version);
        localStorage.setItem(VERSION_KEY, s.version);
      })
      .catch(() => {
        this.versionLoaded = false;
      });
  }

  async signIn(username: string, password: string, firstRun: boolean): Promise<void> {
    const res = await this.api.request<SignInResponse>(firstRun ? '/api/auth/setup' : '/api/auth/login', {
      body: { username, password, deviceName: guessDeviceName() },
    });
    this.api.token = res.token;
    localStorage.setItem(USER_KEY, JSON.stringify(res.user));
    this.user.set(res.user);
  }

  /** Checks the token is still valid. Offline counts as valid. */
  async verify(): Promise<boolean> {
    try {
      await this.api.request<User>('/api/me');
      return true;
    } catch (e) {
      return !(e instanceof ApiFailure && e.status === 401);
    }
  }

  async signOut(tellServer = true): Promise<void> {
    if (tellServer) await this.api.request('/api/auth/logout', { method: 'POST' }).catch(() => undefined);
    this.api.token = null;
    localStorage.removeItem(USER_KEY);
    this.user.set(null);
  }
}
