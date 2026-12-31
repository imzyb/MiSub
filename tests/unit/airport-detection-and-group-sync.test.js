import { describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { ref } from 'vue';
import Card from '../../src/components/ui/Card.vue';
import SubscriptionGroupsView from '../../src/views/SubscriptionGroupsView.vue';
import { createI18n } from '../../src/i18n/index.js';

const { postDetect, renameGroupMock } = vi.hoisted(() => ({
    postDetect: vi.fn(),
    renameGroupMock: vi.fn(),
}));

vi.mock('../../src/lib/http.js', () => ({
    api: { post: postDetect },
}));

vi.mock('../../src/composables/useAirportGroupActions.js', () => ({
    useAirportGroupActions: () => ({
        renameGroup: renameGroupMock,
        setGroupIdentity: vi.fn(),
        resetIdentity: vi.fn(),
    }),
}));

vi.mock('../../src/composables/useSubscriptions.js', () => ({
    useSubscriptions: () => {
        const subscriptions = ref([
            {
                id: 'a',
                name: 'A',
                url: 'https://api.example.com/a',
                airportIdentity: { groupId: 'g1', name: 'Old' },
            },
            {
                id: 'b',
                name: 'B',
                url: 'https://api.example.com/b',
                airportIdentity: { groupId: 'g1', name: 'Old' },
            },
            {
                id: 'c',
                name: 'C',
                url: 'https://other.example.net/c',
                airportIdentity: { groupId: 'g2', name: 'Other' },
            },
        ]);
        return {
            subscriptions,
            filteredSubscriptions: subscriptions,
            searchQuery: ref(''),
            subsCurrentPage: ref(1),
            subsTotalPages: ref(1),
            paginatedSubscriptions: subscriptions,
            changeSubsPage: vi.fn(),
            addSubscription: vi.fn(),
            updateSubscription: vi.fn(),
            deleteSubscription: vi.fn(),
            deleteAllSubscriptions: vi.fn(),
            addSubscriptionsFromBulk: vi.fn(),
            handleUpdateNodeCount: vi.fn(),
            batchUpdateAllSubscriptions: vi.fn(),
            reorderSubscriptions: vi.fn(),
        };
    },
}));

vi.mock('../../src/stores/useDataStore.js', () => ({
    useDataStore: () => ({ settings: {}, markDirty: vi.fn() }),
}));
vi.mock('../../src/stores/toast.js', () => ({
    useToastStore: () => ({ showToast: vi.fn() }),
}));
vi.mock('../../src/composables/useManualNodes.js', () => ({
    useManualNodes: () => ({ addNodesFromBulk: vi.fn() }),
}));
vi.mock('../../src/composables/useProfiles.js', () => ({
    useProfiles: () => ({ cleanupSubscriptions: vi.fn(), cleanupAllSubscriptions: vi.fn() }),
}));
vi.mock('../../src/composables/useSubscriptionForms.js', () => ({
    useSubscriptionForms: () => ({
        showModal: ref(false),
        isNew: ref(false),
        editingSubscription: ref(null),
        openAdd: vi.fn(),
        openEdit: vi.fn(),
        handleSave: vi.fn(),
    }),
}));
vi.mock('../../src/composables/useBulkImportLogic.js', () => ({
    useBulkImportLogic: () => ({ showModal: ref(false), handleBulkImport: vi.fn() }),
}));
vi.mock('vue-router', () => ({
    useRoute: () => ({ query: {} }),
    useRouter: () => ({ replace: vi.fn() }),
}));

// These unrelated async dialogs must not outlive this test environment during lazy import.
vi.mock('../../src/components/modals/NodePreview/NodePreviewModal.vue', () => ({
    default: { render: () => null },
}));
vi.mock('../../src/components/modals/BulkImportModal.vue', () => ({
    default: { render: () => null },
}));
vi.mock('../../src/components/modals/QRCodeModal.vue', () => ({ default: { render: () => null } }));

const i18n = () => ({ plugins: [createI18n({ initialLocale: 'zh-CN' })] });

function mountCard(misub) {
    return mount(Card, {
        props: { misub },
        global: {
            ...i18n(),
            stubs: { Switch: { template: '<button />' } },
        },
    });
}

describe('机场识别候选与分组改名行为', () => {
    it('识别只更新卡片候选，用户点击应用按钮后才发出事件', async () => {
        postDetect.mockResolvedValue({ name: '官网识别名' });
        const wrapper = mountCard({
            id: 'sub-1',
            name: '我的命名',
            url: 'https://api.example.com/sub',
            enabled: true,
            nodeCount: 0,
        });

        await wrapper
            .findAll('button')
            .find((button) => button.text() === '识别机场名')
            .trigger('click');
        await flushPromises();

        expect(wrapper.emitted('applyDetectedName')).toBeUndefined();
        expect(wrapper.text()).toContain('官网识别名');

        await wrapper.get('button[title="用识别到的名称替换当前名称"]').trigger('click');
        expect(wrapper.emitted('applyDetectedName')).toEqual([['官网识别名']]);
    });

    it('异步识别返回时 URL 已变化则丢弃候选', async () => {
        let resolveDetect;
        postDetect.mockReturnValue(
            new Promise((resolve) => {
                resolveDetect = resolve;
            })
        );
        const misub = {
            id: 'sub-1',
            name: '我的命名',
            url: 'https://api.example.com/old',
            enabled: true,
            nodeCount: 0,
        };
        const wrapper = mountCard(misub);

        await wrapper
            .findAll('button')
            .find((button) => button.text() === '识别机场名')
            .trigger('click');
        await wrapper.setProps({ misub: { ...misub, url: 'https://api.example.com/new' } });
        resolveDetect({ name: '过期识别名' });
        await flushPromises();

        expect(wrapper.text()).not.toContain('过期识别名');
    });

    it('分组沿用 groupId 改名时同步同身份的全部订阅', async () => {
        const panel = {
            props: ['subscriptions'],
            emits: ['rename-group'],
            template:
                "<button data-testid=\"rename\" @click=\"$emit('rename-group', ['a'], '新机场名', 'g1')\">rename</button>",
        };
        const wrapper = mount(SubscriptionGroupsView, {
            global: {
                ...i18n(),
                stubs: {
                    SubscriptionPanel: panel,
                    SubscriptionEditModal: true,
                    Modal: true,
                    BulkImportModal: true,
                    NodePreviewModal: true,
                    QRCodeModal: true,
                },
            },
        });

        await wrapper.get('[data-testid="rename"]').trigger('click');
        expect(renameGroupMock).toHaveBeenCalledWith(['a', 'b'], '新机场名', 'g1');
    });
});
