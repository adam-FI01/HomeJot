import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { DELETED_RETENTION_DAYS } from '@homejot/shared';
import type { Config } from './config';
import type { Store } from './store';
import type { Sync } from './sync';

const DAY = 24 * 60 * 60 * 1000;

/** Removes notes that have been in Recently deleted longer than 30 days. */
export async function purgeExpiredNotes(store: Store, sync: Sync, now = Date.now()): Promise<number> {
  const expired = store.expiredNotes(now - DELETED_RETENTION_DAYS * DAY);
  const byUser = new Map<string, string[]>();
  for (const row of expired) byUser.set(row.user_id, [...(byUser.get(row.user_id) ?? []), row.id]);
  for (const [userId, ids] of byUser) await sync.purgeNotes(userId, ids);
  return expired.length;
}

function localDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * Writes a consistent copy of the database to backups/homejot-YYYY-MM-DD.db with
 * VACUUM INTO, which is safe while the server is running, and keeps the newest few.
 */
export function backupNow(store: Store, config: Config, now = new Date()): string | null {
  if (config.backupKeep === 0) return null;
  const dir = join(config.dataDir, 'backups');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `homejot-${localDate(now)}.db`);
  rmSync(file, { force: true });
  store.db.prepare('VACUUM INTO ?').run(file);
  const old = readdirSync(dir)
    .filter((f) => /^homejot-\d{4}-\d{2}-\d{2}\.db$/.test(f))
    .sort()
    .reverse()
    .slice(config.backupKeep);
  for (const f of old) rmSync(join(dir, f), { force: true });
  return file;
}

function hasBackupFor(config: Config, now: Date): boolean {
  try {
    return readdirSync(join(config.dataDir, 'backups')).includes(`homejot-${localDate(now)}.db`);
  } catch {
    return false;
  }
}

/** Checks every 15 minutes: the nightly backup after the backup hour, and the purge once a day. */
export function startJobs(store: Store, sync: Sync, config: Config): () => void {
  let lastPurge = 0;
  const tick = async () => {
    const now = new Date();
    try {
      if (now.getHours() >= config.backupHour && !hasBackupFor(config, now)) {
        const file = backupNow(store, config, now);
        if (file) console.log(`Backup written to ${file}`);
      }
      if (Date.now() - lastPurge > DAY) {
        lastPurge = Date.now();
        const n = await purgeExpiredNotes(store, sync);
        if (n) console.log(`Removed ${n} notes deleted more than ${DELETED_RETENTION_DAYS} days ago`);
      }
    } catch (e) {
      console.error('Background job failed', e);
    }
  };
  const first = setTimeout(tick, 30_000);
  const timer = setInterval(tick, 15 * 60_000);
  first.unref();
  timer.unref();
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}
