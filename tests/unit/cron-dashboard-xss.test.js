import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// 仪表盘页面本身不需要登录；登录态的管理员打开它时，同步记录里的订阅名与
// 上游错误文本会被渲染进页面——这些内容来自存储和第三方服务器，必须按纯文本插入。
const source = readFileSync(resolve('functions/cron-dashboard.js'), 'utf8');
const script = source.slice(source.indexOf('<script>'), source.lastIndexOf('</script>'));

// 取出所有 innerHTML 赋值的右值：模板字符串（可跨行）与引号字符串
function collectInnerHTMLValues(code) {
    const values = [];
    const templatePattern = /innerHTML\s*=\s*\\?`([\s\S]*?)\\?`/g;
    const quotedPattern = /innerHTML\s*=\s*(['"])(.*?)\1/g;
    for (const match of code.matchAll(templatePattern)) values.push(match[1]);
    for (const match of code.matchAll(quotedPattern)) values.push(match[2]);
    return values;
}

describe('cron 仪表盘页面', () => {
    it('innerHTML 赋值里不拼接动态数据', () => {
        const values = collectInnerHTMLValues(script);

        expect(values.length).toBeGreaterThan(0);
        for (const value of values) {
            expect(value).not.toContain('detail.');
            expect(value).not.toMatch(/\$\{/);
        }
    });

    it('订阅名、错误信息与时间通过纯文本节点写入', () => {
        expect(script).toContain('textContent = detail.name');
        expect(script).toContain('createTextNode(');
        expect(script).toContain('textContent = new Date().toLocaleString()');
    });

    it('守卫自身有效：对「innerHTML 拼接动态数据」的写法会判定失败', () => {
        const unsafe = [
            'el.innerHTML = `',
            '    <div>${detail.name}</div>',
            '`;',
            "other.innerHTML = '<b>' + detail.error + '</b>';",
        ].join('\n');
        const values = collectInnerHTMLValues(unsafe);

        expect(values.some((value) => value.includes('detail.'))).toBe(true);
    });
});
