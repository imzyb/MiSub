import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import { createI18n } from '../../src/i18n/index.js';
import ProfileCard from '../../src/components/public/ProfileCard.vue';
import ProfileGrid from '../../src/components/public/ProfileGrid.vue';
import QRCodeOverlay from '../../src/components/public/QRCodeOverlay.vue';

const mountWithI18n = (component, options = {}) =>
    mount(component, {
        ...options,
        global: {
            plugins: [createI18n({ initialLocale: 'en-US' })],
            stubs: { BaseIcon: true, QRCodeOverlay: true, ...(options.global?.stubs || {}) },
            ...(options.global || {}),
        },
    });

describe('public profile UI regression contracts', () => {
    it('filters public profile cards by name and description', async () => {
        const wrapper = mountWithI18n(ProfileGrid, {
            props: {
                profiles: [
                    { id: 'one', name: 'Alpha', description: 'Tokyo nodes' },
                    { id: 'two', name: 'Beta', description: 'Berlin nodes' },
                ],
                isQrExpanded: () => false,
            },
            global: {
                stubs: {
                    ProfileCard: {
                        props: ['profile'],
                        template: '<article>{{ profile.name }}</article>',
                    },
                    HeroProfileCard: true,
                },
            },
        });

        const search = wrapper.find('input[type="search"]');
        expect(search.exists()).toBe(true);
        await search.setValue('berlin');
        expect(wrapper.text()).toContain('Beta');
        expect(wrapper.text()).not.toContain('Alpha');
    });

    it('renders QR dialog title association and mobile-safe panel sizing', () => {
        const wrapper = mountWithI18n(QRCodeOverlay, {
            props: { profile: { id: 'one', name: 'Alpha' }, isExpanded: true },
            attachTo: document.body,
        });

        const dialog = document.body.querySelector('[role="dialog"]');
        expect(dialog.getAttribute('aria-labelledby')).toBe('qr-dialog-title-one');
        expect(document.body.querySelector('#qr-dialog-title-one').textContent).toContain('Alpha');
        expect(document.body.querySelector('.qr-overlay-panel').className).toContain(
            'max-h-[calc(100dvh-2rem)]'
        );
        expect(document.body.querySelector('.qr-overlay-panel').className).toContain(
            'overflow-y-auto'
        );
        wrapper.unmount();
    });

    it('keeps every public profile card action out of form submission', () => {
        const wrapper = mountWithI18n(ProfileCard, {
            props: { profile: { id: 'one', name: 'Alpha', description: 'Description' } },
        });

        expect(
            wrapper.findAll('button').every((button) => button.attributes('type') === 'button')
        ).toBe(true);
    });

    it('keeps QR close action out of form submission', () => {
        const wrapper = mountWithI18n(QRCodeOverlay, {
            props: { profile: { id: 'one', name: 'Alpha' }, isExpanded: true },
            attachTo: document.body,
        });
        expect(document.body.querySelector('.qr-overlay-panel button').getAttribute('type')).toBe(
            'button'
        );
        wrapper.unmount();
    });
});
