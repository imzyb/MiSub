import { mount } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { describe, expect, it } from 'vitest';
import RightPanel from '../../src/components/profiles/RightPanel.vue';
import { createI18n } from '../../src/i18n/index.js';

function mountRightPanel({ compact = false, locale = 'zh-CN' } = {}) {
    return mount(RightPanel, {
        props: {
            config: { mytoken: 'stable-token', profileToken: 'share-token' },
            profiles: [],
            compact,
        },
        global: {
            plugins: [createPinia(), createI18n({ initialLocale: locale })],
            stubs: {
                RouterLink: {
                    props: ['to'],
                    template: '<a :href="typeof to === \'string\' ? to : to?.path"><slot /></a>',
                },
            },
        },
    });
}

describe('RightPanel format selector polish', () => {
    it.each([
        { compact: false, desktopColumns: true },
        { compact: true, desktopColumns: false },
    ])('uses equal-height format rows in compact=$compact mode', ({ compact, desktopColumns }) => {
        const wrapper = mountRightPanel({ compact });
        const grid = wrapper
            .findAll('button')
            .find((button) => button.attributes('aria-pressed') === 'true').element.parentElement;

        expect(grid.classList.contains('grid')).toBe(true);
        expect(grid.classList.contains('auto-rows-fr')).toBe(true);
        expect(grid.classList.contains('grid-cols-2')).toBe(true);
        expect(grid.classList.contains('sm:grid-cols-3')).toBe(desktopColumns);
    });

    it.each([
        {
            locale: 'zh-CN',
            summary: '格式兼容说明',
            hint: '通用链接默认按 sing-box 新版 1.14+ 生成；使用 1.12–1.13 的客户端请选旧版链接或二维码。',
        },
        {
            locale: 'en-US',
            summary: 'Format compatibility',
            hint: 'Universal links use the sing-box 1.14+ format by default. For sing-box 1.12–1.13, choose the legacy link or QR code.',
        },
    ])(
        'keeps the full compatibility hint in a collapsed native disclosure for $locale',
        ({ locale, summary, hint }) => {
            const wrapper = mountRightPanel({ locale });
            const disclosure = wrapper.get('details');

            expect(disclosure.element.open).toBe(false);
            expect(disclosure.get('summary').text()).toBe(summary);
            expect(disclosure.text()).toContain(hint);
            expect(disclosure.find('p').exists()).toBe(true);
        }
    );

    it('uses the same disclosure structure in both locales', () => {
        const structure = (locale) => {
            const wrapper = mountRightPanel({ locale });
            return [...wrapper.get('details').element.children].map((element) => element.tagName);
        };

        expect(structure('zh-CN')).toEqual(['SUMMARY', 'P']);
        expect(structure('en-US')).toEqual(['SUMMARY', 'P']);
    });
});
