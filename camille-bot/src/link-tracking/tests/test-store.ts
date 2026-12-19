import type { KVStore, KVStoreOptions } from '../../shared/storage/kv-store';

export function createMemoryStore(synchronizeFirstTwoWrites = false): KVStore & {
  entries: Array<[string, unknown, KVStoreOptions | undefined]>;
} {
  const values = new Map<string, unknown>();
  const entries: Array<[string, unknown, KVStoreOptions | undefined]> = [];
  const expires = new Map<string, number>();
  function expired(key: string) {
    return (expires.get(key) ?? Infinity) <= Date.now() / 1000;
  }
  let waitingWrites = 0;
  let releaseWrites: (() => void) | undefined;
  const writeBarrier = new Promise<void>((resolve) => {
    releaseWrites = resolve;
  });

  return {
    entries,
    async get<T>(key: string): Promise<T | null> {
      if (expired(key)) return null;
      return (values.get(key) as T | undefined) ?? null;
    },
    async list({ prefix, limit, cursor }) {
      const keys = [...values.keys()]
        .filter((key) => key.startsWith(prefix) && !expired(key))
        .sort();
      const start = cursor ? Number(cursor) : 0;
      const end = limit === undefined ? keys.length : start + limit;
      return {
        keys: keys.slice(start, end),
        listComplete: end >= keys.length,
        ...(end < keys.length ? { cursor: String(end) } : {}),
      };
    },
    async set(key, value, options): Promise<void> {
      if (synchronizeFirstTwoWrites && key.endsWith(':1-share')) {
        waitingWrites += 1;
        if (waitingWrites === 2) {
          releaseWrites?.();
        }
        await writeBarrier;
      }
      if (options?.expirationTtl) expires.set(key, Date.now() / 1000 + options.expirationTtl);
      if (options?.expiration) expires.set(key, options.expiration);
      values.set(key, value);
      entries.push([key, value, options]);
    },
    async delete(key): Promise<void> {
      values.delete(key);
    },
  };
}
