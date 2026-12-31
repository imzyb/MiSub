import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { chromium } from 'playwright';

const fixture = `
import {createApp, h} from 'vue';
import {createPinia} from 'pinia';
import {createRouter, createMemoryHistory} from 'vue-router';
import {createI18n} from '/src/i18n/index.js';
import {useSessionStore} from '/src/stores/session.js';
import Header from '/src/components/layout/Header.vue';
import NavBar from '/src/components/layout/NavBar.vue';
import '/src/assets/main.css';
const params = new URLSearchParams(location.search);
const pinia = createPinia();
const session = useSessionStore(pinia);
session.publicConfig = {enablePublicPage: true};
session.sessionState = 'unauthenticated';
const router = createRouter({history:createMemoryHistory(), routes:[{path:'/:pathMatch(.*)*',component:{render:()=>null}}]});
await router.push(params.get('guest') === '1' ? '/' : '/dashboard/settings/advanced');
const component = params.get('component') === 'header' ? Header : NavBar;
createApp({render:()=>[h(component,{isLoggedIn:params.get('guest') !== '1'}),h('main',{style:'height:2000px'},'内容')]}).use(pinia).use(router).use(createI18n({initialLocale:params.get('locale') || 'zh-CN'})).mount('#app');
`;
const server = await createServer({
    server: { host: '127.0.0.1', port: 0, open: false },
    plugins: [
        {
            name: 'global-navigation-browser-fixture',
            resolveId(id) {
                if (id === 'virtual:nav-audit') return '\0virtual:nav-audit';
            },
            load(id) {
                if (id === '\0virtual:nav-audit') return fixture;
            },
            configureServer(vite) {
                vite.middlewares.use('/__nav_audit', async (_req, res) => {
                    res.setHeader('Content-Type', 'text/html');
                    res.end(
                        await vite.transformIndexHtml(
                            '/__nav_audit',
                            '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="app"></div><script type="module" src="/@id/__x00__virtual:nav-audit"></script></body></html>'
                        )
                    );
                });
            },
        },
    ],
});
await server.listen();
const browser = await chromium.launch({ headless: true });
const failures = [];
try {
    for (const width of [320, 375, 768, 1024, 1280, 1440]) {
        for (const locale of ['zh-CN', 'en-US']) {
            for (const scenario of ['header', 'header-guest', 'nav']) {
                const component = scenario === 'header-guest' ? 'header' : scenario;
                const guest = scenario === 'header-guest';
                const context = await browser.newContext({
                    viewport: { width, height: 800 },
                    isMobile: width < 768,
                    hasTouch: width < 768,
                });
                const page = await context.newPage();
                await page.goto(
                    `http://127.0.0.1:${server.httpServer.address().port}/__nav_audit?component=${component}&locale=${locale}&guest=${guest ? '1' : '0'}`
                );
                await page.locator('header:visible .nav-action-btn').first().waitFor();
                const geometry = await page.evaluate(() => {
                    const header = [...document.querySelectorAll('header')].find(
                        (el) => el.getBoundingClientRect().height > 0
                    );
                    const bounds = [...header.querySelectorAll('a,button')].map((el) => ({
                        label: el.getAttribute('aria-label') || el.textContent.trim(),
                        left: el.getBoundingClientRect().left,
                        right: el.getBoundingClientRect().right,
                        top: el.getBoundingClientRect().top,
                        bottom: el.getBoundingClientRect().bottom,
                    }));
                    return { overflow: document.documentElement.scrollWidth > innerWidth, bounds };
                });
                console.log(JSON.stringify({ width, locale, component, guest, ...geometry }));
                const check = (condition, message) => {
                    try {
                        assert.ok(condition, `${width}/${locale}/${component} ${message}`);
                    } catch (error) {
                        failures.push(error.message);
                    }
                };
                check(!geometry.overflow, '页面不得横向溢出');
                if (component === 'header' && width < 768) {
                    const height = await page
                        .locator('header:visible')
                        .evaluate((el) => el.getBoundingClientRect().height);
                    check(height <= 80, '旧版头部不得超过 iOS 内容预留的 80px 高度');
                }
                geometry.bounds.forEach((bound) =>
                    check(bound.left >= 0 && bound.right <= width, `${bound.label} 应完整可见`)
                );
                for (let i = 1; i < geometry.bounds.length; i++) {
                    const previous = geometry.bounds[i - 1];
                    const current = geometry.bounds[i];
                    if (Math.abs(previous.top - current.top) < 10)
                        check(
                            current.left - previous.right >= 3,
                            `${previous.label} 与 ${current.label} 应有操作间距`
                        );
                }
                const focusCount = await page
                    .locator('header:visible a,header:visible button')
                    .count();
                const visited = new Set();
                for (let index = 0; index < focusCount; index++) {
                    await page.keyboard.press('Tab');
                    const focus = await page.evaluate(() => {
                        const el = document.activeElement;
                        return {
                            label: el.getAttribute('aria-label') || el.textContent.trim(),
                            header: !!el.closest('header'),
                            button: el.tagName === 'BUTTON',
                            visible: el.matches(':focus-visible'),
                            outline: getComputedStyle(el).outlineStyle,
                            shadow: getComputedStyle(el).boxShadow,
                        };
                    });
                    check(focus.header, 'Tab 应依次到达可见导航操作');
                    visited.add(focus.label);
                    if (focus.button)
                        check(
                            focus.visible && (focus.outline !== 'none' || focus.shadow !== 'none'),
                            '键盘按钮应有可见焦点'
                        );
                }
                check(visited.size === focusCount, '所有可见导航操作均可由 Tab 到达');
                await page.evaluate(() => window.scrollTo(0, 300));
                await page.waitForTimeout(50);
                const headerTop = await page
                    .locator('header:visible')
                    .evaluate((el) => el.getBoundingClientRect().top);
                check(Math.abs(headerTop) < 1, '滚动后顶部导航保持定位');
                if (component === 'nav' && width < 768) {
                    const bottom = await page.locator('.mobile-nav-glass').boundingBox();
                    check(
                        Math.abs(
                            bottom.y + bottom.height - (await page.evaluate(() => innerHeight))
                        ) < 1,
                        '移动端底部导航固定在视口底部'
                    );
                }
                await context.close();
            }
        }
    }
    assert.deepEqual(failures, []);
    console.log('全局导航布局、间距、焦点及滚动定位检查全部通过');
} finally {
    await browser.close();
    await server.close();
}
