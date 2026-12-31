import { mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { createI18n } from '../../src/i18n/index.js';
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import Footer from '../../src/components/layout/Footer.vue';
import Login from '../../src/components/modals/Login.vue';

function mountWithPlugins(component, options = {}) {
    return mount(component, {
        global: {
            plugins: [createPinia(), createI18n({ initialLocale: 'zh-CN' })],
            stubs: {
                Button: { template: '<button type="submit"><slot /></button>' },
            },
            ...(options.global || {}),
        },
        ...options,
    });
}

describe('登录入口 UI 回归', () => {
    it('密码框的错误消息通过 aria-describedby 关联，并声明错误状态', async () => {
        const wrapper = mountWithPlugins(Login, { props: { login: async () => true } });
        const input = wrapper.get('input[type="password"]');

        await wrapper.get('form').trigger('submit');

        expect(input.attributes('aria-invalid')).toBe('true');
        expect(input.attributes('aria-describedby')).toBe('login-password-error');
        expect(wrapper.find('#login-password-error').attributes('role')).toBe('alert');
        wrapper.unmount();
    });

    it('登录卡片使用动态首屏高度并为短屏保留可滚动空间', () => {
        const source = readFileSync(join(process.cwd(), 'src/views/Entrance.vue'), 'utf8');
        expect(source).toContain('min-height: calc(100dvh - 8rem)');
        expect(source).toContain('@media (max-height: 700px)');
        expect(Login.__file).toBeTruthy();
    });

    it('页脚版本入口有明确的可访问名称', () => {
        const wrapper = mountWithPlugins(Footer);
        const versionButton = wrapper.get('button');

        expect(versionButton.attributes('aria-label')).toBeTruthy();
        wrapper.unmount();
    });
});
