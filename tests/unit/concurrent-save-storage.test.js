import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Miniflare } from 'miniflare';
import { StorageFactory, SettingsCache, ensureD1Schema } from '../../functions/storage-adapter.js';
import { handleMisubsSave } from '../../functions/modules/api-handler.js';
import { calculateDiff } from '../../src/lib/diff.js';

// 调用真实 handler、前端 diff 和存储适配器，只替换外部 KV binding。
// 安全断言保持普通 it，当前缺少冲突检测/跨集合原子提交时应显示红灯。
const SUBS = 'misub_subscriptions_v1';
const PROFILES = 'misub_profiles_v1';
const initialSubs = [
    { id: 's1', name: 'Original', url: 'https://one.example/sub', enabled: false, sortIndex: 0 },
    { id: 's2', name: 'Other', url: 'https://two.example/sub', enabled: false, sortIndex: 1 },
];
const initialProfiles = [
    { id: 'p1', name: 'Original group', enabled: false, subscriptions: ['s1'] },
];
const copy = (value) => JSON.parse(JSON.stringify(value));

function createKV() {
    const values = new Map([
        [SUBS, JSON.stringify(initialSubs)],
        [PROFILES, JSON.stringify(initialProfiles)],
        ['worker_settings_v1', '{}'],
    ]);
    return {
        values,
        async get(key) {
            return values.get(key) ?? null;
        },
        async put(key, value) {
            values.set(key, value);
        },
        async delete(key) {
            values.delete(key);
        },
        async list() {
            return { keys: [] };
        },
    };
}

async function save(env, payload) {
    const response = await handleMisubsSave(
        new Request('https://example.com/api/misubs', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
        }),
        env
    );
    return { status: response.status, body: await response.json() };
}

function fullPayload(subscriptions = initialSubs, profiles = initialProfiles) {
    return { misubs: copy(subscriptions), profiles: copy(profiles) };
}

function diffPayload(subscriptions) {
    return { diff: { subscriptions: calculateDiff(initialSubs, subscriptions) } };
}

let mf;
let db;
beforeAll(async () => {
    mf = new Miniflare({
        modules: true,
        script: "export default { fetch() { return new Response('ok'); } }",
        d1Databases: { DB: 'concurrent-save-investigation' },
    });
    db = await mf.getD1Database('DB');
    await ensureD1Schema(db);
});
afterAll(async () => {
    if (mf) await mf.dispose();
});
beforeEach(() => {
    SettingsCache.clear();
    for (const method of ['log', 'info', 'warn', 'error']) {
        vi.spyOn(console, method).mockImplementation(() => {});
    }
});
afterEach(() => vi.restoreAllMocks());

async function setup(type) {
    const kv = createKV();
    const env = type === 'kv' ? { MISUB_KV: kv } : { MISUB_DB: db };
    const adapter = StorageFactory.createAdapter(env, type);
    if (type === 'd1') {
        await db.prepare('DELETE FROM subscriptions').run();
        await db.prepare('DELETE FROM profiles').run();
        await db.prepare('DELETE FROM settings').run();
        await adapter.putAllSubscriptions(copy(initialSubs));
        await adapter.putAllProfiles(copy(initialProfiles));
    }
    // 固定后端选择，保留真实适配器实现和缓存失效逻辑。
    vi.spyOn(StorageFactory, 'getStorageType').mockResolvedValue(type);
    vi.spyOn(StorageFactory, 'createAdapter').mockReturnValue(adapter);
    return { env, adapter, kv };
}

