/**
 * Writes an uncompressed tar file in memory. The web app uses it to send a
 * Joplin Markdown export folder to the server in one request, and the server
 * tests use it to build sample exports. Long or non-ASCII paths get a pax
 * header, which every tar reader understands.
 */
export interface TarInput {
  path: string;
  data: Uint8Array | string;
  /** Milliseconds since 1970. */
  mtime?: number;
}

const BLOCK = 512;
const enc = new TextEncoder();

export function writeTar(files: TarInput[]): Uint8Array<ArrayBuffer> {
  const parts: Uint8Array[] = [];
  for (const f of files) {
    const data = typeof f.data === 'string' ? enc.encode(f.data) : f.data;
    const name = enc.encode(f.path);
    const mtime = f.mtime ?? 0;
    if (name.length > 100 || /[^\x20-\x7e]/.test(f.path)) {
      const pax = paxRecord('path', f.path);
      parts.push(header('PaxHeader', pax.length, mtime, 'x'), pax, padding(pax.length));
    }
    const short = name.length > 100 ? asciiTail(f.path) : f.path;
    parts.push(header(short, data.length, mtime, '0'), data, padding(data.length));
  }
  parts.push(new Uint8Array(BLOCK * 2));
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

function header(path: string, size: number, mtime: number, type: string): Uint8Array {
  const h = new Uint8Array(BLOCK);
  h.set(enc.encode(path).subarray(0, 100), 0);
  h.set(enc.encode('0000644\0'), 100);
  h.set(enc.encode('0000000\0'), 108);
  h.set(enc.encode('0000000\0'), 116);
  h.set(enc.encode(size.toString(8).padStart(11, '0') + '\0'), 124);
  h.set(enc.encode(Math.max(0, Math.floor(mtime / 1000)).toString(8).padStart(11, '0') + '\0'), 136);
  h[156] = type.charCodeAt(0);
  h.set(enc.encode('ustar\0'), 257);
  h.set(enc.encode('00'), 263);
  h.fill(32, 148, 156);
  let sum = 0;
  for (const b of h) sum += b;
  h.set(enc.encode(sum.toString(8).padStart(6, '0') + '\0 '), 148);
  return h;
}

function padding(size: number): Uint8Array {
  return new Uint8Array((BLOCK - (size % BLOCK)) % BLOCK);
}

/** "<length> key=value\n", where the length counts itself. */
function paxRecord(key: string, value: string): Uint8Array {
  const body = ` ${key}=${value}\n`;
  const bodyLength = enc.encode(body).length;
  let length = bodyLength + 1;
  while (String(length).length + bodyLength !== length) length = String(length).length + bodyLength;
  return enc.encode(`${length}${body}`);
}

function asciiTail(path: string): string {
  return path.replace(/[^\x20-\x7e]/g, '_').slice(-100);
}
