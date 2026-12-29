import { describe, expect, it } from 'vitest';
import { generateBuiltinSurgeConfig } from '../../functions/modules/subscription/builtin-surge-generator.js';
import { generateBuiltinSingboxConfig } from '../../functions/modules/subscription/builtin-singbox-generator.js';

// 只有香港、美国两个节点：内置策略组里引用的「狮城 / 台湾 / 日本节点」等分组不会被创建，
// 输出里不能留下对不存在策略组的引用——Surge 遇到未定义的策略组会拒绝导入整份配置。
const NODES = [
    'trojan://pass@hk.example.com:443#HK 01',
    'trojan://pass@us.example.com:443#US 01',
].join('\n');

function parseSurgeGroups(config) {
    const proxyNames = config
        .split('[Proxy]')[1]
        .split('[Proxy Group]')[0]
        .trim()
        .split('\n')
        .map((line) => line.split(' = ')[0].trim())
        .filter(Boolean);
    const groupLines = config.split('[Proxy Group]')[1].split(/\n\[/)[0].trim().split('\n');
    const known = new Set([
        ...proxyNames,
        ...groupLines.map((line) => line.split(' = ')[0].trim()),
        'DIRECT',
        'REJECT',
    ]);
    const dangling = [];
    for (const line of groupLines) {
        const [name, rest] = line.split(' = ');
        const members = rest
            .replace(/^[a-z-]+, /, '')
            .split(', ')
            .map((member) => member.trim())
            .filter((member) => member && !member.includes('='));
        for (const member of members) {
            if (!known.has(member)) dangling.push(`${name} -> ${member}`);
        }
    }
    return { groupLines, dangling };
}

describe('内置生成器的策略组引用', () => {
    it.each(['base', 'std', 'std_no_auto', 'full', 'relay'])(
        'Surge（%s 等级）不引用不存在的策略组',
        (level) => {
            const { groupLines, dangling } = parseSurgeGroups(
                generateBuiltinSurgeConfig(NODES, { ruleLevel: level })
            );

            expect(groupLines.length).toBeGreaterThan(0);
            expect(dangling).toEqual([]);
        }
    );

    it.each(['base', 'std', 'std_no_auto', 'full', 'relay'])(
        'sing-box（%s 等级）不引用不存在的出站',
        (level) => {
            const parsed = JSON.parse(generateBuiltinSingboxConfig(NODES, { ruleLevel: level }));
            const tags = new Set(parsed.outbounds.map((outbound) => outbound.tag));

            for (const outbound of parsed.outbounds) {
                for (const member of outbound.outbounds || []) {
                    expect(tags.has(member), `${outbound.tag} -> ${member}`).toBe(true);
                }
            }

            expect(tags.has(parsed.route.final)).toBe(true);
        }
    );
});
