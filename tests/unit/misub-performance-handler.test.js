import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const createAdapter = vi.fn();
const getStorageType = vi.fn();
const authenticate = vi.fn(async () => false);

vi.mock('../../functions/modules/auth-middleware.js', () => ({
    authMiddleware: (...args) => authenticate(...args),
}));

vi.mock('../../functions/storage-adapter.js', () => ({
    StorageFactory: {
        createAdapter: (...args) => createAdapter(...args),
        getStorageType: (...args) => getStorageType(...args),
        resolveKV: (env) => env?.MISUB_KV || null,
    },
    STORAGE_TYPES: { KV: 'kv', D1: 'd1' },
}));

function createStorageAdapter({ settings = {}, subscriptions = [] } = {}) {
    const store = new Map([
        ['worker_settings_v1', settings],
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
        getAllSubscriptions: vi.fn(async () => subscriptions),
        getAllProfiles: vi.fn(async () => []),
    };
}

describe('handleMisubRequest performance diagnostics', () => {
    beforeEach(() => {
        vi.resetModules();
        vi.clearAllMocks();
        authenticate.mockResolvedValue(false);
        getStorageType.mockResolvedValue('kv');
    });
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it.each(['nodes', 'base64'])(
        'times real cache HIT stages and output for %s',
        async (target) => {
            let now = 100;
            vi.stubGlobal('performance', { now: () => now });
            const adapter = createStorageAdapter({
                settings: {
                    mytoken: 'SECRET_TOKEN',
                    enableTrafficNode: false,
                    enableAccessLog: false,
                },
            });
            const nodes = 'trojan://SECRET_NODE@example.com:443#x';
            const originalGet = adapter.get;
            getStorageType.mockImplementation(async () => {
                now += 5;
                return 'kv';
            });
            adapter.get = vi.fn(async (key) => {
                if (key.startsWith('node_cache_')) {
                    now += 7;
                    return {
                        nodes,
                        nodeCount: 1,
                        timestamp: Date.now(),
                        flags: { trafficNodes: false },
                    };
                }
                now += 11;
                return originalGet(key);
            });
            adapter.getAllSubscriptions.mockImplementation(async () => {
                now += 13;
                return [];
            });
            adapter.getAllProfiles.mockImplementation(async () => {
                now += 17;
                return [];
            });
            authenticate.mockImplementation(async () => {
                now += 100;
                return false;
            });
            createAdapter.mockReturnValue(adapter);
            const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
            vi.spyOn(console, 'log').mockImplementation((message) => {
                if (String(message).startsWith('[MiSub Nodes]')) now += 19;
            });
            const fetchSpy = vi.fn();
            vi.stubGlobal('fetch', fetchSpy);
            const { handleMisubRequest } =
                await import('../../functions/modules/subscription/main-handler.js');
            const response = await handleMisubRequest({
                request: new Request(`https://misub.example/SECRET_TOKEN?target=${target}`),
                env: {},
                waitUntil: vi.fn(),
            });
            expect(response.status).toBe(200);
            const body = await response.text();
            expect(target === 'nodes' ? body : atob(body)).toBe(nodes);
            expect(response.headers.get('Cache-Control')).toBe('no-store, no-cache');
            expect(response.headers.get('Content-Type')).toBe('text/plain; charset=utf-8');
            if (target === 'nodes')
                expect(response.headers.get('X-MiSub-Mode')).toBe('node-export-plain');
            expect(fetchSpy).not.toHaveBeenCalled();
            const summaries = infoSpy.mock.calls.filter(
                ([prefix]) => prefix === '[MiSub Performance]'
            );
            expect(summaries).toHaveLength(1);
            expect(summaries[0][1]).toEqual(
                expect.objectContaining({
                    status: 200,
                    cache: 'HIT',
                    storageMs: 46,
                    nodesMs: 7,
                    renderMs: 19,
                    totalMs: 172,
                })
            );
            expect(summaries[0][1]).not.toHaveProperty('successCount');
            expect(summaries[0][1]).not.toHaveProperty('failCount');
        }
    );

    it('emits once for early return without invented node or render stages', async () => {
        createAdapter.mockReturnValue(
            createStorageAdapter({ settings: { mytoken: 'SECRET_TOKEN' } })
        );
        const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
        vi.spyOn(console, 'log').mockImplementation(() => {});
        const { handleMisubRequest } =
            await import('../../functions/modules/subscription/main-handler.js');
        const response = await handleMisubRequest({
            request: new Request('https://misub.example/wrong'),
            env: {},
        });
        expect(response.status).toBe(404);
        expect(await response.text()).toContain('页面未找到');
        const summaries = infoSpy.mock.calls.filter(([prefix]) => prefix === '[MiSub Performance]');
        expect(summaries).toHaveLength(1);
        expect(summaries[0][1]).toHaveProperty('storageMs');
        expect(summaries[0][1]).not.toHaveProperty('nodesMs');
        expect(summaries[0][1]).not.toHaveProperty('renderMs');
    });

    it('preserves the original error and emits once with only the started storage phase', async () => {
        let now = 10;
        vi.stubGlobal('performance', { now: () => now });
        const failure = new Error('SECRET_ERROR');
        getStorageType.mockImplementation(async () => {
            now = 15;
            throw failure;
        });
        const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
        vi.spyOn(console, 'log').mockImplementation(() => {});
        const { handleMisubRequest } =
            await import('../../functions/modules/subscription/main-handler.js');
        await expect(
            handleMisubRequest({
                request: new Request('https://misub.example/SECRET_TOKEN'),
                env: {},
            })
        ).rejects.toBe(failure);
        const summaries = infoSpy.mock.calls.filter(([prefix]) => prefix === '[MiSub Performance]');
        expect(summaries).toEqual([
            [
                '[MiSub Performance]',
                { totalMs: 5, storageMs: 5, outcome: 'error', cache: 'unknown' },
            ],
        ]);
        expect(JSON.stringify(summaries)).not.toContain('SECRET');
    });

    it('omits every phase when URL parsing fails before storage starts', async () => {
        const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
        const { handleMisubRequest } =
            await import('../../functions/modules/subscription/main-handler.js');
        await expect(
            handleMisubRequest({ request: { url: 'invalid SECRET_URL' }, env: {} })
        ).rejects.toThrow();
        const summaries = infoSpy.mock.calls.filter(([prefix]) => prefix === '[MiSub Performance]');
        expect(summaries).toHaveLength(1);
        expect(summaries[0][1]).toEqual({
            totalMs: expect.any(Number),
            outcome: 'error',
            cache: 'unknown',
        });
        expect(JSON.stringify(summaries)).not.toContain('SECRET');
    });

    it('ends node timing before error logging and omits unstarted rendering', async () => {
        let now = 10;
        vi.stubGlobal('performance', { now: () => now });
        createAdapter.mockReturnValue(
            createStorageAdapter({ settings: { mytoken: 'SECRET_TOKEN', enableAccessLog: false } })
        );
        const failure = new Error('SECRET_RESOLVE_ERROR');
        const cache = await import('../../functions/modules/subscription/cache-manager.js');
        vi.spyOn(cache, 'resolveNodeListWithCache').mockImplementation(async () => {
            now += 7;
            throw failure;
        });
        const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
        vi.spyOn(console, 'log').mockImplementation(() => {});
        const { handleMisubRequest } =
            await import('../../functions/modules/subscription/main-handler.js');
        await expect(
            handleMisubRequest({
                request: new Request('https://misub.example/SECRET_TOKEN?target=nodes'),
                env: {},
            })
        ).rejects.toBe(failure);
        const summaries = infoSpy.mock.calls.filter(([prefix]) => prefix === '[MiSub Performance]');
        expect(summaries).toEqual([
            [
                '[MiSub Performance]',
                { totalMs: 7, storageMs: 0, nodesMs: 7, outcome: 'error', cache: 'unknown' },
            ],
        ]);
    });

    it('records the started render stage when response preparation throws', async () => {
        let now = 10;
        vi.stubGlobal('performance', { now: () => now });
        const adapter = createStorageAdapter({
            settings: { mytoken: 'SECRET_TOKEN', enableTrafficNode: false },
        });
        adapter.store.set('node_cache_token_SECRET_TOKEN', {
            nodes: 'trojan://node@example.com:443#x',
            nodeCount: 1,
            timestamp: Date.now(),
            flags: { trafficNodes: false },
        });
        createAdapter.mockReturnValue(adapter);
        const failure = new Error('SECRET_RENDER_ERROR');
        const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
        vi.spyOn(console, 'log').mockImplementation((message) => {
            if (String(message).startsWith('[MiSub Nodes]')) {
                now += 9;
                throw failure;
            }
        });
        const { handleMisubRequest } =
            await import('../../functions/modules/subscription/main-handler.js');
        await expect(
            handleMisubRequest({
                request: new Request('https://misub.example/SECRET_TOKEN?target=nodes'),
                env: {},
            })
        ).rejects.toBe(failure);
        const summaries = infoSpy.mock.calls.filter(([prefix]) => prefix === '[MiSub Performance]');
        expect(summaries).toHaveLength(1);
        expect(summaries[0][1]).toEqual(
            expect.objectContaining({
                totalMs: 9,
                nodesMs: 0,
                renderMs: 9,
                outcome: 'error',
                cache: 'HIT',
            })
        );
        expect(JSON.stringify(summaries)).not.toContain('SECRET');
    });

    it('preserves response body, status and headers when the logger throws', async () => {
        const adapter = createStorageAdapter({
            settings: { mytoken: 'SECRET_TOKEN', enableTrafficNode: false },
        });
        const nodes = 'trojan://SECRET_NODE@example.com:443#x';
        adapter.store.set('node_cache_token_SECRET_TOKEN', {
            nodes,
            nodeCount: 1,
            timestamp: Date.now(),
            flags: { trafficNodes: false },
        });
        createAdapter.mockReturnValue(adapter);
        vi.spyOn(console, 'log').mockImplementation(() => {});
        const { handleMisubRequest } =
            await import('../../functions/modules/subscription/main-handler.js');
        const context = () => ({
            request: new Request('https://misub.example/SECRET_TOKEN?target=nodes'),
            env: {},
            waitUntil: vi.fn(),
        });
        const firstSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
        const original = await handleMisubRequest(context());
        firstSpy.mockRestore();
        const throwingSpy = vi.spyOn(console, 'info').mockImplementation(() => {
            throw new Error('logger');
        });
        const response = await handleMisubRequest(context());
        expect(response.status).toBe(original.status);
        expect([...response.headers]).toEqual([...original.headers]);
        expect(await response.text()).toBe(await original.text());
        expect(
            throwingSpy.mock.calls.filter(([prefix]) => prefix === '[MiSub Performance]')
        ).toHaveLength(1);
    });

    it('emits one allowlisted summary for a successful request without request secrets', async () => {
        const adapter = createStorageAdapter({
            settings: { mytoken: 'SECRET_TOKEN', enableFlagEmoji: false, enableTrafficNode: false },
            subscriptions: [
                {
                    id: 'SECRET_ID',
                    name: 'SECRET_NAME',
                    url: 'https://SECRET_URI/sub',
                    enabled: true,
                },
            ],
        });
        createAdapter.mockReturnValue(adapter);
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => new Response('trojan://SECRET_NODE@example.com:443#x'))
        );
        const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
        vi.spyOn(console, 'log').mockImplementation(() => {});
        const { handleMisubRequest } =
            await import('../../functions/modules/subscription/main-handler.js');
        const response = await handleMisubRequest({
            request: new Request('https://misub.example/SECRET_TOKEN?target=nodes', {
                headers: { 'User-Agent': 'SECRET_UA' },
            }),
            env: {},
            waitUntil: vi.fn(),
        });
        expect(response.status).toBe(200);
        const entries = infoSpy.mock.calls.filter(([prefix]) => prefix === '[MiSub Performance]');
        expect(entries).toHaveLength(1);
        expect(entries[0][1]).toEqual(expect.objectContaining({ status: 200, cache: 'MISS' }));
        expect(JSON.stringify(entries[0])).not.toMatch(/SECRET_(TOKEN|ID|NAME|URI|NODE|UA)/);
    });
});
