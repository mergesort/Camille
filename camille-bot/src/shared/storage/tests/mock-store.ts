import { vi } from 'vitest';
import type { KVStore } from '../kv-store';

export function createMockStore() {
  const get = vi.fn().mockResolvedValue(null);
  return {
    get,
    list: vi.fn<KVStore['list']>().mockResolvedValue({ keys: [], listComplete: true }),
    set: vi.fn<KVStore['set']>().mockResolvedValue(undefined),
    delete: vi.fn<KVStore['delete']>().mockResolvedValue(undefined),
  } satisfies KVStore;
}
