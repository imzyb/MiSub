import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';

const { postMock, fetchNodeCountMock, toastMock } = vi.hoisted(() => ({
    postMock: vi.fn(),
    fetchNodeCountMock: vi.fn(),
    toastMock: vi.fn(),
}));

vi.mock('../../src/lib/http.js', () => ({
    api: { get: vi.fn(), post: (...args) => postMock(...args) },
}));
vi.mock('../../src/stores/toast.js', () => ({ useToastStore: () => ({ showToast: toastMock }) }));
vi.mock('../../src/lib/api.js', () => ({
    fetchNodeCount: (...args) => fetchNodeCountMock(...args),
    batchUpdateNodes: vi.fn(),
}));
vi.mock('../../src/utils/errorHandler.js', () => ({ handleError: vi.fn() }));

describe('前端数据保存和刷新竞态', () => {
    beforeEach(() => {
        setActivePinia(createPinia());
        postMock.mockReset();
        postMock.mockResolvedValue({ success: true, data: { misubs: [], profiles: [] } });
        fetchNodeCountMock.mockReset();
        toastMock.mockReset();
        sessionStorage.clear();
    });

    it('保存响应返回旧快照时保留新增、删除和嵌套编辑，并用已保存快照写 cache', async () => {
        const { useDataStore } = await import('../../src/stores/useDataStore.js');
        const store = useDataStore();
        store.hydrateFromData({
            misubs: [
                {
                    id: 'keep',
                    name: '原名称',
                    url: 'https://keep.test',
                    options: { color: 'blue' },
                },
                { id: 'remove', name: '待删除', url: 'https://remove.test' },
            ],
            profiles: [{ id: 'profile', name: '原配置', nested: { mode: 'safe' } }],
            ruleTemplates: [],
            config: {},
        });

        let resolveSave;
        postMock.mockImplementation(() => new Promise((resolve) => (resolveSave = resolve)));
        const saving = store.saveData();

        store.updateSubscription('keep', {
            name: '编辑名称',
            options: { color: 'red', nested: { enabled: true } },
        });
        store.removeSubscription('remove');
        store.addSubscription({
            id: 'new',
            name: '新增',
            url: 'https://new.test',
            nested: { value: 42 },
        });
        store.profiles[0].nested.mode = 'custom';
        store.markDirty();

        resolveSave({
            success: true,
            data: {
                misubs: [
                    {
                        id: 'keep',
                        name: '原名称',
                        url: 'https://keep.test',
                        options: { color: 'blue' },
                    },
                    { id: 'remove', name: '待删除', url: 'https://remove.test' },
                ],
                profiles: [{ id: 'profile', name: '原配置', nested: { mode: 'safe' } }],
            },
        });

        expect(await saving).toBe(true);
        expect(store.subscriptions).toEqual([
            {
                id: 'new',
                name: '新增',
                url: 'https://new.test',
                nested: { value: 42 },
            },
            {
                id: 'keep',
                name: '编辑名称',
                url: 'https://keep.test',
                options: { color: 'red', nested: { enabled: true } },
                isUpdating: false,
            },
        ]);
        expect(store.profiles[0].nested.mode).toBe('custom');
        expect(store.isDirty).toBe(true);

        const cached = JSON.parse(sessionStorage.getItem('misub_data_cache'));
        expect(cached.misubs).toEqual([
            { id: 'keep', name: '原名称', url: 'https://keep.test', options: { color: 'blue' } },
            { id: 'remove', name: '待删除', url: 'https://remove.test' },
        ]);
        expect(cached.profiles[0].nested.mode).toBe('safe');
        expect(Number(sessionStorage.getItem('misub_data_cache_ts'))).toBeGreaterThan(0);
    });

    it('保存期间本地改动字段时仍合并服务端新增字段', async () => {
        const { useDataStore } = await import('../../src/stores/useDataStore.js');
        const store = useDataStore();
        store.hydrateFromData({
            misubs: [{ id: 'sub', name: '原名称', url: 'https://sub.test' }],
            profiles: [],
            ruleTemplates: [],
            config: {},
        });

        let resolveSave;
        postMock.mockImplementation(() => new Promise((resolve) => (resolveSave = resolve)));
        const saving = store.saveData();
        store.subscriptions[0].name = '保存期间编辑';
        resolveSave({
            success: true,
            data: {
                misubs: [
                    {
                        id: 'sub',
                        name: '原名称',
                        url: 'https://sub.test',
                        serverField: 'canonical',
                    },
                ],
                profiles: [],
            },
        });

        expect(await saving).toBe(true);
        expect(store.subscriptions[0]).toMatchObject({
            name: '保存期间编辑',
            serverField: 'canonical',
        });
        expect(store.isDirty).toBe(true);
    });

    it('保存期间出现 undefined 字段不应使响应合并失败', async () => {
        const { useDataStore } = await import('../../src/stores/useDataStore.js');
        const store = useDataStore();
        store.hydrateFromData({
            misubs: [{ id: 'sub', name: '订阅', url: 'https://sub.test' }],
            profiles: [],
            ruleTemplates: [],
            config: {},
        });

        let resolveSave;
        postMock.mockImplementation(() => new Promise((resolve) => (resolveSave = resolve)));
        const saving = store.saveData();
        store.subscriptions[0].optionalClientField = undefined;
        resolveSave({
            success: true,
            data: { misubs: [{ id: 'sub', name: '订阅', url: 'https://sub.test' }], profiles: [] },
        });

        expect(await saving).toBe(true);
        expect(Object.hasOwn(store.subscriptions[0], 'optionalClientField')).toBe(true);
        expect(store.subscriptions[0].optionalClientField).toBeUndefined();
    });

    it('保存期间未经 markDirty 的持久字段编辑仍设置 dirty', async () => {
        const { useDataStore } = await import('../../src/stores/useDataStore.js');
        const store = useDataStore();
        store.hydrateFromData({
            misubs: [{ id: 'sub', name: '原名称', url: 'https://sub.test' }],
            profiles: [],
            ruleTemplates: [],
            config: {},
        });

        let resolveSave;
        postMock.mockImplementation(() => new Promise((resolve) => (resolveSave = resolve)));
        const saving = store.saveData();
        store.subscriptions[0].name = '遗漏标记的编辑';
        resolveSave({
            success: true,
            data: {
                misubs: [{ id: 'sub', name: '原名称', url: 'https://sub.test' }],
                profiles: [],
            },
        });

        expect(await saving).toBe(true);
        expect(store.isDirty).toBe(true);
    });

    it('保存期间仅 isUpdating 变化时清除已保存的 dirty 状态', async () => {
        const { useDataStore } = await import('../../src/stores/useDataStore.js');
        const store = useDataStore();
        store.hydrateFromData({
            misubs: [{ id: 'sub', name: '订阅', url: 'https://sub.test' }],
            profiles: [],
            ruleTemplates: [],
            config: {},
        });
        store.markDirty();

        let resolveSave;
        postMock.mockImplementation(() => new Promise((resolve) => (resolveSave = resolve)));
        const saving = store.saveData();
        store.subscriptions[0].isUpdating = true;
        resolveSave({
            success: true,
            data: { misubs: [{ id: 'sub', name: '订阅', url: 'https://sub.test' }], profiles: [] },
        });

        expect(await saving).toBe(true);
        expect(store.subscriptions[0].isUpdating).toBe(true);
        expect(store.isDirty).toBe(false);
    });

    it('刷新完成时按 id 写入当前对象，更新替换和删除操作不会写回旧引用', async () => {
        const { useDataStore } = await import('../../src/stores/useDataStore.js');
        const { useSubscriptions } = await import('../../src/composables/useSubscriptions.js');
        const store = useDataStore();
        store.subscriptions = [{ id: 'sub', name: '旧', url: 'https://old.test', enabled: true }];
        const api = useSubscriptions(vi.fn());

        let resolveOld;
        fetchNodeCountMock.mockImplementationOnce(
            () => new Promise((resolve) => (resolveOld = resolve))
        );
        const first = api.handleUpdateNodeCount('sub');
        store.updateSubscription('sub', { name: '新', userInfo: { old: true } });
        resolveOld({ success: true, data: { data: { count: 7, userInfo: { old: false } } } });
        await first;
        expect(store.subscriptions[0].url).toBe('https://old.test');
        expect(store.subscriptions[0].nodeCount).toBe(7);
        expect(store.subscriptions[0].userInfo).toEqual({ old: false });

        let resolveDeleted;
        fetchNodeCountMock.mockImplementationOnce(
            () => new Promise((resolve) => (resolveDeleted = resolve))
        );
        const second = api.handleUpdateNodeCount('sub');
        store.removeSubscription('sub');
        resolveDeleted({
            success: true,
            data: { data: { count: 99, userInfo: { revived: true } } },
        });
        await second;
        expect(store.subscriptions).toEqual([]);
    });

    it('URL 变更后旧请求结果不会覆盖新 URL 请求的结果', async () => {
        const { useDataStore } = await import('../../src/stores/useDataStore.js');
        const { useSubscriptions } = await import('../../src/composables/useSubscriptions.js');
        const store = useDataStore();
        store.subscriptions = [{ id: 'sub', name: '机场', url: 'https://old.test', enabled: true }];
        const api = useSubscriptions(vi.fn());
        const pending = [];
        fetchNodeCountMock.mockImplementation(
            (url) => new Promise((resolve) => pending.push({ url, resolve }))
        );

        const oldRequest = api.handleUpdateNodeCount('sub');
        store.updateSubscription('sub', { url: 'https://new.test' });
        const newRequest = api.handleUpdateNodeCount('sub');
        pending
            .find((item) => item.url === 'https://new.test')
            .resolve({ success: true, data: { data: { count: 2 } } });
        await newRequest;
        pending
            .find((item) => item.url === 'https://old.test')
            .resolve({ success: true, data: { data: { count: 1 } } });
        await oldRequest;

        expect(store.subscriptions[0].url).toBe('https://new.test');
        expect(store.subscriptions[0].nodeCount).toBe(2);
    });

    it('URL 变更后旧请求结束时清理继承的 isUpdating 状态', async () => {
        const { useDataStore } = await import('../../src/stores/useDataStore.js');
        const { useSubscriptions } = await import('../../src/composables/useSubscriptions.js');
        const store = useDataStore();
        store.subscriptions = [{ id: 'sub', name: '机场', url: 'https://old.test', enabled: true }];
        const api = useSubscriptions(vi.fn());

        let resolveOld;
        fetchNodeCountMock.mockImplementationOnce(
            () => new Promise((resolve) => (resolveOld = resolve))
        );
        const oldRequest = api.handleUpdateNodeCount('sub');
        expect(store.subscriptions[0].isUpdating).toBe(true);

        store.updateSubscription('sub', { url: 'https://new.test' });
        expect(store.subscriptions[0].isUpdating).toBe(true);
        resolveOld({ success: true, data: { data: { count: 3 } } });
        await oldRequest;

        expect(store.subscriptions[0].url).toBe('https://new.test');
        expect(store.subscriptions[0].isUpdating).toBe(false);
    });

    it('旧 URL 请求结束时不清除新 URL 请求的 isUpdating 状态', async () => {
        const { useDataStore } = await import('../../src/stores/useDataStore.js');
        const { useSubscriptions } = await import('../../src/composables/useSubscriptions.js');
        const store = useDataStore();
        store.subscriptions = [{ id: 'sub', name: '机场', url: 'https://old.test', enabled: true }];
        const api = useSubscriptions(vi.fn());
        const pending = [];
        fetchNodeCountMock.mockImplementation(
            (url) => new Promise((resolve) => pending.push({ url, resolve }))
        );

        const oldRequest = api.handleUpdateNodeCount('sub');
        store.updateSubscription('sub', { url: 'https://new.test' });
        const newRequest = api.handleUpdateNodeCount('sub');
        pending
            .find((item) => item.url === 'https://old.test')
            .resolve({ success: true, data: { data: { count: 1 } } });
        await oldRequest;

        expect(store.subscriptions[0].isUpdating).toBe(true);
        pending
            .find((item) => item.url === 'https://new.test')
            .resolve({ success: true, data: { data: { count: 2 } } });
        await newRequest;
        expect(store.subscriptions[0].isUpdating).toBe(false);
    });
});
