import { afterEach, describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import ProfileCard from '../../src/components/profiles/ProfileCard.vue';
import ProfilePanel from '../../src/components/profiles/ProfilePanel.vue';
import { createI18n } from '../../src/i18n/index.js';

const wrappers = [];
const profile = {
    id: 'group-a',
    name: 'Long subscription group 订阅组 '.repeat(8),
    subscriptions: ['s1', 's2'],
    manualNodes: ['n1'],
    subProfiles: ['p1'],
    enabled: true,
    isPublic: true,
    downloadCount: 17,
};

function render(component = ProfileCard, props = {}) {
    const i18n = createI18n({ initialLocale: 'zh-CN' });
    const wrapper = mount(component, {
        props: component === ProfileCard ? { profile: { ...profile }, ...props } : props,
        global: { plugins: [i18n] },
    });
    wrappers.push(wrapper);
    return { wrapper, i18n };
}

function action(wrapper, i18n, key) {
    return wrapper.get(`button[title="${i18n.t(key)}"]`);
}

afterEach(() => {
    wrappers.splice(0).forEach((wrapper) => wrapper.unmount());
});

describe('ProfileCard polish interaction contracts', () => {
    it('keeps every card action from implicitly submitting a surrounding form', () => {
        const { wrapper } = render(ProfileCard, { isSorting: true });
        for (const button of wrapper.findAll('button')) {
            expect(button.attributes('type')).toBe('button');
        }
    });

    it('preserves all named action events and sorting controls', async () => {
        const { wrapper, i18n } = render(ProfileCard, { isSorting: true });
        for (const [key, event] of [
            ['actions.previewNodes', 'preview'],
            ['actions.showQrCode', 'qrcode'],
            ['actions.edit', 'edit'],
            ['actions.delete', 'delete'],
            ['actions.viewLogs', 'view-logs'],
            ['actions.moveUp', 'move-up'],
            ['actions.moveDown', 'move-down'],
        ]) {
            await action(wrapper, i18n, key).trigger('click');
            expect(wrapper.emitted(event)).toEqual([[]]);
        }
        const copy = wrapper
            .findAll('button')
            .find((button) => button.text().includes(i18n.t('profiles.copySubscription')));
        await copy.trigger('click');
        expect(wrapper.emitted('open-copy')).toEqual([[]]);
        await wrapper.setProps({ isSorting: false });
        expect(wrapper.find(`button[title="${i18n.t('actions.moveUp')}"]`).exists()).toBe(false);
        expect(wrapper.find(`button[title="${i18n.t('actions.moveDown')}"]`).exists()).toBe(false);
    });

    it('emits complete immutable profile updates from both real switches', async () => {
        const { wrapper } = render();
        const switches = wrapper.findAll('input[type="checkbox"]');
        await switches[0].setValue(false);
        await switches[1].setValue(false);
        expect(wrapper.emitted('change')).toEqual([
            [{ ...profile, enabled: false }],
            [{ ...profile, isPublic: false }],
        ]);
        expect(wrapper.props('profile')).toEqual(profile);
    });

    it.each([false, true])(
        'keeps translated structure and long names stable in compact=%s',
        async (compact) => {
            const { wrapper, i18n } = render(ProfileCard, { compact, isSorting: true });
            const structure = () =>
                wrapper
                    .findAll('*')
                    .map((node) => [node.element.tagName, node.attributes('class')]);
            const before = structure();
            const chineseCopy = i18n.t('profiles.copySubscription');
            expect(wrapper.text()).toContain(chineseCopy);
            expect(wrapper.get('[title="' + profile.name + '"]').text()).toBe(profile.name.trim());
            expect(wrapper.text()).toContain(
                i18n.t('profiles.counts', { subscriptions: 2, nodes: 1 })
            );
            expect(wrapper.text()).toContain(
                i18n.t('profileModal.subProfilesCountBadge', { count: 1 })
            );
            i18n.setLocale('en-US');
            await nextTick();
            expect(wrapper.text()).toContain(i18n.t('profiles.copySubscription'));
            expect(wrapper.text()).not.toContain(chineseCopy);
            expect(structure()).toEqual(before);
        }
    );

    it('keeps disabled groups editable and supports missing count arrays', async () => {
        const { wrapper, i18n } = render(ProfileCard, {
            profile: { id: 'empty', name: 'Empty', enabled: false },
        });
        expect(wrapper.text()).toContain(i18n.t('profiles.disabled'));
        expect(wrapper.text()).toContain(i18n.t('profiles.counts', { subscriptions: 0, nodes: 0 }));
        expect(
            wrapper.findAll('input[type="checkbox"]').map((input) => input.element.checked)
        ).toEqual([false, false]);
        await action(wrapper, i18n, 'actions.edit').trigger('click');
        expect(wrapper.emitted('edit')).toEqual([[]]);
    });
});

describe('ProfilePanel card integration', () => {
    it('forwards card actions and full toggle payloads with the original profile id', async () => {
        const { wrapper } = render(ProfilePanel, { profiles: [profile], compact: true });
        const card = wrapper.getComponent(ProfileCard);
        expect(card.props('compact')).toBe(true);
        for (const [child, parent] of [
            ['edit', 'edit'],
            ['delete', 'delete'],
            ['preview', 'preview'],
            ['qrcode', 'qrcode'],
            ['view-logs', 'viewLogs'],
            ['open-copy', 'openCopy'],
        ]) {
            card.vm.$emit(child);
            expect(wrapper.emitted(parent)).toEqual([[profile.id]]);
        }
        const updated = { ...profile, enabled: false };
        card.vm.$emit('change', updated);
        expect(wrapper.emitted('toggle')).toEqual([[updated]]);
    });

    it('shows the full list while sorting and protects reorder boundaries', () => {
        const second = { ...profile, id: 'group-b', name: 'Second' };
        const { wrapper } = render(ProfilePanel, {
            profiles: [profile, second],
            paginatedProfiles: [second],
            isSorting: true,
            totalPages: 2,
        });
        const cards = wrapper.findAllComponents(ProfileCard);
        expect(cards).toHaveLength(2);
        cards[0].vm.$emit('move-up');
        cards[1].vm.$emit('move-down');
        expect(wrapper.emitted('reorder')).toBeUndefined();
        cards[0].vm.$emit('move-down');
        cards[1].vm.$emit('move-up');
        expect(wrapper.emitted('reorder')).toEqual([
            [profile.id, 'down'],
            [second.id, 'up'],
        ]);
    });
});
