// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Miniflare } from 'miniflare';
import { StorageFactory } from '../../functions/storage-adapter.js';
import {
    buildBackupPayload,
    restoreBackupPayload,
    handleBackupRestore,
} from '../../functions/modules/webdav-backup-handler.js';

const data = {
    subscriptions: [{ id: 'sub', url: 'https://example.com/sub', sortIndex: 1 }],
    profiles: [{ id: 'profile', subscriptions: ['sub'], manualNodes: [] }],
    ruleTemplates: [{ id: 'template', content: '[custom]\nruleset=DIRECT,[]MATCH', enabled: true }],
    settings: { FileName: '往返测试', language: 'zh-CN' },
};
const backup = (overrides = {}) => ({
    type: 'misub-backup',
    version: 1,
    scope: 'dataAndSettings',
    data: structuredClone(data),
    ...overrides,
});
function memoryKV() {
    const store = new Map();
    return {
        delete: vi.fn(async (key) => {
            store.delete(key);
        }),
        list: vi.fn(async () => ({ keys: [] })),
        get: vi.fn(async (key) => store.get(key) ?? null),
        put: vi.fn(async (key, value) => {
            store.set(key, value);
        }),
    };
}
let mf;
afterEach(async () => {
    vi.restoreAllMocks();
    if (mf) await mf.dispose();
    mf = undefined;
});

async function d1Env() {
    mf = new Miniflare({
        modules: true,
        script: "export default { fetch() { return new Response('ok'); } }",
        d1Databases: { DB: 'backup-roundtrip' },
    });
    const env = { MISUB_DB: await mf.getD1Database('DB') };
    vi.spyOn(StorageFactory, 'getStorageType').mockResolvedValue('d1');
    return env;
}

for (const type of ['kv', 'd1']) {
    describe(`${type} backup storage`, () => {
        it('round-trips all business collections and settings through a fresh real adapter', async () => {
            const env = type === 'kv' ? { MISUB_KV: memoryKV() } : await d1Env();
            const result = await restoreBackupPayload(env, backup());
            expect(result).toMatchObject({ success: true, snapshotCreated: true });
            const exported = await buildBackupPayload(env, { scope: 'dataAndSettings' });
            expect(exported.data).toEqual(data);
            const adapter = StorageFactory.createAdapter(env, type);
            // Prime shared collection caches before restoring a replacement.
            expect(await adapter.getAllSubscriptions()).toEqual(data.subscriptions);
            await restoreBackupPayload(
                env,
                backup({ data: { ...data, subscriptions: [], profiles: [] } })
            );
            if (type === 'kv') {
                const fresh = { MISUB_KV: memoryKV() };
                await restoreBackupPayload(fresh, exported);
                expect(
                    (await buildBackupPayload(fresh, { scope: 'dataAndSettings' })).data
                ).toEqual(data);
            } else {
                expect(await adapter.getAllSubscriptions()).toEqual([]);
                await restoreBackupPayload(env, exported);
                expect((await buildBackupPayload(env, { scope: 'dataAndSettings' })).data).toEqual(
                    data
                );
                expect(await adapter.getAllSubscriptions()).toEqual(data.subscriptions);
            }
        });

        it('rejects malformed template payloads before snapshots or destructive writes', async () => {
            const env = type === 'kv' ? { MISUB_KV: memoryKV() } : await d1Env();
            await restoreBackupPayload(env, backup());
            for (const ruleTemplates of [null, {}, 'broken', [{ id: '' }]]) {
                await expect(
                    restoreBackupPayload(env, backup({ data: { ...data, ruleTemplates } }))
                ).rejects.toThrow();
            }
            expect((await buildBackupPayload(env, { scope: 'dataAndSettings' })).data).toEqual(
                data
            );
        });
    });
}

it('D1 rolls back subscriptions, profiles, templates and settings together on a late SQL failure', async () => {
    const env = await d1Env();
    await restoreBackupPayload(env, backup());
    await env.MISUB_DB.prepare(
        `CREATE TRIGGER fail_restore BEFORE UPDATE ON settings
        WHEN NEW.key = 'main' BEGIN SELECT RAISE(ABORT, 'token=private SQL hidden'); END`
    ).run();
    const changed = backup({
        data: {
            subscriptions: [{ id: 'new' }],
            profiles: [],
            ruleTemplates: [],
            settings: { FileName: 'new' },
        },
    });
    const error = await restoreBackupPayload(env, changed).catch((error) => error);
    expect(error).toMatchObject({ snapshotCreated: true });
    expect(error.message).toContain('恢复写入失败');
    expect(error.message).not.toMatch(/token=|SQL|hidden/);
    expect((await buildBackupPayload(env, { scope: 'dataAndSettings' })).data).toEqual(data);
});

