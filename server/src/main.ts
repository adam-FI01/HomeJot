import { createAdaptorServer } from '@hono/node-server';
import type { Server } from 'node:http';
import { join } from 'node:path';
import { Auth } from './auth';
import { runCli } from './cli';
import { loadConfig, type Config } from './config';
import { DataDirError, checkDataDir } from './data-dir';
import { createApp } from './http';
import { startJobs } from './jobs';
import { Store } from './store';
import { SYNC_PATH, createSync } from './sync';

export async function start(config: Config, opts: { jobs?: boolean } = {}) {
  if (config.dataDir !== ':memory:') checkDataDir(config.dataDir);
  const store = new Store(config.dataDir === ':memory:' ? ':memory:' : join(config.dataDir, 'homejot.db'));
  const auth = new Auth(store);
  const sync = createSync(store, auth);
  const app = createApp(config, store, auth, sync);

  const server = createAdaptorServer({ fetch: app.fetch }) as Server;
  server.on('upgrade', (req, socket, head) => {
    const path = (req.url ?? '').split('?')[0];
    if (path === SYNC_PATH) sync.handleUpgrade(req, socket, head);
    else socket.destroy();
  });

  await new Promise<void>((resolve) => server.listen(config.port, config.host, resolve));
  const stopJobs = opts.jobs === false ? () => {} : startJobs(store, sync, config);

  const stop = async () => {
    stopJobs();
    await sync.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    server.closeAllConnections();
    store.close();
  };

  return { server, store, sync, app, stop };
}

// Run when started directly (node dist/main.js), not when imported by tests.
if (import.meta.url === `file://${process.argv[1]}` && process.argv.length > 2) {
  // A command such as reset-password, run next to (or instead of) the server.
  const config = loadConfig();
  try {
    process.exit(await runCli(process.argv.slice(2), config));
  } catch (err) {
    if (!(err instanceof DataDirError)) throw err;
    console.error(err.message);
    process.exit(1);
  }
} else if (import.meta.url === `file://${process.argv[1]}`) {
  const config = loadConfig();
  let running: Awaited<ReturnType<typeof start>>;
  try {
    running = await start(config);
  } catch (err) {
    if (!(err instanceof DataDirError)) throw err;
    console.error(err.message);
    process.exit(1);
  }
  const address = running.server.address();
  const port = typeof address === 'object' && address ? address.port : config.port;
  console.log(`HomeJot ${config.version} listening on http://${config.host}:${port} (data in ${config.dataDir})`);

  let stopping = false;
  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    console.log(`${signal} received, saving and shutting down`);
    await running.stop();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}
