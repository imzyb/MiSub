import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Miniflare } from 'miniflare';
import { StorageFactory, ensureD1Schema, STORAGE_TYPES } from '../../functions/storage-adapter.js';
import { runNextBackfillBatch } from '../../functions/services/node-persistence-service.js';

// 用 Miniflare 跑真实的 D1 / KV：行键、序列化这些细节假库模拟不出来。
// D1 的设置行以遗留的 'main' 为键存放，按 KV 的键名去查会永远读不到——
// 而「读不到」一旦被当成「没有设置」整包写回，令牌、存储类型等设置会被全部清空。
const SETTINGS = { mytoken: 'user-token', storageType: 'd1', enableNodePersistence: true };

describe('设置的严格读取（真实存储）', () => {
    let mf;
    let db;
    let kv;

    beforeAll(async () => {
        mf = new Miniflare({
            modules: true,
            script: "export default { async fetch() { return new Response('ok'); } }",
            d1Databases: { DB: 'settings-strict-d1' },
            kvNamespaces: ['MISUB_KV'],
        });
        db = await mf.getD1Database('DB');
        await ensureD1Schema(db);
        kv = await mf.getKVNamespace('MISUB_KV');
    });

    afterAll(async () => {
        if (mf) await mf.dispose();
    });

    describe('D1', () => {
        let adapter;

        beforeAll(() => {
            adapter = StorageFactory.createAdapter({ MISUB_DB: db }, STORAGE_TYPES.D1);
        });

        it('读到写入的设置；还没有设置时返回 null', async () => {
            expect(await adapter.readSettingsStrictly()).toBeNull();

            await adapter.put('worker_settings_v1', SETTINGS);

            expect(await adapter.readSettingsStrictly()).toEqual(SETTINGS);
        });

        it('写回回填状态后，其余设置原样保留', async () => {
            vi.spyOn(StorageFactory, 'getStorageType').mockResolvedValue('d1');
            try {
                await runNextBackfillBatch(
                    { MISUB_DB: db },
                    {
                        state: {
                            status: 'running',
                            token: 'batch-token',
                            pendingIds: [],
                            chain: 0,
                        },
                    }
                );
            } finally {
                vi.restoreAllMocks();
            }

            const settings = await adapter.get('worker_settings_v1');
            expect(settings.mytoken).toBe('user-token');
            expect(settings.nodePersistenceBackfill).toMatchObject({ status: 'done', chain: 1 });
        });
    });

    describe('KV', () => {
        it('读到写入的设置；还没有设置时返回 null', async () => {
            const adapter = StorageFactory.createAdapter({ MISUB_KV: kv }, STORAGE_TYPES.KV);
            const kvSettings = { mytoken: 'user-token', storageType: 'kv' };

            expect(await adapter.readSettingsStrictly()).toBeNull();

            await adapter.put('worker_settings_v1', kvSettings);

            expect(await adapter.readSettingsStrictly()).toEqual(kvSettings);
        });
    });
});
