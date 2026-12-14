import { accessSync, constants, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** Thrown when HomeJot can't create or write to its data folder. */
export class DataDirError extends Error {}

function who(): string {
  return typeof process.getuid === 'function' ? `user ${process.getuid()}:${process.getgid?.()}` : 'this user';
}

/**
 * Makes sure the data folder exists and HomeJot can write to it (and to an
 * existing homejot.db), so a wrong owner on a mounted folder gives a clear
 * message instead of SQLite's "unable to open database file".
 */
export function checkDataDir(dir: string): void {
  const fix =
    `HomeJot runs as ${who()}. On the host, give that user the folder you mounted at ${dir}, for example:\n` +
    `  sudo chown -R 1000:1000 /path/to/your/homejot-data\n` +
    `then start HomeJot again.`;
  try {
    mkdirSync(dir, { recursive: true });
  } catch (err) {
    throw new DataDirError(`HomeJot can't create its data folder ${dir} (${(err as NodeJS.ErrnoException).code}).\n${fix}`);
  }
  const probe = join(dir, `.write-test-${process.pid}`);
  try {
    writeFileSync(probe, '');
    rmSync(probe, { force: true });
    const db = join(dir, 'homejot.db');
    if (existsSync(db)) accessSync(db, constants.R_OK | constants.W_OK);
  } catch (err) {
    throw new DataDirError(`HomeJot can't write to its data folder ${dir} (${(err as NodeJS.ErrnoException).code}).\n${fix}`);
  }
}
