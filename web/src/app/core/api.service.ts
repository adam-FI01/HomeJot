import { Injectable } from '@angular/core';
import type { ApiError } from '@homejot/shared';

const TOKEN_KEY = 'homejot.token';
const SERVER_KEY = 'homejot.server';

export class ApiFailure extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/**
 * Talks to the HomeJot server. The web app is served by the server, so the base URL
 * is the page's own origin; the desktop app will set a server URL instead.
 */
@Injectable({ providedIn: 'root' })
export class ApiService {
  get baseUrl(): string {
    return (localStorage.getItem(SERVER_KEY) || location.origin).replace(/\/+$/, '');
  }

  get syncUrl(): string {
    return this.baseUrl.replace(/^http/, 'ws') + '/sync';
  }

  get token(): string | null {
    return localStorage.getItem(TOKEN_KEY);
  }

  set token(value: string | null) {
    if (value) localStorage.setItem(TOKEN_KEY, value);
    else localStorage.removeItem(TOKEN_KEY);
  }

  async request<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
    return this.send<T>(path, {
      method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
      headers: init.body === undefined ? {} : { 'content-type': 'application/json' },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  }

  /** Sends a file as the request body, such as a Joplin export. */
  async upload<T>(path: string, file: Blob): Promise<T> {
    return this.send<T>(path, {
      method: 'POST',
      headers: { 'content-type': file.type || 'application/octet-stream' },
      body: file,
    });
  }

  private async send<T>(
    path: string,
    init: { method: string; headers: Record<string, string>; body?: BodyInit },
  ): Promise<T> {
    let res: Response;
    try {
      res = await fetch(this.baseUrl + path, {
        method: init.method,
        headers: {
          ...init.headers,
          ...(this.token ? { authorization: `Bearer ${this.token}` } : {}),
        },
        body: init.body,
      });
    } catch {
      throw new ApiFailure(0, "Can't reach the server. Check the connection and try again.");
    }
    if (res.status === 204) return undefined as T;
    const data = (await res.json().catch(() => null)) as (T & Partial<ApiError>) | null;
    if (!res.ok)
      throw new ApiFailure(res.status, data?.error || `The server answered ${res.status}.`);
    return data as T;
  }
}
