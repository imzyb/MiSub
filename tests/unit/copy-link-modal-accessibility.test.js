import { flushPromises, mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { afterEach, describe, expect, it, vi } from 'vitest';
import CopyLinkModal from '../../src/components/modals/CopyLinkModal.vue';
import { createI18n } from '../../src/i18n/index.js';

const mounts = [];

const mountModal = (props = {}) => {
    const wrapper = mount(CopyLinkModal, {
        attachTo: document.body,
        props: {
            show: true,
            token: 'share-token',
            profile: { id: 'p1', customId: 'daily', name: '日常使用' },
            ...props,
        },
        global: {
            plugins: [createPinia(), createI18n({ initialLocale: 'zh-CN' })],
        },
    });
    mounts.push(wrapper);
    return wrapper;
};

describe('CopyLinkModal accessibility and copy contract', () => {
    afterEach(() => {
        mounts.splice(0).forEach((wrapper) => wrapper.unmount());
        vi.restoreAllMocks();
    });

    it('renders each client as a native full-row button with always-visible copy text', () => {
        const wrapper = mountModal();
        const rows = Array.from(document.querySelectorAll('button.client-copy-row'));

        expect(rows).toHaveLength(8);
        expect(rows.every((row) => row.getAttribute('type') === 'button')).toBe(true);
        expect(document.querySelectorAll('button button')).toHaveLength(0);
        expect(wrapper.findAll('.hover-reveal')).toHaveLength(0);
        rows.forEach((row) => expect(row.textContent).toContain('复制'));
    });

    it('copies from keyboard activation and closes only after successful clipboard write', async () => {
        const writeText = vi.fn().mockResolvedValue(undefined);
        Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: { writeText },
        });
        const wrapper = mountModal();

        await wrapper.findComponent(CopyLinkModal).vm.$nextTick();
        document
            .querySelector('button.client-copy-row')
            .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
        await vi.waitFor(() =>
            expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/share-token/daily`)
        );
        await vi.waitFor(() => expect(wrapper.emitted('update:show')).toContainEqual([false]));
    });

    it('keeps the modal open when clipboard writing fails', async () => {
        Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
        });
        Object.defineProperty(document, 'execCommand', {
            configurable: true,
            value: vi.fn().mockReturnValue(false),
        });
        const wrapper = mountModal();

        document.querySelectorAll('button.client-copy-row')[1].click();
        await flushPromises();
        expect(document.execCommand).toHaveBeenCalledWith('copy');
        expect(wrapper.emitted('update:show')).toBeUndefined();
    });

    it('shows an alert and no copy rows when the token is unavailable', () => {
        const wrapper = mountModal({ token: '' });

        expect(document.querySelector('[role="alert"]')).toBeTruthy();
        expect(document.querySelectorAll('button.client-copy-row')).toHaveLength(0);
    });

    it('uses the shared modal footer with an explicit cancel button', () => {
        const wrapper = mountModal();
        const footer = document.querySelector('[data-copy-link-footer]');

        expect(footer).toBeTruthy();
        expect(footer.querySelector('button').textContent).toBe('取消');
        expect(wrapper.findComponent({ name: 'Modal' }).props()).not.toHaveProperty('showCancel');
        expect(wrapper.findComponent({ name: 'Modal' }).props()).not.toHaveProperty('showConfirm');
    });
});
