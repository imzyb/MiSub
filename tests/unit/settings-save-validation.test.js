import { beforeEach, describe, expect, it, vi } from 'vitest';

const store = new Map();

vi.mock('../../functions/storage-adapter.js', () => ({
    StorageFactory: {
        createAdapter: () => ({
            get: vi.fn(async (key) => (store.has(key) ? store.get(key) : null)),
            put: vi.fn(async (key, value) => {
                store.set(key, value);
                return true;
            }),
            delete: vi.fn(async (key) => {
                store.delete(key);
                return true;
            }),
            getAllSubscriptions: vi.fn(async () => []),
            getAllProfiles: vi.fn(async () => []),
        }),
        getStorageType: vi.fn(async () => 'kv'),
        createNodeStore: vi.fn(() => null),
        resolveKV: vi.fn(() => ({})),
    },
    SettingsCache: {
        get: vi.fn(async () => ({})),
        clear: vi.fn(),
    },
    STORAGE_TYPES: { KV: 'kv', D1: 'd1' },
    ensureD1Schema: vi.fn(async () => {}),
}));

vi.mock('../../functions/modules/notifications.js', () => ({
    sendTgNotification: vi.fn(),
    checkAndNotify: vi.fn().mockResolvedValue(null),
}));

vi.mock('../../functions/services/node-cache-service.js', () => ({
    clearAllNodeCaches: vi.fn().mockResolvedValue({ cleared: 0, failed: 0 }),
}));

const SETTINGS_KEY = 'worker_settings_v1';

const post = (body, headers = {}) =>
    new Request('https://example.com/api/settings', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body,
    });

describe('handleSettingsSave 入参校验', () => {
    beforeEach(() => {
        store.clear();
        store.set(SETTINGS_KEY, { FileName: '旧名字' });
    });

    it.each([
        ['非法 JSON', post('{not json')],
        ['JSON 数组', post('[1,2,3]')],
        ['null', post('null')],
        ['字符串', post('"plain string"')],
        ['数字', post('42')],
    ])('%s 返回 400 且不写入设置', async (_label, request) => {
        const { handleSettingsSave } = await import('../../functions/modules/api-handler.js');
        const warnSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

        const response = await handleSettingsSave(request, { MISUB_KV: {} });

        warnSpy.mockRestore();
        expect(response.status).toBe(400);
        expect((await response.json()).success).toBe(false);
        expect(store.get(SETTINGS_KEY)).toEqual({ FileName: '旧名字' });
    });

    it('请求体超过上限返回 413', async () => {
        const { handleSettingsSave } = await import('../../functions/modules/api-handler.js');
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
        // 真实超限的请求体（上限 5MB）：运行时会按实际 body 重写 Content-Length
        const request = post('{"padding":"'.padEnd(5 * 1024 * 1024 + 64, 'a'));

        const response = await handleSettingsSave(request, { MISUB_KV: {} });

        errorSpy.mockRestore();
        expect(response.status).toBe(413);
        expect(store.get(SETTINGS_KEY)).toEqual({ FileName: '旧名字' });
    });

    it('合法对象照常保存并与旧设置合并', async () => {
        const { handleSettingsSave } = await import('../../functions/modules/api-handler.js');

        const response = await handleSettingsSave(post('{"FileName":"新名字"}'), { MISUB_KV: {} });

        expect(response.status).toBe(200);
        const data = await response.json();
        expect(data.success).toBe(true);
        expect(store.get(SETTINGS_KEY)).toMatchObject({
            FileName: '新名字',
            storageType: 'kv',
        });
    });
});

describe('createErrorResponse 错误码', () => {
    it.each([
        [400, 'BAD_REQUEST'],
        [401, 'UNAUTHORIZED'],
        [404, 'NOT_FOUND'],
        [500, 'INTERNAL_ERROR'],
        [503, 'SERVICE_UNAVAILABLE'],
    ])('状态码 %s 对应错误码 %s，而不是一律 INTERNAL_ERROR', async (status, code) => {
        const { createErrorResponse } = await import('../../functions/modules/utils.js');

        const response = await createErrorResponse('出错了', status).json();

        expect(response).toEqual({ success: false, error: '出错了', code, details: null });
    });
});
