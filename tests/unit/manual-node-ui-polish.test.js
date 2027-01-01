import { afterEach, describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { nextTick } from 'vue';
import ManualNodeCard from '../../src/components/nodes/ManualNodeCard.vue';
import ManualNodeList from '../../src/components/nodes/ManualNodeList.vue';
import ManualNodePanel from '../../src/components/nodes/ManualNodePanel.vue';
import NodeActions from '../../src/components/nodes/ManualNodePanel/NodeActions.vue';
import NodeTable from '../../src/components/nodes/ManualNodePanel/NodeTable.vue';
import BulkOperations from '../../src/components/nodes/ManualNodePanel/BulkOperations.vue';
import { createI18n } from '../../src/i18n/index.js';

const node = {
    id: 'node-a',
    name: 'long-node-name-'.repeat(30),
    group: 'group-a',
    url: 'trojan://test@example.com:443',
    enabled: true,
};
const wrappers = [];
function render(component, props = {}, stubs = {}) {
    const i18n = createI18n({ initialLocale: 'zh-CN' });
    const wrapper = mount(component, {
        props: { node, index: 1, ...props },
        global: { plugins: [i18n, createPinia()], stubs },
    });
    wrappers.push(wrapper);
    return { wrapper, i18n };
}
afterEach(() => wrappers.splice(0).forEach((wrapper) => wrapper.unmount()));

describe.each([ManualNodeCard, ManualNodeList])('manual node interaction', (component) => {
    it('supports keyboard selection with an accessible checked state', async () => {
        const { wrapper } = render(component, { isSelectionMode: true });
        const selection = wrapper.get('[role="checkbox"]');
        expect(selection.attributes('tabindex')).toBe('0');
        expect(selection.attributes('aria-label')).toBe(node.name);
        expect(selection.attributes('aria-checked')).toBe('false');
        await selection.trigger('keydown', { key: ' ' });
        await selection.trigger('keydown', { key: 'Enter' });
        expect(wrapper.emitted('toggle-select')).toHaveLength(2);
        await wrapper.setProps({ isSelected: true });
        expect(selection.attributes('aria-checked')).toBe('true');
        expect(selection.classes()).toContain('focus-visible:ring-2');
        if (component === ManualNodeList) {
            expect(selection.classes()).toContain('bg-indigo-500');
        }
    });

    it('makes group filtering keyboard reachable and keeps payloads stable across locales', async () => {
        const { wrapper, i18n } = render(component);
        const groups = wrapper.findAll('button').filter((button) => button.text() === node.group);
        expect(groups.length).toBeGreaterThan(0);
        for (const group of groups) {
            expect(group.attributes('type')).toBe('button');
            await group.trigger('click');
        }
        i18n.setLocale('en-US');
        await nextTick();
        await groups[0].trigger('click');
        expect(wrapper.emitted('filter-group')).toEqual(
            groups.map(() => [node.group]).concat([[node.group]])
        );
        expect(wrapper.emitted('toggle-select')).toBeUndefined();
        expect(wrapper.get('p[title]').attributes('title')).toBe(node.name);
    });

    it('does not submit enclosing forms or toggle selection from actions', async () => {
        const { wrapper, i18n } = render(component);
        for (const action of ['ping', 'edit', 'delete']) {
            const buttons = wrapper.findAll(`button[aria-label="${i18n.t(`actions.${action}`)}"]`);
            expect(buttons.length).toBeGreaterThan(0);
            for (const button of buttons) {
                expect(button.attributes('type')).toBe('button');
                await button.trigger('click');
            }
            expect(wrapper.emitted(action)).toHaveLength(buttons.length);
        }
        expect(wrapper.emitted('toggle-select')).toBeUndefined();
        await wrapper.setProps({ isPinging: true });
        wrapper.findAll(`button[aria-label="${i18n.t('actions.ping')}"]`).forEach((button) => {
            expect(button.element.disabled).toBe(true);
        });
    });
});

describe('manual node responsive layout', () => {
    it('gives card names a separate shrinkable row from actions on narrow cards', () => {
        const { wrapper } = render(ManualNodeCard);
        expect(wrapper.classes()).toContain('flex-wrap');
        const name = wrapper.get('p[title]');
        expect(name.classes()).toContain('basis-full');
        expect(name.classes()).toContain('min-w-0');
    });

    it('allows unbroken mobile names and hosts to wrap and desktop tracks to shrink', () => {
        const { wrapper } = render(ManualNodeList);
        expect(wrapper.get('p[title]').classes()).toContain('min-w-0');
        expect(wrapper.get('p[title]').classes()).toContain('[overflow-wrap:anywhere]');
        expect(
            wrapper
                .findAll('p')
                .some(
                    (p) =>
                        p.classes().includes('[overflow-wrap:anywhere]') &&
                        p.text().includes('example.com')
                )
        ).toBe(true);
        expect(wrapper.html()).toContain('minmax(0,1fr)');
    });

    it('keeps mobile selection and action controls at the touch-target size', () => {
        const { wrapper } = render(ManualNodeList, { isSelectionMode: true });
        expect(wrapper.get('[role="checkbox"]').classes()).toContain('h-11');
        expect(wrapper.get('[role="checkbox"]').classes()).toContain('w-11');

        const { wrapper: actionsWrapper } = render(ManualNodeList);
        actionsWrapper.findAll('button[aria-label]').forEach((button) => {
            expect(button.classes().some((name) => ['h-11', 'min-h-[44px]'].includes(name))).toBe(
                true
            );
            expect(button.classes().some((name) => ['w-11', 'min-w-[44px]'].includes(name))).toBe(
                true
            );
        });
    });
});

describe('manual node panel state', () => {
    const props = {
        manualNodes: [node],
        paginatedManualNodes: [node],
        currentPage: 1,
        totalPages: 1,
        searchTerm: '',
        viewMode: 'card',
        groups: [node.group],
    };
    it('keeps selection and emitted ids unchanged when only the locale changes', async () => {
        const { wrapper, i18n } = render(ManualNodePanel, props, { NodeActions: true });
        wrapper.getComponent(NodeActions).vm.$emit('toggle-selection-mode');
        await nextTick();
        await wrapper.getComponent(ManualNodeCard).trigger('click');
        expect(wrapper.getComponent(BulkOperations).props('selectedCount')).toBe(1);
        i18n.setLocale('en-US');
        await nextTick();
        expect(wrapper.getComponent(BulkOperations).props('selectedCount')).toBe(1);
        wrapper.getComponent(BulkOperations).vm.$emit('batch-group');
        expect(wrapper.emitted('open-batch-group-modal')).toEqual([[['node-a']]]);
        wrapper.getComponent(BulkOperations).vm.$emit('batch-delete');
        expect(wrapper.emitted('batch-delete-nodes')).toEqual([[['node-a']]]);
        await nextTick();
        expect(wrapper.getComponent(BulkOperations).props('selectedCount')).toBe(0);
    });
    it('does not attach forwarded group and batch-delete listeners to the root DOM', () => {
        expect(ManualNodePanel.emits).toContain('set-group-filter');
        expect(ManualNodePanel.emits).toContain('batch-delete-nodes');
    });
    it('renders translated empty and zero search result states', async () => {
        const { wrapper, i18n } = render(
            ManualNodePanel,
            { ...props, manualNodes: [], paginatedManualNodes: [] },
            { NodeActions: true }
        );
        expect(wrapper.text()).toContain(i18n.t('manualNodes.empty'));
        await wrapper.setProps({ manualNodes: [node], searchTerm: 'missing-query' });
        expect(wrapper.text()).toContain(
            i18n.t('manualNodes.noSearchResult', { keyword: 'missing-query' })
        );
        expect(wrapper.findComponent(ManualNodeCard).exists()).toBe(false);
        i18n.setLocale('en-US');
        await nextTick();
        expect(wrapper.text()).toContain(
            i18n.t('manualNodes.noSearchResult', { keyword: 'missing-query' })
        );
        expect(wrapper.getComponent(NodeTable).props('localSearchTerm')).toBe('missing-query');
    });
});

describe('manual node search feedback', () => {
    it('shows only the match count in the search badge and offers a clear-search control', () => {
        const { wrapper } = render(NodeActions, {
            manualNodesCount: 5,
            filteredNodesCount: 2,
            searchTerm: 'alpha',
        });

        const badge = wrapper.get('[data-testid="manual-node-search-result"]');
        expect(badge.text()).toContain('2');
        expect(badge.text()).not.toContain('alpha');
        expect(wrapper.get('[data-testid="manual-node-clear-search"]')).toBeTruthy();
    });

    it('clears the search term from the clear-search control', async () => {
        const { wrapper } = render(NodeActions, { searchTerm: 'alpha', filteredNodesCount: 1 });

        await wrapper.get('[data-testid="manual-node-clear-search"]').trigger('click');

        expect(wrapper.emitted('update:searchTerm')).toEqual([['']]);
    });

    it('offers returning to all nodes when search and group filters have no matches', async () => {
        const { wrapper } = render(NodeActions, {
            manualNodesCount: 5,
            filteredNodesCount: 0,
            searchTerm: 'missing',
            activeGroupFilter: 'group-a',
        });

        const recover = wrapper.get('[data-testid="manual-node-show-all"]');
        expect(recover.text()).toContain('全部');
        await recover.trigger('click');

        expect(wrapper.emitted('update:searchTerm')).toEqual([['']]);
        expect(wrapper.emitted('set-group-filter')).toEqual([[null]]);
    });
});
