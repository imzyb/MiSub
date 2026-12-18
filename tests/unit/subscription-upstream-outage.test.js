import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const createAdapter = vi.fn();
const getStorageType = vi.fn();
const addLog = vi.fn(async () => true);

vi.mock('../../functions/storage-adapter.js', () => ({
    StorageFactory: {
        createAdapter: (...args) => createAdapter(...args),
        getStorageType: (...args) => getStorageType(...args),
        resolveKV: (env) => env?.MISUB_KV || null,
    },
    STORAGE_TYPES: { KV: 'kv', D1: 'd1' },
}));

vi.mock('../../functions/services/log-service.js', () => ({
    LogService: { addLog: (...args) => addLog(...args) },
    anonymizeLogToken: (value) => String(value),
}));

const UPSTREAM_NODES = [
    'trojan://pass@node1.example.com:443#HK 01',
    'trojan://pass@node2.example.com:443#JP 01',
    'trojan://pass@node3.example.com:443#US 01',
].join('\n');

function createStorageAdapter({ subscriptions, settings = {} } = {}) {
    const store = new Map([
        [
            'worker_settings_v1',
            {
                mytoken: 'stable-token',
                enableFlagEmoji: false,
                enableTrafficNode: false,
                ...settings,
            },
        ],
        ['misub_subscriptions_v1', subscriptions],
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

const AIRPORT = {
    id: 'sub-a',
    name: 'Airport A',
    url: 'https://airport.example/sub',
    enabled: true,
};

// 订阅客户端把「200 + 空内容」当成一次成功更新，会直接清空现有节点。
describe('订阅输出遇到上游不可用', () => {
    let adapter;
    let fetchSpy;
    let background;

    const request = async () => {
        const { handleMisubRequest } =
            await import('../../functions/modules/subscription/main-handler.js');
        return handleMisubRequest({
            request: new Request('https://misub.example/stable-token?target=nodes', {
                headers: { 'User-Agent': 'ClashMeta' },
            }),
            env: {},
            waitUntil: (promise) => background.push(promise),
        });
    };

    beforeEach(() => {
        vi.resetModules();
        vi.clearAllMocks();
        getStorageType.mockResolvedValue('kv');
        adapter = createStorageAdapter({ subscriptions: [AIRPORT] });
        createAdapter.mockReturnValue(adapter);
        background = [];
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => new Response(UPSTREAM_NODES, { status: 200 }))
        );
        fetchSpy = globalThis.fetch;
        vi.spyOn(console, 'log').mockImplementation(() => {});
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.spyOn(console, 'info').mockImplementation(() => {});
        vi.spyOn(console, 'error').mockImplementation(() => {});
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    const nodeCount = (text) => text.split(/\r?\n/).filter((line) => line.trim()).length;
    // 404 不在可重试状态码里，避免用例把时间花在重试退避上
    const upstreamDown = () =>
        fetchSpy.mockImplementation(async () => new Response('Not Found', { status: 404 }));

    it('冷缓存且所有上游失败时返回 503，而不是空内容的 200', async () => {
        upstreamDown();

        const response = await request();

        expect(response.status).toBe(503);
        expect(response.headers.get('Cache-Control')).toContain('no-store');
        const body = await response.text();
        expect(body.trim()).not.toBe('');
        // 失败的结果不得写入聚合缓存
        expect([...adapter.store.keys()].filter((key) => key.startsWith('node_cache_'))).toEqual(
            []
        );
        await Promise.allSettled(background);
    });

    it('上游返回 200 但内容里没有可用节点时同样返回 503', async () => {
        fetchSpy.mockImplementation(
            async () => new Response('<html>blocked</html>', { status: 200 })
        );

        const response = await request();

        expect(response.status).toBe(503);
        await Promise.allSettled(background);
    });

    it('上游恢复后照常输出', async () => {
        upstreamDown();
        expect((await request()).status).toBe(503);

        fetchSpy.mockImplementation(async () => new Response(UPSTREAM_NODES, { status: 200 }));
        const response = await request();

        expect(response.status).toBe(200);
        expect(nodeCount(await response.text())).toBe(3);
        await Promise.allSettled(background);
    });

    it('还有可用的聚合缓存时，上游失败也返回缓存节点', async () => {
        expect(nodeCount(await (await request()).text())).toBe(3);
        const cacheKey = [...adapter.store.keys()].find((key) => key.startsWith('node_cache_'));
        // 把缓存时间拨到「可用期」内（超过 3 分钟新鲜期、未到 1 小时）
        adapter.store.get(cacheKey).timestamp = Date.now() - 10 * 60 * 1000;
        upstreamDown();

        const response = await request();

        expect(response.status).toBe(200);
        // 上游此时是失败的，节点只可能来自聚合缓存
        expect(nodeCount(await response.text())).toBe(3);
        await Promise.allSettled(background);
    });

    it('没有任何订阅源时不适用（本来就没有上游）', async () => {
        adapter = createStorageAdapter({ subscriptions: [] });
        createAdapter.mockReturnValue(adapter);

        const response = await request();

        expect(response.status).toBe(200);
        expect((await response.text()).trim()).toBe('');
        await Promise.allSettled(background);
    });

    // 过滤规则把节点清空是用户配置的预期结果，不是上游故障
    it('上游正常，节点被订阅源自己的 include 全部排除时返回 200 空内容', async () => {
        adapter = createStorageAdapter({
            subscriptions: [{ ...AIRPORT, include: '不会命中的关键词' }],
        });
        createAdapter.mockReturnValue(adapter);

        const response = await request();

        expect(response.status).toBe(200);
        expect((await response.text()).trim()).toBe('');
        await Promise.allSettled(background);
    });

    it('上游正常，节点被全局过滤规则全部排除时返回 200 空内容', async () => {
        adapter = createStorageAdapter({
            subscriptions: [AIRPORT],
            settings: { include: '不会命中的关键词' },
        });
        createAdapter.mockReturnValue(adapter);

        const response = await request();

        expect(response.status).toBe(200);
        expect((await response.text()).trim()).toBe('');
        await Promise.allSettled(background);
    });

    it('访问日志记为 error，而不是「成功生成 0 个节点」', async () => {
        adapter = createStorageAdapter({
            subscriptions: [AIRPORT],
            settings: { enableAccessLog: true },
        });
        createAdapter.mockReturnValue(adapter);
        upstreamDown();

        const response = await request();
        await response.text();
        await Promise.allSettled(background);

        expect(addLog).toHaveBeenCalledTimes(1);
        const payload = addLog.mock.calls[0][1];
        expect(payload.status).toBe('error');
        expect(payload.details.sourceCount).toBe(1);
        expect(payload.details.failCount).toBe(1);
    });
});
