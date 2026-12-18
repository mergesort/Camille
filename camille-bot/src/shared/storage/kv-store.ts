/**
 * KV Storage
 *
 * Abstracts storage operations to allow for future swapping of backends.
 */

export interface KVStore {
  get<T>(key: string): Promise<T | null>;
  list(options: KVListOptions): Promise<KVListResult>;
  set(key: string, value: unknown, options?: KVStoreOptions): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface KVListOptions {
  prefix: string;
  limit?: number;
  cursor?: string;
}

export interface KVListResult {
  keys: string[];
  listComplete: boolean;
  cursor?: string;
}

export interface KVStoreOptions {
  expiration?: number; // Unix seconds
  expirationTtl?: number; // in seconds
}

export class CloudflareKVStore implements KVStore {
  private kv: KVNamespace;

  constructor(kv: KVNamespace) {
    this.kv = kv;
  }

  async get<T>(key: string): Promise<T | null> {
    return this.kv.get<T>(key, 'json');
  }

  async list(options: KVListOptions): Promise<KVListResult> {
    const result = await this.kv.list(options);
    return {
      keys: result.keys.map(({ name }) => name),
      listComplete: result.list_complete,
      ...(!result.list_complete ? { cursor: result.cursor } : {}),
    };
  }

  async set(key: string, value: unknown, options?: KVStoreOptions): Promise<void> {
    await this.kv.put(key, JSON.stringify(value), options);
  }

  async delete(key: string): Promise<void> {
    await this.kv.delete(key);
  }
}
