import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import { MAIN_NAV_ITEMS } from '../../src/constants/navigation.js';
import NodeActions from '../../src/components/nodes/ManualNodePanel/NodeActions.vue';
import { createI18n } from '../../src/i18n/index.js';

describe('manual nodes labels', () => {
    const mountNodeActions = () =>
        mount(NodeActions, {
            props: {
                manualNodesCount: 89,
                filteredNodesCount: 89,
                searchTerm: '',
                activeGroupFilter: null,
                manualNodeGroups: [],
                viewMode: 'card',
                isSorting: false,
                isSelectionMode: false,
            },
            global: {
                plugins: [createI18n({ initialLocale: 'zh-CN' })],
                stubs: {
                    MoreActionsMenu: {
                        template: '<div><slot name="menu" :close="() => {}" /></div>',
                    },
                },
            },
        });

    it('keeps the top navigation label in sync with the panel title', () => {
        const navItem = MAIN_NAV_ITEMS.find((item) => item.path === '/dashboard/nodes');
        const wrapper = mountNodeActions();

        const panelTitle = wrapper.find('h2').text();
        expect(navItem?.name).toBe(panelTitle);
    });

    it('keeps the mobile toolbar inside the viewport instead of widening the navigation layout', () => {
        const wrapper = mountNodeActions();
        const groupScroller = wrapper.get('[data-testid="manual-node-groups"]');
        const toolbarActions = wrapper.get('[data-testid="manual-node-toolbar-actions"]');
        const search = wrapper.get('[data-testid="manual-node-search"]');

        expect(groupScroller.classes()).toEqual(
            expect.arrayContaining(['w-full', 'min-w-0', 'overflow-x-auto'])
        );
        expect(toolbarActions.classes()).toEqual(
            expect.arrayContaining(['w-full', 'min-w-0', 'flex-wrap'])
        );
        expect(search.classes()).toEqual(
            expect.arrayContaining(['min-w-0', 'basis-full', 'sm:basis-auto'])
        );
    });

    it('uses two toolbar layers and exposes active view state and mode exits', async () => {
        const wrapper = mountNodeActions();
        const primary = wrapper.get('[data-testid="manual-node-toolbar-primary"]');
        const controls = wrapper.get('[data-testid="manual-node-toolbar-controls"]');

        expect(
            primary.element.compareDocumentPosition(controls.element) &
                Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy();
        expect(wrapper.findAll('[data-testid="manual-node-groups"]').length).toBe(1);
        expect(wrapper.get('[aria-label="卡片视图"]').attributes('aria-pressed')).toBe('true');
        expect(wrapper.get('[aria-label="列表视图"]').attributes('aria-pressed')).toBe('false');
        expect(wrapper.get('input').classes()).toEqual(
            expect.arrayContaining(['min-w-0', 'max-w-full'])
        );
        expect(wrapper.get('input').classes()).toEqual(expect.arrayContaining(['min-h-11']));
    });

    it('shows direct completion and exit actions for active modes', () => {
        const wrapper = mount(NodeActions, {
            props: {
                manualNodesCount: 2,
                filteredNodesCount: 2,
                viewMode: 'list',
                isSorting: true,
                isSelectionMode: true,
            },
            global: {
                plugins: [createI18n({ initialLocale: 'zh-CN' })],
                stubs: {
                    MoreActionsMenu: {
                        template: '<div><slot name="menu" :close="() => {}" /></div>',
                    },
                },
            },
        });

        expect(wrapper.text()).toContain('完成排序');
        expect(wrapper.text()).toContain('退出批量');
    });
});
