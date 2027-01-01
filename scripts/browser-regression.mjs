import { chromium } from 'playwright';
import { createServer } from 'vite';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixtureUrlPath = '/tests/browser/fixture/index.html';
const outputDir = path.join(projectRoot, 'test-results/browser');
const viewports = [
    [320, 480],
    [375, 667],
    [768, 600],
    [1280, 800],
];
const locales = ['zh-CN', 'en-US'];
const themes = ['light', 'dark'];

const failure = (failures, message) => failures.push(message);

async function inspectBounds(page, selector, width, height, failures, label) {
    const bounds = await page.locator(selector).evaluate((element) => {
        const rect = element.getBoundingClientRect();
        return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
    });
    if (
        bounds.left < -1 ||
        bounds.top < -1 ||
        bounds.right > width + 1 ||
        bounds.bottom > height + 1
    ) {
        failure(failures, `${label} bounds ${JSON.stringify(bounds)}`);
    }
}

async function checkMenu(page, type, width, height, failures) {
    const fixture = page.locator(`[data-fixture="${type}"]`);
    const trigger = fixture.locator('button[aria-haspopup="menu"]');
    await trigger.focus();
    await page.keyboard.press('ArrowUp');
    const menuId = await trigger.getAttribute('aria-controls');
    const menu = page.locator(`#${menuId}`);
    await menu.waitFor({ state: 'visible' });
    await page.waitForTimeout(220);
    await inspectBounds(page, `#${menuId}`, width, height, failures, type);

    if ((await page.evaluate(() => document.activeElement?.textContent?.trim())) !== 'Last') {
        failure(failures, `${type} ArrowUp focus`);
    }
    await page.keyboard.press('Home');
    if ((await page.evaluate(() => document.activeElement?.textContent?.trim())) !== 'First') {
        failure(failures, `${type} Home focus`);
    }
    await page.keyboard.press('ArrowDown');
    if ((await page.evaluate(() => document.activeElement?.textContent?.trim())) !== 'Action 0') {
        failure(failures, `${type} disabled skip`);
    }
    await page.keyboard.press('End');
    if ((await page.evaluate(() => document.activeElement?.textContent?.trim())) !== 'Last') {
        failure(failures, `${type} End focus`);
    }
    await page.keyboard.press('ArrowUp');
    if ((await page.evaluate(() => document.activeElement?.textContent?.trim())) !== 'Action 13') {
        failure(failures, `${type} ArrowUp focus`);
    }
    await page.keyboard.press('Escape');
    if (!(await trigger.evaluate((element) => element === document.activeElement))) {
        failure(failures, `${type} Escape restore`);
    }
    await menu.waitFor({ state: 'hidden' });
}

async function checkNodeActions(page, locale, failures) {
    const input = page.locator('[data-testid="manual-node-search"] input');
    await input.fill('VeryLongSearch'.repeat(25));
    const expected = locale === 'zh-CN' ? '匹配 0 个' : '0 matches';
    if (
        (await page.locator('[data-testid="manual-node-search-result"]').innerText()).trim() !==
        expected
    ) {
        failure(failures, `search result label ${locale}`);
    }
    await page.locator('[data-testid="manual-node-show-all"]').click();
    if ((await input.inputValue()) !== '') failure(failures, 'show all clears search');
    if ((await page.locator('[data-testid="active-group"]').innerText()) !== 'all')
        failure(failures, 'show all clears group');
    await input.fill('abc');
    await page.locator('[data-testid="manual-node-clear-search"]').click();
    if ((await input.inputValue()) !== '') failure(failures, 'clear search button');
}

async function main() {
    await rm(outputDir, { recursive: true, force: true });
    await mkdir(outputDir, { recursive: true });
    const results = [];
    const server = await createServer({
        root: projectRoot,
        server: { host: '127.0.0.1', port: 0 },
    });
    let browser;
    try {
        await server.listen();
        const address = server.httpServer.address();
        const port = typeof address === 'object' && address ? address.port : 0;
        browser = await chromium.launch({ headless: true });
        for (const locale of locales) {
            for (const theme of themes) {
                for (const [width, height] of viewports) {
                    const caseName = `${locale}-${theme}-${width}x${height}`;
                    const page = await browser.newPage({ viewport: { width, height } });
                    page.setDefaultTimeout(10000);
                    const failures = [];
                    const pageErrors = [];
                    page.on('pageerror', (error) => pageErrors.push(error.message));
                    try {
                        await page.goto(
                            `http://127.0.0.1:${port}${fixtureUrlPath}?locale=${locale}`,
                            { waitUntil: 'networkidle' }
                        );
                        await page.locator('[data-fixture="inline"]').waitFor();
                        if (theme === 'dark')
                            await page.evaluate(() =>
                                document.documentElement.classList.add('dark')
                            );
                        for (const type of ['inline', 'teleport']) {
                            await checkMenu(page, type, width, height, failures);
                        }
                        await checkNodeActions(page, locale, failures);
                        const overflow = await page.evaluate(() => ({
                            document: document.documentElement.scrollWidth > window.innerWidth,
                            body: document.body.scrollWidth > window.innerWidth,
                        }));
                        if (overflow.document || overflow.body)
                            failure(failures, `document overflow ${JSON.stringify(overflow)}`);
                    } catch (error) {
                        failure(failures, `runner error ${error.message}`);
                    }
                    failures.push(...pageErrors.map((message) => `pageerror ${message}`));
                    const record = { locale, theme, width, height, failures };
                    if (failures.length) {
                        record.screenshot = path.join(outputDir, `${caseName}.png`);
                        await page.screenshot({ path: record.screenshot, fullPage: false });
                    }
                    results.push(record);
                    await page.close();
                }
            }
        }
    } finally {
        if (browser) await browser.close();
        await server.close();
    }
    await writeFile(path.join(outputDir, 'results.json'), `${JSON.stringify(results, null, 2)}\n`);
    const failed = results.filter((result) => result.failures.length);
    console.log(`browser regression ${results.length - failed.length}/${results.length} passed`);
    if (failed.length) {
        console.error(
            `browser regression failed in ${failed.length} case(s), see ${path.relative(projectRoot, outputDir)}`
        );
        process.exitCode = 1;
    }
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
