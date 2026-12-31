import { computed, defineComponent, nextTick } from 'vue';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import ProfileModal from '../../src/components/modals/ProfileModal.vue';
import { createI18n } from '../../src/i18n/index.js';

const ModalStub = defineComponent({
    emits: ['confirm', 'update:show'],
    template: `
        <div role="dialog">
            <slot name="title" />
            <slot name="body" />
            <button data-test="confirm" type="button" @click="$emit('confirm')">Confirm</button>
        </div>
    `,
});

function mountProfile(profile = {}) {
    return mount(ProfileModal, {
        props: {
            show: true,
            isNew: false,
            profile: {
                id: 'profile-1',
                name: 'Profile',
                subscriptions: [],
                subProfiles: [],
                manualNodes: [],
                ...profile,
            },
            allSubscriptions: [],
            allManualNodes: [],
        },
        global: {
            plugins: [createI18n({ initialLocale: 'zh-CN' }), createPinia()],
            stubs: {
                Modal: ModalStub,
                SubscriptionSelector: true,
                SubProfileSelector: true,
                NodeSelector: true,
            },
        },
        attachTo: document.body,
    });
}

describe('ProfileModal product UI behavior', () => {
    beforeEach(() => setActivePinia(createPinia()));
    afterEach(() => document.body.replaceChildren());

    it('exposes resource controls as an accessible tablist with one selected tab and panel', async () => {
        const wrapper = mountProfile();

        const tabs = wrapper.findAll('[role="tab"]');
        expect(tabs).toHaveLength(4);
        expect(wrapper.find('[role="tablist"]').attributes('aria-label')).toBeTruthy();
        expect(tabs[0].attributes('aria-selected')).toBe('true');
        expect(tabs[0].attributes('aria-controls')).toBe('profile-resource-panel-subscriptions');
        expect(wrapper.find('#profile-resource-panel-subscriptions').attributes('role')).toBe(
            'tabpanel'
        );
        expect(tabs.every((tab) => document.getElementById(tab.attributes('aria-controls')))).toBe(
            true
        );
        expect(tabs.map((tab) => tab.attributes('tabindex'))).toEqual(['0', '-1', '-1', '-1']);

        await tabs[1].trigger('click');

        expect(tabs[0].attributes('aria-selected')).toBe('false');
        expect(tabs[1].attributes('aria-selected')).toBe('true');
        expect(
            wrapper.find('#profile-resource-panel-subProfiles').attributes('aria-labelledby')
        ).toBe(tabs[1].attributes('id'));
    });

    it('keeps the save event blocked, announces the field error, and focuses the invalid name field', async () => {
        const wrapper = mountProfile({ name: '   ' });

        await wrapper.get('[data-test="confirm"]').trigger('click');
        await nextTick();

        expect(wrapper.emitted('save')).toBeUndefined();
        expect(wrapper.get('[role="alert"]').text()).toContain('名称不能为空');
        expect(wrapper.get('#profile-name').attributes('aria-invalid')).toBe('true');
        expect(wrapper.get('#profile-name').attributes('aria-describedby')).toBe(
            'profile-name-error'
        );
        expect(document.activeElement).toBe(wrapper.get('#profile-name').element);

        await wrapper.get('#profile-name').setValue('Fixed name');
        expect(wrapper.find('[role="alert"]').exists()).toBe(false);
        expect(wrapper.get('#profile-name').attributes('aria-invalid')).toBe('false');
        expect(wrapper.get('#profile-name').attributes('aria-describedby')).toBeUndefined();
    });

    it('moves the roving tab stop with arrow, Home, and End keys', async () => {
        const wrapper = mountProfile();
        const tabs = wrapper.findAll('[role="tab"]');

        await tabs[0].trigger('keydown', { key: 'ArrowRight' });
        expect(tabs[1].attributes('aria-selected')).toBe('true');
        expect(tabs[1].attributes('tabindex')).toBe('0');
        expect(document.activeElement).toBe(tabs[1].element);

        await tabs[1].trigger('keydown', { key: 'End' });
        expect(tabs[3].attributes('aria-selected')).toBe('true');
        expect(document.activeElement).toBe(tabs[3].element);

        await tabs[3].trigger('keydown', { key: 'ArrowLeft' });
        expect(tabs[2].attributes('aria-selected')).toBe('true');
        await tabs[2].trigger('keydown', { key: 'Home' });
        expect(tabs[0].attributes('aria-selected')).toBe('true');
    });
});
