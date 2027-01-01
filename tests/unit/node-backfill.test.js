import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = {
    settings: {
        storageType: 'd1',
        enableNodePersistence: true,
        autoUpdateInterval: 0,
    },
    // 为 true 时模拟设置读取持续失败
    settingsReadsFail: false,
    subscriptions: [],
    snapshots: new Map(),
    hops: [],
    airportFetches: [],
};

vi.mock('../../functions/storage-adapter.js', () => ({
    ensureD1Schema: vi.fn(async () => {}),
    SettingsCache: {
        get: vi.fn(async () => state.settings),
        clear: vi.fn(),
    },
    StorageFactory: {
        getStorageType: vi.fn(async () => 'd1'),
        resolveKV: vi.fn(() => null),
        createAdapter: vi.fn(() => ({
            async get(key) {
                if (key !== 'worker_settings_v1') return null;
                // 与真实适配器一致：读失败时返回 null，而不是抛错
                return state.settingsReadsFail ? null : state.settings;
            },
            async readSettingsStrictly() {
                if (state.settingsReadsFail) {
                    throw new Error('D1_ERROR: network timeout');
                }
                return state.settings || null;
            },
            async put(key, value) {
                if (key === 'worker_settings_v1') state.settings = value;
                return true;
            },
            async getAllSubscriptions() {
                return state.subscriptions;
            },
        })),
        createNodeStore: vi.fn(() => ({
            async getSnapshot(id) {
                return state.snapshots.get(id) || null;
            },
            async putSnapshot(snapshot) {
                state.snapshots.set(snapshot.subscriptionId, {
                    subscription_id: snapshot.subscriptionId,
                    config_fingerprint: snapshot.configFingerprint,
                    state: snapshot.state,
                    nodes_json: snapshot.nodesJson,
                    node_count: snapshot.nodeCount,
                    user_info_json: snapshot.userInfoJson,
                    last_success_at: snapshot.lastSuccessAt,
                    last_attempt_at: snapshot.lastAttemptAt,
                    last_error: snapshot.lastError,
                });
                return true;
            },
            async listSnapshotsFor(ids) {
                return ids.map((id) => state.snapshots.get(id)).filter(Boolean);
            },
            async deleteForSubscription(id) {
                state.snapshots.delete(id);
                return true;
            },
        })),
    },
}));

const subs = (count) =>
    Array.from({ length: count }, (_, index) => ({
        id: `sub-${index + 1}`,
        name: `Airport ${index + 1}`,
        url: `https://airport${index + 1}.example/sub`,
        enabled: true,
    }));

