import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { StorageFactory } from '../../functions/storage-adapter.js';

function adapterEnv(adapter) {
    vi.spyOn(StorageFactory, 'getStorageType').mockResolvedValue(adapter.type || 'kv');
    vi.spyOn(StorageFactory, 'createAdapter').mockReturnValue(adapter);
    return {};
}

const EMPTY_DATA = {
    subscriptions: [],
    profiles: [],
    ruleTemplates: [],
    settings: null,
};

function createMemoryAdapter({
    type = 'kv',
    initial = {},
    failPutOnceFor = null,
    failRead = false,
} = {}) {
    const values = new Map(Object.entries(initial));
    let failed = false;
    const adapter = {
        type,
        async get(key) {
            if (failRead && key === 'worker_settings_v1') throw new Error('settings read failed');
            return values.has(key) ? structuredClone(values.get(key)) : null;
        },
        async put(key, value) {
            if (failPutOnceFor === key && !failed) {
                failed = true;
                throw new Error(`put failed: ${key}`);
            }
            values.set(key, structuredClone(value));
        },
        async delete(key) {
            values.delete(key);
        },
        async getAllSubscriptions() {
            if (failRead) throw new Error('subscriptions read failed');
            return structuredClone(values.get('misub_subscriptions_v1') || []);
        },
        async getAllProfiles() {
            if (failRead) throw new Error('profiles read failed');
            return structuredClone(values.get('misub_profiles_v1') || []);
        },
        async readCollectionStrictly(key) {
            if (failRead) throw new Error(`collection read failed: ${key}`);
            return structuredClone(values.get(key) || []);
        },
        async readSettingsStrictly() {
            if (failRead) throw new Error('settings read failed');
            return structuredClone(values.get('worker_settings_v1') || null);
        },
        dump() {
            return Object.fromEntries(values);
        },
    };
    return adapter;
}

function payload(data = EMPTY_DATA, scope = 'dataOnly') {
    return { type: 'misub-backup', version: 1, scope, data };
}

