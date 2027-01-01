import { describe, it, expect } from 'vitest';
import { generateBuiltinSingboxConfig } from '../../functions/modules/subscription/builtin-singbox-generator.js';

const SS2022_V2RAY_PLUGIN_NODE =
    'ss://MjAyMi1ibGFrZTMtYWVzLTI1Ni1nY206TldSak1UVmxNVFZtTWpnMU5HRTVaRGsxT1dJd1pUUm1ZbVJrTnpkaU5qTT0@cf.090227.xyz:8080?plugin=v2ray-plugin%3Bmode%3Dwebsocket%3Bhost%3Dss.2227tsj.workers.dev%3Bpath%3D%2F%3Fenc%5C%3D2022-blake3-aes-256-gcm%3Bmux%3D0#2022-blake3-aes-256-gcm';

describe('Built-in Sing-box generator', () => {
    it('should generate a JSON config with outbounds', () => {
        const result = generateBuiltinSingboxConfig(
            ['trojan://password@1.2.3.4:443#TestNode', 'trojan://password@1.2.3.5:443#JPNode'].join(
                '\n'
            )
        );
        const parsed = JSON.parse(result);

        expect(Array.isArray(parsed.outbounds)).toBe(true);
        expect(parsed.outbounds.some((outbound) => outbound.tag.endsWith('TestNode'))).toBe(true);
        expect(parsed.outbounds.some((outbound) => outbound.tag.includes('节点选择'))).toBe(true);
        expect(parsed.outbounds.some((outbound) => outbound.tag.includes('视频广告'))).toBe(true);
        expect(parsed.outbounds.some((outbound) => outbound.tag.includes('Apple'))).toBe(true);
        expect(
            parsed.outbounds.some(
                (outbound) => outbound.tag.includes('日本') && outbound.type === 'urltest'
            )
        ).toBe(true);
        expect(parsed.route.final).toContain('节点选择');
    });

    it('should include a tun inbound for sing-box Android client deployment', () => {
        const result = generateBuiltinSingboxConfig('trojan://password@1.2.3.4:443#AndroidNode');
        const parsed = JSON.parse(result);

        expect(parsed.inbounds).toEqual([
            expect.objectContaining({
                type: 'tun',
                tag: 'tun-in',
                auto_route: true,
                strict_route: true,
                stack: 'mixed',
            }),
        ]);
        expect(parsed.inbounds[0].address).toEqual(expect.arrayContaining(['172.19.0.1/30']));
        expect(parsed.route.auto_detect_interface).toBe(true);
        expect(parsed.route.default_domain_resolver).toBe('dns-cn-1');
        expect(parsed.dns.rules).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ action: 'route', server: 'dns-cn-1' }),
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
        expect(
            parsed.outbounds.find((outbound) => outbound.tag === '🌐 DNS 出口')?.outbounds
        ).not.toContain('DIRECT');
    });

    it('should enable TLS for https and socks5-tls', () => {
        const result = generateBuiltinSingboxConfig(
            [
                'https://user:***@1.2.3.4:443#HttpsNode',
                'https://user:pass@9.8.7.6:443?allowInsecure=1#TlsHttpNode',
                'socks5://user:pass@5.6.7.8:1080#PlainSocks',
                'socks5://user:pass@5.6.7.8:1081?tls=1#TlsSocks',
            ].join('\n')
        );
        const parsed = JSON.parse(result);
        const httpsNode = parsed.outbounds.find((outbound) => outbound.tag.endsWith('HttpsNode'));
        const socksNode = parsed.outbounds.find((outbound) => outbound.tag.endsWith('TlsSocks'));
        const tlsHttpNode = parsed.outbounds.find((outbound) =>
            outbound.tag.endsWith('TlsHttpNode')
        );

        expect(httpsNode?.tls?.enabled).toBe(true);
        expect(socksNode?.tls?.enabled).toBe(true);
        expect(tlsHttpNode?.tls?.enabled).toBe(true);
        expect(tlsHttpNode?.tls?.insecure).toBe(true);
    });

    it('uses split DNS server objects while preserving Trojan websocket transport', () => {
        const result = generateBuiltinSingboxConfig(
            'trojan://password@1.2.3.4:443?type=ws&path=%2Fws&host=example.com&sni=example.org#TrojanWS'
        );
        const parsed = JSON.parse(result);
        const trojanNode = parsed.outbounds.find((outbound) => outbound.tag.endsWith('TrojanWS'));

        expect(parsed.dns.servers).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ type: 'udp', server: '223.5.5.5', server_port: 53 }),
                expect.objectContaining({
                    type: 'https',
                    server: '8.8.8.8',
                    path: '/dns-query',
                    detour: '🌐 DNS 出口',
                }),
            ])
        );
        expect(parsed.dns.servers.every((server) => !Object.hasOwn(server, 'address'))).toBe(true);
        expect(trojanNode?.type).toBe('trojan');
        expect(trojanNode?.tls?.enabled).toBe(true);
        expect(trojanNode?.tls?.server_name).toBe('example.org');
        expect(trojanNode?.transport?.type).toBe('ws');
        expect(trojanNode?.transport?.path).toBe('/ws');
        expect(trojanNode?.transport?.headers?.Host).toBe('example.com');
    });

    it('uses encrypted foreign DNS in both clean and polluted modes', () => {
        for (const dnsMode of ['clean', 'polluted']) {
            const parsed = JSON.parse(
                generateBuiltinSingboxConfig('trojan://password@1.2.3.4:443#Trojan', { dnsMode })
            );
            expect(parsed.dns.servers).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({
                        type: 'https',
                        server: '8.8.8.8',
                        path: '/dns-query',
                        detour: '🌐 DNS 出口',
                    }),
                ])
            );
            expect(parsed.dns.final).toBe('dns-foreign-1');
            expect(parsed.dns.rules[0].rule_set).toEqual(['geosite-cn']);
        }
    });

    it('sniffs domain from hardcoded-IP connections as the first route rule', () => {
        const parsed = JSON.parse(
            generateBuiltinSingboxConfig('trojan://password@1.2.3.4:443#Trojan', {
                ruleLevel: 'relay',
            })
        );

        expect(parsed.route.rules[0]).toEqual({ action: 'sniff' });
        // 嗅探规则之后紧接私有网段直连，保证后续分流顺序不受影响
        expect(parsed.route.rules[1]).toMatchObject({ outbound: 'DIRECT' });
    });

    it('should map anytls outbound', () => {
        const result = generateBuiltinSingboxConfig(
            'anytls://pass-anytls@anytls.example.com:443/?sni=example.com&allowInsecure=1#AnyTLSNode'
        );
        const parsed = JSON.parse(result);
        const anytlsNode = parsed.outbounds.find((outbound) => outbound.tag.endsWith('AnyTLSNode'));

        expect(anytlsNode?.type).toBe('anytls');
        expect(anytlsNode?.server).toBe('anytls.example.com');
        expect(anytlsNode?.server_port).toBe(443);
        expect(anytlsNode?.password).toBe('pass-anytls');
        expect(anytlsNode?.tls?.enabled).toBe(true);
        expect(anytlsNode?.tls?.server_name).toBe('example.com');
        expect(anytlsNode?.tls?.insecure).toBe(true);
    });

    it('should map SS2022 v2ray-plugin websocket with SIP003 fields instead of an invalid transport', () => {
        const result = generateBuiltinSingboxConfig(SS2022_V2RAY_PLUGIN_NODE);
        const parsed = JSON.parse(result);
        const ssNode = parsed.outbounds.find((outbound) => outbound.type === 'shadowsocks');

        expect(ssNode?.method).toBe('2022-blake3-aes-256-gcm');
        expect(ssNode?.plugin).toBe('v2ray-plugin');
        expect(ssNode?.plugin_opts).toBe(
            'mode=websocket;host=ss.2227tsj.workers.dev;path=/?enc=2022-blake3-aes-256-gcm'
        );
        expect(ssNode?.transport).toBeUndefined();
        expect(ssNode?.tls).toBeUndefined();
    });

    it('omits Clash-only TUIC udp_relay_mode from sing-box output', () => {
        const result = generateBuiltinSingboxConfig(
            'tuic://uuid-tuic:pass-tuic@tuic.example.com:443?sni=tuic.example.com&congestion_control=bbr&udp_relay_mode=quic#TUICNode'
        );
        const parsed = JSON.parse(result);
        const tuicNode = parsed.outbounds.find((outbound) => outbound.tag.endsWith('TUICNode'));

        expect(tuicNode?.type).toBe('tuic');
        expect(tuicNode?.udp_relay_mode).toBeUndefined();
    });

    it('uses http_client for sing-box 1.14+ and download_detour only for legacy 1.12–1.13', () => {
        const nodeList = 'trojan://password@1.2.3.4:443#TestNode';
        const modern = JSON.parse(generateBuiltinSingboxConfig(nodeList));
        const legacy = JSON.parse(generateBuiltinSingboxConfig(nodeList, { singboxLegacy: true }));

        expect(modern.route.rule_set.length).toBeGreaterThan(1);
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
        // DNS 的 geosite-cn 规则集也必须随版本切换，不能残留 http_client。
        expect(legacy.route.rule_set.find((ruleSet) => ruleSet.tag === 'geosite-cn')).toMatchObject(
            {
                download_detour: '🌐 DNS 出口',
            }
        );
    });

    it('should use rule_set for geoip instead of deprecated geoip field (sing-box 1.12+)', () => {
        const result = generateBuiltinSingboxConfig('trojan://password@1.2.3.4:443#TestNode');
        const parsed = JSON.parse(result);

        // No rule should have a direct geoip field
        const geoipRules = parsed.route.rules.filter((r) => r.geoip !== undefined);
        expect(geoipRules).toHaveLength(0);

        // Should have a geoip-cn rule_set reference instead
        const geoipRuleSet = parsed.route.rules.filter(
            (r) => Array.isArray(r.rule_set) && r.rule_set.includes('geoip-cn')
        );
        expect(geoipRuleSet).toHaveLength(1);
        expect(geoipRuleSet[0].outbound).toBe('DIRECT');

        // Should have geoip-cn in the rule_set definitions
        const geoipProvider = parsed.route.rule_set.find((rs) => rs.tag === 'geoip-cn');
        expect(geoipProvider).toBeDefined();
        expect(geoipProvider.type).toBe('remote');
        expect(geoipProvider.url).toContain('sing-geoip');
        expect(geoipProvider.format).toBe('binary');
    });
});

