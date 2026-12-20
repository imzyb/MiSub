import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import yaml from 'js-yaml';
import {
    ProcessorService,
    isClashYamlProfileTemplate,
    isIniTemplateSource,
} from '../../functions/services/processor-service.js';

const NODE_LIST = 'trojan://pass@1.1.1.1:443#HK-01';

const YAML_CHAIN_TEMPLATE = `
mode: rule
proxy-groups:
  - name: 🔗 链式前置
    type: select
    include-all-proxies: true
  - name: 🔗 链式落地
    type: select
    proxies: []
x-misub-chain-proxy:
  - landing-group: 🔗 链式落地
    entry-group: 🔗 链式前置
    clone-prefix: "🔗 链式落地|"
rules:
  - MATCH,🔗 链式落地
`;
const TWO_NODE_LIST = [
    'trojan://pass@1.1.1.1:443#HK-01',
    'trojan://pass@example.test:443#DE-01',
].join('\n');

describe('ProcessorService.renderOutput', () => {
    const storageAdapter = {
        get: vi.fn().mockResolvedValue(null),
        put: vi.fn(),
    };

    beforeEach(() => {
        vi.stubGlobal(
            'fetch',
            vi.fn(
                async () =>
                    new Response(
                        `
[Proxy Group]
MyGroup = select, HK-01, DIRECT

[Rule]
MATCH,MyGroup
`,
                        { status: 200 }
                    )
            )
        );
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.clearAllMocks();
    });

    it('recognizes remote ini templates with query strings', async () => {
        expect(
            isIniTemplateSource({
                kind: 'remote',
                value: 'https://example.com/template.ini?token=abc',
            })
        ).toBe(true);

        const result = await ProcessorService.renderOutput({
            targetFormat: 'clash',
            combinedNodeList: NODE_LIST,
            subName: 'Demo',
            config: { UpdateInterval: 86400 },
            builtinOptions: { ruleLevel: 'std', enableUdp: true, skipCertVerify: false },
            templateSource: { kind: 'remote', value: 'https://example.com/template.ini?token=abc' },
            managedConfigUrl: 'https://example.com/sub',
            storageAdapter,
        });

        expect(result.contentType).toBe('application/x-yaml; charset=utf-8');
        expect(result.content).toContain('name: MyGroup');
        expect(result.content).toContain('MATCH,MyGroup');
    });

    it('uses builtin rendering when templateSource is omitted', async () => {
        const result = await ProcessorService.renderOutput({
            targetFormat: 'clash',
            combinedNodeList: NODE_LIST,
            subName: 'Demo',
            config: {},
            builtinOptions: { ruleLevel: 'base' },
            managedConfigUrl: 'https://example.com/sub',
            storageAdapter,
        });

        expect(result.contentType).toBe('application/x-yaml; charset=utf-8');
        expect(result.content).toContain('proxies:');
        expect(fetch).not.toHaveBeenCalled();
    });

    it('passes singboxLegacy through the template render parameter whitelist', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn(
                async () =>
                    new Response(
                        `
ruleset=节点选择,https://example.com/custom-rules.srs
[Proxy Group]
节点选择 = select, HK-01, DIRECT

[Rule]
GEOIP,CN,DIRECT
MATCH,节点选择
`,
                        { status: 200 }
                    )
            )
        );

        const result = await ProcessorService.renderOutput({
            targetFormat: 'singbox',
            combinedNodeList: NODE_LIST,
            subName: 'Legacy Demo',
            config: { UpdateInterval: 86400 },
            builtinOptions: { ruleLevel: 'std', singboxLegacy: true },
            templateSource: { kind: 'remote', value: 'https://example.com/template.ini' },
            managedConfigUrl: 'https://example.com/sub?singbox&sbver=legacy',
            storageAdapter,
        });
        const parsed = JSON.parse(result.content);

        expect(result.contentType).toBe('application/json; charset=utf-8');
        expect(parsed.route.rule_set.length).toBeGreaterThanOrEqual(3);
        expect(
            parsed.route.rule_set.every(
                (ruleSet) =>
                    ruleSet.download_detour === '🌐 DNS 出口' &&
                    !Object.hasOwn(ruleSet, 'http_client')
            )
        ).toBe(true);
    });

    it('renders remote Clash YAML profile templates by injecting MiSub nodes locally', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn(
                async () =>
                    new Response(
                        `
mode: rule
mixed-port: 7890
proxy-groups:
  - name: 🚀 节点选择
    type: select
    proxies:
      - 🇭🇰 香港
      - DIRECT
  - name: 🇭🇰 香港
    type: url-test
    include-all: true
    filter: (?i)港|hk|hong ?kong|🇭🇰
rule-providers:
  AI:
    type: http
    behavior: domain
    format: mrs
    url: https://example.com/ai.mrs
rules:
  - RULE-SET,AI,🚀 节点选择
  - MATCH,🚀 节点选择
`,
                        { status: 200 }
                    )
            )
        );

        const result = await ProcessorService.renderOutput({
            targetFormat: 'clash',
            combinedNodeList: NODE_LIST,
            subName: 'ShellCrash',
            config: { UpdateInterval: 86400 },
            builtinOptions: { ruleLevel: 'std', enableUdp: true, skipCertVerify: false },
            templateSource: {
                kind: 'remote',
                value: 'https://raw.githubusercontent.com/Luckylos/shellcrashyaml/refs/heads/main/subconverter-shellcrash-needs.yaml',
            },
            managedConfigUrl: 'https://example.com/sub?clash',
            storageAdapter,
        });

        expect(result.contentType).toBe('application/x-yaml; charset=utf-8');
        expect(result.headers['X-MiSub-Template-Mode']).toBe('clash-yaml-profile');
        expect(result.content).toContain('proxy-groups:');
        expect(result.content).toContain('name: 🚀 节点选择');
        expect(result.content).toContain('name: 🇭🇰 香港');
        expect(result.content).toContain('rule-providers:');
        expect(result.content).toContain('RULE-SET,AI,🚀 节点选择');
        expect(result.content).toContain('proxies:');
        expect(result.content).toContain('name: 🇭🇰 HK-01');
        expect(result.content).not.toContain('metadata:');
    });

    it('renders wireguard local addresses as string ip / ipv6 in Clash YAML profile templates', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn(
                async () =>
                    new Response(
                        `
mode: rule
proxy-groups:
  - name: 🚀 节点选择
    type: select
    include-all: true
rules:
  - MATCH,🚀 节点选择
`,
                        { status: 200 }
                    )
            )
        );

        const result = await ProcessorService.renderOutput({
            targetFormat: 'clash',
            combinedNodeList:
                'wireguard://privatekey@188.114.97.82:2408?publickey=peerpub&address=172.16.0.2%2C2606%3A4700%3A110%3A81cf%3Aafd6%3A7564%3Ae1f3%3A2827#WG-01',
            subName: 'WG',
            config: { UpdateInterval: 86400 },
            builtinOptions: { ruleLevel: 'std', enableUdp: true, skipCertVerify: false },
            templateSource: { kind: 'remote', value: 'https://example.com/profile.yaml' },
            managedConfigUrl: 'https://example.com/sub?clash',
            storageAdapter,
        });

        expect(result.headers['X-MiSub-Template-Mode']).toBe('clash-yaml-profile');
        // Clash/Mihomo 的 ip / ipv6 是字符串字段；数组会让整份配置校验失败
        const wg = yaml.load(result.content).proxies.find((proxy) => proxy.type === 'wireguard');
        expect(wg.ip).toBe('172.16.0.2');
        expect(wg.ipv6).toBe('2606:4700:110:81cf:afd6:7564:e1f3:2827');
    });

    it('materializes YAML chain declarations as node-level dialer-proxy for Meta output', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => new Response(YAML_CHAIN_TEMPLATE, { status: 200 }))
        );

        const result = await ProcessorService.renderOutput({
            targetFormat: 'clash',
            combinedNodeList: TWO_NODE_LIST,
            subName: 'YAML Chain',
            config: { UpdateInterval: 86400 },
            builtinOptions: {
                ruleLevel: 'std',
                enableUdp: true,
                skipCertVerify: false,
                isMeta: true,
            },
            templateSource: { kind: 'remote', value: 'https://example.com/yaml-chain.yaml' },
            managedConfigUrl: 'https://example.com/sub?target=clash&meta=true',
            storageAdapter,
        });

        const output = yaml.load(result.content);
        const originalProxies = output.proxies.filter((proxy) => !proxy['dialer-proxy']);
        const chainedProxies = output.proxies.filter(
            (proxy) => proxy['dialer-proxy'] === '🔗 链式前置'
        );
        const entryGroup = output['proxy-groups'].find((group) => group.name === '🔗 链式前置');
        const landingGroup = output['proxy-groups'].find((group) => group.name === '🔗 链式落地');

        expect(chainedProxies).toHaveLength(originalProxies.length);
        expect(entryGroup.proxies).toEqual(originalProxies.map((proxy) => proxy.name));
        expect(entryGroup['include-all-proxies']).toBeUndefined();
        expect(landingGroup.proxies).toEqual(chainedProxies.map((proxy) => proxy.name));
        expect(output['proxy-providers']?.chainpool).toBeUndefined();
        expect(result.content).not.toContain('x-misub-chain-proxy');
        expect(result.content).not.toMatch(/underlying-proxy|type:\s*relay/);
    });

    it('keeps YAML chain groups usable without claiming dialer-proxy for ordinary output', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => new Response(YAML_CHAIN_TEMPLATE, { status: 200 }))
        );

        const result = await ProcessorService.renderOutput({
            targetFormat: 'clash',
            combinedNodeList: TWO_NODE_LIST,
            subName: 'YAML Chain',
            config: { UpdateInterval: 86400 },
            builtinOptions: {
                ruleLevel: 'std',
                enableUdp: true,
                skipCertVerify: false,
                isMeta: false,
            },
            templateSource: { kind: 'remote', value: 'https://example.com/yaml-chain.yaml' },
            managedConfigUrl: 'https://example.com/sub?target=clash',
            storageAdapter,
        });

        const output = yaml.load(result.content);
        const originalNames = output.proxies.map((proxy) => proxy.name);
        const landingGroup = output['proxy-groups'].find((group) => group.name === '🔗 链式落地');

        expect(output.proxies).toHaveLength(2);
        expect(output.proxies.every((proxy) => !proxy['dialer-proxy'])).toBe(true);
        expect(landingGroup.proxies).toEqual(originalNames);
        expect(result.content).not.toContain('x-misub-chain-proxy');
    });

    it('detects Clash YAML profile templates by structure instead of treating them as ini templates', () => {
        expect(
            isClashYamlProfileTemplate(`
proxy-groups:
  - name: 🚀 节点选择
    type: select
rules:
  - MATCH,🚀 节点选择
`)
        ).toBe(true);
        expect(isClashYamlProfileTemplate('[Proxy Group]\nProxy = select, A')).toBe(false);
    });

    it('passes userAgent into builtin generator so Hiddify profile rendering omits rule providers', async () => {
        const result = await ProcessorService.renderOutput({
            targetFormat: 'clash',
            combinedNodeList: NODE_LIST,
            subName: 'Hiddify Test',
            config: { UpdateInterval: 86400 },
            builtinOptions: {
                ruleLevel: 'std',
                userAgent: 'HiddifyNext/4.1.1 (android) like ClashMeta v2ray sing-box',
                searchParams: new URLSearchParams(''),
            },
            templateSource: { kind: 'none', value: '' },
            managedConfigUrl: '',
            storageAdapter,
        });

        expect(result.contentType).toBe('application/x-yaml; charset=utf-8');
        expect(result.content).toContain('proxies:');
        expect(result.content).not.toContain('rule-providers:');
        expect(result.content).not.toContain('RULE-SET,');
        expect(result.content).toContain('MATCH,🚀 节点选择');
    });

    it('ignores ini templates for Hiddify Clash rendering to keep conservative compatibility output', async () => {
        const result = await ProcessorService.renderOutput({
            targetFormat: 'clash',
            combinedNodeList: NODE_LIST,
            subName: 'Hiddify Test',
            config: { UpdateInterval: 86400 },
            builtinOptions: {
                ruleLevel: 'std',
                userAgent: 'HiddifyNext/4.1.1 (android) like ClashMeta v2ray sing-box',
                hiddifyCompatible: true,
                searchParams: new URLSearchParams(''),
            },
            templateSource: { kind: 'remote', value: 'https://example.com/template.ini' },
            managedConfigUrl: '',
            storageAdapter,
        });

        expect(fetch).not.toHaveBeenCalled();
        expect(result.content).toContain('proxies:');
        expect(result.content).not.toContain('name: MyGroup');
        expect(result.content).not.toContain('rule-providers:');
        expect(result.content).not.toContain('RULE-SET,');
        expect(result.content).toContain('MATCH,🚀 节点选择');
    });

    it('preserves managed config header for builtin quanx output', async () => {
        const result = await ProcessorService.renderOutput({
            targetFormat: 'quanx',
            combinedNodeList: NODE_LIST,
            subName: 'Demo',
            config: { UpdateInterval: 86400 },
            builtinOptions: { ruleLevel: 'std', skipCertVerify: false, enableUdp: false },
            managedConfigUrl: 'https://example.com/sub?target=quanx&builtin=1',
            storageAdapter,
        });

        expect(result.content).toContain(
            '#!MANAGED-CONFIG https://example.com/sub?target=quanx&builtin=1 interval=86400 strict=false'
        );
        expect(result.content).toContain('[general]');
        expect(result.content).toContain('[dns]');
    });
});
