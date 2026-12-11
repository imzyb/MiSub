import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const createAdapter = vi.fn();
const getStorageType = vi.fn();

vi.mock('../../functions/storage-adapter.js', () => ({
    StorageFactory: {
        createAdapter: (...args) => createAdapter(...args),
        getStorageType: (...args) => getStorageType(...args),
    },
    STORAGE_TYPES: { KV: 'kv', D1: 'd1' },
    SettingsCache: { get: vi.fn(async () => ({})), clear: vi.fn() },
}));

vi.mock('../../functions/modules/notifications.js', () => ({
    sendTgNotification: vi.fn(),
    checkAndNotify: vi.fn().mockResolvedValue(null),
}));

vi.mock('../../functions/services/node-cache-service.js', () => ({
    clearAllNodeCaches: vi.fn().mockResolvedValue({ cleared: 0, failed: 0 }),
}));

// 增量保存要先读出现有集合再打补丁：读失败时必须中止，不能把空集合当成现状。
describe('handleMisubsSave 增量模式遇到存储读失败', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        getStorageType.mockResolvedValue('kv');
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('读失败时返回 503 且不写任何数据', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        createAdapter.mockReturnValue({
            type: 'kv',
            // 普通读取是宽松的：读失败也会得到空集合
            getAllSubscriptions: vi.fn(async () => []),
            getAllProfiles: vi.fn(async () => []),
            readCollectionStrictly: vi.fn().mockRejectedValue(new Error('KV GET failed: 429')),
            get: vi.fn(async () => null),
            put: vi.fn(async () => true),
            putAllSubscriptions: vi.fn(async () => true),
            putAllProfiles: vi.fn(async () => true),
        });
        const { handleMisubsSave } = await import('../../functions/modules/api-handler.js');

        const response = await handleMisubsSave(
            new Request('https://example.com/api/misubs', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({
                    diff: { subscriptions: { added: [{ id: 'sub-new', name: 'New' }] } },
                }),
            }),
            { MISUB_KV: {} }
        );

        expect(response.status).toBe(503);
        expect((await response.json()).success).toBe(false);
        const adapter = createAdapter.mock.results.at(-1).value;
        expect(adapter.put).not.toHaveBeenCalled();
        expect(adapter.putAllSubscriptions).not.toHaveBeenCalled();
        expect(adapter.putAllProfiles).not.toHaveBeenCalled();
    });

    it('读成功时照常按补丁保存', async () => {
        vi.spyOn(console, 'info').mockImplementation(() => {});
        vi.spyOn(console, 'log').mockImplementation(() => {});
        createAdapter.mockReturnValue({
            type: 'kv',
            getAllSubscriptions: vi.fn(async () => []),
            getAllProfiles: vi.fn(async () => []),
            readCollectionStrictly: vi.fn(async (key) =>
                key === 'misub_subscriptions_v1'
                    ? [{ id: 'sub-a', name: 'A', url: 'https://a.example/sub', enabled: true }]
                    : []
            ),
            get: vi.fn(async () => null),
            put: vi.fn(async () => true),
            putAllSubscriptions: vi.fn(async () => true),
            putAllProfiles: vi.fn(async () => true),
        });
        const { handleMisubsSave } = await import('../../functions/modules/api-handler.js');

        const response = await handleMisubsSave(
            new Request('https://example.com/api/misubs', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({
                    diff: { subscriptions: { added: [{ id: 'sub-new', name: 'New' }] } },
                }),
            }),
            { MISUB_KV: {} }
        );

        expect(response.status).toBe(200);
        const adapter = createAdapter.mock.results.at(-1).value;
        const saved = adapter.put.mock.calls.find(([key]) => key === 'misub_subscriptions_v1');
        expect(saved[1].map((item) => item.id).sort()).toEqual(['sub-a', 'sub-new']);
    });
});
