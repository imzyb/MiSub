import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import { reactive } from 'vue';
import AdvancedOptions from '../../src/components/modals/SubscriptionEditModal/AdvancedOptions.vue';
import { createI18n } from '../../src/i18n/index.js';

function mountAdvanced(customUserAgent = '') {
    const editingSubscription = reactive({
        customUserAgent,
        notes: '',
        enableNodeCache: false,
        plusAsSpace: false,
        excludeTraffic: false,
        autoUpdate: true,
    });
    const wrapper = mount(AdvancedOptions, {
        props: { editingSubscription },
        global: {
            plugins: [createI18n({ initialLocale: 'en-US' })],
        },
    });
    return { wrapper, editingSubscription };
}

describe('AdvancedOptions User-Agent selection', () => {
    it('includes Happ, INCY, and custom User-Agent options', () => {
        const { wrapper } = mountAdvanced();
        const values = wrapper.findAll('#sub-edit-ua option').map((o) => o.element.value);
        expect(values).toContain('Happ/2.0.0');
        expect(values).toContain('INCY/1.0.0');
        expect(values).toContain('__custom__');
        expect(wrapper.find('#sub-edit-ua-custom').exists()).toBe(false);
    });

    it('lets users select Happ or INCY and customize version/HWID/device fields', async () => {
        const { wrapper, editingSubscription } = mountAdvanced();
        await wrapper.find('#sub-edit-ua').setValue('Happ/2.0.0');
        expect(editingSubscription.customUserAgent).toBe('Happ/2.0.0');

        const input = wrapper.find('#sub-edit-ua-custom');
        expect(input.exists()).toBe(true);
        await input.setValue('Happ/2.5.1 (iOS 18.2; iPhone16,2; HWID=abc123)');
        expect(editingSubscription.customUserAgent).toBe(
            'Happ/2.5.1 (iOS 18.2; iPhone16,2; HWID=abc123)'
        );
        expect(wrapper.find('#sub-edit-ua').element.value).toBe('__custom__');
    });

    it('opens the custom input when Custom User-Agent is chosen', async () => {
        const { wrapper, editingSubscription } = mountAdvanced();
        await wrapper.find('#sub-edit-ua').setValue('__custom__');
        const input = wrapper.find('#sub-edit-ua-custom');
        expect(input.exists()).toBe(true);
        await input.setValue('INCY/1.2.0 Android/15');
        expect(editingSubscription.customUserAgent).toBe('INCY/1.2.0 Android/15');
    });
});
