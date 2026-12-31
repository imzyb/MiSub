import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import { createI18n } from '../../src/i18n/index.js';
import SettingsSidebar from '../../src/components/settings/SettingsSidebar.vue';

function mountSidebar(activeTab = 'basic') {
    return mount(SettingsSidebar, {
        props: { activeTab },
        global: { plugins: [createI18n({ initialLocale: 'zh-CN' })] },
    });
}

describe('设置分区导航的窄屏与键盘行为', () => {
    it('窄屏导航横向单行滚动，桌面端仍以纵向分组呈现', () => {
        const wrapper = mountSidebar();
        const navClasses = wrapper.get('nav').classes();

        expect(navClasses).toContain('overflow-x-auto');
        expect(navClasses).toContain('flex-nowrap');
        expect(navClasses).toContain('md:flex-col');
        expect(navClasses).not.toContain('grid-cols-2');

        for (const button of wrapper.findAll('button')) {
            expect(button.classes()).toContain('shrink-0');
            expect(button.classes()).toContain('whitespace-nowrap');
        }
    });

    it('为分区导航提供可访问名称并标记当前分区', () => {
        const wrapper = mountSidebar('service');
        const nav = wrapper.get('nav');
        const buttons = wrapper.findAll('button');

        const currentButton = buttons.find(
            (button) => button.attributes('aria-current') === 'page'
        );

        expect(nav.attributes('aria-label')).toBeTruthy();
        expect(currentButton).toBeDefined();
        expect(currentButton.text()).toContain('服务');
        expect(
            buttons.filter((button) => button.attributes('aria-current') === 'page')
        ).toHaveLength(1);
    });

    it('每个分区按钮都有按钮类型与清晰的键盘焦点样式', () => {
        const wrapper = mountSidebar();

        for (const button of wrapper.findAll('button')) {
            expect(button.attributes('type')).toBe('button');
            expect(button.classes()).toContain('focus-visible:ring-2');
            expect(button.classes()).toContain('focus-visible:ring-primary-500/50');
        }
    });
});
