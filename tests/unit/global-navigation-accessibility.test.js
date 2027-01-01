import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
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

async function render(
    component,
    props = {},
    path = '/dashboard/settings/advanced',
    locale = 'zh-CN'
) {
    const router = createRouter({
        history: createMemoryHistory(),
        routes: [{ path: '/:pathMatch(.*)*', component: { render: () => null } }],
    });
    await router.push(path);
    const wrapper = mount(component, {
        props,
        attachTo: document.body,
        global: { plugins: [createPinia(), router, createI18n({ initialLocale: locale })] },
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

    it('顶部操作按钮在移动端至少为 44px，桌面端保留 36px 紧凑档', () => {
        const stylesheet = readFileSync(resolve(process.cwd(), 'src/assets/main.css'), 'utf8');
        const baseRule = stylesheet.match(/\.nav-action-btn \{[\s\S]*?\n\}/)?.[0] ?? '';
        expect(baseRule).toContain('min-width: 2.25rem;');
        expect(baseRule).toContain('min-height: 2.25rem;');
        expect(stylesheet).toMatch(
            /@media\s*\(max-width:\s*639px\)[\s\S]*?\.nav-action-btn[\s\S]*?min-width:\s*2\.75rem;[\s\S]*?min-height:\s*2\.75rem;/
        );
        expect(stylesheet).toMatch(
            /@media\s*\(min-width:\s*640px\)[\s\S]*?\.nav-action-btn[\s\S]*?min-width:\s*2\.25rem;[\s\S]*?min-height:\s*2\.25rem;/
        );
    });

    it.each(['zh-CN', 'en-US'])('中英文使用相同顶部操作结构 %s', async (locale) => {
        const wrapper = await render(
            NavActionGroup,
            { isLoggedIn: true, showSettings: true },
            '/dashboard/settings/advanced',
            locale
        );
        const controls = wrapper.findAll('button, a');
        expect(controls.length).toBe(5);
        expect(wrapper.findComponent(LanguageSwitcher).exists()).toBe(true);
        expect(wrapper.findComponent(ThemeToggle).exists()).toBe(true);
        expect(wrapper.find('button[aria-label]').exists()).toBe(true);
        expect(locale).toMatch(/^(zh-CN|en-US)$/);
    });
});