describe.each(['kv', 'd1'])('%s 保存的冲突与部分写入', (type) => {
    it('全量保存两个标签编辑不同条目时记录实际的覆盖语义', async () => {
        const { env, adapter } = await setup(type);
        const tabA = fullPayload();
        const tabB = fullPayload();
        tabA.misubs[0].name = 'Saved by A';
        tabB.misubs[1].name = 'Saved by B';
        expect((await save(env, tabA)).body.success).toBe(true);
        const second = await save(env, tabB);
        const stored = await adapter.getAllSubscriptions();
        expect(second.body.success).toBe(true);
        expect(stored.find((item) => item.id === 's1').name).toBe('Original');
        expect(stored.find((item) => item.id === 's2').name).toBe('Saved by B');
    });

    it('同条目不同字段的无基线 diff 按后写覆盖处理', async () => {
        const { env, adapter } = await setup(type);
        const tabA = copy(initialSubs);
        const tabB = copy(initialSubs);
        tabA[0].name = 'Saved by A';
        tabB[0].url = 'https://changed.example/sub';
        expect((await save(env, diffPayload(tabA))).body.success).toBe(true);
        const second = await save(env, diffPayload(tabB));
        const stored = await adapter.getSubscriptionById('s1');
        expect(second.body.success).toBe(true);
        expect(stored.name).toBe('Original');
        expect(stored.url).toBe('https://changed.example/sub');
    });

    it('顺序执行的不同条目 diff 可以同时保留', async () => {
        const { env, adapter } = await setup(type);
        const tabA = copy(initialSubs);
        const tabB = copy(initialSubs);
        tabA[0].name = 'Saved by A';
        tabB[1].name = 'Saved by B';
        expect((await save(env, diffPayload(tabA))).body.success).toBe(true);
        expect((await save(env, diffPayload(tabB))).body.success).toBe(true);
        expect((await adapter.getAllSubscriptions()).map((item) => item.name)).toEqual([
            'Saved by A',
            'Saved by B',
        ]);
    });

    async function failProfileWrite() {
        const state = await setup(type);
        if (type === 'kv') {
            const originalPut = state.kv.put.bind(state.kv);
            vi.spyOn(state.kv, 'put').mockImplementation(async (key, value) => {
                if (key === PROFILES) throw new Error('injected profile write failure');
                return originalPut(key, value);
            });
        } else {
            // SQLite trigger 让真实 D1 行写入失败，不复制适配器逻辑。
            await db.prepare('DROP TRIGGER IF EXISTS fail_profile_write').run();
            await db
                .prepare(
                    "CREATE TRIGGER fail_profile_write BEFORE INSERT ON profiles BEGIN SELECT RAISE(ABORT, 'injected profile write failure'); END"
                )
                .run();
        }
        const payload = fullPayload();
        payload.misubs[0].name = 'Saved before failure';
        payload.profiles[0].name = 'Must fail';
        let result;
        try {
            result = await save(state.env, payload);
        } finally {
            if (type === 'd1') await db.prepare('DROP TRIGGER IF EXISTS fail_profile_write').run();
        }
        return { ...state, result };
    }

    it(
        type === 'd1'
            ? 'D1 两集合写入抛错时整体回滚'
            : '一个集合写入抛错时响应 500 和 success false，不误报成功',
        async () => {
            const { adapter, result } = await failProfileWrite();
            expect(result.status).toBe(500);
            expect(result.body.success).toBe(false);
            expect((await adapter.getProfileById('p1')).name).toBe('Original group');
            expect((await adapter.getSubscriptionById('s1')).name).toBe(
                type === 'd1' ? 'Original' : 'Saved before failure'
            );
        }
    );

    it(
        type === 'd1'
            ? 'D1 profile trigger 失败时 subscriptions 不应改变'
            : 'KV 两集合写入失败后订阅集合可能已部分写入',
        async () => {
            const { adapter, result } = await failProfileWrite();
            expect(result.status).toBe(500);
            expect((await adapter.getSubscriptionById('s1')).name).toBe(
                type === 'd1' ? 'Original' : 'Saved before failure'
            );
        }
    );
});

it('D1 并发不同条目 diff 不覆盖另一请求已保存的行', async () => {
    const { env, adapter } = await setup('d1');
    const tabA = copy(initialSubs);
    const tabB = copy(initialSubs);
    tabA[0].name = 'Saved by A';
    tabB[1].name = 'Saved by B';
    const first = adapter.replaceAllCollections.bind(adapter);
    let reads = 0;
    let release;
    const bothRead = new Promise((resolve) => {
        release = resolve;
    });
    vi.spyOn(adapter, 'replaceAllCollections').mockImplementation(async (...args) => {
        reads += 1;
        if (reads === 2) release();
        await bothRead;
        return first(...args);
    });
    const results = await Promise.all([save(env, diffPayload(tabA)), save(env, diffPayload(tabB))]);
    expect(results.map((result) => result.body.success)).toEqual([true, true]);
    expect((await adapter.getAllSubscriptions()).map((item) => item.name)).toEqual([
        'Saved by A',
        'Saved by B',
    ]);
});

it('D1 diff 不更新未变更行的 updated_at', async () => {
    const { env, adapter } = await setup('d1');
    await db
        .prepare("UPDATE subscriptions SET updated_at = '2001-01-01 00:00:00' WHERE id = 's2'")
        .run();
    const changed = copy(initialSubs);
    changed[0].name = 'Changed row';
    expect((await save(env, diffPayload(changed))).body.success).toBe(true);
    const unchanged = await db
        .prepare("SELECT updated_at FROM subscriptions WHERE id = 's2'")
        .first();
    expect(unchanged.updated_at).toBe('2001-01-01 00:00:00');
});

it('KV 两个不同条目 diff 同时读取旧集合时后写请求覆盖先写请求', async () => {
    const { env, adapter } = await setup('kv');
    const originalRead = adapter.readCollectionStrictly.bind(adapter);
    let reads = 0;
    let release;
    const bothHaveRead = new Promise((resolve) => {
        release = resolve;
    });
    vi.spyOn(adapter, 'readCollectionStrictly').mockImplementation(async (key) => {
        const snapshot = await originalRead(key);
        if (key === SUBS) {
            reads += 1;
            if (reads === 2) release();
            await bothHaveRead;
        }
        return snapshot;
    });
    const tabA = copy(initialSubs);
    const tabB = copy(initialSubs);
    tabA[0].name = 'Saved by A';
    tabB[1].name = 'Saved by B';
    const results = await Promise.all([save(env, diffPayload(tabA)), save(env, diffPayload(tabB))]);
    expect(results.map((result) => result.body.success)).toEqual([true, true]);
    expect((await adapter.getAllSubscriptions()).map((item) => item.name)).toEqual([
        'Original',
        'Saved by B',
    ]);
});
