/** A tiny promise wrapper around one IndexedDB object store, for caches. */
export class KvStore<T> {
  private readonly db: Promise<IDBDatabase>;

  constructor(readonly dbName: string) {
    this.db = new Promise((resolve, reject) => {
      const req = indexedDB.open(dbName, 1);
      req.onupgradeneeded = () => req.result.createObjectStore('kv');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  private async run<R>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<R> | void): Promise<R> {
    const db = await this.db;
    return new Promise((resolve, reject) => {
      const tx = db.transaction('kv', mode);
      const req = fn(tx.objectStore('kv'));
      tx.oncomplete = () => resolve(req ? req.result : (undefined as R));
      tx.onerror = () => reject(tx.error);
    });
  }

  set(key: string, value: T): Promise<unknown> {
    return this.run('readwrite', (s) => s.put(value, key));
  }

  delete(key: string): Promise<unknown> {
    return this.run('readwrite', (s) => s.delete(key));
  }

  async entries(): Promise<[string, T][]> {
    const db = await this.db;
    return new Promise((resolve, reject) => {
      const out: [string, T][] = [];
      const req = db.transaction('kv').objectStore('kv').openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return resolve(out);
        out.push([String(cursor.key), cursor.value as T]);
        cursor.continue();
      };
      req.onerror = () => reject(req.error);
    });
  }

  async close(): Promise<void> {
    (await this.db).close();
  }
}

export function deleteDatabase(name: string): Promise<void> {
  return new Promise((resolve) => {
    const req = indexedDB.deleteDatabase(name);
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
}
