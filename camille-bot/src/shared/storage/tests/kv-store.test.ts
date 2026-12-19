import { CloudflareKVStore } from '../kv-store';

describe('CloudflareKVStore', () => {
  let mockKV: KVNamespace;
  let kvStore: CloudflareKVStore;

  beforeEach(() => {
    // Mock KV Namespace
    mockKV = {
      get: jest.fn(),
      list: jest.fn(),
      put: jest.fn(),
      delete: jest.fn(),
    } as unknown as KVNamespace;

    kvStore = new CloudflareKVStore(mockKV);
  });

  test('get should retrieve and parse JSON', async () => {
    const mockData = { test: 'value' };
    (mockKV.get as jest.Mock).mockResolvedValue(mockData);

    const result = await kvStore.get<{ test: string }>('testKey');

    expect(mockKV.get).toHaveBeenCalledWith('testKey', 'json');
    expect(result).toEqual(mockData);
  });

  test('set preserves the expiration when writing JSON', async () => {
    const testData = { test: 'value' };
    await kvStore.set('testKey', testData, { expiration: 1_800_000_000 });

    expect(mockKV.put).toHaveBeenCalledWith('testKey', JSON.stringify(testData), {
      expiration: 1_800_000_000,
    });
  });

  test('list should return matching key names', async () => {
    (mockKV.list as jest.Mock).mockResolvedValue({
      keys: [{ name: 'prefix:first' }, { name: 'prefix:second' }],
      list_complete: true,
      cacheStatus: null,
    });

    const result = await kvStore.list({ prefix: 'prefix:', limit: 2 });

    expect(mockKV.list).toHaveBeenCalledWith({ prefix: 'prefix:', limit: 2 });
    expect(result).toEqual({
      keys: ['prefix:first', 'prefix:second'],
      listComplete: true,
    });
  });

  test('list should preserve the cursor for another page', async () => {
    (mockKV.list as jest.Mock).mockResolvedValue({
      keys: [{ name: 'prefix:first' }],
      list_complete: false,
      cursor: 'next-page',
      cacheStatus: null,
    });

    await expect(kvStore.list({ prefix: 'prefix:', limit: 1 })).resolves.toEqual({
      keys: ['prefix:first'],
      listComplete: false,
      cursor: 'next-page',
    });
  });

  test('delete should remove data', async () => {
    await kvStore.delete('testKey');

    expect(mockKV.delete).toHaveBeenCalledWith('testKey');
  });
});
