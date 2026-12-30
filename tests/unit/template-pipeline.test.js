import { describe, it, expect } from 'vitest';
import yaml from 'js-yaml';
import { parseIniTemplate } from '../../functions/modules/subscription/template-parsers/ini-template-parser.js';
import { renderClashFromTemplateModel } from '../../functions/modules/subscription/template-renderers/render-clash.js';
import {
    renderClashFromIniTemplate,
    renderLoonFromIniTemplate,
    renderQuanxFromIniTemplate,
    renderSingboxFromIniTemplate,
    renderSurgeFromIniTemplate,
} from '../../functions/modules/subscription/template-pipeline.js';
import { getBuiltinTemplate } from '../../functions/modules/subscription/builtin-template-registry.js';
import { PINNED_RULE_REVISIONS } from '../../functions/modules/subscription/builtin-rules-provider.js';

const SS2022_V2RAY_PLUGIN_NODE =
    'ss://MjAyMi1ibGFrZTMtYWVzLTI1Ni1nY206TldSak1UVmxNVFZtTWpnMU5HRTVaRGsxT1dJd1pUUm1ZbVJrTnpkaU5qTT0@cf.090227.xyz:8080?plugin=v2ray-plugin%3Bmode%3Dwebsocket%3Bhost%3Dss.2227tsj.workers.dev%3Bpath%3D%2F%3Fenc%5C%3D2022-blake3-aes-256-gcm%3Bmux%3D0#2022-blake3-aes-256-gcm';

