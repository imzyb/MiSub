import { nextTick } from 'vue';
import { afterEach, describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import Modal from '../../src/components/forms/Modal.vue';

const mountModal = (props = {}, slots = {}) =>
    mount(Modal, {
        props: { show: true, ...props },
        attachTo: document.body,
        slots,
    });

const keydown = (key, options = {}) => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...options }));
};

afterEach(() => {
    document.body.innerHTML = '';
    document.body.style.overflow = '';
    document.body.style.paddingRight = '';
});

describe('forms Modal accessibility regressions', () => {
    it('locks body scrolling when initially shown and restores it after close', async () => {
        const trigger = document.createElement('button');
        document.body.append(trigger);
        trigger.focus();
        const wrapper = mountModal();
        await nextTick();

        expect(document.body.style.overflow).toBe('hidden');

        await wrapper.setProps({ show: false });
        expect(document.body.style.overflow).toBe('');
        expect(document.activeElement).toBe(trigger);
        wrapper.unmount();
    });

    it('only the top modal responds to Escape and Tab', async () => {
        const first = mountModal({}, { body: '<button data-testid="first">First</button>' });
        const second = mountModal({}, { body: '<button data-testid="second">Second</button>' });
        await nextTick();

        const firstButton = document.querySelector('[data-testid="first"]');
        const secondButton = document.querySelector('[data-testid="second"]');
        secondButton.focus();

        keydown('Escape');
        expect(second.emitted('update:show')).toEqual([[false]]);
        expect(first.emitted('update:show')).toBeUndefined();

        keydown('Tab');
        expect(document.activeElement).toBe(secondButton);
        expect(first.emitted('update:show')).toBeUndefined();

        first.unmount();
        second.unmount();
        expect(firstButton).toBeTruthy();
    });

    it('ignores hidden focus candidates when trapping Tab', async () => {
        const wrapper = mountModal(
            {},
            {
                body: `
                    <div style="display: none"><button data-testid="hidden-parent">Hidden parent</button></div>
                    <button data-testid="hidden" hidden>Hidden</button>
                    <button data-testid="aria-hidden" aria-hidden="true">Aria hidden</button>
                    <button data-testid="visible">Visible</button>
                `,
            }
        );
        await nextTick();

        const visible = document.querySelector('[data-testid="visible"]');
        expect(document.activeElement).toBe(visible);
        visible.focus();
        keydown('Tab');

        expect(document.activeElement).not.toBe(document.querySelector('[data-testid="hidden"]'));
        expect(document.activeElement).not.toBe(
            document.querySelector('[data-testid="aria-hidden"]')
        );
        expect(document.activeElement).toBe(visible);
        wrapper.unmount();
    });

    it('keeps the scroll lock until the last modal closes and cleans up on unmount', async () => {
        const first = mountModal();
        const second = mountModal();
        await nextTick();

        await first.setProps({ show: false });
        expect(document.body.style.overflow).toBe('hidden');

        second.unmount();
        expect(document.body.style.overflow).toBe('');
        first.unmount();
    });
});
