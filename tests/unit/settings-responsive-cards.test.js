import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, shallowMount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import SettingsContent from '../../src/components/settings/SettingsContent.vue';
import GuestbookManagement from '../../src/components/settings/sections/GuestbookManagement.vue';
import DnsOverrideCard from '../../src/components/settings/sections/ServiceSettings/DnsOverrideCard.vue';
import { setLocale, t } from '../../src/i18n/index.js';
import { api } from '../../src/lib/http.js';

vi.mock('../../src/lib/http.js', () => ({ api: { get: vi.fn(), post: vi.fn() } }));

const wrappers = [];
const track = (wrapper) => {
    wrappers.push(wrapper);
    return wrapper;
};
afterEach(() => {
    wrappers.splice(0).forEach((wrapper) => wrapper.unmount());
    vi.clearAllMocks();
    setLocale('zh-CN');
});

const message = {
    id: 'message-1',
    nickname: 'LongNickname'.repeat(20),
    content: 'LongContent'.repeat(30),
    reply: 'LongReply'.repeat(30),
    type: 'bug',
    status: 'pending',
    isVisible: false,
    createdAt: '2026-01-01T10:00:00Z',
    replyAt: '2026-01-01T11:00:00Z',
};

async function mountGuestbook() {
    api.get.mockResolvedValue({ success: true, data: [{ ...message }] });
    return track(
        mount(GuestbookManagement, {
            props: { settings: { guestbook: { enabled: true } } },
            global: { plugins: [createPinia()] },
        })
    );
}

const buttonWithText = (wrapper, text) =>
    wrapper.findAll('button').find((button) => button.text() === text);

describe.each(['zh-CN', 'en-US'])('responsive settings cards (%s)', (locale) => {
    it('stacks reload status and keeps reload event and countdown visibility', async () => {
        setLocale(locale);
        const wrapper = track(
            shallowMount(SettingsContent, {
                props: { activeTab: 'basic', settings: {}, restartCountdown: 5 },
                global: { stubs: { SettingsLayout: { template: '<div><slot /></div>' } } },
            })
        );
        const status = wrapper.get('[role="status"]');
        expect(status.classes()).toEqual(expect.arrayContaining(['flex-col', 'sm:flex-row']));
        expect(status.get('button').classes()).toEqual(
            expect.arrayContaining(['w-full', 'sm:w-auto'])
        );
        expect(status.attributes('aria-live')).toBe('polite');
        await status.get('button').trigger('click');
        expect(wrapper.emitted('reload-now')).toHaveLength(1);
        await wrapper.setProps({ restartCountdown: null });
        expect(wrapper.find('[role="status"]').exists()).toBe(false);
    });

    it('stacks DNS status without changing input validation or active visibility', async () => {
        setLocale(locale);
        const settings = { customDnsOverride: '{"enabled":true}' };
        const wrapper = track(mount(DnsOverrideCard, { props: { settings } }));
        const header = wrapper.get('h3').element.parentElement.parentElement.parentElement;
        expect([...header.classList]).toEqual(expect.arrayContaining(['flex-col', 'sm:flex-row']));
        expect(wrapper.get('span').classes()).toContain('self-start');
        await wrapper.get('textarea').setValue('{invalid');
        await wrapper.get('textarea').trigger('blur');
        expect(wrapper.text()).toContain(t('settings.dnsOverrideInvalidJson'));
        await wrapper.get('textarea').setValue('');
        await wrapper.get('textarea').trigger('blur');
        expect(settings.customDnsOverride).toBe('');
        expect(wrapper.find('span').exists()).toBe(false);
        expect(wrapper.text()).not.toContain(t('settings.dnsOverrideInvalidJson'));
    });

    it('wraps long guestbook metadata and preserves filter, moderation and reply requests', async () => {
        setLocale(locale);
        const wrapper = await mountGuestbook();
        await flushPromises();
        const nickname = wrapper.findAll('span').find((item) => item.text() === message.nickname);
        expect(nickname.classes()).toContain('[overflow-wrap:anywhere]');
        expect(nickname.element.parentElement.classList.contains('flex-wrap')).toBe(true);
        const approve = buttonWithText(wrapper, t('settings.guestbookApproveShow'));
        expect([...approve.element.parentElement.classList]).toEqual(
            expect.arrayContaining(['flex-col', 'sm:flex-row'])
        );
        expect(approve.classes()).toEqual(expect.arrayContaining(['w-full', 'sm:w-auto']));
        api.post.mockResolvedValue({ success: true, data: { ...message, isVisible: true } });
        await approve.trigger('click');
        await flushPromises();
        expect(api.post).toHaveBeenCalledWith('/api/guestbook/manage', {
            action: 'toggle',
            id: message.id,
        });
        await buttonWithText(wrapper, t('settings.guestbookReply')).trigger('click');
        expect(wrapper.get('textarea').element.value).toBe(message.reply);
        const send = buttonWithText(wrapper, t('settings.guestbookSendReply'));
        expect(send.classes()).toEqual(expect.arrayContaining(['w-full', 'sm:w-auto']));
        await wrapper.get('textarea').setValue('Updated reply');
        await send.trigger('click');
        await flushPromises();
        expect(api.post).toHaveBeenLastCalledWith('/api/guestbook/manage', {
            action: 'reply',
            id: message.id,
            replyContent: 'Updated reply',
        });
        expect(wrapper.find('textarea').exists()).toBe(false);
        await wrapper.get('select').setValue('approved');
        expect(wrapper.text()).not.toContain(message.nickname);
        await wrapper.get('select').setValue('all');
        expect(wrapper.text()).toContain(message.nickname);
        api.post.mockResolvedValue({ success: true });
        await buttonWithText(wrapper, t('actions.delete')).trigger('click');
        await flushPromises();
        expect(api.post).toHaveBeenLastCalledWith('/api/guestbook/manage', {
            action: 'delete',
            id: message.id,
        });
        expect(wrapper.text()).not.toContain(message.nickname);
    });
});
