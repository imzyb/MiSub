import { describe, expect, it } from 'vitest';
import yaml from 'js-yaml';
import { generateBuiltinClashConfig } from '../../functions/modules/subscription/builtin-clash-generator.js';
import { generateBuiltinLoonConfig } from '../../functions/modules/subscription/builtin-loon-generator.js';
import { generateBuiltinQuanxConfig } from '../../functions/modules/subscription/builtin-quanx-generator.js';
import { generateBuiltinSingboxConfig } from '../../functions/modules/subscription/builtin-singbox-generator.js';
import { generateBuiltinSurgeConfig } from '../../functions/modules/subscription/builtin-surge-generator.js';
import { getBuiltinRules } from '../../functions/modules/subscription/builtin-rules-provider.js';

const NODES = [
    'trojan://pass@hk.example.com:443#HK 01',
    'trojan://pass@jp.example.com:443#JP 01',
    'trojan://pass@us.example.com:443#US 01',
].join('\n');

describe('内置标准版无自动测速等级', () => {
    it('保持与 STD 完全相同的分流规则', () => {
        expect(getBuiltinRules('std_no_auto', 'clash')).toEqual(getBuiltinRules('std', 'clash'));
    });

    it.each([
        ['Clash', (options) => generateBuiltinClashConfig(NODES, options)],
        ['Surge', (options) => generateBuiltinSurgeConfig(NODES, options)],
        ['Loon', (options) => generateBuiltinLoonConfig(NODES, options)],
        ['Quantumult X', (options) => generateBuiltinQuanxConfig(NODES, options)],
        ['sing-box', (options) => generateBuiltinSingboxConfig(NODES, options)],
    ])('%s 输出不包含自动测速组，并保留手动/地区选择', (_target, generate) => {
        const output = generate({ ruleLevel: 'std_no_auto' });

        expect(output).not.toMatch(
            /["']?type["']?\s*:\s*["']?(?:url-test|urltest|fallback)|=\s*(?:url-test|fallback),|url-latency-benchmark=|available=/i
        );
        expect(output).not.toContain('♻️ 自动选择');
        expect(output).not.toContain('自动测速');
        expect(output).toContain('👋 手动切换');
        expect(output).toContain('🇭🇰 香港节点');
    });

    it('保持其他标准规则等级行为不变', () => {
        const standard = yaml.load(generateBuiltinClashConfig(NODES, { ruleLevel: 'std' }));
        const noAuto = yaml.load(generateBuiltinClashConfig(NODES, { ruleLevel: 'std_no_auto' }));

        expect(noAuto.rules).toEqual(standard.rules);
        expect(noAuto['proxy-groups'].map((group) => group.name)).toContain('🎥 流媒体');
        expect(noAuto['proxy-groups'].map((group) => group.name)).toContain('🤖 智能 AI');
    });
});
