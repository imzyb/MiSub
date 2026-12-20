import { describe, expect, it } from 'vitest';
import { StorageFactory, STORAGE_TYPES } from '../../functions/storage-adapter.js';

// 「读-改-写整个集合」必须区分「集合为空」和「读失败」：
// 把读失败当成空集合，随后的整包写回会把其他数据全部清掉。
const SUBSCRIPTIONS = [
    { id: 'sub-a', name: 'A', url: 'https://a.example/sub', enabled: true },
    { id: 'sub-b', name: 'B', url: 'https://b.example/sub', enabled: true },
];
const PROFILES = [
    { id: 'profile-a', name: 'PA', subscriptions: [], manualNodes: [] },
    { id: 'profile-b', name: 'PB', subscriptions: [], manualNodes: [] },
];

function createKv() {
    const store = new Map([
        ['misub_subscriptions_v1', JSON.stringify(SUBSCRIPTIONS)],
        ['misub_profiles_v1', JSON.stringify(PROFILES)],
    ]);
    const kv = {
        failReads: false,
        async get(key) {
            if (kv.failReads) throw new Error('KV GET failed: 429 Too Many Requests');
            return store.has(key) ? store.get(key) : null;
        },
        async put(key, value) {
            store.set(key, value);
        },
        async delete(key) {
            store.delete(key);
        },
        async list() {
            return { keys: [] };
        },
    };
    return { kv, store };
}

const storedIds = (store, key) => JSON.parse(store.get(key)).map((item) => item.id);

describe('KV 适配器：读失败时不得整包写回', () => {
    it('updateSubscriptionById 读失败时抛错，集合保持原样', async () => {
        const { kv, store } = createKv();
        const adapter = StorageFactory.createAdapter({ MISUB_KV: kv }, STORAGE_TYPES.KV);
        kv.failReads = true;

        await expect(
            adapter.updateSubscriptionById('sub-a', (current) => ({ ...current, name: 'A2' }))
        ).rejects.toThrow('KV GET failed');

        expect(storedIds(store, 'misub_subscriptions_v1')).toEqual(['sub-a', 'sub-b']);
    });

    it('putSubscription 读失败时抛错，集合保持原样', async () => {
        const { kv, store } = createKv();
        const adapter = StorageFactory.createAdapter({ MISUB_KV: kv }, STORAGE_TYPES.KV);
        kv.failReads = true;

        await expect(adapter.putSubscription({ id: 'sub-new', name: 'New' })).rejects.toThrow(
            'KV GET failed'
        );

        expect(storedIds(store, 'misub_subscriptions_v1')).toEqual(['sub-a', 'sub-b']);
    });

    it('deleteSubscriptionById 读失败时抛错，集合保持原样', async () => {
        const { kv, store } = createKv();
        const adapter = StorageFactory.createAdapter({ MISUB_KV: kv }, STORAGE_TYPES.KV);
        kv.failReads = true;

        await expect(adapter.deleteSubscriptionById('sub-a')).rejects.toThrow('KV GET failed');

        expect(storedIds(store, 'misub_subscriptions_v1')).toEqual(['sub-a', 'sub-b']);
    });

    it('putProfile / deleteProfileById 读失败时抛错，集合保持原样', async () => {
        const { kv, store } = createKv();
        const adapter = StorageFactory.createAdapter({ MISUB_KV: kv }, STORAGE_TYPES.KV);
        kv.failReads = true;

        await expect(adapter.putProfile({ id: 'profile-new' })).rejects.toThrow('KV GET failed');
        await expect(adapter.deleteProfileById('profile-a')).rejects.toThrow('KV GET failed');

        expect(storedIds(store, 'misub_profiles_v1')).toEqual(['profile-a', 'profile-b']);
    });

    it('读恢复正常后照常工作', async () => {
        const { kv, store } = createKv();
        const adapter = StorageFactory.createAdapter({ MISUB_KV: kv }, STORAGE_TYPES.KV);
        kv.failReads = true;
        await expect(adapter.putSubscription({ id: 'sub-new' })).rejects.toThrow('KV GET failed');

        kv.failReads = false;
        await adapter.putSubscription({ id: 'sub-new', name: 'New' });

        expect(storedIds(store, 'misub_subscriptions_v1')).toEqual(['sub-a', 'sub-b', 'sub-new']);
    });
});

