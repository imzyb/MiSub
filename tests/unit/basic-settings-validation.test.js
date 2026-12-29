import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount } from '@vue/test-utils';
import BasicSettings from '../../src/components/settings/sections/BasicSettings.vue';
import { createI18n } from '../../src/i18n/index.js';

const showToast = vi.fn();

vi.mock('../../src/stores/toast', () => ({
    useToastStore: () => ({ showToast }),
}));

const mountBasicSettings = (settings) =>
    mount(BasicSettings, {
        props: {
            settings,
            disguiseConfig: {
                enabled: false,
                pageType: 'default',
                redirectUrl: '',
            },
        },
        global: {
            plugins: [createI18n({ initialLocale: 'zh-CN' })],
            stubs: {
                Switch: {
                    template: '<div />',
                },
            },
        },
    });

describe('BasicSettings validation feedback', () => {
    beforeEach(() => {
        showToast.mockReset();
    });

    it('keeps reserved tokens in the field and shows inline error state', async () => {
        const wrapper = mountBasicSettings({
            FileName: '',
            mytoken: 'settings',
            profileToken: 'profile-token',
            customLoginPath: 'login',
            enablePublicPage: true,
        });

        await wrapper.vm.$nextTick();

        expect(wrapper.props().settings.mytoken).toBe('settings');
        expect(wrapper.text()).toContain('系统保留路径不可用作自定义订阅 Token');
        expect(wrapper.text()).toContain('"/login" 是系统保留路径，不可用作自定义管理后台路径');
        expect(wrapper.text()).toContain('订阅 Token 与管理密码相互独立');
        expect(wrapper.text()).toContain('旧链接将立即失效');
        expect(wrapper.props().settings.customLoginPath).toBe('login');
    });

    it('allows URL path-safe symbol characters in subscription tokens for stronger secrets', async () => {
        const wrapper = mountBasicSettings({
            FileName: '',
            mytoken: '!luckyss',
            profileToken: 'profile:token!$&()*+,;=@',
            customLoginPath: 'login',
            enablePublicPage: true,
        });

        await wrapper.vm.$nextTick();

        expect(wrapper.props().settings.mytoken).toBe('!luckyss');
        expect(wrapper.props().settings.profileToken).toBe('profile:token!$&()*+,;=@');
        expect(wrapper.text()).not.toContain('Token 仅允许');
    });

    it('still rejects token characters that break a single URL path segment', async () => {
        const wrapper = mountBasicSettings({
            FileName: '',
            mytoken: 'bad/token',
            profileToken: 'bad?token',
            customLoginPath: 'login',
            enablePublicPage: true,
        });

        await wrapper.vm.$nextTick();

        expect(wrapper.text()).toContain('Token 不能包含斜杠、问号、井号或空白字符');
    });

    it('validates the custom public subscription domain', async () => {
        const settings = {
            FileName: '',
            mytoken: 'main-token',
            profileToken: 'profiles',
            publicDomain: 'not a domain',
            customLoginPath: '',
            enablePublicPage: true,
        };
        const wrapper = mountBasicSettings(settings);

        await wrapper.vm.$nextTick();
        expect(wrapper.text()).toContain('请填写有效的 HTTPS 域名');

        settings.publicDomain = 'rule.x-xj.eu.cc';
        await wrapper.vm.$nextTick();
        expect(wrapper.text()).not.toContain('请填写有效的 HTTPS 域名');
    });
});