describe('Template pipeline', () => {
    it('uses current DNS server objects in sing-box templates', () => {
        const rendered = renderSingboxFromIniTemplate(
            `
[Proxy Group]
节点选择 = select, Trojan WS, DIRECT

[Rule]
MATCH,节点选择
        `,
            {
                proxies: [
                    {
                        name: 'Trojan WS',
                        type: 'trojan',
                        server: 'trojan.example.com',
                        port: 443,
                        password: 'secret',
                        network: 'ws',
                        'ws-opts': { path: '/ws', headers: { Host: 'edge.example.com' } },
                    },
                ],
            }
        );
        const parsed = JSON.parse(rendered);
        const trojan = parsed.outbounds.find((outbound) => outbound.tag === 'Trojan WS');

        expect(parsed.dns.servers).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ type: 'udp', server: '223.5.5.5', server_port: 53 }),
            ])
        );
        expect(parsed.dns.rules).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    rule_set: ['geosite-cn'],
                    action: 'route',
                    server: 'dns-cn-1',
                }),
            ])
        );
        expect(parsed.route.rule_set).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ tag: 'geosite-cn', type: 'remote', format: 'binary' }),
            ])
        );
        expect(parsed.dns.servers.every((server) => !Object.hasOwn(server, 'address'))).toBe(true);
        expect(trojan).toBeDefined();
    });

    it('switches every template rule set download field by sing-box version', () => {
        const template = `
ruleset=节点选择,https://example.com/custom-rules.srs
[Proxy Group]
节点选择 = select, HK-01, DIRECT

[Rule]
GEOIP,CN,DIRECT
GEOSITE,google,节点选择
MATCH,节点选择
        `;
        const options = {
            proxies: [
                {
                    name: 'HK-01',
                    type: 'trojan',
                    server: '1.1.1.1',
                    port: 443,
                    password: 'test-password',
                },
            ],
        };
        const modern = JSON.parse(renderSingboxFromIniTemplate(template, options));
        const legacy = JSON.parse(
            renderSingboxFromIniTemplate(template, { ...options, singboxLegacy: true })
        );

        // DNS geosite-cn、模板远程规则集、geoip/geosite 隐含规则集都应覆盖。
        expect(modern.route.rule_set.map((ruleSet) => ruleSet.tag)).toEqual(
            expect.arrayContaining(['geosite-cn', 'geoip-cn', 'geosite-google'])
        );
        expect(modern.route.rule_set.length).toBeGreaterThanOrEqual(4);
        expect(
            modern.route.rule_set.every(
                (ruleSet) =>
                    ruleSet.http_client?.detour === '🌐 DNS 出口' &&
                    !Object.hasOwn(ruleSet, 'download_detour')
            )
        ).toBe(true);
        expect(legacy.route.rule_set).toHaveLength(modern.route.rule_set.length);
        expect(
            legacy.route.rule_set.every(
                (ruleSet) =>
                    ruleSet.download_detour === '🌐 DNS 出口' &&
                    !Object.hasOwn(ruleSet, 'http_client')
            )
        ).toBe(true);
    });

    it('uses SIP003 v2ray-plugin fields instead of an invalid Shadowsocks transport', () => {
        const rendered = renderSingboxFromIniTemplate(
            `
[Proxy Group]
节点选择 = select, SS2022, DIRECT

[Rule]
MATCH,节点选择
        `,
            { nodeList: SS2022_V2RAY_PLUGIN_NODE }
        );
        const parsed = JSON.parse(rendered);
        const ssNode = parsed.outbounds.find((outbound) => outbound.type === 'shadowsocks');

        expect(ssNode?.plugin).toBe('v2ray-plugin');
        expect(ssNode?.plugin_opts).toBe(
            'mode=websocket;host=ss.2227tsj.workers.dev;path=/?enc=2022-blake3-aes-256-gcm'
        );
        expect(ssNode?.transport).toBeUndefined();
    });

    it('should parse limited ini template into unified model', () => {
        const model = parseIniTemplate(
            `
[Proxy Group]
节点选择 = select, HK-01, JP-01, DIRECT
自动选择 = url-test, HK-01, JP-01, url=http://www.gstatic.com/generate_204, interval=300

[Rule]
DOMAIN-SUFFIX,google.com,节点选择
GEOIP,CN,DIRECT
MATCH,节点选择
        `,
            {
                fileName: 'Demo',
                targetFormat: 'clash',
            }
        );

        expect(model.groups).toHaveLength(2);
        expect(model.rules).toHaveLength(3);
        expect(model.groups[0].name).toBe('节点选择');
        expect(model.rules[2].type).toBe('match');
    });

    it('should render clash yaml from limited ini template', () => {
        const rendered = renderClashFromIniTemplate(
            `
[Proxy Group]
节点选择 = select, HK-01, JP-01, DIRECT

[Rule]
DOMAIN-SUFFIX,google.com,节点选择
MATCH,节点选择
        `,
            {
                proxies: [
                    {
                        name: 'HK-01',
                        type: 'trojan',
                        server: '1.1.1.1',
                        port: 443,
                        password: 'pass',
                    },
                    {
                        name: 'JP-01',
                        type: 'trojan',
                        server: '2.2.2.2',
                        port: 443,
                        password: 'pass',
                    },
                ],
                managedConfigUrl: 'https://example.com/sub',
            }
        );

        const parsed = yaml.load(rendered);
        expect(parsed['proxy-groups'][0].name).toBe('节点选择');
        expect(parsed.rules).toContain('MATCH,节点选择');
        expect(parsed.profile['subscription-url']).toBe('https://example.com/sub');
    });

    it('should exclude DIRECT from auto-select groups when rendering templates', () => {
        const rendered = renderClashFromIniTemplate(
            `
[Proxy Group]
节点选择 = select, 自动选择, DIRECT
自动选择 = url-test, HK-01, JP-01, DIRECT

[Rule]
MATCH,节点选择
        `,
            {
                proxies: [
                    {
                        name: 'HK-01',
                        type: 'trojan',
                        server: '1.1.1.1',
                        port: 443,
                        password: 'pass',
                    },
                    {
                        name: 'JP-01',
                        type: 'trojan',
                        server: '2.2.2.2',
                        port: 443,
                        password: 'pass',
                    },
                ],
            }
        );

        const parsed = yaml.load(rendered);
        const autoSelectGroup = parsed['proxy-groups'].find((group) => group.name === '自动选择');
        expect(autoSelectGroup.proxies).toEqual(['HK-01', 'JP-01']);
        expect(autoSelectGroup.proxies).not.toContain('DIRECT');
    });

    it('adds fail-closed AI service groups without changing a normal Main group', () => {
        const rendered = renderClashFromIniTemplate(
            `
[Proxy Group]
Main = select, HK-01, DIRECT

[Rule]
MATCH,Main
        `,
            {
                proxies: [
                    {
                        name: 'HK-01',
                        type: 'trojan',
                        server: '1.1.1.1',
                        port: 443,
                        password: 'pass',
                    },
                ],
            }
        );

        const parsed = yaml.load(rendered);
        const aiGroups = parsed['proxy-groups'].filter((group) =>
            String(group.name).startsWith('🤖')
        );
        expect(aiGroups.length).toBeGreaterThan(3);
        expect(aiGroups.every((group) => !group.proxies.includes('DIRECT'))).toBe(true);
        expect(parsed['proxy-groups'].find((group) => group.name === 'Main').proxies).toContain(
            'DIRECT'
        );
        expect(parsed.rules).toContain('DOMAIN-SUFFIX,anthropic.com,🤖 Claude');
    });

    it('should keep Clash template relay-like groups as plain select without dialer-proxy', () => {
        const rendered = renderClashFromIniTemplate(
            `
[Proxy Group]
🔗 链式代理 = select, 入口节点, HK-01, DIRECT
入口节点 = select, HK-01, DIRECT

[Rule]
MATCH,🔗 链式代理
        `,
            {
                proxies: [
                    {
                        name: 'HK-01',
                        type: 'trojan',
                        server: '1.1.1.1',
                        port: 443,
                        password: 'pass',
                    },
                ],
            }
        );

        const parsed = yaml.load(rendered);
        const relayLikeGroup = parsed['proxy-groups'].find((group) => group.name === '🔗 链式代理');
        expect(relayLikeGroup.type).toBe('select');
        expect(relayLikeGroup.proxies).toEqual(['入口节点', 'HK-01', 'DIRECT']);
        expect(relayLikeGroup['dialer-proxy']).toBeUndefined();
    });

    it('should merge duplicate proxy groups with the same name before rendering', () => {
        const rendered = renderClashFromIniTemplate(
            `
[Proxy Group]
节点选择 = select, HK-01
节点选择 = select, JP-01, DIRECT
自动选择 = url-test, HK-01, JP-01

[Rule]
MATCH,节点选择
        `,
            {
                proxies: [
                    {
                        name: 'HK-01',
                        type: 'trojan',
                        server: '1.1.1.1',
                        port: 443,
                        password: 'pass',
                    },
                    {
                        name: 'JP-01',
                        type: 'trojan',
                        server: '2.2.2.2',
                        port: 443,
                        password: 'pass',
                    },
                ],
            }
        );

        const parsed = yaml.load(rendered);
        const selectGroups = parsed['proxy-groups'].filter((group) => group.name === '节点选择');
        expect(selectGroups).toHaveLength(1);
        expect(selectGroups[0].proxies).toContain('HK-01');
        expect(selectGroups[0].proxies).toContain('JP-01');
        expect(selectGroups[0].proxies).toContain('DIRECT');
    });

    it('should parse builtin ACL4SSR custom template registry entry', () => {
        const builtinTemplate = getBuiltinTemplate('clash_acl4ssr_full');
        const model = parseIniTemplate(builtinTemplate.content, {
            fileName: 'ACL4SSR',
            targetFormat: 'clash',
        });

        expect(model.groups.length).toBeGreaterThan(10);
        expect(model.rules.some((rule) => rule.type === 'rule-set')).toBe(true);
        expect(model.groups.some((group) => group.name === '🚀 节点选择')).toBe(true);
    });

    it('omits Clash-only VMess udp_relay_mode from sing-box template output', () => {
        const vmessConfig = btoa(
            JSON.stringify({
                v: '2',
                ps: 'VMessNode',
                add: 'vmess.example.com',
                port: '443',
                id: 'safe-uuid',
                aid: '0',
                net: 'tcp',
                type: 'none',
                tls: '',
            })
        );
        const rendered = renderSingboxFromIniTemplate(
            '[Proxy Group]\\nNode = select, VMessNode\\n[Rule]\\nMATCH,Node',
            {
                nodeList: `vmess://${vmessConfig}`,
                targetFormat: 'singbox',
            }
        );
        const parsed = JSON.parse(rendered);
        const vmess = parsed.outbounds.find((outbound) => outbound.tag === 'VMessNode');
        expect(vmess?.udp_relay_mode).toBeUndefined();
    });

    it('omits Clash-only TUIC udp_relay_mode from sing-box template output', () => {
        const rendered = renderSingboxFromIniTemplate(
            '[Proxy Group]\\nNode = select, TUICNode\\n[Rule]\\nMATCH,Node',
            {
                proxies: [
                    {
                        name: 'TUICNode',
                        type: 'tuic',
                        server: 'tuic.example.com',
                        port: 443,
                        uuid: 'safe-uuid',
                        password: 'safe-pass',
                        'udp-relay-mode': 'native',
                    },
                ],
                targetFormat: 'singbox',
            }
        );
        const parsed = JSON.parse(rendered);
        const tuic = parsed.outbounds.find((outbound) => outbound.tag === 'TUICNode');
        expect(tuic?.udp_relay_mode).toBeUndefined();
    });
    it('should render sing-box json from ACL4SSR custom template', () => {
        const builtinTemplate = getBuiltinTemplate('clash_acl4ssr_full');
        const rendered = renderSingboxFromIniTemplate(builtinTemplate.content, {
            nodeList: [
                'trojan://password@1.2.3.4:443#HK-01',
                'vmess://eyJ2IjoiMiIsInBzIjoiSlAtMDEiLCJhZGQiOiIxLjIuMy41IiwicG9ydCI6IjQ0MyIsImlkIjoidXVpZC0xMjM0IiwiYWlkIjoiMCIsIm5ldCI6IndzIiwidHlwZSI6Im5vbmUiLCJob3N0IjoiZXhhbXBsZS5jb20iLCJwYXRoIjoiL3dzIiwidGxzIjoidGxzIn0',
            ].join('\n'),
            targetFormat: 'singbox',
        });
        const parsed = JSON.parse(rendered);

        expect(Array.isArray(parsed.outbounds)).toBe(true);
        expect(parsed.outbounds.some((outbound) => outbound.tag === '🚀 节点选择')).toBe(true);
        expect(parsed.outbounds.some((outbound) => outbound.tag === '🇭🇰 HK-01')).toBe(true);
        expect(
            parsed.outbounds.some(
                (outbound) => outbound.tag === '🇯🇵 JP-01' && outbound.type === 'vmess'
            )
        ).toBe(true);
        expect(Array.isArray(parsed.route.rule_set)).toBe(true);
        expect(parsed.route.rule_set.length).toBeGreaterThan(0);
        const aclRuleSets = parsed.route.rule_set.filter((ruleSet) =>
            String(ruleSet.url).endsWith('.list')
        );
        expect(aclRuleSets.length).toBeGreaterThan(0);
        expect(aclRuleSets.every((ruleSet) => ruleSet.format === 'source')).toBe(true);
    });

    it('should render surge config sections from ACL4SSR custom template', () => {
        const builtinTemplate = getBuiltinTemplate('clash_acl4ssr_full');
        const rendered = renderSurgeFromIniTemplate(builtinTemplate.content, {
            nodeList: [
                'trojan://password@1.2.3.4:443#HK-01',
                'ss://YWVzLTEyOC1nY206cGFzc3dvcmQ=@1.2.3.5:8388#JP-01',
            ].join('\n'),
            targetFormat: 'surge&ver=4',
        });

        expect(rendered).toContain('[Proxy]');
        expect(rendered).toContain('[Proxy Group]');
        expect(rendered).toContain('[Rule]');
        expect(rendered).toContain('🚀 节点选择 = select');
    });

    it('resolves ACL4SSR regex filters to explicit Surge policy group members', () => {
        const template = [
            '[custom]',
            'custom_proxy_group=Auto`url-test`^(?!.*FREE).*`http://www.gstatic.com/generate_204`300,,50',
            'custom_proxy_group=Fallback`fallback`[]JP-01`^(?!.*FREE).*`http://www.gstatic.com/generate_204`300,,50',
            'custom_proxy_group=Balance`load-balance`.*US.*`http://www.gstatic.com/generate_204`300,,50',
            'custom_proxy_group=PlainAuto`url-test`[]JP-01`[]US-01`http://www.gstatic.com/generate_204`300,,50',
            'custom_proxy_group=PlainBalance`load-balance`[]US-01`[]JP-01',
            'custom_proxy_group=Manual`select`[]JP-01`[]DIRECT',
        ].join('\n');
        const rendered = renderSurgeFromIniTemplate(template, {
            proxies: [
                { name: 'US-01', type: 'trojan', server: '1.2.3.4', port: 443, password: 'test' },
                { name: 'JP-01', type: 'trojan', server: '1.2.3.5', port: 443, password: 'test' },
                {
                    name: 'FREE-US-01',
                    type: 'trojan',
                    server: '1.2.3.6',
                    port: 443,
                    password: 'test',
                },
            ],
            targetFormat: 'surge',
            ruleLevel: 'none',
            customDnsOverride: 'test-dns',
        });

        expect(rendered).toContain(
            'Auto = url-test, US-01, JP-01, url=http://www.gstatic.com/generate_204, interval=300, tolerance=50'
        );
        expect(rendered).toContain(
            'Fallback = fallback, JP-01, US-01, url=http://www.gstatic.com/generate_204, interval=300, tolerance=50'
        );
        expect(rendered).toContain(
            'Balance = load-balance, US-01, FREE-US-01, url=http://www.gstatic.com/generate_204, interval=300'
        );
        expect(rendered).toContain(
            'PlainAuto = url-test, JP-01, US-01, url=http://www.gstatic.com/generate_204, interval=300, tolerance=50'
        );
        expect(rendered).toContain('PlainBalance = load-balance, US-01, JP-01');
        expect(rendered).toContain('Manual = select, JP-01, DIRECT');
        expect(rendered).not.toContain('policy-path=');
    });

    it('should render wireguard local addresses as string ip / ipv6 in clash output', () => {
        // Clash/Mihomo 的 ip / ipv6 是字符串字段；数组会让整份配置校验失败
        const nodeList =
            'wireguard://privatekey@188.114.97.82:2408?publickey=peerpub&address=172.16.0.2%2C2606%3A4700%3A110%3A81cf%3Aafd6%3A7564%3Ae1f3%3A2827#WG-01';
        const template = `
[Proxy Group]
节点选择 = select, WG-01, DIRECT

[Rule]
MATCH,节点选择
        `;

        const clash = yaml.load(
            renderClashFromIniTemplate(template, { nodeList, targetFormat: 'clash' })
        );
        const clashWg = clash.proxies.find((proxy) => proxy.type === 'wireguard');
        expect(clashWg.ip).toBe('172.16.0.2');
        expect(clashWg.ipv6).toBe('2606:4700:110:81cf:afd6:7564:e1f3:2827');

        // sing-box 的 local_address 是列表，多地址形状应保持不变
        const singbox = JSON.parse(
            renderSingboxFromIniTemplate(template, { nodeList, targetFormat: 'singbox' })
        );
        const singboxWg = singbox.outbounds.find((outbound) => outbound.type === 'wireguard');
        expect(singboxWg.local_address).toEqual([
            '172.16.0.2',
            '2606:4700:110:81cf:afd6:7564:e1f3:2827',
        ]);
    });

    it('should render loon and quanx config sections from ACL4SSR custom template', () => {
        const builtinTemplate = getBuiltinTemplate('clash_acl4ssr_full');
        const nodeList = [
            'trojan://password@1.2.3.4:443#HK-01',
            'ss://YWVzLTEyOC1nY206cGFzc3dvcmQ=@1.2.3.5:8388#JP-01',
            'vmess://eyJ2IjoiMiIsInBzIjoiVVMtMDEiLCJhZGQiOiIxLjIuMy42IiwicG9ydCI6IjQ0MyIsImlkIjoidXVpZC01Njc4IiwiYWlkIjoiMCIsIm5ldCI6IndzIiwiaG9zdCI6ImV4YW1wbGUuY29tIiwicGF0aCI6Ii93cyIsInRscyI6InRscyJ9',
            'vless://uuid-9999@1.2.3.7:443?security=reality&type=grpc&serviceName=edge&pbk=testpublickey&sid=abcd&sni=example.com#SG-01',
            'wireguard://privatekey@1.2.3.8:51820?publickey=peerpub&reserved=1,2,3&address=172.16.0.2/32#WG-01',
        ].join('\n');

        const loonRendered = renderLoonFromIniTemplate(builtinTemplate.content, {
            nodeList,
            targetFormat: 'loon',
        });
        const quanxRendered = renderQuanxFromIniTemplate(builtinTemplate.content, {
            nodeList,
            targetFormat: 'quanx',
        });
        const surgeRendered = renderSurgeFromIniTemplate(builtinTemplate.content, {
            nodeList,
            targetFormat: 'surge&ver=4',
        });

        expect(loonRendered).toContain('[Proxy]');
        expect(loonRendered).toContain('[Proxy Group]');
        expect(loonRendered).toContain('[Rule]');
        expect(loonRendered).toContain('SG-01 = vless');
        expect(loonRendered).toContain('grpc-service-name=edge');
        expect(loonRendered).toContain('reality=true');
        expect(loonRendered).toContain('WG-01 = wireguard');
        expect(loonRendered).toContain(
            `https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/${PINNED_RULE_REVISIONS.ACL4SSR}/Clash/Ruleset/OpenAi.list, policy=🤖 AI 服务, enabled=true`
        );
        expect(loonRendered).toContain('🚀 节点选择 = select');
        expect(quanxRendered).toContain('[server_local]');
        expect(quanxRendered).toContain('[policy]');
        expect(quanxRendered).toContain('[filter_remote]');
        expect(quanxRendered).toContain('[filter_local]');
        expect(quanxRendered).toContain(
            'vmess=1.2.3.6:443, method=none, password=uuid-5678, obfs=wss, obfs-uri=/ws, obfs-host=example.com, tag=🇺🇸 US-01'
        );
        expect(quanxRendered).not.toContain(
            'vmess=1.2.3.6:443, method=none, password=uuid-5678, obfs=ws,'
        );
        expect(quanxRendered).toContain(
            `filter_remote, https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/${PINNED_RULE_REVISIONS.ACL4SSR}/Clash/Ruleset/OpenAi.list, tag=🤖 AI 服务, force-policy=🤖 AI 服务, update-interval=86400, enabled=true`
        );
        expect(quanxRendered).toContain('static=🚀 节点选择');
        expect(surgeRendered).toContain('🇸🇬 SG-01 = vless, 1.2.3.7, 443, username=uuid-9999');
        expect(surgeRendered).toContain('WG-01 = wireguard');
        expect(surgeRendered).toContain(
            `RULE-SET,https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/${PINNED_RULE_REVISIONS.ACL4SSR}/Clash/Ruleset/OpenAi.list,🤖 AI 服务`
        );
        expect(surgeRendered).toContain('🚀 节点选择 = select');
    });

    it('should render Loon vmess and trojan proxies with compatible syntax', () => {
        const loonRendered = renderLoonFromIniTemplate(
            `
[Proxy]
custom_proxy_group=TestGroup`,
            {
                nodeList: [
                    'vmess://eyJ2IjoiMiIsInBzIjoiVk1FU1MtV1MiLCJhZGQiOiJzYWFzLnNpbi5mYW4iLCJwb3J0IjoiNDQzIiwiaWQiOiIwYTRhMGJhMS1iZjAyLTQyOTgtYmYxNi0xOWExZjg2MzkzZmEiLCJhaWQiOiIwIiwic2N5IjoiYXV0byIsIm5ldCI6IndzIiwidHlwZSI6Im5vbmUiLCJob3N0Ijoia3lqcC5zdG9vLnVzLmNpIiwicGF0aCI6Ii92bWVzcy1hcmdvP2VkPTI1NjAiLCJ0bHMiOiJ0bHMiLCJzbmkiOiJreWpwLnN0b28udXMuY2kiLCJmcCI6ImZpcmVmb3gifQ==',
                    'trojan://0a4a0ba1-bf02-4298-bf16-19a1f86393fa@saas.sin.fan:443?security=tls&sni=kyjp.stoo.us.ci&fp=firefox&insecure=0&allowInsecure=0&type=ws&host=kyjp.stoo.us.ci&path=%2Ftrojan-argo%3Fed%3D2560#Trojan-WS',
                ].join('\n'),
                targetFormat: 'loon',
            }
        );

        expect(loonRendered).toContain(
            'VMESS-WS = vmess, saas.sin.fan, 443, auto, "0a4a0ba1-bf02-4298-bf16-19a1f86393fa", 0, over-tls=true, transport=ws, path=/vmess-argo?ed=2560, host=kyjp.stoo.us.ci, sni=kyjp.stoo.us.ci'
        );
        expect(loonRendered).toContain(
            'Trojan-WS = trojan, saas.sin.fan, 443, 0a4a0ba1-bf02-4298-bf16-19a1f86393fa, transport=ws, path=/trojan-argo?ed=2560, host=kyjp.stoo.us.ci, sni=kyjp.stoo.us.ci'
        );
        expect(loonRendered).not.toContain(', tls=true');
        expect(loonRendered).not.toContain('password=0a4a0ba1-bf02-4298-bf16-19a1f86393fa');
    });

    it('should render Loon vless ws with path host and over-tls syntax', () => {
        const loonRendered = renderLoonFromIniTemplate(
            `
[Proxy]
custom_proxy_group=TestGroup`,
            {
                nodeList:
                    'vless://0a4a0ba1-bf02-4298-bf16-19a1f86393fa@saas.sin.fan:443?encryption=none&security=tls&sni=kyjp.stoo.us.ci&fp=firefox&insecure=0&allowInsecure=0&type=ws&host=kyjp.stoo.us.ci&path=%2Fvless-argo%3Fed%3D2560#VLESS-WS',
                targetFormat: 'loon',
            }
        );

        expect(loonRendered).toContain(
            'VLESS-WS = vless, saas.sin.fan, 443, 0a4a0ba1-bf02-4298-bf16-19a1f86393fa, transport=ws, path=/vless-argo?ed=2560, host=kyjp.stoo.us.ci, over-tls=true, sni=kyjp.stoo.us.ci'
        );
        expect(loonRendered).not.toContain(', tls=true');
    });

    it('should render Loon anytls syntax', () => {
        const loonRendered = renderLoonFromIniTemplate(
            `
[Proxy]
custom_proxy_group=TestGroup`,
            {
                nodeList:
                    'anytls://9d6c62f6-e38d-4146-ab3e-d40568555f89@156.239.232.67:443/?sni=xkhkfree.99887766.best&alpn=h2%2Ch3&allowInsecure=1#AnyTLS-HK',
                targetFormat: 'loon',
            }
        );

        expect(loonRendered).toContain(
            'AnyTLS-HK = anytls, 156.239.232.67, 443, 9d6c62f6-e38d-4146-ab3e-d40568555f89, sni=xkhkfree.99887766.best, alpn=h2,h3, skip-cert-verify=true'
        );
    });

    it('should render Surge tuic syntax for sample nodes', () => {
        const surgeRendered = renderSurgeFromIniTemplate(
            `
[Proxy]
custom_proxy_group=TestGroup`,
            {
                nodeList:
                    'tuic://a276f4e4-08b4-4a03-bfe8-f36ef17ad133:a276f4e4-08b4-4a03-bfe8-f36ef17ad133@5.45.102.158:39689?congestion_control=bbr&udp_relay_mode=native&alpn=h3&sni=www.bing.com&allow_insecure=1&allowInsecure=1#TUIC-Surge',
                targetFormat: 'surge&ver=4',
            }
        );

        expect(surgeRendered).toContain(
            'TUIC-Surge = tuic, 5.45.102.158, 39689, token=a276f4e4-08b4-4a03-bfe8-f36ef17ad133:a276f4e4-08b4-4a03-bfe8-f36ef17ad133, sni=www.bing.com, congestion-control=bbr, udp-relay=true, alpn=h3, skip-cert-verify=true'
        );
    });

    it('should render vless nodes in Surge configs', () => {
        const surgeRendered = renderSurgeFromIniTemplate(
            `
[Proxy]
custom_proxy_group=TestGroup`,
            {
                nodeList:
                    'vless://uuid-9999@1.2.3.7:443?security=reality&type=grpc&serviceName=edge&pbk=testpublickey&sid=abcd&sni=example.com#SG-01',
                targetFormat: 'surge&ver=4',
            }
        );

        expect(surgeRendered).toContain('🇸🇬 SG-01 = vless, 1.2.3.7, 443, username=uuid-9999');
        expect(surgeRendered).toContain('reality-public-key=testpublickey');
        expect(surgeRendered).toContain('reality-short-id=abcd');
        expect(surgeRendered).toContain('grpc=true');
        expect(surgeRendered).toContain('grpc-service-name=edge');
    });

    it('should render QuanX DNS using syntax accepted by Quantumult X', () => {
        const quanxRendered = renderQuanxFromIniTemplate(
            `
[Proxy]
custom_proxy_group=TestGroup`,
            {
                nodeList: 'trojan://password@1.2.3.4:443#HK-01',
                targetFormat: 'quanx',
            }
        );

        expect(quanxRendered).toContain('[dns]');
        expect(quanxRendered).toContain('no-ipv6');
        expect(quanxRendered).toContain('server = 223.5.5.5');
        expect(quanxRendered).toContain('server = 114.114.114.114');
        expect(quanxRendered).not.toContain('prefer-ipv4=true');
        expect(quanxRendered).not.toContain('server=223.5.5.5');
    });

    it('should render QuanX tuic and anytls syntax while skipping unsupported hysteria2', () => {
        const quanxRendered = renderQuanxFromIniTemplate(
            `
[Proxy]
custom_proxy_group=TestGroup`,
            {
                nodeList: [
                    'hysteria2://a276f4e4-08b4-4a03-bfe8-f36ef17ad133@5.45.102.158:11416?security=tls&alpn=h3&insecure=1&mport=&sni=www.bing.com#HY2-QX',
                    'tuic://a276f4e4-08b4-4a03-bfe8-f36ef17ad133:a276f4e4-08b4-4a03-bfe8-f36ef17ad133@5.45.102.158:39689?congestion_control=bbr&udp_relay_mode=native&alpn=h3&sni=www.bing.com&allow_insecure=1&allowInsecure=1#TUIC-QX',
                    'anytls://9d6c62f6-e38d-4146-ab3e-d40568555f89@156.239.232.67:443/?sni=xkhkfree.99887766.best&alpn=h2%2Ch3&allowInsecure=1#AnyTLS-QX',
                ].join('\n'),
                targetFormat: 'quanx',
            }
        );

        expect(quanxRendered).not.toContain('hysteria2=');
        expect(quanxRendered).toContain(
            'tuic=5.45.102.158:39689, a276f4e4-08b4-4a03-bfe8-f36ef17ad133, a276f4e4-08b4-4a03-bfe8-f36ef17ad133, sni=www.bing.com, congestion-controller=bbr, udp-relay=native, alpn=h3, tls-verification=false, tag=🌍 TUIC-QX'
        );
        expect(quanxRendered).toContain(
            'anytls=156.239.232.67:443, password=9d6c62f6-e38d-4146-ab3e-d40568555f89, over-tls=true, tls-verification=false, tls-host=xkhkfree.99887766.best, fast-open=false, udp-relay=true, tag=🌍 AnyTLS-QX'
        );
    });

    it('should render QuanX VLESS TLS, REALITY and XTLS Vision syntax from templates', () => {
        const quanxRendered = renderQuanxFromIniTemplate(
            `
[Proxy]
custom_proxy_group=TestGroup`,
            {
                nodeList: [
                    'vless://11111111-1111-4111-8111-111111111111@tls.example.com:443?security=tls&sni=tls.example.com&type=tcp#VLESS-TLS',
                    'vless://22222222-2222-4222-8222-222222222222@reality.example.com:443?security=reality&sni=addons.mozilla.org&pbk=testpublickey&sid=abcdef&type=tcp#VLESS-Reality',
                    'vless://33333333-3333-4333-8333-333333333333@vision.example.com:443?security=tls&sni=vision.example.com&flow=xtls-rprx-vision&type=tcp#VLESS-Vision',
                ].join('\n'),
                targetFormat: 'quanx',
            }
        );

        expect(quanxRendered).toContain(
            'vless=tls.example.com:443, password=11111111-1111-4111-8111-111111111111, method=none, obfs=over-tls, obfs-host=tls.example.com, tag=🌍 VLESS-TLS'
        );
        expect(quanxRendered).toContain(
            'vless=reality.example.com:443, password=22222222-2222-4222-8222-222222222222, method=none, obfs=over-tls, obfs-host=addons.mozilla.org, reality-base64-pubkey=testpublickey, reality-hex-shortid=abcdef, tag=🌍 VLESS-Reality'
        );
        expect(quanxRendered).toContain(
            'vless=vision.example.com:443, password=33333333-3333-4333-8333-333333333333, method=none, obfs=over-tls, obfs-host=vision.example.com, vless-flow=xtls-rprx-vision, tag=🌍 VLESS-Vision'
        );
        expect(quanxRendered).not.toContain('over-tls=true');
        expect(quanxRendered).not.toContain('tls-host=vision.example.com');
    });

    it('should render QuanX vmess ws tls tag at the end in template output', () => {
        const vmessConfig = Buffer.from(
            JSON.stringify({
                v: '2',
                ps: 'VMESS 节点',
                add: 'ip.sb',
                port: '443',
                id: '6f4e029b-099f-45f6-afd2-33f0e8f86f15',
                aid: '0',
                scy: 'auto',
                net: 'ws',
                type: 'none',
                host: 'gbwarp.owg.dpdns.org',
                path: '/vmess-argo?ed=2560',
                tls: 'tls',
                sni: 'gbwarp.owg.dpdns.org',
            })
        ).toString('base64');
        const quanxRendered = renderQuanxFromIniTemplate(`[Proxy]`, {
            nodeList: `vmess://${vmessConfig}`,
            targetFormat: 'quanx',
        });
        const line = quanxRendered.split('\n').find((item) => item.startsWith('vmess='));

        expect(line).toBe(
            'vmess=ip.sb:443, method=none, password=6f4e029b-099f-45f6-afd2-33f0e8f86f15, obfs=wss, obfs-uri=/vmess-argo?ed=2560, obfs-host=gbwarp.owg.dpdns.org, tag=🌍 VMESS 节点'
        );
        expect(line).not.toContain('tag=🌍 VMESS 节点, obfs=');
        expect(line).not.toContain('over-tls=true');
        expect(line).not.toContain('tls-host=');
    });

    it('should render SS2022 v2ray-plugin websocket in non-Clash template targets', () => {
        const template = `
[Proxy]
custom_proxy_group=TestGroup`;
        const surgeRendered = renderSurgeFromIniTemplate(template, {
            nodeList: SS2022_V2RAY_PLUGIN_NODE,
            targetFormat: 'surge&ver=4',
        });
        const loonRendered = renderLoonFromIniTemplate(template, {
            nodeList: SS2022_V2RAY_PLUGIN_NODE,
            targetFormat: 'loon',
        });
        const quanxRendered = renderQuanxFromIniTemplate(template, {
            nodeList: SS2022_V2RAY_PLUGIN_NODE,
            targetFormat: 'quanx',
        });
        const singboxRendered = renderSingboxFromIniTemplate(template, {
            nodeList: SS2022_V2RAY_PLUGIN_NODE,
            targetFormat: 'singbox',
        });
        const singbox = JSON.parse(singboxRendered);
        const ssOutbound = singbox.outbounds.find((outbound) => outbound.type === 'shadowsocks');

        expect(surgeRendered).toContain('encrypt-method=2022-blake3-aes-256-gcm');
        expect(surgeRendered).toContain('ws=true');
        expect(surgeRendered).toContain('ws-path=/?enc=2022-blake3-aes-256-gcm');
        expect(surgeRendered).toContain('ws-headers=Host:ss.2227tsj.workers.dev');

        expect(loonRendered).toContain('transport=ws');
        expect(loonRendered).toContain('path=/?enc=2022-blake3-aes-256-gcm');
        expect(loonRendered).toContain('host=ss.2227tsj.workers.dev');

        expect(quanxRendered).toContain('method=2022-blake3-aes-256-gcm');
        expect(quanxRendered).toContain('obfs=ws');
        expect(quanxRendered).toContain('obfs-uri=/?enc=2022-blake3-aes-256-gcm');
        expect(quanxRendered).toContain('obfs-host=ss.2227tsj.workers.dev');
        expect(quanxRendered).not.toContain('over-tls=true');

        expect(ssOutbound?.method).toBe('2022-blake3-aes-256-gcm');
        expect(ssOutbound?.plugin).toBe('v2ray-plugin');
        expect(ssOutbound?.plugin_opts).toBe(
            'mode=websocket;host=ss.2227tsj.workers.dev;path=/?enc=2022-blake3-aes-256-gcm'
        );
        expect(ssOutbound?.transport).toBeUndefined();
        expect(ssOutbound?.tls).toBeUndefined();
    });

    it('should convert ACL4SSR list rules into clash yaml providers', () => {
        const builtinTemplate = getBuiltinTemplate('clash_acl4ssr_lite');
        const rendered = renderClashFromIniTemplate(builtinTemplate.content, {
            nodeList: [
                'trojan://password@1.2.3.4:443#HK-01',
                'trojan://password@1.2.3.5:443#JP-01',
                'trojan://password@1.2.3.6:443#US-01',
            ].join('\n'),
            targetFormat: 'clash',
        });

        const parsed = yaml.load(rendered);
        const providers = parsed['rule-providers'] || {};
        const providerUrls = Object.values(providers).map((provider) => provider.url);

        expect(providerUrls.length).toBeGreaterThan(0);
        expect(
            providerUrls.some((url) =>
                String(url).includes('/Clash/Providers/Ruleset/YouTube.yaml')
            )
        ).toBe(true);
        // 国内直连规则源使用 ACL4SSR ChinaDomain（请求方地理决定 gh-proxy/raw 链路）
        expect(providerUrls.some((url) => String(url).includes('/Clash/ChinaDomain.list'))).toBe(
            true
        );
        expect(
            Object.values(providers).some(
                (provider) =>
                    provider.url.includes('/Clash/ChinaDomain.list') &&
                    provider.behavior === 'classical' &&
                    provider.format === 'text'
            )
        ).toBe(true);
        expect(
            Object.values(providers).some(
                (provider) =>
                    provider.url.includes('/Clash/BanAD.list') && provider.format === 'text'
            )
        ).toBe(true);
    });

    it('should map only ACL4SSR lists with existing provider YAML files to provider URLs', () => {
        const rendered = renderClashFromIniTemplate(
            `
[custom]
ruleset=📲 电报消息,https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Telegram.list
ruleset=🚀 节点选择,https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/ProxyGFWlist.list
ruleset=🐟 漏网之鱼,[]FINAL
custom_proxy_group=🚀 节点选择\`select\`[]DIRECT\`.*
`,
            {
                nodeList: 'trojan://password@1.2.3.4:443#HK-01',
                targetFormat: 'clash',
            }
        );

        const parsed = yaml.load(rendered);
        const providerUrls = Object.values(parsed['rule-providers'] || {}).map(
            (provider) => provider.url
        );

        expect(providerUrls).toContain(
            `https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/${PINNED_RULE_REVISIONS.ACL4SSR}/Clash/Providers/Ruleset/Telegram.yaml`
        );
        expect(providerUrls).toContain(
            `https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/${PINNED_RULE_REVISIONS.ACL4SSR}/Clash/Providers/ProxyGFWlist.yaml`
        );
    });

    it('keeps ACL4SSR root list rules inline when provider YAML files are missing', () => {
        const rendered = renderClashFromIniTemplate(
            `
[custom]
ruleset=🎯 全球直连,https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/LocalAreaNetwork.list
ruleset=🛑 广告拦截,https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/BanAD.list
ruleset=🐟 漏网之鱼,[]FINAL
custom_proxy_group=🚀 节点选择\`select\`[]DIRECT\`.*
`,
            {
                nodeList: 'trojan://password@1.2.3.4:443#HK-01',
                targetFormat: 'clash',
            }
        );

        const parsed = yaml.load(rendered);
        const providerUrls = Object.values(parsed['rule-providers'] || {}).map(
            (provider) => provider.url
        );

        const localAreaProvider = Object.values(parsed['rule-providers'] || {}).find((provider) =>
            provider.url.includes('/Clash/LocalAreaNetwork.list')
        );
        const banAdProvider = Object.values(parsed['rule-providers'] || {}).find((provider) =>
            provider.url.includes('/Clash/BanAD.list')
        );

        expect(providerUrls).not.toContain(
            `https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/${PINNED_RULE_REVISIONS.ACL4SSR}/Clash/Providers/Ruleset/LocalAreaNetwork.yaml`
        );
        expect(providerUrls).not.toContain(
            `https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/${PINNED_RULE_REVISIONS.ACL4SSR}/Clash/Providers/Ruleset/BanAD.yaml`
        );
        expect(localAreaProvider).toMatchObject({
            behavior: 'classical',
            format: 'text',
            path: './ruleset/localareanetwork_0.list',
        });
        expect(banAdProvider).toMatchObject({
            behavior: 'classical',
            format: 'text',
            path: './ruleset/banad_1.list',
        });
        expect(parsed.rules).toContain('RULE-SET,localareanetwork_0,🎯 全球直连');
        expect(parsed.rules).toContain('RULE-SET,banad_1,🛑 广告拦截');
    });

    it('maps ACL4SSR root IP lists to matching ipcidr provider YAML files', () => {
        const rendered = renderClashFromIniTemplate(
            `
[custom]
ruleset=🎯 全球直连,https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/ChinaCompanyIp.list
ruleset=🎯 全球直连,https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/ChinaIp.list
ruleset=🎯 全球直连,https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/ChinaIpV6.list
ruleset=🐟 漏网之鱼,[]FINAL
custom_proxy_group=🚀 节点选择\`select\`[]DIRECT\`.*
`,
            {
                nodeList: 'trojan://password@1.2.3.4:443#HK-01',
                targetFormat: 'clash',
            }
        );

        const parsed = yaml.load(rendered);
        const providers = Object.values(parsed['rule-providers'] || {});
        const providerUrls = providers.map((provider) => provider.url);

        expect(providerUrls).toContain(
            `https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/${PINNED_RULE_REVISIONS.ACL4SSR}/Clash/Providers/ChinaCompanyIp.yaml`
        );
        expect(providerUrls).toContain(
            `https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/${PINNED_RULE_REVISIONS.ACL4SSR}/Clash/Providers/ChinaIp.yaml`
        );
        expect(providerUrls).toContain(
            `https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/${PINNED_RULE_REVISIONS.ACL4SSR}/Clash/Providers/ChinaIpV6.yaml`
        );
        expect(providerUrls).not.toContain(
            `https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/${PINNED_RULE_REVISIONS.ACL4SSR}/Clash/ChinaCompanyIp.list`
        );

        for (const provider of providers) {
            expect(provider).toMatchObject({ behavior: 'ipcidr' });
            expect(provider.path).toMatch(/\.yaml$/);
            expect(provider.format).toBeUndefined();
        }
    });

    it('keeps ACL4SSR Download list as a text provider because YAML comments out most rules', () => {
        const rendered = renderClashFromIniTemplate(
            `
[custom]
ruleset=📥 下载服务,https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Download.list
ruleset=🐟 漏网之鱼,[]FINAL
custom_proxy_group=🚀 节点选择\`select\`[]DIRECT\`.*
custom_proxy_group=📥 下载服务\`select\`[]🚀 节点选择\`[]DIRECT
`,
            {
                nodeList: 'trojan://password@1.2.3.4:443#HK-01',
                targetFormat: 'clash',
            }
        );

        const parsed = yaml.load(rendered);
        const providers = parsed['rule-providers'] || {};
        const downloadProvider = Object.values(providers).find((provider) =>
            provider.url.includes('/Clash/Download.list')
        );

        expect(Object.values(providers).map((provider) => provider.url)).not.toContain(
            `https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/${PINNED_RULE_REVISIONS.ACL4SSR}/Clash/Providers/Download.yaml`
        );
        expect(downloadProvider).toMatchObject({
            behavior: 'classical',
            format: 'text',
            path: './ruleset/download_0.list',
        });
        expect(parsed.rules).toContain('RULE-SET,download_0,📥 下载服务');
    });

    it('keeps non-ACL4SSR raw GitHub rule URLs unchanged', () => {
        const rendered = renderClashFromIniTemplate(
            `
[custom]
ruleset=🎯 全球直连,https://raw.githubusercontent.com/szkane/ClashRuleSet/main/Clash/Apple.list
ruleset=🎯 全球直连,https://raw.githubusercontent.com/szkane/ClashRuleSet/main/Clash/Microsoft.list
ruleset=🐟 漏网之鱼,[]FINAL
custom_proxy_group=🚀 节点选择\`select\`[]DIRECT\`.*
`,
            {
                nodeList: 'trojan://password@1.2.3.4:443#HK-01',
                targetFormat: 'clash',
            }
        );

        const parsed = yaml.load(rendered);
        const providerUrls = Object.values(parsed['rule-providers'] || {}).map(
            (provider) => provider.url
        );

        expect(providerUrls).toContain(
            'https://cdn.jsdelivr.net/gh/szkane/ClashRuleSet@main/Clash/Apple.list'
        );
        expect(providerUrls).toContain(
            'https://cdn.jsdelivr.net/gh/szkane/ClashRuleSet@main/Clash/Microsoft.list'
        );
        expect(providerUrls).not.toContain(
            'https://cdn.jsdelivr.net/gh/szkane/ClashRuleSet@main/Clash/Providers/Apple.yaml'
        );
        expect(providerUrls).not.toContain(
            'https://cdn.jsdelivr.net/gh/szkane/ClashRuleSet@main/Clash/Providers/Ruleset/Microsoft.yaml'
        );
        expect(Object.values(parsed['rule-providers'] || {})).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ format: 'text', path: './ruleset/apple_0.list' }),
                expect.objectContaining({ format: 'text', path: './ruleset/microsoft_1.list' }),
            ])
        );
    });

    it('uses short ACL4SSR file names as rule-provider name hints instead of rs fallback names', () => {
        const rendered = renderClashFromIniTemplate(
            `
[custom]
ruleset=🤖 AI 服务,https://rules.example.test/AI.list
ruleset=🐟 漏网之鱼,[]FINAL
custom_proxy_group=🚀 节点选择\`select\`[]DIRECT\`.*
custom_proxy_group=🤖 AI 服务\`select\`[]🚀 节点选择\`[]DIRECT
`,
            {
                nodeList: 'trojan://password@1.2.3.4:443#HK-01',
                targetFormat: 'clash',
            }
        );

        const parsed = yaml.load(rendered);
        const providers = parsed['rule-providers'] || {};

        expect(Object.keys(providers)).toContain('ai_0');
        expect(Object.keys(providers)).not.toContain('rs_0');
        expect(providers.ai_0).toMatchObject({
            behavior: 'classical',
            format: 'text',
            url: 'https://rules.example.test/AI.list',
            path: './ruleset/ai_0.list',
        });
        expect(parsed.rules).toContain('RULE-SET,ai_0,🤖 AI 服务');
    });

    it('keeps the jsDelivr revision separator for blackmatrix7 providers (@sha, not /sha)', () => {
        // media_ai 模板引用 blackmatrix7 Claude.list（raw），解析时镜像为 jsDelivr；
        // jsDelivr 的修订分隔符必须为 @，斜杠形式会把 SHA 当作默认分支路径（404）
        const builtinTemplate = getBuiltinTemplate('clash_misub_media_ai');
        const rendered = renderClashFromIniTemplate(builtinTemplate.content, {
            nodeList: ['trojan://password@1.2.3.4:443#HK-01'],
            targetFormat: 'clash',
        });
        const urls = Object.values(yaml.load(rendered)['rule-providers'] || {})
            .map((provider) => provider.url)
            .filter((url) => String(url).includes('ios_rule_script'));

        expect(urls.length).toBeGreaterThan(0);
        for (const url of urls) {
            expect(url).toMatch(/ios_rule_script@[0-9a-f]{40}\//);
            expect(url).not.toMatch(/ios_rule_script\/[0-9a-f]{40}\//);
            expect(url).not.toContain('raw.githubusercontent.com');
        }
    });

    it('routes rule sources through gh-proxy for mainland requesters and keeps direct access otherwise', () => {
        const builtinTemplate = getBuiltinTemplate('clash_acl4ssr_lite');
        const nodeList = ['trojan://password@1.2.3.4:443#HK-01'];

        const foreign = yaml.load(
            renderClashFromIniTemplate(builtinTemplate.content, {
                nodeList,
                targetFormat: 'clash',
            })
        );
        const foreignUrls = Object.values(foreign['rule-providers'] || {}).map((p) => p.url);
        expect(
            foreignUrls.some((url) =>
                String(url).startsWith('https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/')
            )
        ).toBe(true);
        expect(foreignUrls.some((url) => String(url).includes('gh-proxy.org'))).toBe(false);

        const mainland = yaml.load(
            renderClashFromIniTemplate(builtinTemplate.content, {
                nodeList,
                targetFormat: 'clash',
                isChinaClient: true,
            })
        );
        const mainlandUrls = Object.values(mainland['rule-providers'] || {}).map((p) => p.url);
        expect(
            mainlandUrls.filter((url) =>
                String(url).startsWith(
                    'https://gh-proxy.org/https://raw.githubusercontent.com/ACL4SSR/'
                )
            ).length
        ).toBe(mainlandUrls.length);

        const surge = renderSurgeFromIniTemplate(builtinTemplate.content, {
            nodeList,
            targetFormat: 'surge',
            isChinaClient: true,
        });
        expect(surge).toContain(
            `RULE-SET,https://gh-proxy.org/https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/${PINNED_RULE_REVISIONS.ACL4SSR}/Clash/ChinaDomain.list,🎯 全球直连`
        );

        const quanx = renderQuanxFromIniTemplate(builtinTemplate.content, {
            nodeList,
            targetFormat: 'quanx',
            isChinaClient: true,
        });
        expect(quanx).toContain(
            `filter_remote, https://gh-proxy.org/https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/${PINNED_RULE_REVISIONS.ACL4SSR}/Clash/BanAD.list, tag=🛑 广告拦截`
        );
    });

    it('preserves VLESS Encryption in Surge and Loon template renderers', () => {
        const encryption =
            'mlkem768x25519plus.native.0rtt.100-111-1111.75-0-111.50-0-3333.ptjHQxBQxTJ9MWr2cd5qWIflBSACHOevTauCQwa_71U';
        const nodeList = `vless://00000000-0000-4000-8000-000000000000@example.invalid:443?encryption=${encryption}&security=tls&type=ws&host=edge.example.invalid&path=%2Fws#VLESS-ENC`;
        const template = `
[Proxy]
custom_proxy_group=TestGroup`;

        const surge = renderSurgeFromIniTemplate(template, { nodeList, targetFormat: 'surge' });
        expect(surge).toContain('VLESS-ENC = vless, example.invalid, 443');
        expect(surge).toContain(`encryption=${encryption}`);

        const loon = renderLoonFromIniTemplate(template, { nodeList, targetFormat: 'loon' });
        expect(loon).toContain('encryption-mode=native');
        expect(loon).toContain('encryption-rtt=0rtt');
        expect(loon).not.toContain('encryption-padding=');
        expect(loon).toContain(
            'encryption-public-keys=ptjHQxBQxTJ9MWr2cd5qWIflBSACHOevTauCQwa_71U'
        );
    });

    it('should render Loon vless xhttp reality with path, host, xhttp-mode and tls-profile', () => {
        const loonRendered = renderLoonFromIniTemplate(
            `
[Proxy]
custom_proxy_group=TestGroup`,
            {
                nodeList:
                    'vless://0e634a73-e0f8-400c-b2bf-d0734284dac8@154.83.135.108:10023?security=reality&encryption=none&pbk=02bovw7ZvxbcLm-U1LYStIKC6VJkVqnXk1ZxTUZ_NVk&fp=chrome&type=xhttp&mode=stream-one&path=%2F49053bd459cb&sni=www.analog.com&sid=bbced3519433f4df#US-LA-Light',
                targetFormat: 'loon',
            }
        );

        expect(loonRendered).toContain(
            'US-LA-Light = vless, 154.83.135.108, 10023, 0e634a73-e0f8-400c-b2bf-d0734284dac8, transport=xhttp, path=/49053bd459cb, host=www.analog.com, xhttp-mode=stream-one, over-tls=true, reality=true, public-key=02bovw7ZvxbcLm-U1LYStIKC6VJkVqnXk1ZxTUZ_NVk, short-id=bbced3519433f4df, sni=www.analog.com, tls-profile=chrome'
        );
    });

    it('should render Loon vless xhttp extra padding options and quote paths containing commas or equals', () => {
        const extra = encodeURIComponent(
            JSON.stringify({
                xPaddingBytes: '100-1000',
                xPaddingObfsMode: true,
                xPaddingPlacement: 'queryInHeader',
                xPaddingHeader: 'X-Pad',
                xPaddingKey: 'pad_key',
                xPaddingMethod: 'tokenish',
            })
        );
        const loonRendered = renderLoonFromIniTemplate(
            `
[Proxy]
custom_proxy_group=TestGroup`,
            {
                nodeList: `vless://0e634a73-e0f8-400c-b2bf-d0734284dac8@example.com:443?security=tls&type=xhttp&mode=packet-up&path=%2Fxhttp%3Ftags%3Da%2Cb&host=cdn.example.com&sni=example.com&alpn=h2%2Chttp%2F1.1&extra=${extra}#XHTTP-Extra`,
                targetFormat: 'loon',
            }
        );

        expect(loonRendered).toContain('transport=xhttp');
        expect(loonRendered).toContain('path="/xhttp?tags=a,b"');
        expect(loonRendered).toContain('host=cdn.example.com');
        expect(loonRendered).toContain('xhttp-mode=packet-up');
        expect(loonRendered).toContain('xhttp-padding-bytes=100-1000');
        expect(loonRendered).toContain('xhttp-padding-obfs-mode=true');
        expect(loonRendered).toContain('xhttp-padding-placement=queryInHeader');
        expect(loonRendered).toContain('xhttp-padding-key="pad_key"');
        expect(loonRendered).toContain('xhttp-padding-header=X-Pad');
        expect(loonRendered).toContain('xhttp-padding-method=tokenish');
        expect(loonRendered).toContain('alpn="h2,http/1.1"');
    });

    it('maps ACL4SSR providers to YAML and ipcidr even when gh-proxy acceleration is enabled', () => {
        const rendered = renderClashFromIniTemplate(
            `
[custom]
ruleset=🎯 全球直连,https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/ChinaCompanyIp.list
ruleset=🎯 全球直连,https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/ChinaIp.list
ruleset=📹 油管视频,https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/Ruleset/YouTube.list
ruleset=🚀 节点选择,https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/ProxyGFWlist.list
ruleset=🛑 广告拦截,https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/BanAD.list
ruleset=🐟 漏网之鱼,[]FINAL
custom_proxy_group=🚀 节点选择\`select\`[]DIRECT\`.*
custom_proxy_group=📹 油管视频\`select\`[]🚀 节点选择\`[]DIRECT
custom_proxy_group=🛑 广告拦截\`select\`[]REJECT\`[]DIRECT
`,
            {
                nodeList: 'trojan://password@1.2.3.4:443#HK-01',
                targetFormat: 'clash',
                isChinaClient: true,
            }
        );

        const parsed = yaml.load(rendered);
        const providers = parsed['rule-providers'] || {};
        const rev = PINNED_RULE_REVISIONS.ACL4SSR;

        expect(providers.chinacompanyip_0).toMatchObject({
            behavior: 'ipcidr',
            url: `https://gh-proxy.org/https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/${rev}/Clash/Providers/ChinaCompanyIp.yaml`,
            path: './ruleset/chinacompanyip_0.yaml',
        });
        expect(providers.chinacompanyip_0.format).toBeUndefined();

        expect(providers.chinaip_1).toMatchObject({
            behavior: 'ipcidr',
            url: `https://gh-proxy.org/https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/${rev}/Clash/Providers/ChinaIp.yaml`,
            path: './ruleset/chinaip_1.yaml',
        });
        expect(providers.chinaip_1.format).toBeUndefined();

        expect(providers.youtube_2).toMatchObject({
            behavior: 'classical',
            url: `https://gh-proxy.org/https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/${rev}/Clash/Providers/Ruleset/YouTube.yaml`,
            path: './ruleset/youtube_2.yaml',
        });
        expect(providers.youtube_2.format).toBeUndefined();

        expect(providers.proxygfwlist_3).toMatchObject({
            behavior: 'classical',
            url: `https://gh-proxy.org/https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/${rev}/Clash/Providers/ProxyGFWlist.yaml`,
            path: './ruleset/proxygfwlist_3.yaml',
        });
        expect(providers.proxygfwlist_3.format).toBeUndefined();

        expect(providers.banad_4).toMatchObject({
            behavior: 'classical',
            format: 'text',
            url: `https://gh-proxy.org/https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/${rev}/Clash/BanAD.list`,
            path: './ruleset/banad_4.list',
        });

        expect(parsed.rules).toContain('RULE-SET,chinacompanyip_0,🎯 全球直连');
        expect(parsed.rules).toContain('RULE-SET,youtube_2,📹 油管视频');
        expect(parsed.rules).toContain('RULE-SET,banad_4,🛑 广告拦截');
    });

    it('keeps classical behavior for .list IP rule providers instead of invalid ipcidr', () => {
        const rendered = renderClashFromIniTemplate(
            `
[custom]
ruleset=🎯 全球直连,https://rules.example.test/ChinaCompanyIp.list
ruleset=🐟 漏网之鱼,[]FINAL
custom_proxy_group=🚀 节点选择\`select\`[]DIRECT\`.*
`,
            {
                nodeList: 'trojan://password@1.2.3.4:443#HK-01',
                targetFormat: 'clash',
                isChinaClient: true,
            }
        );

        const parsed = yaml.load(rendered);
        const providers = parsed['rule-providers'] || {};

        expect(providers.chinacompanyip_0).toMatchObject({
            behavior: 'classical',
            format: 'text',
            url: 'https://rules.example.test/ChinaCompanyIp.list',
            path: './ruleset/chinacompanyip_0.list',
        });
    });

    it('resolves RULE-SET provider names consistently when renderClashFromTemplateModel pins raw URLs', () => {
        const rendered = renderClashFromTemplateModel(
            {
                proxies: [
                    {
                        name: 'HK-01',
                        type: 'trojan',
                        server: '1.2.3.4',
                        port: 443,
                        password: 'password',
                    },
                ],
                groups: [{ name: '🚀 节点选择', type: 'select', members: ['HK-01', 'DIRECT'] }],
                rules: [
                    {
                        type: 'rule-set',
                        value: 'https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/Clash/ChinaCompanyIp.list',
                        policy: '🎯 全球直连',
                    },
                    { type: 'match', value: '', policy: '🚀 节点选择' },
                ],
                settings: {},
            },
            { isChinaClient: true }
        );

        const parsed = yaml.load(rendered);
        const rev = PINNED_RULE_REVISIONS.ACL4SSR;

        expect(parsed['rule-providers'].chinacompanyip_0).toMatchObject({
            behavior: 'ipcidr',
            url: `https://gh-proxy.org/https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/${rev}/Clash/Providers/ChinaCompanyIp.yaml`,
            path: './ruleset/chinacompanyip_0.yaml',
        });
        expect(parsed.rules).toContain('RULE-SET,chinacompanyip_0,🎯 全球直连');
    });
});
