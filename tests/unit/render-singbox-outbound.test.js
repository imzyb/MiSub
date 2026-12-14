import { describe, expect, it, vi } from 'vitest';
import { DNS_PROXY_GROUP } from '../../functions/modules/subscription/safe-dns.js';
import { renderSingboxFromIniTemplate } from '../../functions/modules/subscription/template-pipeline.js';

// 模板路径的 sing-box 渲染结果必须符合 sing-box 的字段约束：
// 多一个未知字段、非法取值或悬空引用，整份配置就会被拒绝启动。
const TEMPLATE = `
[Proxy Group]
自动选择 = url-test, VmessH2, VlessTLS, AnytlsNode
手动选择 = select, 自动选择, DIRECT
故障转移 = fallback, VmessH2, VlessTLS
只剩不支持 = url-test, SnellNode
引用空组 = select, 只剩不支持, DIRECT

[Rule]
MATCH,手动选择
`;

const UUID = 'b831381d-6324-4d53-ad4f-8cda48b30811';
const PROXIES = [
    {
        name: 'VmessH2',
        type: 'vmess',
        server: 'vm.example.com',
        port: 443,
        uuid: UUID,
        cipher: 'auto',
        network: 'h2',
        'h2-opts': { path: '/h2', host: ['cdn.example.com'] },
        tls: true,
    },
    {
        name: 'VlessTLS',
        type: 'vless',
        server: 'vl.example.com',
        port: 443,
        uuid: UUID,
        tls: true,
        sni: 'sni.example.com',
    },
    {
        name: 'AnytlsNode',
        type: 'anytls',
        server: '1.2.3.9',
        port: 443,
        password: 'pass',
        sni: 'a.example.com',
    },
    // sing-box 没有 snell 出站：这个节点会被丢弃，不能留下悬空引用
    {
        name: 'SnellNode',
        type: 'snell',
        server: '1.2.3.10',
        port: 8388,
        psk: 'psk',
        version: 4,
    },
];

function render(template = TEMPLATE, proxies = PROXIES) {
    return JSON.parse(
        renderSingboxFromIniTemplate(template, {
            proxies: proxies.map((proxy) => ({ ...proxy })),
            targetFormat: 'singbox',
        })
    );
}

/** 列出指向不存在出站的引用：任何一条都会让 sing-box 拒绝整份配置 */
function collectDanglingReferences(config) {
    const tags = new Set(config.outbounds.map((outbound) => outbound.tag));
    const dangling = [];
    const check = (source, target) => {
        if (target && !tags.has(target)) dangling.push(`${source} -> ${target}`);
    };

    config.outbounds.forEach((outbound) => {
        (outbound.outbounds || []).forEach((member) => check(`出站 ${outbound.tag}`, member));
        check(`出站 ${outbound.tag} 的 default`, outbound.default);
    });
    config.route.rules.forEach((rule) => check('路由规则', rule.outbound));
    check('route.final', config.route.final);
    (config.route.rule_set || []).forEach((ruleSet) =>
        check(`规则集 ${ruleSet.tag}`, ruleSet.download_detour)
    );
    (config.dns?.servers || []).forEach((server) => check(`DNS ${server.tag}`, server.detour));
    return dangling;
}

