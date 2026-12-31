import { afterEach, describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';
import { createI18n } from '../../src/i18n/index.js';
import NavActionGroup from '../../src/components/layout/NavActionGroup.vue';
import NavBar from '../../src/components/layout/NavBar.vue';
import LanguageSwitcher from '../../src/components/layout/LanguageSwitcher.vue';
import ThemeToggle from '../../src/components/features/ThemeToggle.vue';

const wrappers = [];
afterEach(() => {
    wrappers.splice(0).forEach((wrapper) => wrapper.unmount());
    document.documentElement.classList.remove('dark');
});

async function render(component, props = {}, path = '/dashboard/settings/advanced') {
    const router = createRouter({
        history: createMemoryHistory(),
        routes: [{ path: '/:pathMatch(.*)*', component: { render: () => null } }],
    });
    await router.push(path);
    const wrapper = mount(component, {
        props,
        attachTo: document.body,
        global: { plugins: [createPinia(), router, createI18n({ initialLocale: 'zh-CN' })] },
    });
    wrappers.push(wrapper);
    return wrapper;
}

describe('全局导航操作的可访问性', () => {
    it.each([LanguageSwitcher, ThemeToggle])('%s 切换按钮保留可见键盘焦点', async (component) => {
        const wrapper = await render(component);
        expect(wrapper.get('button').classes()).toContain('nav-action-focus');
    });

    it.each([{ isLoggedIn: true, showSettings: true }, { isLoggedIn: false }])(
        '导航原生按钮明确声明非提交类型 $isLoggedIn',
        async (props) => {
            const wrapper = await render(NavActionGroup, props, '/');
            for (const button of wrapper.findAll('button')) {
                expect(button.attributes('type')).toBe('button');
            }
        }
    );

    it('嵌套页面在桌面和移动导航中都声明当前栏目', async () => {
        const wrapper = await render(NavBar, { isLoggedIn: true });
        const settingsLinks = wrapper.findAll('nav a[href="/dashboard/settings"]');
        expect(settingsLinks).toHaveLength(2);
        settingsLinks.forEach((link) => expect(link.attributes('aria-current')).toBe('page'));
        wrapper.findAll('nav a:not([href="/dashboard/settings"])').forEach((link) => {
            expect(link.attributes('aria-current')).toBeUndefined();
        });
    });

    it('切换语言和主题时更新可访问名称及状态', async () => {
        const wrapper = await render(NavActionGroup);
        const language = wrapper.getComponent(LanguageSwitcher).get('button');
        const theme = wrapper.getComponent(ThemeToggle).get('button');
        const previousName = language.attributes('aria-label');
        await language.trigger('click');
        expect(language.attributes('aria-label')).not.toBe(previousName);
        expect(theme.attributes('aria-pressed')).toBe('false');
        await theme.trigger('click');
        expect(theme.attributes('aria-pressed')).toBe('true');
    });
});