// 常见节点类型必须映射成 sing-box 认识的字段：写错一个出站就可能让整份配置无法启动
describe('Built-in Sing-box generator：常见节点类型的字段映射', () => {
    const vmessUrl = (overrides) =>
        `vmess://${btoa(
            JSON.stringify({
                v: '2',
                ps: 'Vmess',
                add: 'vm.example.com',
                port: '443',
                id: 'b831381d-6324-4d53-ad4f-8cda48b30811',
                aid: '0',
                net: 'tcp',
                tls: 'tls',
                sni: 'vm.example.com',
                ...overrides,
            })
        )}`;
    const outboundsByName = (lines) => {
        const parsed = JSON.parse(generateBuiltinSingboxConfig(lines.join('\n')));
        return (name) => parsed.outbounds.find((outbound) => outbound.tag.endsWith(name));
    };

    it('普通 vmess（TCP）不输出 transport：sing-box 没有 tcp 这个传输类型', () => {
        const node = outboundsByName([vmessUrl({ ps: 'VmessTCP' })])('VmessTCP');

        expect(node?.type).toBe('vmess');
        expect(node).not.toHaveProperty('transport');
        expect(node?.tls).toMatchObject({ enabled: true, server_name: 'vm.example.com' });
    });

    it('vmess websocket 保留 path 与 Host', () => {
        const node = outboundsByName([
            vmessUrl({ ps: 'VmessWS', net: 'ws', path: '/ws', host: 'cdn.example.com' }),
        ])('VmessWS');

        expect(node?.transport).toEqual({
            type: 'ws',
            path: '/ws',
            headers: { Host: 'cdn.example.com' },
        });
    });

    it('vless + tls（非 Reality）启用 TLS，没有 sni 时回退到服务器地址', () => {
        const find = outboundsByName([
            'vless://b831381d-6324-4d53-ad4f-8cda48b30811@vl.example.com:443?encryption=none&security=tls&sni=sni.example.com&type=tcp#VlessTLS',
            'vless://b831381d-6324-4d53-ad4f-8cda48b30811@plain.example.com:443?encryption=none&security=tls&type=tcp#VlessTLSNoSni',
        ]);

        expect(find('VlessTLS')?.tls).toEqual({ enabled: true, server_name: 'sni.example.com' });
        expect(find('VlessTLS')?.transport).toBeUndefined();
        expect(find('VlessTLSNoSni')?.tls).toEqual({
            enabled: true,
            server_name: 'plain.example.com',
        });
    });

    it('vless Reality 保留公钥与 short-id', () => {
        const node = outboundsByName([
            'vless://b831381d-6324-4d53-ad4f-8cda48b30811@vr.example.com:443?encryption=none&security=reality&sni=www.microsoft.com&fp=firefox&pbk=PUBKEY-abc&sid=abcd&type=tcp#VlessReality',
        ])('VlessReality');

        expect(node?.tls).toMatchObject({
            enabled: true,
            server_name: 'www.microsoft.com',
            utls: { enabled: true, fingerprint: 'firefox' },
            reality: { enabled: true, public_key: 'PUBKEY-abc', short_id: 'abcd' },
        });
    });

    it('vless h2 传输映射为 sing-box 的 http', () => {
        const node = outboundsByName([
            'vless://b831381d-6324-4d53-ad4f-8cda48b30811@vh.example.com:443?encryption=none&security=tls&type=h2&path=%2Fh2#VlessH2',
        ])('VlessH2');

        expect(node?.transport).toMatchObject({ type: 'http', path: '/h2' });
    });

    it('sing-box 没有 snell 出站：丢弃而不是输出无法启动的类型', () => {
        const parsed = JSON.parse(
            generateBuiltinSingboxConfig(
                [
                    'snell://psk-secret@sn.example.com:8388?version=4#SnellNode',
                    'trojan://password@1.2.3.4:443#KeepNode',
                ].join('\n')
            )
        );

        expect(parsed.outbounds.some((outbound) => outbound.type === 'snell')).toBe(false);
        expect(parsed.outbounds.some((outbound) => outbound.tag.endsWith('KeepNode'))).toBe(true);
    });

    it('混合节点列表下所有出站字段都在 sing-box 的合法取值范围内', () => {
        const parsed = JSON.parse(
            generateBuiltinSingboxConfig(
                [
                    vmessUrl({ ps: 'Mix-Vmess' }),
                    'vless://b831381d-6324-4d53-ad4f-8cda48b30811@vl.example.com:443?encryption=none&security=tls&type=tcp#Mix-Vless',
                    'vless://b831381d-6324-4d53-ad4f-8cda48b30811@vr.example.com:443?encryption=none&security=reality&pbk=K&sid=s&sni=s.example.com#Mix-Reality',
                    'vless://b831381d-6324-4d53-ad4f-8cda48b30811@vg.example.com:443?encryption=none&security=tls&type=grpc&serviceName=svc#Mix-Grpc',
                    'trojan://password@1.2.3.4:443#Mix-Trojan',
                    'ss://YWVzLTEyOC1nY206cGFzc3dvcmQ@1.2.3.6:8388#Mix-SS',
                    'hysteria2://pass@1.2.3.7:443?sni=h.example.com#Mix-Hy2',
                    'tuic://uuid:pass@1.2.3.8:443?sni=t.example.com#Mix-Tuic',
                    'anytls://pass@1.2.3.9:443?sni=a.example.com#Mix-Anytls',
                    'snell://psk@1.2.3.10:8388?version=4#Mix-Snell',
                ].join('\n')
            )
        );
        // 节点标签带地区前缀（如「🌍 Mix-Vmess」），按名称片段匹配
        const nodeOutbounds = parsed.outbounds.filter((outbound) =>
            /Mix-[A-Za-z0-9]+$/.test(outbound.tag)
        );
        const outboundTypes = new Set([
            'direct',
            'block',
            'dns',
            'selector',
            'urltest',
            'vless',
            'vmess',
            'trojan',
            'shadowsocks',
            'hysteria2',
            'tuic',
            'anytls',
            'http',
            'socks',
            'wireguard',
        ]);
        const transportTypes = new Set(['http', 'ws', 'grpc', 'quic', 'httpupgrade']);

        expect(
            nodeOutbounds.map((outbound) => outbound.tag.slice(outbound.tag.indexOf('Mix-'))).sort()
        ).toEqual(
            [
                'Mix-Anytls',
                'Mix-Grpc',
                'Mix-Hy2',
                'Mix-Reality',
                'Mix-SS',
                'Mix-Trojan',
                'Mix-Tuic',
                'Mix-Vless',
                'Mix-Vmess',
            ].sort()
        );
        for (const outbound of parsed.outbounds) {
            expect(outboundTypes.has(outbound.type)).toBe(true);
            if (outbound.transport) expect(transportTypes.has(outbound.transport.type)).toBe(true);
            if (outbound.tls) expect(outbound.tls.enabled).toBe(true);
        }
    });
});
