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

/** A note that will not come across exactly, and why. */
export interface ImportNoteIssue {
  title: string;
  messages: string[];
}

/** What an import would do. Nothing is saved until it is run. */
export interface ImportPreview {
  /** Pass to the run call to import. */
  id: string;
  format: 'jex' | 'markdown';
  expiresAt: number;
  folders: { new: number; existing: number };
  notes: { new: number; existing: number };
  /** Distinct hashtags the new notes bring. */
  tags: number;
  /** Pictures and files replaced by a placeholder, since attachments are not stored yet. */
  attachments: number;
  issues: ImportNoteIssue[];
  /** Items left out: encrypted, in Joplin's trash, conflict copies. */
  skipped: { title: string; reason: string }[];
}

export interface ImportResult {
  folders: number;
  notes: number;
  /** Notes from an earlier import of the same export, left as they are. */
  alreadyImported: number;
  skipped: number;
}
