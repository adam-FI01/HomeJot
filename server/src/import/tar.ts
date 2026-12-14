/**
 * A small streaming reader for uncompressed tar files (a Joplin .jex export is
 * one). It hands over the files a filter asks for and skips the rest without
 * holding them in memory, so a large export full of pictures stays cheap.
 */

export interface TarFile {
  path: string;
  size: number;
  data: Uint8Array;
}

export class TarError extends Error {}

const BLOCK = 512;

export class TarReader {
  private buffer: Uint8Array = new Uint8Array(0);
  private state: 'header' | 'data' | 'padding' | 'done' = 'header';
  private current: { path: string; size: number; keep: boolean; type: string } | null = null;
  private remaining = 0;
  private parts: Uint8Array[] = [];
  private nextPath: string | null = null;
  private emptyBlocks = 0;
  /** Paths of every file in the archive, kept or not. */
  readonly seen: string[] = [];

  constructor(
    private readonly keep: (path: string, size: number) => boolean,
    private readonly onFile: (file: TarFile) => void,
  ) {}

  push(chunk: Uint8Array): void {
    this.buffer = this.buffer.length ? concat([this.buffer, chunk]) : chunk;
    let offset = 0;
    while (this.state !== 'done') {
      if (this.state === 'header') {
        if (this.buffer.length - offset < BLOCK) break;
        this.readHeader(this.buffer.subarray(offset, offset + BLOCK));
        offset += BLOCK;
      } else if (this.state === 'data') {
        const take = Math.min(this.remaining, this.buffer.length - offset);
        if (take === 0 && this.remaining > 0) break;
        if (this.current!.keep) this.parts.push(this.buffer.slice(offset, offset + take));
        offset += take;
        this.remaining -= take;
        if (this.remaining === 0) this.finishEntry();
      } else if (this.state === 'padding') {
        const take = Math.min(this.remaining, this.buffer.length - offset);
        offset += take;
        this.remaining -= take;
        if (this.remaining > 0) break;
        this.state = 'header';
      }
    }
    this.buffer = this.buffer.subarray(offset);
  }

  /** Call when the stream ends. Throws if the archive stopped in the middle of a file. */
  end(): void {
    if (this.state === 'data' || (this.state === 'padding' && this.remaining > 0)) {
      throw new TarError('The file ends in the middle. Was the upload cut off?');
    }
  }

  private readHeader(block: Uint8Array): void {
    if (block.every((b) => b === 0)) {
      if (++this.emptyBlocks >= 2) this.state = 'done';
      return;
    }
    this.emptyBlocks = 0;
    if (!checksumOk(block)) throw new TarError('This is not a .jex file (or it is damaged).');
    const name = text(block, 0, 100);
    const size = octal(block, 124, 12);
    const type = String.fromCharCode(block[156] || 48);
    const magic = text(block, 257, 6);
    const prefix = magic.startsWith('ustar') ? text(block, 345, 155) : '';
    let path = this.nextPath ?? (prefix ? `${prefix}/${name}` : name);
    this.nextPath = null;
    path = path.replace(/^\.\//, '');
    const isFile = type === '0' || type === '7';
    const isMeta = type === 'x' || type === 'L';
    const keep = isMeta || (isFile && this.keep(path, size));
    if (isFile) this.seen.push(path);
    this.current = { path, size, keep, type };
    this.remaining = size;
    this.parts = [];
    this.state = 'data';
    if (size === 0) this.finishEntry();
  }

  private finishEntry(): void {
    const entry = this.current!;
    const data = entry.keep ? concat(this.parts) : new Uint8Array(0);
    this.parts = [];
    if (entry.type === 'x') {
      const path = paxPath(data);
      if (path) this.nextPath = path;
    } else if (entry.type === 'L') {
      this.nextPath = new TextDecoder().decode(data).replace(/\0+$/, '');
    } else if (entry.keep) {
      this.onFile({ path: entry.path, size: entry.size, data });
    }
    const pad = (BLOCK - (entry.size % BLOCK)) % BLOCK;
    this.remaining = pad;
    this.state = pad ? 'padding' : 'header';
  }
}

/** Writes a tar file in memory. Used by tests and by nothing that handles large files. */
export function writeTar(files: { path: string; data: Uint8Array | string; mtime?: number }[]): Uint8Array {
  const parts: Uint8Array[] = [];
  const enc = new TextEncoder();
  for (const f of files) {
    const data = typeof f.data === 'string' ? enc.encode(f.data) : f.data;
    const header = new Uint8Array(BLOCK);
    const name = enc.encode(f.path);
    if (name.length > 100) throw new Error('path too long for this simple writer');
    header.set(name, 0);
    header.set(enc.encode('0000644\0'), 100);
    header.set(enc.encode('0000000\0'), 108);
    header.set(enc.encode('0000000\0'), 116);
    header.set(enc.encode(data.length.toString(8).padStart(11, '0') + '\0'), 124);
    header.set(enc.encode(Math.floor((f.mtime ?? 0) / 1000).toString(8).padStart(11, '0') + '\0'), 136);
    header[156] = 48;
    header.set(enc.encode('ustar\0'), 257);
    header.set(enc.encode('00'), 263);
    header.fill(32, 148, 156);
    let sum = 0;
    for (const b of header) sum += b;
    header.set(enc.encode(sum.toString(8).padStart(6, '0') + '\0 '), 148);
    parts.push(header, data);
    const pad = (BLOCK - (data.length % BLOCK)) % BLOCK;
    if (pad) parts.push(new Uint8Array(pad));
  }
  parts.push(new Uint8Array(BLOCK * 2));
  return concat(parts);
}

function concat(parts: Uint8Array[]): Uint8Array {
  let length = 0;
  for (const p of parts) length += p.length;
  const out = new Uint8Array(length);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function text(block: Uint8Array, start: number, length: number): string {
  const slice = block.subarray(start, start + length);
  const end = slice.indexOf(0);
  return new TextDecoder().decode(end >= 0 ? slice.subarray(0, end) : slice);
}

function octal(block: Uint8Array, start: number, length: number): number {
  // Very large sizes use base-256, marked by the high bit.
  if (block[start]! & 0x80) {
    let n = block[start]! & 0x7f;
    for (let i = 1; i < length; i++) n = n * 256 + block[start + i]!;
    return n;
  }
  const s = text(block, start, length).trim();
  return s ? parseInt(s, 8) : 0;
}

function checksumOk(block: Uint8Array): boolean {
  const stored = octal(block, 148, 8);
  let sum = 0;
  for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 32 : block[i]!;
  return sum === stored;
}

function paxPath(data: Uint8Array): string | null {
  const records = new TextDecoder().decode(data);
  for (const line of records.split('\n')) {
    const m = /^\d+ path=(.*)$/.exec(line);
    if (m) return m[1]!;
  }
  return null;
}
