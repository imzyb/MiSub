import { describe, it, expect } from 'vitest';
import yaml from 'js-yaml';
import {
    generateBuiltinClashConfig,
    generateProxiesOnly,
} from '../../functions/modules/subscription/builtin-clash-generator.js';

describe('Clash 内置生成器', () => {
    it('应将无认证 HTTP URL 转换为 Clash HTTP 代理', () => {
        const parsed = yaml.load(generateProxiesOnly('http://192.0.2.10:9002#no-auth'));

        expect(parsed.proxies).toHaveLength(1);
        expect(parsed.proxies[0]).toMatchObject({
            name: expect.stringContaining('no-auth'),
            type: 'http',
            server: '192.0.2.10',
            port: 9002,
            username: '',
            password: '',
            udp: false,
        });
    });

    it('应清理节点列表中的控制字符', () => {
        const nodeWithControl = 'ss://YWVzLTEyOC1nY206cGFzc3dvcmQ=@1.2.3.4:8388#Test\x00SS';
        const result = generateBuiltinClashConfig(nodeWithControl);
        expect(result).toContain('TestSS');
    });

    it('proxies-only 也应清理控制字符', () => {
        const nodeWithControl = 'ss://YWVzLTEyOC1nY206cGFzc3dvcmQ=@1.2.3.4:8388#Test\x00SS';
        const result = generateProxiesOnly(nodeWithControl);
        expect(result).toContain('TestSS');
    });

    it('应使用安全 DNS 默认值并过滤本机伪节点', () => {
        const result = generateBuiltinClashConfig(
            ['trojan://fake@127.0.0.1:443#伪节点', 'trojan://real@example.com:443#真实节点'].join(
                '\n'
            )
        );
        const parsed = yaml.load(result);

        expect(parsed.proxies.map((proxy) => proxy.server)).toEqual(['example.com']);
        expect(parsed['allow-lan']).toBe(false);
        expect(parsed['bind-address']).toBe('127.0.0.1');
        expect(parsed['external-controller']).toBe('127.0.0.1:9090');
        expect(parsed.dns.ipv6).toBe(false);
        expect(parsed.dns['enhanced-mode']).toBe('fake-ip');
        expect(parsed.dns['respect-rules']).toBe(true);
        expect(parsed.dns.nameserver).toContain('https://8.8.8.8/dns-query#🌐 DNS 出口');
        // 域名嗅探默认开启（还原硬编码 IP 直连流量的域名）
        expect(parsed.sniffer?.enable).toBe(true);
        expect(parsed.dns['nameserver-policy']['geosite:cn']).toEqual([
            '223.5.5.5',
            '119.29.29.29',
        ]);
    });
    it('应为简化 DNS 覆盖保留其解析器引用的 DNS 出口策略组', () => {
        const parsed = yaml.load(
            generateBuiltinClashConfig('trojan://secret@example.com:443#Test', {
                customDnsOverride: JSON.stringify({
                    domestic: ['223.5.5.5'],
                    foreign: ['https://dns.google/dns-query'],
                }),
            })
        );

        expect(parsed.dns.nameserver).toEqual(['https://dns.google/dns-query#🌐 DNS 出口']);
        expect(parsed['proxy-groups'].some((group) => group.name === '🌐 DNS 出口')).toBe(true);
    });

    it('应按显式 DNS 配置的实际引用决定是否保留 DNS 出口策略组', () => {
        const node = 'trojan://secret@example.com:443#Test';
        const withoutReference = yaml.load(
            generateBuiltinClashConfig(node, {
                customDnsOverride: JSON.stringify({
                    enable: true,
                    nameserver: ['https://dns.google/dns-query'],
                }),
            })
        );
        const withReference = yaml.load(
            generateBuiltinClashConfig(node, {
                customDnsOverride: JSON.stringify({
                    enable: true,
                    nameserver: ['https://dns.google/dns-query#🌐 DNS 出口'],
                }),
            })
        );

        expect(withoutReference['proxy-groups'].some((group) => group.name === '🌐 DNS 出口')).toBe(
            false
        );
        expect(withReference['proxy-groups'].some((group) => group.name === '🌐 DNS 出口')).toBe(
            true
        );
    });

    it('应识别带 Mihomo resolver 参数的精确 DNS 出口引用', () => {
        const parsed = yaml.load(
            generateBuiltinClashConfig('trojan://secret@example.com:443#Test', {
                customDnsOverride: JSON.stringify({
                    enable: true,
                    nameserver: ['https://dns.google/dns-query#🌐 DNS 出口&h3=true'],
                }),
            })
        );

        expect(parsed.dns.nameserver).toEqual(['https://dns.google/dns-query#🌐 DNS 出口&h3=true']);
        expect(parsed['proxy-groups'].some((group) => group.name === '🌐 DNS 出口')).toBe(true);
    });

    it('不应将相似的 DNS 代理名称视为 DNS 出口策略组引用', () => {
        const parsed = yaml.load(
            generateBuiltinClashConfig('trojan://secret@example.com:443#🌐 DNS 出口备用', {
                customDnsOverride: JSON.stringify({
                    enable: true,
                    nameserver: ['https://dns.google/dns-query#🌐 DNS 出口备用'],
                }),
            })
        );

        expect(parsed.dns.nameserver).toEqual(['https://dns.google/dns-query#🌐 DNS 出口备用']);
        expect(parsed['proxy-groups'].some((group) => group.name === '🌐 DNS 出口')).toBe(false);
    });

    it('should render SS v2ray-plugin mux as a boolean for Clash compatibility', () => {
        const node =
            'ss://MjAyMi1ibGFrZTMtYWVzLTI1Ni1nY206TldSak1UVmxNVFZtTWpnMU5HRTVaRGsxT1dJd1pUUm1ZbVJrTnpkaU5qTT0@cf.090227.xyz:8080?plugin=v2ray-plugin%3Bmode%3Dwebsocket%3Bhost%3Dss.2227tsj.workers.dev%3Bpath%3D%2F%3Fenc%5C%3D2022-blake3-aes-256-gcm%3Bmux%3D0#2022-blake3-aes-256-gcm';
        const result = generateProxiesOnly(node);

        expect(result).toContain('plugin: v2ray-plugin');
        expect(result).toContain('mode: websocket');
        expect(result).toContain('path: /?enc=2022-blake3-aes-256-gcm');
        expect(result).toContain('mux: false');
        expect(result).not.toContain('mux: "0"');
        expect(result).not.toContain("mux: '0'");
    });

    it('应生成可被 YAML 解析的 WireGuard 配置', () => {
        const node =
            'wireguard://privatekey@1.2.3.8:51820?publickey=peerpub&reserved=1,2,3&address=172.16.0.2/32#WG-01';

        const result = generateBuiltinClashConfig(node);
        const parsed = yaml.load(result);

        expect(parsed.proxies[0].type).toBe('wireguard');
        expect(parsed.proxies[0]['remote-dns-resolve']).toBe(true);
        expect(parsed.proxies[0].ip).toBe('172.16.0.2');
    });

    it('WireGuard 双栈本地地址应输出为字符串 ip / ipv6，而不是数组', () => {
        // 内核的 ip / ipv6 是字符串字段，数组会让整份配置校验失败：
        // proxy N: 'ip' expected type 'string', got unconvertible type '[]interface {}'
        const node =
            'wireguard://privatekey@188.114.97.82:2408?publickey=peerpub&address=172.16.0.2%2C2606%3A4700%3A110%3A81cf%3Aafd6%3A7564%3Ae1f3%3A2827&allowedips=0.0.0.0%2F0&reserved=218,182,41&mtu=1280#WG-DualStack';

        const fullConfig = yaml.load(generateBuiltinClashConfig(node));
        const proxiesOnly = yaml.load(generateProxiesOnly(node));
        // 链式代理的落地副本同样必须可被内核加载
        const relayConfig = yaml.load(
            generateBuiltinClashConfig(node, { ruleLevel: 'relay', isMeta: true })
        );

        const wireGuardProxies = [
            ...fullConfig.proxies,
            ...proxiesOnly.proxies,
            ...relayConfig.proxies,
        ].filter((proxy) => proxy.type === 'wireguard');
        expect(wireGuardProxies.length).toBeGreaterThanOrEqual(4);

        for (const proxy of wireGuardProxies) {
            expect(proxy.ip).toBe('172.16.0.2');
            expect(proxy.ipv6).toBe('2606:4700:110:81cf:afd6:7564:e1f3:2827');
        }
    });

    it('不应在 Clash 输出中泄露内部 metadata 字段', () => {
        const node = 'ss://YWVzLTEyOC1nY206cGFzc3dvcmQ=@1.2.3.4:8388#HK-Test';

        const fullConfig = yaml.load(generateBuiltinClashConfig(node));
        const proxiesOnly = yaml.load(generateProxiesOnly(node));

        expect(fullConfig.proxies[0]).not.toHaveProperty('metadata');
        expect(proxiesOnly.proxies[0]).not.toHaveProperty('metadata');
    });

    it('应将 TUIC URL 的 congestion_control 转为 Clash/Mihomo 兼容字段', () => {
        const node =
            'tuic://uuid-tuic:pass-tuic@tuic.example.com:443?sni=tuic.example.com&congestion_control=bbr&udp_relay_mode=native&alpn=h3&allow_insecure=1#TUICNode';

        const fullConfig = yaml.load(generateBuiltinClashConfig(node));
        const proxiesOnly = yaml.load(generateProxiesOnly(node));

        for (const parsed of [fullConfig, proxiesOnly]) {
            expect(parsed.proxies[0].type).toBe('tuic');
            expect(parsed.proxies[0]['congestion-controller']).toBe('bbr');
            expect(parsed.proxies[0]).not.toHaveProperty('congestion-control');
            expect(parsed.proxies[0]['udp-relay-mode']).toBe('native');
        }
    });

    it('应将 TUIC v4 URL 的认证信息保留为 token', () => {
        const node =
            'tuic://legacy%3Atoken%2Fvalue@tuic-v4.example.com:443?sni=tuic-v4.example.com&congestion_control=bbr#TUIC-v4';

        const fullConfig = yaml.load(generateBuiltinClashConfig(node));
        const proxiesOnly = yaml.load(generateProxiesOnly(node));

        for (const parsed of [fullConfig, proxiesOnly]) {
            expect(parsed.proxies[0]).toMatchObject({
                type: 'tuic',
                server: 'tuic-v4.example.com',
                port: 443,
                token: 'legacy:token/value',
                servername: 'tuic-v4.example.com',
            });
            expect(parsed.proxies[0]).not.toHaveProperty('uuid');
            expect(parsed.proxies[0]).not.toHaveProperty('password');
        }
    });

    it('应保留 TUIC URL 中包含特殊字符的密码且不污染 server', () => {
        const node =
            'tuic://11111111-1111-1111-1111-111111111111:p%40ss%3Aword@tuic.example.com:443?sni=tuic.example.com&alpn=h3#TUICNode';

        const fullConfig = yaml.load(generateBuiltinClashConfig(node));
        const proxy = fullConfig.proxies[0];

        expect(proxy.type).toBe('tuic');
        expect(proxy.server).toBe('tuic.example.com');
        expect(proxy.uuid).toBe('11111111-1111-1111-1111-111111111111');
        expect(proxy.password).toBe('p@ss:word');
        expect(proxy.alpn).toEqual(['h3']);
    });

    it('应将用户自定义地区覆盖规则应用到内置策略组', () => {
        const nodes = [
            'trojan://password@1.2.3.4:443#机场A 新加坡 原生',
            'trojan://password@1.2.3.5:443#机场A US-West',
        ].join('\n');

        const fullConfig = yaml.load(
            generateBuiltinClashConfig(nodes, {
                regionOverrides: [{ pattern: '新加坡 原生', region: '美国' }],
            })
        );
        const usGroup = fullConfig['proxy-groups'].find((group) => group.name === '🇺🇸 美国节点');
        const sgGroup = fullConfig['proxy-groups'].find((group) => group.name === '🇸🇬 狮城节点');

        expect(usGroup.proxies).toContain('🇸🇬 机场A 新加坡 原生');
        expect(usGroup.proxies).toContain('🇺🇸 机场A US-West');
        expect(sgGroup).toBeUndefined();
    });

    it('应为主要 AI 服务生成独立的代理组且不允许 DIRECT', () => {
        const parsed = yaml.load(
            generateBuiltinClashConfig('trojan://password@example.com:443#US-01')
        );

        for (const name of [
            '🤖 智能 AI',
            '🤖 OpenAI',
            '🤖 Claude',
            '🤖 Gemini',
            '🤖 Grok',
            '🤖 Perplexity',
            '🤖 Mistral',
        ]) {
            const group = parsed['proxy-groups'].find((item) => item.name === name);
            expect(group, `${name} should exist`).toBeTruthy();
            expect(group.proxies).not.toContain('DIRECT');
        }
        expect(parsed.rules).toContain('DOMAIN-SUFFIX,claude.ai,🤖 Claude');
        expect(parsed.rules).toContain('DOMAIN-SUFFIX,grok.com,🤖 Grok');
    });

    it('hysteria2 节点应同时输出 auth 与 password 字段以兼容 Stash', () => {
        const result = generateBuiltinClashConfig(
            'hysteria2://pass123@1.2.3.4:443?sni=1.2.3.4#HY2Node',
            { userAgent: 'Stash/2.5.3' }
        );
        const parsed = yaml.load(result);
        const hy2 = parsed.proxies.find((proxy) => proxy.type === 'hysteria2');

        expect(hy2.password).toBe('pass123');
        expect(hy2.auth).toBe('pass123');
    });

    it('Stash UA 请求时应输出 #SUBSCRIBED 首行以启用自动更新', () => {
        const result = generateBuiltinClashConfig(
            'ss://YWVzLTEyOC1nY206cGFzcw==@1.2.3.4:8388#Test',
            {
                userAgent: 'Stash/2.5.3',
                managedConfigUrl: 'https://sub.example.com/api/sub?token=abc',
            }
        );

        expect(result.startsWith('#SUBSCRIBED https://sub.example.com/api/sub?token=abc\n')).toBe(
            true
        );
    });

    it('普通 Clash UA 不应输出 #SUBSCRIBED 首行', () => {
        const result = generateBuiltinClashConfig(
            'ss://YWVzLTEyOC1nY206cGFzcw==@1.2.3.4:8388#Test',
            {
                userAgent: 'ClashforWindows/0.20.39',
                managedConfigUrl: 'https://sub.example.com/api/sub?token=abc',
            }
        );

        expect(result.startsWith('#SUBSCRIBED')).toBe(false);
    });
});
