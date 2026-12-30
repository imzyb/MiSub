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

function createStorageAdapter({ settings = {}, subscriptions = [], profiles = [] } = {}) {
    const store = new Map([
        ['worker_settings_v1', settings],
        ['misub_subscriptions_v1', subscriptions],
        ['misub_profiles_v1', profiles],
    ]);

    return {
        store,
        get: vi.fn(async (key) => (store.has(key) ? store.get(key) : null)),
        put: vi.fn(async (key, value) => {
            store.set(key, value);
            return true;
        }),
        getAllSubscriptions: vi.fn(async () => subscriptions),
        getAllProfiles: vi.fn(async () => profiles),
        getSubscriptionsByIds: vi.fn(async (ids) =>
            subscriptions.filter((item) => ids.includes(item.id))
        ),
    };
}

function silenceExpectedRequestLogs() {
    return vi.spyOn(console, 'log').mockImplementation(() => {});
}

describe('handleMisubRequest regression coverage', () => {
    beforeEach(() => {
        vi.resetModules();
        vi.clearAllMocks();
        getStorageType.mockResolvedValue('kv');
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('keys profile aggregate caches by immutable internal profile id', async () => {
        const subscriptions = [
            {
                id: 'sub-b',
                name: 'Profile B subscription',
                url: 'https://profile-b.example/sub',
                enabled: true,
            },
        ];
        const profiles = [
            {
                id: 'profile-b',
                customId: 'reused',
                linkId: 'profile-b-link',
                name: 'Profile B',
                enabled: true,
                subscriptions: ['sub-b'],
                manualNodes: [],
            },
        ];
        const adapter = createStorageAdapter({
            settings: {
                mytoken: 'stable-token',
                profileToken: 'profiles',
                enableFlagEmoji: false,
                enableTrafficNode: false,
            },
            subscriptions,
            profiles,
        });
        adapter.store.set('node_cache_profile_reused', {
            nodes: 'trojan://old-pass@profile-a.example:443#Profile-A',
            timestamp: Date.now(),
            nodeCount: 1,
            sources: ['Profile A subscription'],
            flags: { trafficNodes: false },
        });
        createAdapter.mockReturnValue(adapter);
        const fetchMock = vi.fn(
            async () =>
                new Response('trojan://new-pass@profile-b.example:443#Profile-B', {
                    status: 200,
                })
        );
        vi.stubGlobal('fetch', fetchMock);

        const logSpy = silenceExpectedRequestLogs();
        try {
            const { handleMisubRequest } =
                await import('../../functions/modules/subscription/main-handler.js');
            const response = await handleMisubRequest({
                request: new Request('https://misub.example/profiles/reused?target=nodes', {
                    headers: { 'User-Agent': 'ClashMeta' },
                }),
                env: {},
                waitUntil: vi.fn(),
            });
            const text = await response.text();

            expect(response.status).toBe(200);
            expect(text).toContain('profile-b.example');
            expect(text).not.toContain('profile-a.example');
            expect(fetchMock).toHaveBeenCalledOnce();
            expect(adapter.store.get('node_cache_profile_profile-b')).toEqual(
                expect.objectContaining({
                    nodes: expect.stringContaining('profile-b.example'),
                    nodeCount: 1,
                })
            );
        } finally {
            logSpy.mockRestore();
        }
    });

    it.each(['base', 'std', 'full', 'relay'])(
        'generates a valid Surge catch-all rule for the %s built-in rule level',
        async (level) => {
            const adapter = createStorageAdapter({
                settings: {
                    mytoken: 'stable-token',
                    enableFlagEmoji: false,
                    enableTrafficNode: false,
                },
                subscriptions: [
                    {
                        id: 'sub-a',
                        name: 'Airport',
                        url: 'https://airport.example/sub',
                        enabled: true,
                    },
                ],
            });
            createAdapter.mockReturnValue(adapter);
            vi.stubGlobal(
                'fetch',
                vi.fn(async () => new Response('trojan://pass@example.com:443#HK'))
            );
            const logSpy = silenceExpectedRequestLogs();
            try {
                const { handleMisubRequest } =
                    await import('../../functions/modules/subscription/main-handler.js');
                const response = await handleMisubRequest({
                    request: new Request(
                        `https://misub.example/stable-token?target=surge&ver=4&builtin=1&level=${level}&refresh=1`,
                        {
                            headers: { 'User-Agent': 'Surge' },
                        }
                    ),
                    env: {},
                    waitUntil: vi.fn(),
                });
                const text = await response.text();
                const lines = text.trim().split('\n');
                expect(response.status).toBe(200);
                expect(lines[0]).toMatch(/^#!MANAGED-CONFIG /);
                expect(lines.filter((line) => line.startsWith('MATCH,'))).toEqual([]);
                const finalRule = `FINAL,${level === 'relay' ? '🌍 总出口' : '🚀 节点选择'},dns-failed`;
                expect(lines.filter((line) => line.startsWith('FINAL,'))).toEqual([finalRule]);
                expect(lines.at(-1)).toBe(finalRule);
            } finally {
                logSpy.mockRestore();
            }
        }
    );

    it('uses the real storage adapter for per-subscription protective node cache', async () => {
        const subscriptions = [
            {
                id: 'sub-a',
                name: '鏈哄満A',
                url: 'https://airport.example/sub',
                enabled: true,
                enableNodeCache: true,
            },
        ];
        const adapter = createStorageAdapter({
            settings: { mytoken: 'stable-token', enableFlagEmoji: false, enableTrafficNode: false },
            subscriptions,
        });
        createAdapter.mockReturnValue(adapter);
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => new Response('trojan://pass@example.com:443#HK', { status: 200 }))
        );

        const logSpy = silenceExpectedRequestLogs();
        try {
            const { handleMisubRequest } =
                await import('../../functions/modules/subscription/main-handler.js');
            const response = await handleMisubRequest({
                request: new Request('https://misub.example/stable-token?target=nodes&refresh=1', {
                    headers: { 'User-Agent': 'ClashMeta' },
                }),
                env: {},
                waitUntil: vi.fn(),
            });
            const text = await response.text();

            expect(response.status).toBe(200);
            expect(text).toContain('trojan://pass@example.com:443#');
            expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('[MiSub Request]'));
            expect(logSpy).toHaveBeenCalledWith('[MiSub UA] ClashMeta');
            expect(logSpy).toHaveBeenCalledWith('[MiSub Nodes] Count/Length: 68');
            expect(adapter.put).toHaveBeenCalledWith(
                'node_cache_subscription_sub-a',
                expect.objectContaining({
                    nodes: ['trojan://pass@example.com:443#HK'],
                    nodeCount: 1,
                })
            );
        } finally {
            logSpy.mockRestore();
        }
    });

    it('normalizes external converter hosts and uses the current base64 subscription as its data source', async () => {
        const subscriptions = [
            {
                id: 'sub-a',
                name: '鏈哄満A',
                url: 'https://airport.example/sub',
                enabled: true,
            },
        ];
        const adapter = createStorageAdapter({
            settings: {
                mytoken: 'stable-token',
                enableFlagEmoji: false,
                enableTrafficNode: false,
                subconverter: { engineMode: 'external', defaultBackend: 'sub.example' },
            },
            subscriptions,
        });
        createAdapter.mockReturnValue(adapter);
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => new Response('trojan://pass@example.com:443#HK', { status: 200 }))
        );

        const logSpy = silenceExpectedRequestLogs();
        try {
            const { handleMisubRequest } =
                await import('../../functions/modules/subscription/main-handler.js');
            const initialResponse = await handleMisubRequest({
                request: new Request('https://misub.example/stable-token?target=clash&refresh=1', {
                    headers: { 'User-Agent': 'ClashMeta' },
                }),
                env: {},
                waitUntil: vi.fn(),
            });
            const redirectUrl = new URL(initialResponse.headers.get('Location'));
            const dataSourceUrl = new URL(redirectUrl.searchParams.get('url'));

            expect(initialResponse.status).toBe(302);
            expect(redirectUrl.origin + redirectUrl.pathname).toBe('https://sub.example/sub');
            expect(redirectUrl.searchParams.get('target')).toBe('clash');
            expect(dataSourceUrl.origin + dataSourceUrl.pathname).toBe(
                'https://misub.example/stable-token'
            );
            expect(dataSourceUrl.searchParams.has('base64')).toBe(true);
            expect(dataSourceUrl.searchParams.get('callback_token')).toBe('external');
            expect(dataSourceUrl.searchParams.has('target')).toBe(false);
            expect(dataSourceUrl.searchParams.has('refresh')).toBe(false);
            expect(redirectUrl.searchParams.get('url')).not.toContain('trojan://pass@example.com');
            expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('[MiSub Request]'));
            expect(logSpy).toHaveBeenCalledWith('[MiSub Nodes] Count/Length: 68');
        } finally {
            logSpy.mockRestore();
        }
    });

    it('uses the current base64 subscription for large external redirects without callback secrets or temporary writes', async () => {
        const subscriptions = [
            {
                id: 'sub-a',
                name: 'Airport A',
                url: 'https://airport.example/sub',
                enabled: true,
            },
        ];
        const adapter = createStorageAdapter({
            settings: {
                mytoken: 'stable-token',
                enableFlagEmoji: false,
                enableTrafficNode: false,
                subconverter: { engineMode: 'external', defaultBackend: 'sub.example' },
            },
            subscriptions,
        });
        const kvWrites = new Map();
        const env = {
            MISUB_KV: {
                get: vi.fn(async (key) => kvWrites.get(key) || null),
                put: vi.fn(async (key, value) => {
                    kvWrites.set(key, value);
                }),
                delete: vi.fn(async (key) => {
                    kvWrites.delete(key);
                }),
            },
        };
        createAdapter.mockReturnValue(adapter);
        const bigNodeList = Array.from(
            { length: 90 },
            (_, index) => `trojan://pass${index}@example.com:443#HK-${index}`
        ).join('\n');
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => new Response(bigNodeList, { status: 200 }))
        );

        const logSpy = silenceExpectedRequestLogs();
        try {
            const { handleMisubRequest } =
                await import('../../functions/modules/subscription/main-handler.js');
            const response = await handleMisubRequest({
                request: new Request('https://misub.example/stable-token?target=clash&refresh=1', {
                    headers: { 'User-Agent': 'ClashMeta' },
                }),
                env,
                waitUntil: vi.fn(),
            });
            const redirectUrl = new URL(response.headers.get('Location'));
            const dataSourceUrl = new URL(redirectUrl.searchParams.get('url'));

            expect(response.status).toBe(302);
            expect(redirectUrl.origin + redirectUrl.pathname).toBe('https://sub.example/sub');
            expect(redirectUrl.searchParams.get('target')).toBe('clash');
            expect(dataSourceUrl.origin + dataSourceUrl.pathname).toBe(
                'https://misub.example/stable-token'
            );
            expect(dataSourceUrl.searchParams.has('base64')).toBe(true);
            expect(dataSourceUrl.searchParams.get('callback_token')).toBe('external');
            expect(dataSourceUrl.searchParams.has('target')).toBe(false);
            expect(dataSourceUrl.searchParams.has('refresh')).toBe(false);
            expect(redirectUrl.searchParams.get('url')).not.toContain('trojan://pass0@example.com');
            const externalNodeCacheWrites = [...kvWrites.entries()].filter(([key]) =>
                key.startsWith('tmp_external_nodes:')
            );
            expect(externalNodeCacheWrites).toHaveLength(0);
            expect(response.headers.get('X-MiSub-Mode')).toBe('external-redirect-v2');
        } finally {
            logSpy.mockRestore();
        }
    });

    it.each([
        ['bare default backend', 'subapi.cmliussss.net', 'https://subapi.cmliussss.net/sub'],
        [
            'legacy default backend URL',
            'https://subapi.cmliussss.net/sub?',
            'https://subapi.cmliussss.net/sub',
        ],
        ['FatSheep backend host', 'api.v1.mk', 'https://api.v1.mk/sub'],
        ['FatSheep legacy URL', 'https://api.v1.mk/sub?', 'https://api.v1.mk/sub'],
    ])(
        'normalizes %s for external converter redirects',
        async (_label, backend, expectedEndpoint) => {
            const subscriptions = [
                {
                    id: 'sub-a',
                    name: 'Airport A',
                    url: 'https://airport.example/sub',
                    enabled: true,
                },
            ];
            const adapter = createStorageAdapter({
                settings: {
                    mytoken: 'stable-token',
                    enableFlagEmoji: false,
                    enableTrafficNode: false,
                    subconverter: { engineMode: 'external', defaultBackend: backend },
                },
                subscriptions,
            });
            createAdapter.mockReturnValue(adapter);
            vi.stubGlobal(
                'fetch',
                vi.fn(async () => new Response('trojan://pass@example.com:443#HK', { status: 200 }))
            );

            const logSpy = silenceExpectedRequestLogs();
            try {
                const { handleMisubRequest } =
                    await import('../../functions/modules/subscription/main-handler.js');
                const response = await handleMisubRequest({
                    request: new Request(
                        'https://misub.example/stable-token?target=clash&refresh=1',
                        {
                            headers: { 'User-Agent': 'ClashMeta' },
                        }
                    ),
                    env: {},
                    waitUntil: vi.fn(),
                });
                const redirectUrl = new URL(response.headers.get('Location'));
                const dataSourceUrl = new URL(redirectUrl.searchParams.get('url'));

                expect(response.status).toBe(302);
                expect(redirectUrl.origin + redirectUrl.pathname).toBe(expectedEndpoint);
                expect(redirectUrl.searchParams.get('target')).toBe('clash');
                expect(dataSourceUrl.origin + dataSourceUrl.pathname).toBe(
                    'https://misub.example/stable-token'
                );
                expect(dataSourceUrl.searchParams.has('base64')).toBe(true);
                expect(dataSourceUrl.searchParams.get('callback_token')).toBe('external');
                expect(dataSourceUrl.searchParams.has('target')).toBe(false);
                expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('[MiSub Request]'));
                expect(logSpy).toHaveBeenCalledWith('[MiSub Nodes] Count/Length: 51');
            } finally {
                logSpy.mockRestore();
            }
        }
    );

    it('treats a whitespace-only target as automatic format selection for Hiddify', async () => {
        const subscriptions = [
            {
                id: 'sub-a',
                name: 'Airport A',
                url: 'https://airport.example/sub',
                enabled: true,
            },
        ];
        const adapter = createStorageAdapter({
            settings: {
                mytoken: 'stable-token',
                enableFlagEmoji: false,
                enableTrafficNode: false,
                subconverter: { engineMode: 'external', defaultBackend: 'sub.example' },
            },
            subscriptions,
        });
        createAdapter.mockReturnValue(adapter);
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => new Response('trojan://pass@example.com:443#HK', { status: 200 }))
        );

        const logSpy = silenceExpectedRequestLogs();
        try {
            const { handleMisubRequest } =
                await import('../../functions/modules/subscription/main-handler.js');
            const response = await handleMisubRequest({
                request: new Request('https://misub.example/stable-token?target=%20%20&refresh=1', {
                    headers: {
                        'User-Agent': 'HiddifyNext/4.1.1 (android) like ClashMeta v2ray sing-box',
                    },
                }),
                env: {},
                waitUntil: vi.fn(),
            });

            expect(response.status).toBe(200);
            expect(response.headers.get('Location')).toBeNull();
            expect(response.headers.get('Content-Type')).toContain('application/json');
        } finally {
            logSpy.mockRestore();
        }
    });

    it('normalizes an explicit Clash target before selecting the builtin renderer', async () => {
        const subscriptions = [
            {
                id: 'sub-a',
                name: 'Airport A',
                url: 'https://airport.example/sub',
                enabled: true,
            },
        ];
        const adapter = createStorageAdapter({
            settings: {
                mytoken: 'stable-token',
                enableFlagEmoji: false,
                enableTrafficNode: false,
            },
            subscriptions,
        });
        createAdapter.mockReturnValue(adapter);
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => new Response('trojan://pass@example.com:443#HK', { status: 200 }))
        );

        const logSpy = silenceExpectedRequestLogs();
        try {
            const { handleMisubRequest } =
                await import('../../functions/modules/subscription/main-handler.js');
            const response = await handleMisubRequest({
                request: new Request(
                    'https://misub.example/stable-token?target=%20CLASH%20&refresh=1&builtin=true',
                    { headers: { 'User-Agent': 'Shadowrocket/2.0' } }
                ),
                env: {},
                waitUntil: vi.fn(),
            });
            const text = await response.text();

            expect(response.status).toBe(200);
            expect(text).toContain('proxies:');
            expect(response.headers.get('Content-Type')).toContain('yaml');
        } finally {
            logSpy.mockRestore();
        }
    });

    it('returns current fetch traffic header on the first builtin response', async () => {
        const subscriptions = [
            {
                id: 'sub-a',
                name: 'Airport A',
                url: 'https://airport.example/sub',
                enabled: true,
                userInfo: null,
            },
        ];
        const adapter = createStorageAdapter({
            settings: { mytoken: 'stable-token', enableFlagEmoji: false, enableTrafficNode: false },
            subscriptions,
        });
        createAdapter.mockReturnValue(adapter);
        vi.stubGlobal(
            'fetch',
            vi.fn(
                async () =>
                    new Response('trojan://pass@example.com:443#HK', {
                        status: 200,
                        headers: {
                            'subscription-userinfo':
                                'upload=10; download=20; total=1000; expire=2000',
                        },
                    })
            )
        );

        const waitUntilPromises = [];
        const logSpy = silenceExpectedRequestLogs();
        try {
            const { handleMisubRequest } =
                await import('../../functions/modules/subscription/main-handler.js');
            const response = await handleMisubRequest({
                request: new Request(
                    'https://misub.example/stable-token?target=clash&refresh=1&builtin=true',
                    {
                        headers: { 'User-Agent': 'ClashMeta' },
                    }
                ),
                env: {},
                waitUntil: (promise) => waitUntilPromises.push(promise),
            });
            const text = await response.text();

            expect(response.status).toBe(200);
            expect(text).toContain('proxies:');
            expect(response.headers.get('Subscription-Userinfo')).toBe(
                'upload=10; download=20; total=1000; expire=2000'
            );
            expect(waitUntilPromises.length).toBeGreaterThan(0);
            expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('[MiSub Request]'));
            expect(logSpy).toHaveBeenCalledWith('[MiSub Nodes] Count/Length: 51');
        } finally {
            logSpy.mockRestore();
        }
    });

    it('returns an error instead of Base64 when a requested Clash template is unavailable', async () => {
        const subscriptions = [
            {
                id: 'sub-a',
                name: 'Airport A',
                url: 'https://airport.example/sub',
                enabled: true,
            },
        ];
        const adapter = createStorageAdapter({
            settings: {
                mytoken: 'stable-token',
                enableFlagEmoji: false,
                enableTrafficNode: false,
                transformConfigMode: 'custom',
                transformConfig: 'https://templates.example/unavailable.yaml',
            },
            subscriptions,
        });
        createAdapter.mockReturnValue(adapter);
        vi.stubGlobal(
            'fetch',
            vi.fn(async (input) => {
                const url = String(input);
                if (url === 'https://templates.example/unavailable.yaml') {
                    return new Response('unavailable', { status: 503 });
                }
                return new Response('trojan://pass@example.com:443#HK', { status: 200 });
            })
        );

        const logSpy = silenceExpectedRequestLogs();
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
        try {
            const { handleMisubRequest } =
                await import('../../functions/modules/subscription/main-handler.js');
            const response = await handleMisubRequest({
                request: new Request(
                    'https://misub.example/stable-token?target=clash&refresh=1&builtin=true',
                    { headers: { 'User-Agent': 'ClashMeta' } }
                ),
                env: {},
                waitUntil: vi.fn(),
            });
            const text = await response.text();

            expect(response.status).toBe(502);
            expect(response.headers.get('X-MiSub-Mode')).toBe('template-error-clash');
            expect(text).toContain('Remote template unavailable');
            expect(text).not.toContain('dHJvamFuOi8v');
        } finally {
            logSpy.mockRestore();
            errorSpy.mockRestore();
        }
    });

    it('redacts remote template failure details from persisted access logs', async () => {
        const templateUrl = 'https://templates.example/private-template.yaml?token=sensitive';
        const subscriptions = [
            {
                id: 'sub-a',
                name: 'Airport A',
                url: 'https://airport.example/sub',
                enabled: true,
            },
        ];
        const adapter = createStorageAdapter({
            settings: {
                mytoken: 'stable-token',
                enableAccessLog: true,
                enableFlagEmoji: false,
                enableTrafficNode: false,
                transformConfigMode: 'custom',
                transformConfig: templateUrl,
            },
            subscriptions,
        });
        createAdapter.mockReturnValue(adapter);
        vi.stubGlobal(
            'fetch',
            vi.fn(async (input) => {
                if (String(input) === templateUrl) {
                    throw new Error(`upstream exposed ${templateUrl}`);
                }
                return new Response('trojan://pass@example.com:443#HK', { status: 200 });
            })
        );

        const { LogService } = await import('../../functions/services/log-service.js');
        const addLogSpy = vi.spyOn(LogService, 'addLog').mockResolvedValue(null);
        const logSpy = silenceExpectedRequestLogs();
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
        try {
            const { handleMisubRequest } =
                await import('../../functions/modules/subscription/main-handler.js');
            const response = await handleMisubRequest({
                request: new Request(
                    'https://misub.example/stable-token?target=clash&refresh=1&builtin=true',
                    { headers: { 'User-Agent': 'ClashMeta' } }
                ),
                env: {},
                waitUntil: vi.fn(),
            });

            expect(response.status).toBe(502);
            expect(addLogSpy).toHaveBeenCalledTimes(1);
            const payload = addLogSpy.mock.calls[0][1];
            expect(payload.status).toBe('error');
            expect(payload.details.error).toBe('Remote template unavailable');
            expect(payload.summary).toBe('转换失败: Remote template unavailable');
            expect(JSON.stringify(payload)).not.toContain(templateUrl);
            expect(JSON.stringify(payload)).not.toContain('upstream exposed');
        } finally {
            logSpy.mockRestore();
            errorSpy.mockRestore();
        }
    });

    it('rejects an unconditional template 304 instead of reviving expired cache', async () => {
        const templateUrl = 'https://templates.example/unconditional-304.yaml';
        const subscriptions = [
            {
                id: 'sub-a',
                name: 'Airport A',
                url: 'https://airport.example/sub',
                enabled: true,
            },
        ];
        const adapter = createStorageAdapter({
            settings: {
                mytoken: 'stable-token',
                enableFlagEmoji: false,
                enableTrafficNode: false,
                transformConfigMode: 'custom',
                transformConfig: templateUrl,
            },
            subscriptions,
        });
        const templateCacheKey = `transform_template_${btoa(templateUrl).replace(/=+$/g, '')}`;
        adapter.store.set(templateCacheKey, {
            nodes: 'proxies: []',
            timestamp: Date.now() - 25 * 60 * 60 * 1000,
        });
        createAdapter.mockReturnValue(adapter);
        vi.stubGlobal(
            'fetch',
            vi.fn(async (input) => {
                if (String(input) === templateUrl) {
                    return new Response(null, { status: 304 });
                }
                return new Response('trojan://pass@example.com:443#HK', { status: 200 });
            })
        );

        const logSpy = silenceExpectedRequestLogs();
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
        try {
            const { handleMisubRequest } =
                await import('../../functions/modules/subscription/main-handler.js');
            const response = await handleMisubRequest({
                request: new Request(
                    'https://misub.example/stable-token?target=clash&refresh=1&builtin=true',
                    { headers: { 'User-Agent': 'ClashMeta' } }
                ),
                env: {},
                waitUntil: vi.fn(),
            });

            expect(response.status).toBe(502);
            expect(response.headers.get('X-MiSub-Mode')).toBe('template-error-clash');
            expect(await response.text()).toBe('Remote template unavailable');
            expect(adapter.store.get(templateCacheKey).timestamp).toBeLessThan(
                Date.now() - 24 * 60 * 60 * 1000
            );
        } finally {
            logSpy.mockRestore();
            errorSpy.mockRestore();
        }
    });

    it('returns an error when reading a requested Clash template response fails', async () => {
        const subscriptions = [
            {
                id: 'sub-a',
                name: 'Airport A',
                url: 'https://airport.example/sub',
                enabled: true,
            },
        ];
        const adapter = createStorageAdapter({
            settings: {
                mytoken: 'stable-token',
                enableFlagEmoji: false,
                enableTrafficNode: false,
                transformConfigMode: 'custom',
                transformConfig: 'https://templates.example/interrupted.yaml',
            },
            subscriptions,
        });
        createAdapter.mockReturnValue(adapter);
        vi.stubGlobal(
            'fetch',
            vi.fn(async (input) => {
                const url = String(input);
                if (url === 'https://templates.example/interrupted.yaml') {
                    return {
                        status: 200,
                        ok: true,
                        headers: new Headers(),
                        text: vi.fn(async () => {
                            throw new TypeError('stream interrupted');
                        }),
                    };
                }
                return new Response('trojan://pass@example.com:443#HK', { status: 200 });
            })
        );

        const logSpy = silenceExpectedRequestLogs();
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
        try {
            const { handleMisubRequest } =
                await import('../../functions/modules/subscription/main-handler.js');
            const response = await handleMisubRequest({
                request: new Request(
                    'https://misub.example/stable-token?target=clash&refresh=1&builtin=true',
                    { headers: { 'User-Agent': 'ClashMeta' } }
                ),
                env: {},
                waitUntil: vi.fn(),
            });

            expect(response.status).toBe(502);
            expect(response.headers.get('X-MiSub-Mode')).toBe('template-error-clash');
            expect(await response.text()).toBe('Remote template unavailable');
        } finally {
            logSpy.mockRestore();
            errorSpy.mockRestore();
        }
    });

    it('preserves the existing Base64 fallback for non-Clash template failures', async () => {
        const subscriptions = [
            {
                id: 'sub-a',
                name: 'Airport A',
                url: 'https://airport.example/sub',
                enabled: true,
            },
        ];
        const adapter = createStorageAdapter({
            settings: {
                mytoken: 'stable-token',
                enableFlagEmoji: false,
                enableTrafficNode: false,
                transformConfigMode: 'custom',
                transformConfig: 'https://templates.example/unavailable.yaml',
            },
            subscriptions,
        });
        createAdapter.mockReturnValue(adapter);
        vi.stubGlobal(
            'fetch',
            vi.fn(async (input) => {
                if (String(input) === 'https://templates.example/unavailable.yaml') {
                    return new Response('unavailable', { status: 503 });
                }
                return new Response('trojan://pass@example.com:443#HK', { status: 200 });
            })
        );

        const logSpy = silenceExpectedRequestLogs();
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
        try {
            const { handleMisubRequest } =
                await import('../../functions/modules/subscription/main-handler.js');
            const response = await handleMisubRequest({
                request: new Request(
                    'https://misub.example/stable-token?target=singbox&refresh=1&builtin=true'
                ),
                env: {},
                waitUntil: vi.fn(),
            });
            const decoded = Buffer.from(await response.text(), 'base64').toString('utf-8');

            expect(response.status).toBe(200);
            expect(response.headers.get('X-MiSub-Mode')).toBeNull();
            expect(decoded).toContain('trojan://pass@example.com:443#');
        } finally {
            logSpy.mockRestore();
            errorSpy.mockRestore();
        }
    });

    it('uses the subscription group expiration time in the output traffic header', async () => {
        const subscriptions = [
            {
                id: 'sub-a',
                name: 'Airport A',
                url: 'https://airport.example/sub',
                enabled: true,
                userInfo: null,
            },
        ];
        const profileExpiresAt = '2030-01-02T03:04:05.000Z';
        const adapter = createStorageAdapter({
            settings: {
                mytoken: 'stable-token',
                profileToken: 'stable-token',
                enableFlagEmoji: false,
                enableTrafficNode: false,
            },
            subscriptions,
            profiles: [
                {
                    id: 'profile-a',
                    name: 'Profile A',
                    enabled: true,
                    expiresAt: profileExpiresAt,
                    subscriptions: ['sub-a'],
                    manualNodes: [],
                },
            ],
        });
        createAdapter.mockReturnValue(adapter);
        vi.stubGlobal(
            'fetch',
            vi.fn(
                async () =>
                    new Response('trojan://pass@example.com:443#HK', {
                        status: 200,
                        headers: {
                            'subscription-userinfo':
                                'upload=10; download=20; total=1000; expire=2000',
                        },
                    })
            )
        );

        const logSpy = silenceExpectedRequestLogs();
        try {
            const { handleMisubRequest } =
                await import('../../functions/modules/subscription/main-handler.js');
            const response = await handleMisubRequest({
                request: new Request(
                    'https://misub.example/stable-token/profile-a?target=nodes&refresh=1',
                    {
                        headers: { 'User-Agent': 'ClashMeta' },
                    }
                ),
                env: {},
                waitUntil: vi.fn(),
            });

            expect(response.status).toBe(200);
            expect(response.headers.get('Subscription-Userinfo')).toBe(
                `upload=10; download=20; total=1000; expire=${Math.floor(new Date(profileExpiresAt).getTime() / 1000)}`
            );
        } finally {
            logSpy.mockRestore();
        }
    });

    it('falls back to the merged subscription expiration when the group expiration is not set', async () => {
        const subscriptions = [
            {
                id: 'sub-a',
                name: 'Airport A',
                url: 'https://airport.example/sub',
                enabled: true,
                userInfo: null,
            },
        ];
        const adapter = createStorageAdapter({
            settings: {
                mytoken: 'stable-token',
                profileToken: 'stable-token',
                enableFlagEmoji: false,
                enableTrafficNode: false,
            },
            subscriptions,
            profiles: [
                {
                    id: 'profile-a',
                    name: 'Profile A',
                    enabled: true,
                    expiresAt: '',
                    subscriptions: ['sub-a'],
                    manualNodes: [],
                },
            ],
        });
        createAdapter.mockReturnValue(adapter);
        vi.stubGlobal(
            'fetch',
            vi.fn(
                async () =>
                    new Response('trojan://pass@example.com:443#HK', {
                        status: 200,
                        headers: {
                            'subscription-userinfo':
                                'upload=10; download=20; total=1000; expire=2000',
                        },
                    })
            )
        );

        const logSpy = silenceExpectedRequestLogs();
        try {
            const { handleMisubRequest } =
                await import('../../functions/modules/subscription/main-handler.js');
            const response = await handleMisubRequest({
                request: new Request(
                    'https://misub.example/stable-token/profile-a?target=nodes&refresh=1',
                    {
                        headers: { 'User-Agent': 'ClashMeta' },
                    }
                ),
                env: {},
                waitUntil: vi.fn(),
            });

            expect(response.status).toBe(200);
            expect(response.headers.get('Subscription-Userinfo')).toBe(
                'upload=10; download=20; total=1000; expire=2000'
            );
        } finally {
            logSpy.mockRestore();
        }
    });

    it('shows the subscription group expiration in the virtual node list', async () => {
        const subscriptions = [
            {
                id: 'sub-a',
                name: 'Airport A',
                url: 'https://airport.example/sub',
                enabled: true,
                userInfo: { upload: 10, download: 20, total: 1000, expire: 2000 },
            },
        ];
        const profileExpiresAt = '2030-01-02T03:04:05.000Z';
        const adapter = createStorageAdapter({
            settings: {
                mytoken: 'stable-token',
                profileToken: 'stable-token',
                enableFlagEmoji: false,
                enableTrafficNode: true,
            },
            subscriptions,
            profiles: [
                {
                    id: 'profile-a',
                    name: 'Profile A',
                    enabled: true,
                    expiresAt: profileExpiresAt,
                    subscriptions: ['sub-a'],
                    manualNodes: [],
                },
            ],
        });
        createAdapter.mockReturnValue(adapter);
        vi.stubGlobal(
            'fetch',
            vi.fn(
                async () =>
                    new Response('trojan://pass@example.com:443#HK', {
                        status: 200,
                        headers: {
                            'subscription-userinfo':
                                'upload=10; download=20; total=1000; expire=2000',
                        },
                    })
            )
        );

        const logSpy = silenceExpectedRequestLogs();
        try {
            const { handleMisubRequest } =
                await import('../../functions/modules/subscription/main-handler.js');
            const response = await handleMisubRequest({
                request: new Request(
                    'https://misub.example/stable-token/profile-a?target=nodes&refresh=1',
                    {
                        headers: { 'User-Agent': 'ClashMeta' },
                    }
                ),
                env: {},
                waitUntil: vi.fn(),
            });
            const text = decodeURIComponent(await response.text());

            expect(response.status).toBe(200);
            expect(text).toContain('流量剩余 ≫ 970 B');
            expect(text).toContain('到期时间 ≫ 2030-01-02');
        } finally {
            logSpy.mockRestore();
        }
    });

    it('shows the merged source expiration when the subscription group expiration is not set', async () => {
        const subscriptions = [
            {
                id: 'sub-a',
                name: 'Airport A',
                url: 'https://a.example/sub',
                enabled: true,
                userInfo: { upload: 0, download: 0, total: 1000, expire: 1893456000 },
            },
            {
                id: 'sub-b',
                name: 'Airport B',
                url: 'https://b.example/sub',
                enabled: true,
                userInfo: { upload: 0, download: 0, total: 1000, expire: 1924992000 },
            },
        ];
        const adapter = createStorageAdapter({
            settings: {
                mytoken: 'stable-token',
                profileToken: 'stable-token',
                enableFlagEmoji: false,
                enableTrafficNode: true,
                mergeExpireStrategy: 'min',
            },
            subscriptions,
            profiles: [
                {
                    id: 'profile-a',
                    name: 'Profile A',
                    enabled: true,
                    expiresAt: '',
                    subscriptions: ['sub-a', 'sub-b'],
                    manualNodes: [],
                },
            ],
        });
        createAdapter.mockReturnValue(adapter);
        vi.stubGlobal(
            'fetch',
            vi.fn(async (request) => {
                const requestUrl = typeof request === 'string' ? request : request.url;
                const expire = requestUrl.includes('a.example') ? 1893456000 : 1924992000;
                return new Response(`trojan://pass@${new URL(requestUrl).hostname}:443#HK`, {
                    status: 200,
                    headers: {
                        'subscription-userinfo': `upload=0; download=0; total=1000; expire=${expire}`,
                    },
                });
            })
        );

        const logSpy = silenceExpectedRequestLogs();
        try {
            const { handleMisubRequest } =
                await import('../../functions/modules/subscription/main-handler.js');
            const response = await handleMisubRequest({
                request: new Request(
                    'https://misub.example/stable-token/profile-a?target=nodes&refresh=1',
                    {
                        headers: { 'User-Agent': 'ClashMeta' },
                    }
                ),
                env: {},
                waitUntil: vi.fn(),
            });
            const text = decodeURIComponent(await response.text());

            expect(response.status).toBe(200);
            expect(text).toContain('到期时间 ≫ 2030-01-01');
            expect(text).not.toContain('2031-01-01');
        } finally {
            logSpy.mockRestore();
        }
    });

    it('does not return stale traffic header when current external pull has zero nodes with protective cache disabled', async () => {
        const subscriptions = [
            {
                id: 'sub-a',
                name: 'Airport A',
                url: 'https://airport.example/sub',
                enabled: true,
                enableNodeCache: false,
                nodeCount: 86,
                userInfo: { upload: 10, download: 20, total: 1000, expire: 2000 },
            },
        ];
        const adapter = createStorageAdapter({
            settings: { mytoken: 'stable-token', enableFlagEmoji: false, enableTrafficNode: false },
            subscriptions,
        });
        createAdapter.mockReturnValue(adapter);
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => new Response('Forbidden', { status: 403 }))
        );

        const waitUntilPromises = [];
        const logSpy = silenceExpectedRequestLogs();
        try {
            const { handleMisubRequest } =
                await import('../../functions/modules/subscription/main-handler.js');
            const response = await handleMisubRequest({
                request: new Request('https://misub.example/stable-token?target=nodes&refresh=1', {
                    headers: { 'User-Agent': 'ClashMeta' },
                }),
                env: {},
                waitUntil: (promise) => waitUntilPromises.push(promise),
            });
            const text = await response.text();

            // 上游失败且没有可用缓存：返回 503 让客户端保留上一次的结果，
            // 而不是用空内容的 200 让客户端把节点清空。
            expect(response.status).toBe(503);
            expect(text).not.toBe('');
            expect(response.headers.get('Subscription-Userinfo')).toBeNull();
            // 订阅组访问是只读链路：不再产生写回任务。
            expect(waitUntilPromises.length).toBe(0);
            expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('[MiSub Request]'));
            expect(logSpy).toHaveBeenCalledWith('[MiSub Nodes] Count/Length: 0');

            await Promise.all(waitUntilPromises);

            // 订阅组访问是只读的：失败不会把已存储的节点数/流量清零。
            const [updatedSub] = adapter.store.get('misub_subscriptions_v1');
            expect(updatedSub.nodeCount).toBe(86);
            expect(updatedSub.userInfo).toEqual({
                upload: 10,
                download: 20,
                total: 1000,
                expire: 2000,
            });
        } finally {
            logSpy.mockRestore();
        }
    });

    it('serves disguise content before token validation for unauthenticated browser subscription visits', async () => {
        const adapter = createStorageAdapter({
            settings: {
                mytoken: 'stable-token',
                enableFlagEmoji: false,
                enableTrafficNode: false,
                disguise: { enabled: true, type: 'notfound' },
            },
            subscriptions: [
                {
                    id: 'sub-a',
                    name: 'Airport A',
                    url: 'https://airport.example/sub',
                    enabled: true,
                },
            ],
        });
        createAdapter.mockReturnValue(adapter);
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => new Response('trojan://pass@example.com:443#HK', { status: 200 }))
        );

        const logSpy = silenceExpectedRequestLogs();
        try {
            const { handleMisubRequest } =
                await import('../../functions/modules/subscription/main-handler.js');
            const response = await handleMisubRequest({
                request: new Request('https://misub.example/wrong-token?target=nodes', {
                    headers: {
                        'User-Agent':
                            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/125.0 Safari/537.36',
                        Accept: 'text/html',
                    },
                }),
                env: {},
                waitUntil: vi.fn(),
            });
            const text = await response.text();

            expect(response.status).toBe(404);
            expect(response.headers.get('Content-Type')).toContain('text/html');
            expect(text).not.toContain('Invalid Token');
            expect(text).not.toContain('trojan://pass@example.com');
            expect(globalThis.fetch).not.toHaveBeenCalled();
        } finally {
            logSpy.mockRestore();
        }
    });

    it.each(['refresh', 'nocache', 'debug'])(
        'bypasses fresh aggregate cache when %s is present',
        async (paramName) => {
            const subscriptions = [
                {
                    id: 'sub-a',
                    name: 'Airport A',
                    url: 'https://airport.example/sub',
                    enabled: true,
                },
            ];
            const adapter = createStorageAdapter({
                settings: {
                    mytoken: 'stable-token',
                    enableFlagEmoji: false,
                    enableTrafficNode: false,
                },
                subscriptions,
            });
            adapter.store.set('node_cache_token_stable-token', {
                nodes: 'trojan://cached@example.com:443#Cached\n',
                timestamp: Date.now(),
                nodeCount: 1,
                sources: ['Airport A'],
            });
            createAdapter.mockReturnValue(adapter);
            vi.stubGlobal(
                'fetch',
                vi.fn(
                    async () =>
                        new Response('trojan://fresh@example.com:443#Fresh', { status: 200 })
                )
            );

            const logSpy = silenceExpectedRequestLogs();
            try {
                const { handleMisubRequest } =
                    await import('../../functions/modules/subscription/main-handler.js');
                const response = await handleMisubRequest({
                    request: new Request(
                        `https://misub.example/stable-token?target=nodes&${paramName}=1`,
                        {
                            headers: { 'User-Agent': 'ClashMeta' },
                        }
                    ),
                    env: {},
                    waitUntil: vi.fn(),
                });
                const text = await response.text();

                expect(response.status).toBe(200);
                expect(text).toContain('trojan://fresh@example.com:443#');
                expect(text).not.toContain('trojan://cached@example.com:443#');
                expect(globalThis.fetch).toHaveBeenCalledTimes(1);
            } finally {
                logSpy.mockRestore();
            }
        }
    );

    it('serves the preserved aggregate cache when a forced refresh collapses from many nodes to one', async () => {
        const subscriptions = [
            {
                id: 'sub-a',
                name: 'Airport A',
                url: 'https://airport.example/sub',
                enabled: true,
                enableNodeCache: false,
                userInfo: { upload: 1, download: 2, total: 1000, expire: 2000 },
            },
        ];
        const adapter = createStorageAdapter({
            settings: { mytoken: 'stable-token', enableFlagEmoji: false, enableTrafficNode: true },
            subscriptions,
        });
        const healthyNodes =
            Array.from(
                { length: 156 },
                (_, index) => `trojan://cached${index}@node${index}.example.com:443#Cached-${index}`
            ).join('\n') + '\n';
        adapter.store.set('node_cache_token_stable-token', {
            nodes: healthyNodes,
            timestamp: Date.now(),
            nodeCount: 156,
            sources: ['Airport A'],
        });
        createAdapter.mockReturnValue(adapter);
        vi.stubGlobal(
            'fetch',
            vi.fn(
                async () =>
                    new Response(
                        'vless://11111111-1111-1111-1111-111111111111@example.com:443#11111111-1111-1111-1111-111111111111',
                        { status: 200 }
                    )
            )
        );

        const logSpy = silenceExpectedRequestLogs();
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        try {
            const { handleMisubRequest } =
                await import('../../functions/modules/subscription/main-handler.js');
            const response = await handleMisubRequest({
                request: new Request('https://misub.example/stable-token?target=nodes&refresh=1', {
                    headers: { 'User-Agent': 'ClashMeta' },
                }),
                env: {},
                waitUntil: vi.fn(),
            });
            const text = await response.text();

            expect(response.status).toBe(200);
            expect(text.split('\n').filter(Boolean)).toHaveLength(156);
            expect(text).toContain('trojan://cached0@node0.example.com:443#Cached-0');
            expect(text).not.toContain('11111111-1111-1111-1111-111111111111');
            expect(adapter.store.get('node_cache_token_stable-token').nodeCount).toBe(156);
            expect(warnSpy).toHaveBeenCalledWith(
                '[Cache] Refusing to overwrite cache node_cache_token_stable-token after suspicious node-count drop (156 -> 3)'
            );
        } finally {
            logSpy.mockRestore();
            warnSpy.mockRestore();
        }
    });

    it('关闭「流量与到期时间节点」时不注入伪节点（即使有流量与到期信息）', async () => {
        const subscriptions = [
            {
                id: 'sub-a',
                name: 'Airport A',
                url: 'https://airport.example/sub',
                enabled: true,
                enableNodeCache: false,
                userInfo: { upload: 10, download: 20, total: 1000, expire: 1893456000 },
            },
        ];
        const profiles = [
            {
                id: 'p1',
                name: 'Profile',
                enabled: true,
                subscriptions: ['sub-a'],
                expiresAt: '2030-01-01',
                customId: 'p1',
                linkId: 'p1',
            },
        ];
        const adapter = createStorageAdapter({
            settings: {
                mytoken: 'stable-token',
                enableFlagEmoji: false,
                enableTrafficNode: false,
                profileToken: 'profiles',
            },
            subscriptions,
            profiles,
        });
        createAdapter.mockReturnValue(adapter);
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => new Response('trojan://pass@example.com:443#HK', { status: 200 }))
        );

        const logSpy = silenceExpectedRequestLogs();
        try {
            const { handleMisubRequest } =
                await import('../../functions/modules/subscription/main-handler.js');
            const response = await handleMisubRequest({
                request: new Request('https://misub.example/stable-token?target=nodes&refresh=1', {
                    headers: { 'User-Agent': 'ClashMeta' },
                }),
                env: {},
                waitUntil: vi.fn(),
            });
            const text = await response.text();

            expect(text).not.toContain('流量剩余');
            expect(text).not.toContain('到期时间 ≫');
            expect(text).toContain('trojan://pass@example.com:443');
        } finally {
            logSpy.mockRestore();
        }
    });

    it('设置为缺省（undefined）时也按关闭处理，不注入伪节点', async () => {
        const subscriptions = [
            {
                id: 'sub-a',
                name: 'Airport A',
                url: 'https://airport.example/sub',
                enabled: true,
                enableNodeCache: false,
                userInfo: { upload: 10, download: 20, total: 1000, expire: 1893456000 },
            },
        ];
        const adapter = createStorageAdapter({
            settings: { mytoken: 'stable-token', enableFlagEmoji: false },
            subscriptions,
        });
        createAdapter.mockReturnValue(adapter);
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => new Response('trojan://pass@example.com:443#HK', { status: 200 }))
        );

        const logSpy = silenceExpectedRequestLogs();
        try {
            const { handleMisubRequest } =
                await import('../../functions/modules/subscription/main-handler.js');
            const response = await handleMisubRequest({
                request: new Request('https://misub.example/stable-token?target=nodes&refresh=1', {
                    headers: { 'User-Agent': 'ClashMeta' },
                }),
                env: {},
                waitUntil: vi.fn(),
            });
            const text = await response.text();
            expect(text).not.toContain('流量剩余');
            expect(text).not.toContain('到期时间 ≫');
        } finally {
            logSpy.mockRestore();
        }
    });

    it('开关变化后，旧聚合缓存（含伪节点）不会被继续使用', async () => {
        const subscriptions = [
            {
                id: 'sub-a',
                name: 'Airport A',
                url: 'https://airport.example/sub',
                enabled: true,
                enableNodeCache: false,
            },
        ];
        const adapter = createStorageAdapter({
            settings: { mytoken: 'stable-token', enableFlagEmoji: false, enableTrafficNode: false },
            subscriptions,
        });
        adapter.store.set('node_cache_token_stable-token', {
            nodes: [
                'trojan://00000000-0000-0000-0000-000000000000@127.0.0.1:443#%E6%B5%81%E9%87%8F%E5%89%A9%E4%BD%99%20%E2%89%AB%20970%20B',
                'trojan://pass@example.com:443#HK',
            ].join('\n'),
            timestamp: Date.now(),
            nodeCount: 2,
            sources: ['Airport A'],
            flags: { trafficNodes: true },
        });
        createAdapter.mockReturnValue(adapter);
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => new Response('trojan://pass@example.com:443#HK', { status: 200 }))
        );

        const logSpy = silenceExpectedRequestLogs();
        try {
            const { handleMisubRequest } =
                await import('../../functions/modules/subscription/main-handler.js');
            const response = await handleMisubRequest({
                request: new Request('https://misub.example/stable-token?target=nodes', {
                    headers: { 'User-Agent': 'ClashMeta' },
                }),
                env: {},
                waitUntil: vi.fn(),
            });
            const text = await response.text();

            expect(text).not.toContain('流量剩余');
            // 旧缓存被判定失效后必须重新拉取
            expect(fetch).toHaveBeenCalled();
        } finally {
            logSpy.mockRestore();
        }
    });

    it('emits Subscription-Userinfo and Content-Disposition for base64 clients such as Shadowrocket', async () => {
        const subscriptions = [
            {
                id: 'sub-k2',
                name: 'Upstream',
                url: 'https://provider.example/sub',
                enabled: true,
                userInfo: {
                    upload: 1024,
                    download: 2048,
                    total: 107374182400,
                    expire: 1796054400,
                },
            },
        ];
        const profiles = [
            {
                id: 'prof-sr',
                name: 'zhangsan',
                customId: 'sr-demo',
                enabled: true,
                subscriptions: ['sub-k2'],
                manualNodes: [],
            },
        ];
        const adapter = createStorageAdapter({
            settings: {
                mytoken: 'stable-token',
                profileToken: 'profiles',
                UpdateInterval: 12,
                enableFlagEmoji: false,
                enableTrafficNode: false,
            },
            subscriptions,
            profiles,
        });
        createAdapter.mockReturnValue(adapter);
        const vlessNode =
            'vless://uuid@example.com:443?encryption=mlkem768x25519plus.native.0rtt.100-111-1111.75-0-111.50-0-3333.ptjHQxBQxTJ9MWr2cd5qWIflBSACHOevTauCQwa_71U&security=tls#VLESS-ENC';
        vi.stubGlobal(
            'fetch',
            vi.fn(
                async () =>
                    new Response(['trojan://pass@example.com:443#US-Main', vlessNode].join('\n'), {
                        status: 200,
                        headers: {
                            'Subscription-Userinfo':
                                'upload=1024; download=2048; total=107374182400; expire=1796054400',
                        },
                    })
            )
        );

        const logSpy = silenceExpectedRequestLogs();
        try {
            const { handleMisubRequest } =
                await import('../../functions/modules/subscription/main-handler.js');
            const response = await handleMisubRequest({
                request: new Request('https://misub.example/profiles/sr-demo?refresh=1', {
                    headers: { 'User-Agent': 'Shadowrocket/2000' },
                }),
                env: {},
                waitUntil: vi.fn(),
            });
            const body = await response.text();
            const decoded = Buffer.from(body, 'base64').toString('utf-8');

            expect(response.status).toBe(200);
            expect(response.headers.get('Subscription-Userinfo')).toBe(
                'upload=1024; download=2048; total=107374182400; expire=1796054400'
            );
            expect(response.headers.get('Profile-Update-Interval')).toBe('12');
            expect(response.headers.get('Content-Disposition')).toBe(
                'attachment; filename="zhangsan"; filename*=utf-8\'\'zhangsan'
            );
            expect(decoded).toContain('trojan://pass@example.com:443#');
            const decodedVless = decoded.split('\n').find((line) => line.startsWith('vless://'));
            expect(new URL(decodedVless).searchParams.get('encryption')).toBe(
                new URL(vlessNode).searchParams.get('encryption')
            );
        } finally {
            logSpy.mockRestore();
        }
    });

    it('omits Subscription-Userinfo for base64 manual-node-only profiles while keeping Content-Disposition', async () => {
        const subscriptions = [
            {
                id: 'manual-1',
                name: 'Direct Node',
                url: 'trojan://pass@example.com:443#Direct',
                enabled: true,
            },
        ];
        const profiles = [
            {
                id: 'prof-manual',
                name: '亲友节点',
                customId: 'manual-demo',
                enabled: true,
                subscriptions: [],
                manualNodes: ['manual-1'],
            },
        ];
        const adapter = createStorageAdapter({
            settings: {
                mytoken: 'stable-token',
                profileToken: 'profiles',
                enableFlagEmoji: false,
                enableTrafficNode: false,
            },
            subscriptions,
            profiles,
        });
        createAdapter.mockReturnValue(adapter);

        const logSpy = silenceExpectedRequestLogs();
        try {
            const { handleMisubRequest } =
                await import('../../functions/modules/subscription/main-handler.js');
            const response = await handleMisubRequest({
                request: new Request('https://misub.example/profiles/manual-demo?refresh=1', {
                    headers: { 'User-Agent': 'Shadowrocket/2000' },
                }),
                env: {},
                waitUntil: vi.fn(),
            });

            expect(response.status).toBe(200);
            expect(response.headers.get('Subscription-Userinfo')).toBeNull();
            expect(response.headers.get('Profile-Update-Interval')).toBeNull();
            expect(response.headers.get('Content-Disposition')).toContain(
                "filename*=utf-8''%E4%BA%B2%E5%8F%8B%E8%8A%82%E7%82%B9"
            );
        } finally {
            logSpy.mockRestore();
        }
    });
});
