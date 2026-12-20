import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const createAdapter = vi.fn();
const getStorageType = vi.fn();

vi.mock('../../functions/storage-adapter.js', () => ({
    StorageFactory: {
        createAdapter: (...args) => createAdapter(...args),
        getStorageType: (...args) => getStorageType(...args),
        resolveKV: (env) => env?.MISUB_KV || null,
    },
    STORAGE_TYPES: { KV: 'kv', D1: 'd1' },
}));

// 域名里不要带地区字母，否则 include / exclude 的关键字会匹配到域名
const UPSTREAM_NODES = [
    'trojan://pass@node1.example.com:443#HK 01',
    'trojan://pass@node2.example.com:443#JP 01',
    'trojan://pass@node3.example.com:443#US 01',
].join('\n');

function createStorageAdapter() {
    const store = new Map([
        [
            'worker_settings_v1',
            { mytoken: 'stable-token', enableFlagEmoji: false, enableTrafficNode: false },
        ],
        [
            'misub_subscriptions_v1',
            [{ id: 'sub-a', name: 'Airport A', url: 'https://airport.example/sub', enabled: true }],
        ],
        ['misub_profiles_v1', []],
    ]);
    return {
        store,
        get: vi.fn(async (key) => (store.has(key) ? store.get(key) : null)),
        put: vi.fn(async (key, value) => {
            store.set(key, value);
            return true;
        }),
        delete: vi.fn(async (key) => {
            store.delete(key);
            return true;
        }),
        getAllSubscriptions: vi.fn(async () => store.get('misub_subscriptions_v1')),
        getAllProfiles: vi.fn(async () => []),
    };
}

async function requestNodes(query) {
    const { handleMisubRequest } =
        await import('../../functions/modules/subscription/main-handler.js');
    const response = await handleMisubRequest({
        request: new Request(`https://misub.example/stable-token?target=nodes${query}`, {
            headers: { 'User-Agent': 'ClashMeta' },
        }),
        env: {},
        waitUntil: vi.fn(),
    });
    return response.text();
}

describe('聚合缓存与请求级参数', () => {
    let adapter;
    let fetchSpy;

    beforeEach(() => {
        vi.resetModules();
        vi.clearAllMocks();
        getStorageType.mockResolvedValue('kv');
        adapter = createStorageAdapter();
        createAdapter.mockReturnValue(adapter);
        fetchSpy = vi.fn(async () => new Response(UPSTREAM_NODES, { status: 200 }));
        vi.stubGlobal('fetch', fetchSpy);
        vi.spyOn(console, 'log').mockImplementation(() => {});
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.spyOn(console, 'info').mockImplementation(() => {});
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    // 默认重命名模板会把节点改成「订阅名-序号」，所以按节点数量而不是原始名称断言
    const nodeCount = (text) => text.split(/\r?\n/).filter((line) => line.trim()).length;

    it('带 exclude 参数的请求不会把过滤后的节点写进共享缓存', async () => {
        // 第一次：带参数请求触发回源并写入缓存
        expect(nodeCount(await requestNodes('&exclude=JP'))).toBe(2);

        // 第二次：不带参数的请求必须拿到完整列表，而不是上一个请求过滤后的结果
        expect(nodeCount(await requestNodes(''))).toBe(3);
    });

    it('同一组参数的请求仍然命中自己的缓存', async () => {
        expect(nodeCount(await requestNodes('&exclude=JP'))).toBe(2);
        expect(nodeCount(await requestNodes('&exclude=JP'))).toBe(2);

        expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    it('参数不同的请求互不串台', async () => {
        expect(nodeCount(await requestNodes('&exclude=JP'))).toBe(2);
        expect(nodeCount(await requestNodes('&exclude=US'))).toBe(2);
        expect(nodeCount(await requestNodes(''))).toBe(3);
    });

    it('带 rename 参数的请求不会把改名结果写进共享缓存', async () => {
        const renamed = await requestNodes('&rename=A@X');
        expect(renamed).toContain('Xirport');
        expect(nodeCount(renamed)).toBe(3);

        const full = await requestNodes('');
        expect(nodeCount(full)).toBe(3);
        expect(full).not.toContain('Xirport');
    });
});
