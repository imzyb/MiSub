import { describe, it, expect } from 'vitest';
import { generateBuiltinLoonConfig } from '../../functions/modules/subscription/builtin-loon-generator.js';

describe('Loon 内置生成器', () => {
    it('应处理 realityOpts 参数', () => {
        const vless =
            'vless://uuid@1.2.3.4:443?type=tcp&security=reality&pbk=pubkey123&sid=shortid#RealityNode';
        const result = generateBuiltinLoonConfig(vless);
        expect(result).toContain('RealityNode = vless');
        expect(result).toContain('reality=true');
        expect(result).toContain('public-key=pubkey123');
        expect(result).toContain('short-id=shortid');
    });

    it('应保留 VLESS flow 参数且不默认跳过证书验证', () => {
        const vless =
            'vless://uuid@1.2.3.4:443?type=tcp&security=reality&flow=xtls-rprx-vision&pbk=pubkey123&sid=shortid#RealityFlow';
        const result = generateBuiltinLoonConfig(vless);
        expect(result).toContain('flow=xtls-rprx-vision');
        expect(result).not.toContain('skip-cert-verify=true');
    });

    it('应对重名节点添加 _1 后缀', () => {
        const nodeList = [
            'ss://YWVzLTEyOC1nY206cGFzc3dvcmQ=@1.2.3.4:8388#SameName',
            'ss://YWVzLTEyOC1nY206cGFzc3dvcmQ=@5.6.7.8:8388#SameName',
        ].join('\n');
        const result = generateBuiltinLoonConfig(nodeList);
        expect(result).toContain('SameName = Shadowsocks');
        expect(result).toContain('SameName_1 = Shadowsocks');
    });

    it('应输出 AnyTLS 节点并保留 sni/alpn/skip-cert-verify', () => {
        const anytls =
            'anytls://pass123@1.2.3.4:443?sni=cdn.example.com&alpn=h2%2Chttp%2F1.1&allowInsecure=1#AnyTLSNode';
        const result = generateBuiltinLoonConfig(anytls);
        expect(result).toContain('AnyTLSNode = anytls, 1.2.3.4, 443, pass123');
        expect(result).toContain('sni=cdn.example.com');
        expect(result).toContain('alpn=h2');
        expect(result).toContain('skip-cert-verify=true');
    });

    it('应输出 VLESS XHTTP REALITY 的 path、host 和 xhttp-mode 参数', () => {
        const vlessXhttp =
            'vless://0e634a73-e0f8-400c-b2bf-d0734284dac8@154.83.135.108:10023?security=reality&encryption=none&pbk=pubkey123&fp=chrome&type=xhttp&mode=stream-one&path=%2F49053bd459cb&sni=www.analog.com&sid=bbced3519433f4df#US-LA-Light';
        const result = generateBuiltinLoonConfig(vlessXhttp);
        expect(result).toContain('transport=xhttp');
        expect(result).toContain('path=/49053bd459cb');
        expect(result).toContain('host=www.analog.com');
        expect(result).toContain('xhttp-mode=stream-one');
        expect(result).not.toContain(', mode=stream-one');
        expect(result).toContain('public-key=pubkey123');
        expect(result).toContain('short-id=bbced3519433f4df');
    });

    it.each(['base', 'std', 'full', 'relay'])(
        '内置 %s 规则档不得输出 MATCH，且只保留一条末尾 FINAL',
        (level) => {
            const result = generateBuiltinLoonConfig('trojan://password@1.2.3.4:443#HK-01', {
                ruleLevel: level,
            });
            const lines = result.trim().split('\n');
            expect(lines.filter((line) => line.startsWith('MATCH,'))).toEqual([]);
            const finalLines = lines.filter((line) => line.startsWith('FINAL,'));
            expect(finalLines).toHaveLength(1);
            expect(finalLines[0]).toBe(`FINAL,${level === 'relay' ? '🌍 总出口' : '🚀 节点选择'}`);
            expect(lines.at(-1)).toBe(finalLines[0]);
        }
    );
});
