import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { hashPassword } from './auth';
import type { Config } from './config';
import { checkDataDir } from './data-dir';
import { Store } from './store';

export class CliError extends Error {}

/** A random password that is easy to type: four groups of five letters and digits. */
export function randomPassword(): string {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  const bytes = randomBytes(20);
  const chars = [...bytes].map((b) => alphabet[b % alphabet.length]);
  return [0, 5, 10, 15].map((i) => chars.slice(i, i + 5).join('')).join('-');
}

/**
 * Sets a new password for a user and signs out every device, straight in the
 * database. Safe while the server is running: SQLite takes care of the locking.
 */
export async function resetPassword(
  dataDir: string,
  username: string,
  password = randomPassword(),
): Promise<{ username: string; password: string; devicesSignedOut: number }> {
  checkDataDir(dataDir);
  const store = new Store(join(dataDir, 'homejot.db'));
  try {
    const user = store.userByName(username.trim());
    if (!user) {
      const count = store.countUsers();
      throw new CliError(
        count === 0
          ? 'This server has no account yet. Open HomeJot in a browser to create it.'
          : `There is no user called "${username}".`,
      );
    }
    store.setPassword(user.id, await hashPassword(password));
    const devicesSignedOut = store.deleteAllDevices(user.id);
    return { username: user.username, password, devicesSignedOut };
  } finally {
    store.close();
  }
}

const USAGE = `Usage: node main.js reset-password <username>

Sets a new random password for <username>, prints it, and signs out every device.
With Docker: docker exec -it homejot node main.js reset-password <username>`;

/** Runs a command given on the command line. Returns the exit code. */
export async function runCli(args: string[], config: Config): Promise<number> {
  const [command, username] = args;
  if (command !== 'reset-password' || !username) {
    console.error(USAGE);
    return 2;
  }
  try {
    const r = await resetPassword(config.dataDir, username);
    console.log(`New password for ${r.username}: ${r.password}`);
    console.log(`Signed out ${r.devicesSignedOut} device${r.devicesSignedOut === 1 ? '' : 's'}.`);
    console.log('Sign in with it, then pick your own in Settings › Account.');
    console.log('Devices that are open right now are disconnected when HomeJot restarts (docker restart homejot).');
    return 0;
  } catch (err) {
    if (!(err instanceof Error) || err.constructor === Error) throw err;
    console.error(err.message);
    return 1;
  }
}
