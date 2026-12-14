import { afterEach, describe, expect, it } from 'vitest';
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DataDirError, checkDataDir } from '../src/data-dir';
import { removeDir } from './helpers';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) {
    chmodSync(d, 0o755);
    removeDir(d);
  }
});
function tmp() {
  const d = mkdtempSync(join(tmpdir(), 'homejot-dir-'));
  dirs.push(d);
  return d;
}

describe('data folder check', () => {
  it('creates a missing folder', () => {
    expect(() => checkDataDir(join(tmp(), 'data'))).not.toThrow();
  });

  it('explains how to fix a folder it cannot create', () => {
    const base = tmp();
    writeFileSync(join(base, 'data'), 'a file, not a folder');
    expect(() => checkDataDir(join(base, 'data', 'inner'))).toThrow(DataDirError);
    expect(() => checkDataDir(join(base, 'data', 'inner'))).toThrow(/chown -R 1000:1000/);
  });

  // Root can write anywhere, so this only means something as another user (as in CI).
  it.skipIf(process.getuid?.() === 0)('explains how to fix a folder it cannot write to', () => {
    const dir = tmp();
    chmodSync(dir, 0o555);
    expect(() => checkDataDir(dir)).toThrow(/can't write to its data folder/);
  });
});
