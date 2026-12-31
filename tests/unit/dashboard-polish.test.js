import { afterEach, describe, expect, it, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { nextTick } from 'vue';
import DashboardView from '../../src/views/DashboardView.vue';
import StatCards from '../../src/components/features/Dashboard/StatCards.vue';
import { createI18n } from '../../src/i18n/index.js';
import { useDataStore } from '../../src/stores/useDataStore.js';

vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn() }) }));
const wrappers = [];
afterEach(async () => {
    wrappers.splice(0).forEach((wrapper) => wrapper.unmount());
    await vi.dynamicImportSettled();
});
const props = {
    formattedTotalRemainingTraffic: '12345678901234567890 TB',
    trafficStats: { used: '10 TB', total: '20 TB', percentage: 50 },
    subscriptionsCount: 1,
    activeSubscriptionsCount: 1,
    totalNodesCount: 123456789012345,
    activeProfilesCount: 1,
};
function render(component) {
    const pinia = createPinia();
    setActivePinia(pinia);
    useDataStore().isLoading = false;
    const i18n = createI18n({ initialLocale: 'zh-CN' });
    const wrapper = mount(component, {
        props: component === StatCards ? props : {},
        global: {
            plugins: [pinia, i18n],
            stubs: {
                RightPanel: true,
                BulkImportModal: true,
                ProfileModal: true,
                LogModal: true,
                QRCodeModal: true,
            },
        },
    });
    wrappers.push(wrapper);
    return { wrapper, i18n };
}
function structure(wrapper) {
    return wrapper.findAll('*').map((node) => [node.element.tagName, node.attributes('class')]);
}
describe('dashboard responsive presentation', () => {
    it('gives narrow stat cards a single-column fallback and wraps long values', () => {
        const { wrapper } = render(StatCards);
        expect(wrapper.classes()).toContain('grid-cols-1');
        expect(wrapper.classes()).toContain('min-[360px]:grid-cols-2');
        for (const card of wrapper.findAll('button')) {
            expect(card.classes()).toContain('min-w-0');
            expect(card.classes()).toContain('[overflow-wrap:anywhere]');
            expect(card.classes()).toContain('min-h-11');
        }
    });
    it('keeps every dashboard button explicit, touch-sized and keyboard visible', () => {
        const { wrapper } = render(DashboardView);
        expect(wrapper.find('h1').classes()).toContain('[overflow-wrap:anywhere]');
        for (const button of wrapper.findAll('button')) {
            expect(button.attributes('type')).toBe('button');
            expect(button.classes()).toContain('min-h-11');
            expect(button.classes()).toContain('focus-visible:ring-2');
        }
    });
    it.each([DashboardView, StatCards])(
        'preserves DOM and CSS structure on language switch for %s',
        async (component) => {
            const { wrapper, i18n } = render(component);
            const before = structure(wrapper);
            i18n.setLocale('en-US');
            await nextTick();
            expect(structure(wrapper)).toEqual(before);
            expect(wrapper.text()).not.toContain('dashboard.');
        }
    );
    it('preserves stat-card navigation destinations and queries', async () => {
        const { wrapper } = render(StatCards);
        for (const button of wrapper.findAll('button')) await button.trigger('click');
        expect(wrapper.emitted('navigate')).toEqual(
            Array.from({ length: 4 }, () => ['/dashboard/subscriptions', {}])
        );
        await wrapper.setProps({
            subscriptionsCount: 0,
            activeSubscriptionsCount: 0,
            activeProfilesCount: 0,
        });
        await wrapper.get('[data-testid="stat-card-subscriptions"]').trigger('click');
        await wrapper.get('[data-testid="stat-card-profiles"]').trigger('click');
        expect(wrapper.emitted('navigate').slice(-2)).toEqual([
            ['/dashboard/subscriptions', { status: 'missing' }],
            ['/dashboard/subscriptions', { focus: 'profiles' }],
        ]);
    });
});