it('D1 legacy main array rows export and snapshot before restore', async () => {
    const env = await d1Env();
    await restoreBackupPayload(env, backup());
    for (const table of ['subscriptions', 'profiles']) {
        await env.MISUB_DB.prepare(`DELETE FROM ${table}`).run();
        await env.MISUB_DB.prepare(`INSERT INTO ${table} (id, data) VALUES (?, ?)`)
            .bind('main', JSON.stringify(data[table]))
            .run();
    }
    expect((await buildBackupPayload(env, { scope: 'dataAndSettings' })).data).toEqual(data);
    await expect(restoreBackupPayload(env, backup())).resolves.toMatchObject({
        success: true,
        snapshotCreated: true,
    });
});

it('KV data-only restore without snapshots never reads settings', async () => {
    const env = { MISUB_KV: memoryKV() };
    env.MISUB_KV.get.mockImplementation(async () => {
        throw new Error('token=private');
    });
    vi.spyOn(StorageFactory, 'getStorageType').mockResolvedValue('kv');
    await expect(
        restoreBackupPayload(env, backup({ scope: 'dataOnly' }), { createSnapshot: false })
    ).resolves.toMatchObject({ success: true, snapshotCreated: false });
    expect(env.MISUB_KV.get).not.toHaveBeenCalled();
});

it.each([false, true])(
    'KV write failures report the actual snapshot state %s and hide storage errors',
    async (createSnapshot) => {
        const env = { MISUB_KV: memoryKV() };
        vi.spyOn(StorageFactory, 'getStorageType').mockResolvedValue('kv');
        env.MISUB_KV.put.mockImplementation(async (key) => {
            if (key === 'misub_profiles_v1') throw new Error('token=private SQL hidden');
        });
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const error = await restoreBackupPayload(env, backup({ scope: 'dataOnly' }), {
            createSnapshot,
        }).catch((error) => error);
        expect(error).toMatchObject({ snapshotCreated: createSnapshot });
        expect(error.message).toContain(
            createSnapshot ? '已保留恢复前快照' : '未创建本次恢复前快照'
        );
        expect(error.message).not.toMatch(/token=|SQL|hidden/);
    }
);

it('does not acknowledge a snapshot whose adapter write returned false', async () => {
    const adapter = {
        type: 'kv',
        readCollectionStrictly: async () => [],
        put: vi.fn(async () => false),
    };
    vi.spyOn(StorageFactory, 'getStorageType').mockResolvedValue('kv');
    vi.spyOn(StorageFactory, 'createAdapter').mockReturnValue(adapter);
    await expect(restoreBackupPayload({}, backup({ scope: 'dataOnly' }))).rejects.toMatchObject({
        snapshotCreated: false,
    });
    expect(adapter.put).toHaveBeenCalledTimes(1);
});

it('snapshot reads reject inaccessible or corrupted templates without writing restore data', async () => {
    const env = { MISUB_KV: memoryKV() };
    vi.spyOn(StorageFactory, 'getStorageType').mockResolvedValue('kv');
    for (const raw of ['broken JSON', '{}']) {
        env.MISUB_KV.get.mockImplementation(async (key) =>
            key === 'misub_rule_templates_v1' ? raw : null
        );
        await expect(
            restoreBackupPayload(env, backup({ scope: 'dataOnly' }))
        ).rejects.toMatchObject({ snapshotCreated: false });
        expect(env.MISUB_KV.put).not.toHaveBeenCalled();
    }
    env.MISUB_KV.get.mockRejectedValue(new Error('token=private SQL hidden'));
    const response = await handleBackupRestore(
        new Request('https://example.com/api/backup/restore', {
            method: 'POST',
            body: JSON.stringify({ payload: backup({ scope: 'dataOnly' }) }),
        }),
        env
    );
    expect(await response.json()).toMatchObject({ success: false, snapshotCreated: false });
    expect(env.MISUB_KV.put).not.toHaveBeenCalled();
});
