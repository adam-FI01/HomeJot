/** Shapes of the server's JSON API, used by the server and every client. */

export interface User {
  id: string;
  username: string;
}

export interface AuthStatus {
  /** True until the first account is created on a new server. */
  setupRequired: boolean;
  version: string;
}

export interface SignInRequest {
  username: string;
  password: string;
  /** Shown in Settings so a lost device can be signed out. */
  deviceName?: string;
}

export interface SignInResponse {
  token: string;
  user: User;
}

export interface Device {
  id: string;
  name: string;
  createdAt: number;
  lastSeenAt: number;
  current: boolean;
}

export interface SearchHit {
  noteId: string;
  title: string;
  /** Text around the match, with matches wrapped in [[ and ]]. */
  excerpt: string;
}

export interface ApiError {
  error: string;
}
