import { describe, expect, it } from 'vitest';
import yaml from 'js-yaml';
import { protocolFixtures, unsupportedFixtures } from '../fixtures/protocol-compatibility.js';
import { extractValidNodes } from '../../functions/modules/utils/node-parser.js';
import { generateBuiltinClashConfig } from '../../functions/modules/subscription/builtin-clash-generator.js';
import { generateBuiltinSingboxConfig } from '../../functions/modules/subscription/builtin-singbox-generator.js';

const options = { addFlagEmoji: false, ruleLevel: 'base', skipCertVerify: false };

function extract(input, count = 1) {
    const nodes = extractValidNodes(input);
    expect(nodes).toHaveLength(count);
    expect(nodes.every((node) => typeof node === 'string' && node.includes('://'))).toBe(true);
    return nodes.join('\n');
}

function clashNodes(input) {
    const config = yaml.load(generateBuiltinClashConfig(input, options));
    expect(config['proxy-groups'].length).toBeGreaterThan(0);
    return config.proxies;
}

function singboxNodes(input) {
    const config = JSON.parse(generateBuiltinSingboxConfig(input, options));
    expect(config.route.final).toBeTruthy();
    return config.outbounds.filter((node) => node.server);
}

function assertClash(node, fixture) {
    expect(node).toMatchObject({ name: fixture.id, ...fixture.clashExpected });
    expect(node).not.toHaveProperty('metadata');
    // 缺省与显式 false 均必须保持证书验证，不要求生成多余的 false 字段。
    if (!fixture.clashExpected['skip-cert-verify']) {
        expect(node['skip-cert-verify'] === true).toBe(false);
    }
    if (!fixture.clashExpected.network) expect(node.network || 'tcp').toBe('tcp');
    if (!fixture.clashExpected.tls) expect(node.tls === true).toBe(false);
}

function assertSingbox(node, fixture) {
    expect(node).toMatchObject({ tag: fixture.id, ...fixture.singboxExpected });
    if (fixture.singboxExpected.tls) {
        if (!fixture.singboxExpected.tls.insecure) expect(node.tls.insecure === true).toBe(false);
    } else {
        expect(node).not.toHaveProperty('tls');
    }
    if (!fixture.singboxExpected.transport) expect(node).not.toHaveProperty('transport');
    expect(node).not.toHaveProperty('metadata');
    expect(node).not.toHaveProperty('udp_relay_mode');
}

describe('合成协议 URI -> extractValidNodes -> builtin 配置', () => {
    it('样本名称唯一并覆盖六协议，UUID 与保留地址有效', () => {
        expect(protocolFixtures).toHaveLength(13);
        expect(new Set(protocolFixtures.map(({ id }) => id)).size).toBe(protocolFixtures.length);
        expect(new Set(protocolFixtures.map(({ clashExpected }) => clashExpected.type))).toEqual(
            new Set(['vless', 'vmess', 'trojan', 'ss', 'hysteria2', 'tuic'])
        );
        for (const fixture of protocolFixtures) {
            expect(fixture.clashExpected.server).toBe('192.0.2.1');
            expect(fixture.singboxExpected.server).toBe('192.0.2.1');
            if (fixture.clashExpected.uuid) {
                expect(fixture.clashExpected.uuid).toMatch(
                    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
                );
            }
        }
    });

    for (const fixture of protocolFixtures) {
        it(`${fixture.id} / Clash 参数保留`, () => {
            const nodes = clashNodes(extract(fixture.uri));
            expect(nodes).toHaveLength(1);
            assertClash(nodes[0], fixture);
        });
        // 使用普通失败断言保留生产缺陷，禁止改为 skip/fails 或接受丢参。
        it(`${fixture.id} / sing-box 参数保留`, () => {
            const nodes = singboxNodes(extract(fixture.uri));
            expect(nodes).toHaveLength(1);
            assertSingbox(nodes[0], fixture);
        });
    }

    it('混合订阅经过提取后两端均保留所有节点和顺序', () => {
        const input = extract(
            protocolFixtures.map(({ uri }) => uri).join('\r\n'),
            protocolFixtures.length
        );
        expect(clashNodes(input).map(({ name }) => name)).toEqual(
            protocolFixtures.map(({ id }) => id)
        );
        expect(singboxNodes(input).map(({ tag }) => tag)).toEqual(
            protocolFixtures.map(({ id }) => id)
        );
    });

    it('Base64 订阅包装仍经过同一提取与生成链路', () => {
        const fixture = protocolFixtures.find(({ id }) => id === 'ss-aead');
        const input = extract(Buffer.from(fixture.uri).toString('base64'));
        assertClash(clashNodes(input)[0], fixture);
        assertSingbox(singboxNodes(input)[0], fixture);
    });

    it('YAML 导入保留 Trojan WS 的证书开关、Host 与含查询参数的 path', () => {
        const input = extract(`proxies:
  - name: yaml-trojan-ws
    type: trojan
    server: 192.0.2.1
    port: 443
    password: synthetic@pass:word
    sni: example.com
    skip-cert-verify: true
    network: ws
    ws-opts:
      path: /compat?ed=2048
      headers:
        Host: example.com
`);
        const fixture = protocolFixtures.find(({ id }) => id === 'trojan-ws-tls');
        const yamlFixture = { ...fixture, id: 'yaml-trojan-ws' };
        assertClash(clashNodes(input)[0], yamlFixture);
        assertSingbox(singboxNodes(input)[0], yamlFixture);
    });
});

describe('目标内核不支持的能力', () => {
    for (const fixture of unsupportedFixtures) {
        it(`${fixture.id} / ${fixture.reason}`, () => {
            const keep = protocolFixtures.find(({ id }) => id === 'ss-aead');
            const input = extract(`${fixture.uri}\n${keep.uri}`, 2);
            expect(clashNodes(input)).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({ name: fixture.id, ...fixture.clashExpected }),
                ])
            );
            const config = JSON.parse(generateBuiltinSingboxConfig(input, options));
            expect(config.outbounds.filter((node) => node.server).map(({ tag }) => tag)).toEqual([
                keep.id,
            ]);
            for (const outbound of config.outbounds) {
                expect(outbound.outbounds || []).not.toContain(fixture.id);
            }
        });
    }

    it('TUIC 的 Clash udp-relay-mode 不生成 sing-box 不存在的字段', () => {
        const fixture = protocolFixtures.find(({ id }) => id === 'tuic-v5');
        const input = extract(fixture.uri);
        expect(clashNodes(input)[0]['udp-relay-mode']).toBe('native');
        const [node] = singboxNodes(input);
        expect(node).not.toHaveProperty('udp_relay_mode');
        expect(node).not.toHaveProperty('udp-relay-mode');
    });
});