describe('backup restore reliability', () => {
    beforeEach(() => {
        vi.restoreAllMocks();
    });
    afterEach(() => vi.unstubAllGlobals());

    it('restores a valid empty data backup into a fresh empty KV-like instance', async () => {
        const { restoreBackupPayload } =
            await import('../../functions/modules/webdav-backup-handler.js');
        const adapter = createMemoryAdapter();
        const result = await restoreBackupPayload(adapterEnv(adapter), payload(), {
            createSnapshot: false,
        });

        expect(result.success).toBe(true);
        expect(adapter.dump()).toMatchObject({
            misub_subscriptions_v1: [],
            misub_profiles_v1: [],
            misub_rule_templates_v1: [],
        });
    });

    it('rejects missing or malformed collection fields without writing empty collections', async () => {
        const { restoreBackupPayload } =
            await import('../../functions/modules/webdav-backup-handler.js');
        const adapter = createMemoryAdapter({
            initial: {
                misub_subscriptions_v1: [{ id: 'keep-sub' }],
                misub_profiles_v1: [{ id: 'keep-profile' }],
                misub_rule_templates_v1: [{ id: 'keep-template' }],
            },
        });

        await expect(
            restoreBackupPayload(
                adapterEnv(adapter),
                payload({ subscriptions: 'bad', profiles: [], ruleTemplates: [], settings: null }),
                { createSnapshot: false }
            )
        ).rejects.toThrow();
        expect(adapter.dump()).toMatchObject({
            misub_subscriptions_v1: [{ id: 'keep-sub' }],
            misub_profiles_v1: [{ id: 'keep-profile' }],
            misub_rule_templates_v1: [{ id: 'keep-template' }],
        });
    });

    it('does not turn a current-storage read failure into a successful empty restore snapshot', async () => {
        const { restoreBackupPayload } =
            await import('../../functions/modules/webdav-backup-handler.js');
        const adapter = createMemoryAdapter({ failRead: true });

        await expect(restoreBackupPayload(adapterEnv(adapter), payload(), {})).rejects.toThrow(
            '恢复准备失败'
        );
        expect(adapter.dump()).toEqual({});
    });

    it('reports partial KV writes and retains a real pre-restore snapshot without compensation', async () => {
        const { restoreBackupPayload } =
            await import('../../functions/modules/webdav-backup-handler.js');
        const adapter = createMemoryAdapter({
            initial: {
                misub_subscriptions_v1: [{ id: 'old-sub' }],
                misub_profiles_v1: [{ id: 'old-profile' }],
                misub_rule_templates_v1: [{ id: 'old-template' }],
                worker_settings_v1: { FileName: 'old' },
            },
            failPutOnceFor: 'misub_profiles_v1',
        });

        await expect(
            restoreBackupPayload(
                adapterEnv(adapter),
                payload({
                    subscriptions: [{ id: 'new-sub' }],
                    profiles: [{ id: 'new-profile' }],
                    ruleTemplates: [{ id: 'new-template' }],
                    settings: null,
                }),
                {}
            )
        ).rejects.toThrow('恢复写入失败');
        expect(adapter.dump().misub_restore_snapshot_latest.data.subscriptions).toEqual([
            { id: 'old-sub' },
        ]);
        expect(adapter.dump()).toMatchObject({
            misub_subscriptions_v1: [{ id: 'new-sub' }],
            misub_profiles_v1: [{ id: 'old-profile' }],
            misub_rule_templates_v1: [{ id: 'old-template' }],
        });
    });

    it('requires settings for data-and-settings while allowing a legal empty data-only payload', async () => {
        const { restoreBackupPayload } =
            await import('../../functions/modules/webdav-backup-handler.js');
        const adapter = createMemoryAdapter();

        await expect(
            restoreBackupPayload(
                adapterEnv(adapter),
                payload({ ...EMPTY_DATA, settings: null }, 'dataAndSettings'),
                { createSnapshot: false }
            )
        ).rejects.toThrow();

        await expect(
            restoreBackupPayload(adapterEnv(adapter), payload(EMPTY_DATA, 'dataOnly'), {
                createSnapshot: false,
            })
        ).resolves.toMatchObject({ success: true, scope: 'dataOnly' });
    });

    it('returns failure without writes when a WebDAV backup file cannot be read', async () => {
        const { handleWebdavRestore } =
            await import('../../functions/modules/webdav-backup-handler.js');
        const adapter = createMemoryAdapter({
            initial: {
                misub_subscriptions_v1: [{ id: 'keep' }],
                worker_settings_v1: {
                    webdavBackup: {
                        endpoint: 'https://dav.example/remote.php/dav/files/user',
                        username: 'user',
                        password: 'secret',
                    },
                },
            },
        });
        vi.stubGlobal(
            'fetch',
            vi.fn().mockResolvedValue(new Response('unavailable', { status: 503 }))
        );

        const response = await handleWebdavRestore(
            new Request('https://app.example/api/backup/webdav/restore', {
                method: 'POST',
                body: JSON.stringify({ file: '/MiSub/misub-backup-latest.json' }),
                headers: { 'Content-Type': 'application/json' },
            }),
            adapterEnv(adapter)
        );

        expect(response.status).toBe(400);
        expect(await response.json()).toMatchObject({ success: false });
        expect(adapter.dump()).toMatchObject({ misub_subscriptions_v1: [{ id: 'keep' }] });
    });

    it('rejects invalid item shapes and duplicate ids before writing anything', async () => {
        const { restoreBackupPayload } =
            await import('../../functions/modules/webdav-backup-handler.js');
        const adapter = createMemoryAdapter({
            initial: {
                misub_subscriptions_v1: [{ id: 'keep' }],
                misub_profiles_v1: [{ id: 'keep-profile' }],
                misub_rule_templates_v1: [],
            },
        });
        await expect(
            restoreBackupPayload(
                adapterEnv(adapter),
                payload({
                    subscriptions: [{ id: 'same' }, { id: 'same' }],
                    profiles: [{ id: 'p1' }],
                    ruleTemplates: [],
                    settings: null,
                }),
                { createSnapshot: false }
            )
        ).rejects.toThrow(/重复|id/);
        expect(adapter.dump()).toMatchObject({
            misub_subscriptions_v1: [{ id: 'keep' }],
            misub_profiles_v1: [{ id: 'keep-profile' }],
        });
    });

    it('does not compensate over a concurrent KV update after a partial failure', async () => {
        const { restoreBackupPayload } =
            await import('../../functions/modules/webdav-backup-handler.js');
        const adapter = createMemoryAdapter({
            initial: {
                misub_subscriptions_v1: [{ id: 'old-sub' }],
                misub_profiles_v1: [{ id: 'old-profile' }],
                misub_rule_templates_v1: [{ id: 'old-template' }],
            },
        });
        const originalPut = adapter.put;
        adapter.put = async (key, value) => {
            if (key === 'misub_profiles_v1') {
                await originalPut(key, [{ id: 'concurrent-profile' }]);
                throw new Error('put failed: misub_profiles_v1');
            }
            return originalPut(key, value);
        };
        await expect(
            restoreBackupPayload(
                adapterEnv(adapter),
                payload({
                    subscriptions: [{ id: 'new-sub' }],
                    profiles: [{ id: 'new-profile' }],
                    ruleTemplates: [],
                    settings: null,
                }),
                { createSnapshot: false }
            )
        ).rejects.toThrow('恢复写入失败');
        expect(adapter.dump()).toMatchObject({
            misub_profiles_v1: [{ id: 'concurrent-profile' }],
        });
    });

    it('leaves absent settings untouched when their write fails before committing', async () => {
        const { restoreBackupPayload } =
            await import('../../functions/modules/webdav-backup-handler.js');
        const adapter = createMemoryAdapter({
            initial: {
                misub_subscriptions_v1: [],
                misub_profiles_v1: [],
                misub_rule_templates_v1: [],
            },
            failPutOnceFor: 'worker_settings_v1',
        });
        await expect(
            restoreBackupPayload(
                adapterEnv(adapter),
                payload({ ...EMPTY_DATA, settings: { language: 'zh-CN' } }, 'dataAndSettings'),
                { createSnapshot: false }
            )
        ).rejects.toThrow('恢复写入失败');
        expect(adapter.dump()).not.toHaveProperty('worker_settings_v1');
    });

    it('keeps rule-template read failures explicit and restores old unified payloads', async () => {
        const { normalizeBackupPayload, restoreBackupPayload } =
            await import('../../functions/modules/webdav-backup-handler.js');
        const legacyUnified = payload({ subscriptions: [], profiles: [], settings: null });
        expect(normalizeBackupPayload(legacyUnified).data.ruleTemplates).toEqual([]);
        const adapter = createMemoryAdapter();
        adapter.readCollectionStrictly = async (key) => {
            if (key === 'misub_rule_templates_v1') throw new Error('token=private SQL SELECT');
            return [];
        };
        await expect(
            restoreBackupPayload(adapterEnv(adapter), payload(), {
                createSnapshot: true,
            })
        ).rejects.toThrow('恢复准备失败');
    });
});
