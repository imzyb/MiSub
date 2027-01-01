import { afterEach, describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import SubscriptionPanel from '../../src/components/subscriptions/SubscriptionPanel.vue';
import BulkOperations from '../../src/components/nodes/ManualNodePanel/BulkOperations.vue';
import ManualNodePanel from '../../src/components/nodes/ManualNodePanel.vue';
import ManualNodeList from '../../src/components/nodes/ManualNodeList.vue';
import { createI18n } from '../../src/i18n/index.js';

const wrappers = [];
afterEach(() => wrappers.splice(0).forEach((wrapper) => wrapper.unmount()));
function render(component, props, locale) {
    const wrapper = mount(component, {
        props,
        global: {
            plugins: [createPinia(), createI18n({ initialLocale: locale })],
            stubs: { Card: true, PanelPagination: true },
        },
    });
    wrappers.push(wrapper);
    return wrapper;
}

for (const locale of ['zh-CN', 'en-US']) {
    describe(`subscription and node responsive controls (${locale})`, () => {
        it('separates the airport heading from wrapping actions and preserves collapse and split', async () => {
            const subscriptions = ['a', 'b'].map((id) => ({
                id,
                name: 'LongAirportName'.repeat(12),
                url: `https://example.com/${id}`,
                airportIdentity: { groupId: 'airport', name: 'LongAirportName'.repeat(12) },
            }));
            const wrapper = render(
                SubscriptionPanel,
                {
                    subscriptions,
                    paginatedSubscriptions: subscriptions,
                    currentPage: 1,
                    totalPages: 1,
                },
                locale
            );
            const header = wrapper.get('[data-testid="airport-group-header"]');
            expect(header.classes()).toEqual(expect.arrayContaining(['items-center', 'gap-3']));
            const toggle = header.get('button[aria-expanded]');
            expect(toggle.classes()).toContain('min-h-11');
            expect(toggle.get('span[title]').attributes('title')).toBe(
                subscriptions[0].airportIdentity.name
            );
            const actions = header.get('[data-testid="airport-group-actions"]');
            expect(actions.classes()).toEqual(expect.arrayContaining(['shrink-0']));
            expect(
                actions.findAll('button').every((button) => button.classes().includes('min-h-11'))
            ).toBe(true);
            await toggle.trigger('click');
            expect(toggle.attributes('aria-expanded')).toBe('true');
            expect(actions.find('[role="menu"]').exists()).toBe(false);
            await actions.get('button[aria-haspopup="menu"]').trigger('click');
            await actions.get('button[data-testid="split-airport-group"]').trigger('click');
            expect(wrapper.emitted('split-airport-group').map((event) => event[0])).toEqual([
                ['a'],
                ['b'],
            ]);
        });

        it('keeps bulk controls above mobile navigation with keyboard focus and usable touch targets', async () => {
            const wrapper = render(
                BulkOperations,
                { isSelectionMode: true, selectedCount: 2 },
                locale
            );
            const toolbar = wrapper.get('[role="group"]');
            expect(toolbar.classes()).toContain(
                'max-md:bottom-[calc(var(--mobile-nav-height)+1rem)]'
            );
            expect(toolbar.attributes('aria-label')).toBeTruthy();
            const buttons = toolbar.findAll('button');
            expect(buttons).toHaveLength(4);
            for (const button of buttons) {
                expect(button.attributes('type')).toBe('button');
                expect(button.classes()).toEqual(
                    expect.arrayContaining(['min-h-11', 'focus-visible:ring-2'])
                );
                await button.trigger('click');
            }
            for (const event of ['toggle-select-all', 'batch-group', 'batch-delete', 'exit']) {
                expect(wrapper.emitted(event)).toHaveLength(1);
            }
        });

        it('reserves scroll space only while the bulk bar is visible', async () => {
            const wrapper = render(
                ManualNodePanel,
                {
                    manualNodes: [],
                    paginatedManualNodes: [],
                    currentPage: 1,
                    totalPages: 1,
                    viewMode: 'list',
                    searchTerm: '',
                },
                locale
            );
            const actions = wrapper.findComponent({ name: 'NodeActions' });
            expect(wrapper.classes()).not.toContain('pb-80');
            actions.vm.$emit('toggle-selection-mode');
            await wrapper.vm.$nextTick();
            expect(wrapper.classes()).toEqual(
                expect.arrayContaining(['pb-80', 'md:pb-48', 'lg:pb-32'])
            );
            wrapper.findComponent(BulkOperations).vm.$emit('exit');
            await wrapper.vm.$nextTick();
            expect(wrapper.classes()).not.toContain('pb-80');
        });

        it('gives list-view group filtering a touch target without changing its event', async () => {
            const wrapper = render(
                ManualNodeList,
                {
                    node: {
                        name: 'LongNode'.repeat(20),
                        group: 'LongGroup'.repeat(20),
                        url: 'trojan://password@example.com:443',
                        enabled: true,
                    },
                    index: 1,
                },
                locale
            );
            const groupButton = wrapper
                .findAll('button')
                .find((button) => button.attributes('title') === 'LongGroup'.repeat(20));
            expect(groupButton.classes()).toContain('min-h-11');
            await groupButton.trigger('click');
            expect(wrapper.emitted('filter-group')).toEqual([['LongGroup'.repeat(20)]]);
        });
    });
}
