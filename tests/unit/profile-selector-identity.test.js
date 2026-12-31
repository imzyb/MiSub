import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import draggable from 'vuedraggable';
import SubProfileSelector from '../../src/components/modals/ProfileModal/SubProfileSelector.vue';
import NodeSelector from '../../src/components/modals/ProfileModal/NodeSelector.vue';
import { createI18n } from '../../src/i18n/index.js';

const wrappers = [];
afterEach(() => wrappers.splice(0).forEach((wrapper) => wrapper.unmount()));

const first = { id: 'p1', customId: 'daily', name: 'Daily' };
const second = { customId: 'legacy', name: 'Legacy' };
const third = { id: 'p3', name: 'Third' };

function mountProfiles(overrides = {}) {
    const profiles = [first, second, third];
    const wrapper = mount(SubProfileSelector, {
        props: { profiles, filteredProfiles: profiles, allProfiles: profiles, ...overrides },
        global: { plugins: [createI18n({ initialLocale: 'en-US' })] },
    });
    wrappers.push(wrapper);
    return wrapper;
}

function updates(wrapper) {
    return wrapper.emitted('update:selectedIds')?.at(-1)?.[0];
}

async function reorder(wrapper) {
    const sortable = wrapper.findComponent(draggable);
    sortable.vm.$emit('update:modelValue', [...sortable.props('modelValue')].reverse());
    await wrapper.vm.$nextTick();
}

describe('sub-profile selector identity', () => {
    it('checks an existing customId association and toggles that same association', async () => {
        const wrapper = mountProfiles({ selectedIds: ['daily'] });
        const checkbox = wrapper.findAll('input[type="checkbox"]')[0];
        expect(checkbox.element.checked).toBe(true);
        await checkbox.setValue(false);
        expect(wrapper.emitted('toggle-selection')?.at(-1)).toEqual(['daily']);
    });

    it('selects a customId-only profile using its available identifier', async () => {
        const wrapper = mountProfiles();
        await wrapper.findAll('input[type="checkbox"]')[1].setValue(true);
        expect(wrapper.emitted('toggle-selection')?.at(-1)).toEqual(['legacy']);
    });

    it.each(['daily', 'legacy'])(
        'removes the selected %s association with its stored identifier',
        async (id) => {
            const wrapper = mountProfiles({ selectedIds: [id] });
            await wrapper.find('button[aria-label="Remove"]').trigger('click');
            expect(wrapper.emitted('toggle-selection')?.at(-1)).toEqual([id]);
        }
    );

    it('uses distinct draggable keys for customId-only profiles', () => {
        const wrapper = mountProfiles({ selectedIds: ['daily', 'legacy'] });
        const sortable = wrapper.findComponent(draggable);
        const itemKey = sortable.props('itemKey');
        const keys = sortable
            .props('modelValue')
            .map((item) => (typeof itemKey === 'function' ? itemKey(item) : item[itemKey]));
        expect(keys.every(Boolean)).toBe(true);
        expect(new Set(keys).size).toBe(keys.length);
    });

    it('preserves stored aliases and unresolved association positions during sorting', async () => {
        const wrapper = mountProfiles({
            selectedIds: [
                'missing-before',
                'daily',
                'missing-middle',
                'legacy',
                'p3',
                'missing-after',
            ],
        });
        await reorder(wrapper);
        expect(updates(wrapper)).toEqual([
            'missing-before',
            'p3',
            'missing-middle',
            'legacy',
            'daily',
            'missing-after',
        ]);
    });

    it('selects all valid profiles without adding a duplicate alias or undefined ID', async () => {
        const blocked = { customId: 'blocked', name: 'Blocked', subProfiles: ['target'] };
        const profiles = [first, second, third, blocked];
        const wrapper = mountProfiles({
            profiles,
            filteredProfiles: profiles,
            allProfiles: profiles,
            targetProfileId: 'target',
            selectedIds: ['missing', 'daily'],
        });
        await wrapper.findAll('button')[0].trigger('click');
        expect(updates(wrapper)).toEqual(['missing', 'daily', 'legacy', 'p3']);
    });

    it('deselects the filtered profiles by either identifier while retaining other associations', async () => {
        const wrapper = mountProfiles({
            filteredProfiles: [first, second],
            selectedIds: ['daily', 'legacy', 'p3', 'missing'],
        });
        await wrapper.findAll('button')[1].trigger('click');
        expect(updates(wrapper)).toEqual(['p3', 'missing']);
    });

    it('disables a customId-only candidate that would create a cycle', () => {
        const blocked = { customId: 'blocked', name: 'Blocked', subProfiles: ['target'] };
        const wrapper = mountProfiles({
            profiles: [blocked],
            filteredProfiles: [blocked],
            allProfiles: [blocked],
            targetProfileId: 'target',
        });
        expect(wrapper.find('input[type="checkbox"]').element.disabled).toBe(true);
    });
});

describe('node selector sorting', () => {
    it('retains associations absent from nodes in their original positions', async () => {
        const nodes = [
            { id: 'n1', name: 'First' },
            { id: 'n2', name: 'Second' },
        ];
        const selectedIds = ['missing-before', 'n1', 'missing-middle', 'n2', 'missing-after'];
        const wrapper = mount(NodeSelector, {
            props: { nodes, filteredNodes: [nodes[0]], selectedIds },
            global: { plugins: [createI18n({ initialLocale: 'en-US' })] },
        });
        wrappers.push(wrapper);
        await reorder(wrapper);
        expect(updates(wrapper)).toEqual([
            'missing-before',
            'n2',
            'missing-middle',
            'n1',
            'missing-after',
        ]);
        expect(selectedIds).toEqual([
            'missing-before',
            'n1',
            'missing-middle',
            'n2',
            'missing-after',
        ]);
    });
});