describe('节点持久化：启用即全量回填（内部接口链）', () => {
    beforeEach(() => {
        state.settings = { storageType: 'd1', enableNodePersistence: true, autoUpdateInterval: 0 };
        state.settingsReadsFail = false;
        state.subscriptions = subs(8);
        state.snapshots = new Map();
        state.hops = [];
        state.airportFetches = [];

        globalThis.fetch = vi.fn(async (input, init) => {
            const url = typeof input === 'string' ? input : input.url;
            if (url.includes('/api/internal/node-backfill')) {
                state.hops.push({ url, token: init?.headers?.['x-misub-backfill-token'] });
                return new Response(JSON.stringify({ success: true }), { status: 200 });
            }
            state.airportFetches.push(url);
            return new Response('trojan://pass@a.example:443#HK', { status: 200 });
        });
    });

    it('启用时创建全量任务并只处理一批，剩余通过内部接口继续', async () => {
        const { startNodeBackfill, runNextBackfillBatch, BACKFILL_BATCH_SIZE } =
            await import('../../functions/services/node-persistence-service.js');

        const started = await startNodeBackfill(
            { MISUB_DB: {} },
            {
                requestUrl: 'https://misub.example/api/settings',
            }
        );
        expect(started.started).toBe(true);
        expect(started.total).toBe(8);
        expect(started.state.pendingIds).toHaveLength(8);

        const result = await runNextBackfillBatch(
            { MISUB_DB: {} },
            {
                requestUrl: 'https://misub.example/api/settings',
                state: started.state,
            }
        );

        expect(result.ran).toBe(BACKFILL_BATCH_SIZE);
        expect(result.done).toBe(false);
        expect(state.airportFetches).toHaveLength(BACKFILL_BATCH_SIZE);
        expect(state.hops).toHaveLength(1);
        expect(state.hops[0].token).toBe(started.state.token);
        expect(state.settings.nodePersistenceBackfill.pendingIds).toHaveLength(2);
    });

    it('内部接口校验 token，错误 token 不会触发任何拉取', async () => {
        const { handleInternalBackfillRequest, startNodeBackfill } =
            await import('../../functions/services/node-persistence-service.js');
        await startNodeBackfill({ MISUB_DB: {} }, { requestUrl: 'https://misub.example/x' });

        const bad = await handleInternalBackfillRequest(
            new Request('https://misub.example/api/internal/node-backfill', {
                method: 'POST',
                headers: { 'x-misub-backfill-token': 'wrong' },
            }),
            { MISUB_DB: {} }
        );
        expect(bad.status).toBe(401);
        expect(state.airportFetches).toHaveLength(0);

        const token = state.settings.nodePersistenceBackfill.token;
        const ok = await handleInternalBackfillRequest(
            new Request('https://misub.example/api/internal/node-backfill', {
                method: 'POST',
                headers: { 'x-misub-backfill-token': token },
            }),
            { MISUB_DB: {} }
        );
        expect(ok.status).toBe(200);
        expect(state.airportFetches.length).toBeGreaterThan(0);
    });

    it('回填忽略 autoUpdate=false（这是初始化，不是自动刷新）', async () => {
        state.subscriptions = [{ ...subs(1)[0], autoUpdate: false }];
        const { startNodeBackfill, runNextBackfillBatch } =
            await import('../../functions/services/node-persistence-service.js');
        const started = await startNodeBackfill({ MISUB_DB: {} }, { requestUrl: 'https://m/x' });
        expect(started.total).toBe(1);

        const result = await runNextBackfillBatch(
            { MISUB_DB: {} },
            {
                requestUrl: 'https://m/x',
                state: started.state,
            }
        );
        expect(result.ran).toBe(1);
        expect(state.airportFetches).toHaveLength(1);
    });

    it('回填写回状态时不会覆盖批处理期间用户保存的设置', async () => {
        const { startNodeBackfill, runNextBackfillBatch } =
            await import('../../functions/services/node-persistence-service.js');
        state.subscriptions = subs(8);
        const started = await startNodeBackfill({ MISUB_DB: {} }, { requestUrl: 'https://m/x' });

        // 一批回填要拉 6 个机场、可持续十几秒：期间用户在页面上保存了设置。
        // 只在抓取机场时模拟保存——回填链末尾的自触发请求发生在写回之后，不能算进去。
        globalThis.fetch = vi.fn(async (input) => {
            const url = typeof input === 'string' ? input : input.url;
            if (url.includes('/api/internal/node-backfill')) {
                return new Response(JSON.stringify({ success: true }), { status: 200 });
            }
            state.settings = { ...state.settings, FileName: '用户刚改的名字' };
            return new Response('trojan://pass@a.example:443#HK', { status: 200 });
        });

        await runNextBackfillBatch(
            { MISUB_DB: {} },
            { requestUrl: 'https://m/x', state: started.state }
        );

        expect(state.settings.FileName).toBe('用户刚改的名字');
        expect(state.settings.nodePersistenceBackfill.status).toBe('running');
        expect(state.settings.nodePersistenceBackfill.pendingIds).toHaveLength(2);
    });

    it('写回前重读设置失败时不写入，不会把其余设置清空', async () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const { startNodeBackfill, runNextBackfillBatch } =
            await import('../../functions/services/node-persistence-service.js');
        state.subscriptions = subs(8);
        state.settings = { ...state.settings, mytoken: 'user-token', FileName: '配置.yaml' };
        const started = await startNodeBackfill({ MISUB_DB: {} }, { requestUrl: 'https://m/x' });
        const settingsBefore = { ...state.settings };

        // 抓完机场之后存储开始读失败：写回前的那次重读拿不到任何设置
        globalThis.fetch = vi.fn(async (input) => {
            const url = typeof input === 'string' ? input : input.url;
            if (url.includes('/api/internal/node-backfill')) {
                return new Response(JSON.stringify({ success: true }), { status: 200 });
            }
            state.settingsReadsFail = true;
            return new Response('trojan://pass@a.example:443#HK', { status: 200 });
        });

        await runNextBackfillBatch(
            { MISUB_DB: {} },
            { requestUrl: 'https://m/x', state: started.state }
        );
        warnSpy.mockRestore();

        // 读不到最新设置就什么都不写：用空对象写回去会清掉令牌、存储类型等全部设置
        expect(state.settings).toEqual(settingsBefore);
    });

    it('同一订阅并发刷新时，后来者等到这次刷新的结果，而不是拿到没有 success 的「已跳过」', async () => {
        const { refreshSubscriptionSnapshot } =
            await import('../../functions/services/node-persistence-service.js');
        let releaseFetch;
        globalThis.fetch = vi.fn(
            () =>
                new Promise((resolve) => {
                    releaseFetch = () =>
                        resolve(new Response('trojan://pass@a.example:443#HK', { status: 200 }));
                })
        );
        const sub = subs(1)[0];
        const env = { MISUB_DB: {} };

        const first = refreshSubscriptionSnapshot(env, sub);
        const second = refreshSubscriptionSnapshot(env, sub);
        await new Promise((resolve) => setTimeout(resolve, 0));
        releaseFetch();

        const [firstResult, secondResult] = await Promise.all([first, second]);
        expect(globalThis.fetch).toHaveBeenCalledTimes(1);
        expect(firstResult.success).toBe(true);
        expect(secondResult).toMatchObject({ success: true, nodeCount: 1 });
    });
});
