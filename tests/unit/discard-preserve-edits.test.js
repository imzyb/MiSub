import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, shallowMount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { nextTick } from 'vue';
import { useDataStore } from '../../src/stores/useDataStore.js';
import { useSessionStore } from '../../src/stores/session.js';
import { useUIStore } from '../../src/stores/ui.js';
import { t } from '../../src/i18n/index.js';
import App from '../../src/App.vue';
import Dashboard from '../../src/components/features/Dashboard/Dashboard.vue';

const { apiGet, showToast } = vi.hoisted(() => ({ apiGet: vi.fn(), showToast: vi.fn() }));
vi.mock('../../src/lib/http.js', () => ({ api: { get: apiGet, post: vi.fn() } }));
vi.mock('../../src/stores/toast.js', () => ({ useToastStore: () => ({ showToast }) }));
vi.mock('../../src/router/index.js', () => ({
    configureAuthGuard: vi.fn(),
    translateRouteTitle: () => '',
}));
vi.mock('../../src/utils/route-prefetch.js', () => ({
    installRoutePrefetch: () => vi.fn(),
    prefetchAllRoutes: vi.fn(),
}));
vi.mock('vue-router', async (importOriginal) => ({
    ...(await importOriginal()),
    useRoute: () => ({ path: '/dashboard', fullPath: '/dashboard', meta: {} }),
    useRouter: () => ({
        beforeEach: vi.fn(),
        afterEach: vi.fn(),
        onError: vi.fn(),
        replace: vi.fn(),
        push: vi.fn(),
    }),
}));

const wrappers = [];
afterEach(async () => {
    wrappers.splice(0).forEach((wrapper) => wrapper.unmount());
    await vi.dynamicImportSettled();
});
beforeEach(() => {
    setActivePinia(createPinia());
    sessionStorage.clear();
    apiGet.mockReset();
    showToast.mockReset();
});

async function render(component) {
    const store = useDataStore();
    store.hydrateFromData({
        misubs: [{ id: 'sub', name: '服务端名称', url: 'https://sub.test' }],
        profiles: [],
        ruleTemplates: [],
        config: {},
    });
    const session = useSessionStore();
    session.sessionState = 'loggedIn';
    vi.spyOn(session, 'checkSession').mockResolvedValue(true);
    useUIStore().layoutMode = 'modern';
    const wrapper = shallowMount(component, { global: { stubs: { RouterView: true } } });
    wrappers.push(wrapper);
    await flushPromises();
    return { store, wrapper };
}

function discard(wrapper) {
    wrapper.findComponent({ name: 'SavePrompt' }).vm.$emit('discard');
}

describe('丢弃提示和 Dashboard 初始化保留编辑', () => {
    it.each([App, Dashboard])('%s 丢弃失败仅显示错误，草稿和 dirty 保留', async (component) => {
        const { store, wrapper } = await render(component);
        store.updateSubscription('sub', { name: '未保存草稿' });
        await nextTick();
        showToast.mockClear();
        apiGet.mockRejectedValue(new Error('网络失败'));
        discard(wrapper, component);
        await flushPromises();
        expect(apiGet).toHaveBeenLastCalledWith('/api/data');
        expect(store.subscriptions[0].name).toBe('未保存草稿');
        expect(store.isDirty).toBe(true);
        expect(showToast).toHaveBeenCalledTimes(1);
        expect(showToast).toHaveBeenCalledWith(expect.any(String), 'error');
        expect(showToast).not.toHaveBeenCalledWith(t('notices.discardedChanges'));
    });

    it.each([App, Dashboard])('%s 丢弃成功后才显示成功提示', async (component) => {
        const { store, wrapper } = await render(component);
        store.updateSubscription('sub', { name: '未保存草稿' });
        await nextTick();
        let resolve;
        apiGet.mockReturnValue(
            new Promise((done) => {
                resolve = done;
            })
        );
        showToast.mockClear();
        discard(wrapper, component);
        await nextTick();
        expect(showToast).not.toHaveBeenCalled();
        resolve({
            misubs: [{ id: 'sub', name: '新服务端名称' }],
            profiles: [],
            ruleTemplates: [],
            config: {},
        });
        await flushPromises();
        expect(store.subscriptions[0].name).toBe('新服务端名称');
        expect(store.isDirty).toBe(false);
        expect(showToast).toHaveBeenCalledExactlyOnceWith(t('notices.discardedChanges'));
    });

    it('Dashboard 保存返回 false 时不能显示保存成功状态', async () => {
        const { store, wrapper } = await render(Dashboard);
        store.updateSubscription('sub', { name: '未保存草稿' });
        await nextTick();
        vi.spyOn(store, 'saveData').mockResolvedValue(false);
        wrapper.findComponent({ name: 'SavePrompt' }).vm.$emit('save');
        await flushPromises();
        expect(wrapper.findComponent({ name: 'SavePrompt' }).props('saveState')).toBe('idle');
        expect(store.isDirty).toBe(true);
    });

    it('Dashboard 挂载复用已加载数据时保留已有编辑和 dirty', async () => {
        const store = useDataStore();
        store.hydrateFromData({
            misubs: [{ id: 'sub', name: '原名称' }],
            profiles: [],
            ruleTemplates: [],
            config: {},
        });
        store.updateSubscription('sub', { name: '已有草稿' });
        const wrapper = shallowMount(Dashboard);
        wrappers.push(wrapper);
        await flushPromises();
        expect(store.subscriptions[0].name).toBe('已有草稿');
        expect(store.isDirty).toBe(true);
        expect(apiGet).not.toHaveBeenCalled();
    });
});