describe('readCollectionStrictly：供读-改-写入口使用的严格读取', () => {
    it('KV：键不存在返回空数组，读失败时抛错', async () => {
        const { kv } = createKv();
        const adapter = StorageFactory.createAdapter({ MISUB_KV: kv }, STORAGE_TYPES.KV);

        expect(await adapter.readCollectionStrictly('misub_subscriptions_v1')).toEqual(
            SUBSCRIPTIONS
        );
        expect(await adapter.readCollectionStrictly('missing_key')).toEqual([]);

        kv.failReads = true;
        await expect(adapter.readCollectionStrictly('misub_subscriptions_v1')).rejects.toThrow(
            'KV GET failed'
        );
    });

    // 每个场景用独立的数据库对象：集合读取带 30 秒缓存，共用会读到上一个场景的结果
    const createD1Adapter = (query) =>
        StorageFactory.createAdapter(
            { MISUB_DB: { prepare: () => ({ all: async () => query() }) } },
            STORAGE_TYPES.D1
        );

    it('D1：表不存在返回空数组', async () => {
        const adapter = createD1Adapter(() => {
            throw new Error('D1_ERROR: no such table: subscriptions: SQLITE_ERROR');
        });

        expect(await adapter.readCollectionStrictly('misub_subscriptions_v1')).toEqual([]);
    });

    it('D1：其他读失败抛错', async () => {
        const adapter = createD1Adapter(() => {
            throw new Error('D1_ERROR: network timeout');
        });

        await expect(adapter.readCollectionStrictly('misub_subscriptions_v1')).rejects.toThrow(
            'network timeout'
        );
    });

    it('D1：读成功时合并行并去重', async () => {
        const rows = [...SUBSCRIPTIONS, ...SUBSCRIPTIONS].map((item) => ({
            data: JSON.stringify(item),
        }));
        const adapter = createD1Adapter(() => ({ results: rows }));

        expect(await adapter.readCollectionStrictly('misub_subscriptions_v1')).toEqual(
            SUBSCRIPTIONS
        );
    });

    it('D1：getAllSubscriptions 读失败后不把空结果缓存 30 秒', async () => {
        let failing = true;
        const db = {
            prepare: () => ({
                all: async () => {
                    if (failing) throw new Error('D1_ERROR: network timeout');
                    return { results: [{ data: JSON.stringify(SUBSCRIPTIONS[0]) }] };
                },
            }),
        };
        const adapter = StorageFactory.createAdapter({ MISUB_DB: db }, STORAGE_TYPES.D1);
        const errorSpy = console.error;
        console.error = () => {};

        try {
            // 读失败时对调用方仍然宽松（返回空集合），但下一次读取必须重新查询
            expect(await adapter.getAllSubscriptions()).toEqual([]);
            failing = false;
            expect(await adapter.getAllSubscriptions()).toEqual([SUBSCRIPTIONS[0]]);
        } finally {
            console.error = errorSpy;
        }
    });
});

// 「读出设置 → 合并 → 整包写回」同样要区分「没有设置」和「读失败」：
// get 在两种情况下都返回 null，据此写回会清空全部设置。
describe('readSettingsStrictly：供「读出设置再整包写回」使用的严格读取', () => {
    const SETTINGS = { mytoken: 'user-token', storageType: 'kv', FileName: 'a.yaml' };

    it('KV：返回设置；键不存在返回 null；读失败时抛错', async () => {
        const { kv, store } = createKv();
        store.set('worker_settings_v1', JSON.stringify(SETTINGS));
        const adapter = StorageFactory.createAdapter({ MISUB_KV: kv }, STORAGE_TYPES.KV);

        expect(await adapter.readSettingsStrictly()).toEqual(SETTINGS);

        store.delete('worker_settings_v1');
        expect(await adapter.readSettingsStrictly()).toBeNull();

        kv.failReads = true;
        await expect(adapter.readSettingsStrictly()).rejects.toThrow('KV GET failed');
    });

    // 每个场景用独立的数据库对象；first 收到绑定的行键，与真实的 D1 一致
    const createD1SettingsAdapter = (first) =>
        StorageFactory.createAdapter(
            { MISUB_DB: { prepare: () => ({ bind: (key) => ({ first: () => first(key) }) }) } },
            STORAGE_TYPES.D1
        );

    it('D1：返回设置；没有这一行返回 null', async () => {
        // 设置行以遗留的 'main' 为键存放（与 get / put 的键映射一致），不是 KV 的键名
        expect(
            await createD1SettingsAdapter(async (key) =>
                key === 'main' ? { data: JSON.stringify(SETTINGS) } : null
            ).readSettingsStrictly()
        ).toEqual(SETTINGS);
        expect(await createD1SettingsAdapter(async () => null).readSettingsStrictly()).toBeNull();
    });

    it('D1：表不存在返回 null（尚未初始化）', async () => {
        const adapter = createD1SettingsAdapter(async () => {
            throw new Error('D1_ERROR: no such table: settings: SQLITE_ERROR');
        });

        expect(await adapter.readSettingsStrictly()).toBeNull();
    });

    it('D1：其他读失败抛错', async () => {
        const errorSpy = console.error;
        console.error = () => {};
        const adapter = createD1SettingsAdapter(async () => {
            throw new Error('D1_ERROR: network timeout');
        });

        try {
            await expect(adapter.readSettingsStrictly()).rejects.toThrow('network timeout');
        } finally {
            console.error = errorSpy;
        }
    });
});