describe('模板路径 sing-box 渲染器', () => {
    it('urltest 组不带 default：该字段只属于 selector', () => {
        const parsed = render();
        const urltest = parsed.outbounds.find((outbound) => outbound.tag === '自动选择');
        const selector = parsed.outbounds.find((outbound) => outbound.tag === '手动选择');

        expect(urltest?.type).toBe('urltest');
        expect(urltest).not.toHaveProperty('default');
        expect(selector?.type).toBe('selector');
        expect(selector?.default).toBe('自动选择');
    });

    it('fallback 组映射为 urltest，与内置生成器一致', () => {
        const parsed = render();

        const fallback = parsed.outbounds.find((outbound) => outbound.tag === '故障转移');
        expect(fallback?.type).toBe('urltest');
        expect(fallback?.outbounds).toEqual(['VmessH2', 'VlessTLS']);
    });

    it('vmess h2 传输写成 sing-box 的 http，并保留 path / host', () => {
        const parsed = render();
        const vmess = parsed.outbounds.find((outbound) => outbound.tag === 'VmessH2');

        expect(vmess?.transport).toEqual({
            type: 'http',
            path: '/h2',
            host: ['cdn.example.com'],
        });
        expect(vmess?.tls?.enabled).toBe(true);
    });

    it('vless h2 传输同样写成 http', () => {
        const parsed = render('[Proxy Group]\n选择 = select, VlessH2, DIRECT\n[Rule]\nMATCH,选择', [
            {
                name: 'VlessH2',
                type: 'vless',
                server: 'vh.example.com',
                port: 443,
                uuid: UUID,
                network: 'h2',
                'h2-opts': { path: '/v2', host: ['cdn.example.net'] },
                tls: true,
            },
        ]);

        expect(parsed.outbounds.find((outbound) => outbound.tag === 'VlessH2')?.transport).toEqual({
            type: 'http',
            path: '/v2',
            host: ['cdn.example.net'],
        });
    });

    it('vless + tls 启用 TLS', () => {
        const parsed = render();
        const vless = parsed.outbounds.find((outbound) => outbound.tag === 'VlessTLS');

        expect(vless?.tls).toMatchObject({ enabled: true, server_name: 'sni.example.com' });
        expect(vless?.transport).toBeUndefined();
    });

    it('anytls 节点不会在 sing-box 输出中静默消失', () => {
        const parsed = render();
        const anytls = parsed.outbounds.find((outbound) => outbound.tag === 'AnytlsNode');

        expect(anytls).toMatchObject({
            type: 'anytls',
            server: '1.2.3.9',
            server_port: 443,
            password: 'pass',
            tls: { enabled: true, server_name: 'a.example.com' },
        });
    });

    it('不支持的节点不留下悬空引用，没有可用成员的组用兜底成员顶替', () => {
        const parsed = render();
        const byTag = (tag) => parsed.outbounds.find((outbound) => outbound.tag === tag);

        expect(parsed.outbounds.some((outbound) => outbound.type === 'snell')).toBe(false);
        // 与内置生成器一致：组不剔除（否则引用它的规则会悬空），改为直连兜底
        expect(byTag('只剩不支持')).toMatchObject({ type: 'urltest', outbounds: ['DIRECT'] });
        expect(byTag('引用空组')?.outbounds).toEqual(['只剩不支持', 'DIRECT']);
    });

    it('只含 DIRECT 的 fallback 组保留为直连，引用它的规则不受影响', () => {
        const parsed = render(`
[Proxy Group]
故障转移 = fallback, DIRECT

[Rule]
DOMAIN-SUFFIX,example.com,故障转移
MATCH,故障转移
`);
        const fallback = parsed.outbounds.find((outbound) => outbound.tag === '故障转移');

        expect(fallback).toMatchObject({ type: 'urltest', outbounds: ['DIRECT'] });
        expect(parsed.route.final).toBe('故障转移');
        expect(
            parsed.route.rules.some(
                (rule) => rule.domain_suffix?.[0] === 'example.com' && rule.outbound === '故障转移'
            )
        ).toBe(true);
    });

    it('规则指向不存在的出站时丢弃这条规则，REJECT-DROP 归一为 REJECT', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const parsed = render(`
[Proxy Group]
能用 = select, VlessTLS, DIRECT

[Rule]
DOMAIN-SUFFIX,example.com,SnellNode
DOMAIN-SUFFIX,ads.example,REJECT-DROP
MATCH,能用
`);
        // 模型还会注入 AI 分流规则，这里只看模板里写的那两条
        const templateRules = parsed.route.rules.filter((rule) =>
            ['example.com', 'ads.example'].some((domain) => rule.domain_suffix?.includes(domain))
        );

        // SnellNode 不是 sing-box 出站；拦截规则不能跟着丢，否则广告流量会走 final
        expect(templateRules).toEqual([{ domain_suffix: ['ads.example'], outbound: 'REJECT' }]);
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('SnellNode'));
    });

    it('没有任何可用节点时，DNS 出口组保留为拒绝，detour 不悬空', () => {
        const parsed = render(TEMPLATE, []);

        expect(collectDanglingReferences(parsed)).toEqual([]);
        expect(parsed.outbounds.find((outbound) => outbound.tag === DNS_PROXY_GROUP)).toMatchObject(
            { type: 'urltest', outbounds: ['REJECT'] }
        );
    });

    it('只互相引用的策略组各自兜底，不会成环', () => {
        const parsed = render(`
[Proxy Group]
甲 = url-test, 乙
乙 = select, 甲

[Rule]
MATCH,甲
`);
        const byTag = (tag) => parsed.outbounds.find((outbound) => outbound.tag === tag);

        expect(collectDanglingReferences(parsed)).toEqual([]);
        expect(byTag('甲')?.outbounds).toEqual(['DIRECT']);
        expect(byTag('乙')?.outbounds).toEqual(['DIRECT']);
    });

    it('所有出站引用都指向真实存在的出站', () => {
        const parsed = render();
        expect(collectDanglingReferences(parsed)).toEqual([]);
        const tags = new Set(parsed.outbounds.map((outbound) => outbound.tag));
        const outboundTypes = new Set([
            'direct',
            'block',
            'selector',
            'urltest',
            'vless',
            'vmess',
            'anytls',
        ]);
        const transportTypes = new Set(['http', 'ws', 'grpc', 'quic', 'httpupgrade']);

        expect(tags.has(parsed.route.final)).toBe(true);
        for (const outbound of parsed.outbounds) {
            expect(outboundTypes.has(outbound.type)).toBe(true);
            if (outbound.transport) {
                expect(transportTypes.has(outbound.transport.type)).toBe(true);
            }
            if (outbound.tls) expect(outbound.tls.enabled).toBe(true);
            if (outbound.outbounds) {
                for (const member of outbound.outbounds) expect(tags.has(member)).toBe(true);
            }
            if (outbound.default) expect(tags.has(outbound.default)).toBe(true);
        }
    });
});
