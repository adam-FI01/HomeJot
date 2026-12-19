import { resolve } from 'node:path';

declare const __HOMEJOT_VERSION__: string;

export interface Config {
  port: number;
  host: string;
  /** Holds homejot.db and backups/. */
  dataDir: string;
  /** The built Angular app. Empty string disables static file serving. */
  webDir: string;
  version: string;
  /** Hour of the day (server local time) for the nightly backup. */
  backupHour: number;
  /** How many nightly backups to keep. */
  backupKeep: number;
  /**
   * When to believe X-Forwarded-For for the sign-in limit: 'private' (only from a
   * loopback or private address, where a reverse proxy sits), 'always' or 'never'.
   */
  trustProxy: TrustProxy;
}

export type TrustProxy = 'private' | 'always' | 'never';

function trustProxy(value: string | undefined): TrustProxy {
  const v = (value ?? '').trim().toLowerCase();
  if (v === 'always' || v === 'true') return 'always';
  if (v === 'never' || v === 'false') return 'never';
  return 'private';
}

function int(value: string | undefined, fallback: number, min: number, max: number): number {
  const n = Number.parseInt(value ?? '', 10);
  return Number.isFinite(n) && n >= min && n <= max ? n : fallback;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return {
    port: int(env['HOMEJOT_PORT'], 8080, 1, 65535),
    host: env['HOMEJOT_HOST'] || '0.0.0.0',
    dataDir: resolve(env['HOMEJOT_DATA_DIR'] || './data'),
    webDir: env['HOMEJOT_WEB_DIR'] === undefined ? resolve('../web/dist/web/browser') : env['HOMEJOT_WEB_DIR'],
    version: typeof __HOMEJOT_VERSION__ === 'string' ? __HOMEJOT_VERSION__ : 'dev',
    backupHour: int(env['HOMEJOT_BACKUP_HOUR'], 3, 0, 23),
    backupKeep: int(env['HOMEJOT_BACKUP_KEEP'], 7, 0, 365),
    trustProxy: trustProxy(env['HOMEJOT_TRUST_PROXY']),
  };
}
