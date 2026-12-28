import { scopedStorageKey } from './storageKey';

// Resolve writes only when the transaction commits. Never hold a transaction
// across encryption, network calls or user interaction.
export interface RecordVersion { id: string; version: string; updated: number }
export class StorageTimeout extends Error {}
export class StaleVersion extends Error {}

export function journal<T extends RecordVersion>(name: string) {
  const store = 'drafts';
  function transaction<R>(mode: IDBTransactionMode, work: (s: IDBObjectStore, done: (r: R) => void) => void) {
    let timer: ReturnType<typeof setTimeout>;
    return new Promise<R>((resolve, reject) => {
      const open = indexedDB.open(scopedStorageKey(name), 1);
      let blocked = false;
      let active: IDBTransaction | undefined;
      timer = setTimeout(() => {
        blocked = true;
        try { active?.abort(); } catch { /* May have committed already. Verify before retry. */ }
        reject(new StorageTimeout());
      }, mode === 'readonly' ? 5000 : 10000);
      open.onblocked = () => { blocked = true; reject(new Error('blocked')); };
      open.onupgradeneeded = () => {
        if (blocked) open.transaction?.abort();
        else open.result.createObjectStore(store, { keyPath: 'id' });
      };
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        if (blocked) { db.close(); return; }
        try {
          const tx = db.transaction(store, mode);
          active = tx;
          let result: R;
          tx.oncomplete = () => resolve(result);
          tx.onabort = () => reject(tx.error ?? new StaleVersion());
          work(tx.objectStore(store), r => { result = r; });
        } catch (error) { reject(error); }
        finally { db.close(); }
      };
    }).finally(() => clearTimeout(timer));
  }
  return {
    list: (prefix = '') => transaction<T[]>('readonly', (s, done) => {
      const request = s.getAll(prefix ? IDBKeyRange.bound(prefix, prefix + '\uffff') : undefined);
      request.onsuccess = () => done(prefix ? request.result.sort((a,b) => b.updated - a.updated) : request.result);
    }),
    change: (id: string, expected: string | null, next?: T, matches?: (current:T)=>boolean) =>
      transaction<void>('readwrite', (s, done) => {
        const request = s.get(id);
        request.onsuccess = () => {
          if ((request.result ? request.result.version : null) !== expected || (matches && !matches(request.result)) || (next && next.id !== id)) {
            s.transaction.abort(); return;
          }
          if (next) s.put(next); else s.delete(id);
          done();
        };
      }),
  };
}
