import { describe, expect, it } from 'vitest';
import yaml from 'js-yaml';

import {
    generateBuiltinClashConfig,
    generateProxiesOnly,
} from '../../functions/modules/subscription/builtin-clash-generator.js';
import { generateBuiltinEgernConfig } from '../../functions/modules/subscription/builtin-egern-generator.js';
import { generateBuiltinLoonConfig } from '../../functions/modules/subscription/builtin-loon-generator.js';
import { generateBuiltinQuanxConfig } from '../../functions/modules/subscription/builtin-quanx-generator.js';
import { generateBuiltinSingboxConfig } from '../../functions/modules/subscription/builtin-singbox-generator.js';
import { generateBuiltinSurgeConfig } from '../../functions/modules/subscription/builtin-surge-generator.js';
import { getLoonVlessEncryptionParams } from '../../functions/modules/subscription/vless-encryption.js';
import { urlToClashProxy } from '../../functions/utils/url-to-clash.js';

const ENCRYPTION = 'synthetic.native.0rtt.test-value_with-symbols';
const LOON_ENCRYPTION =
    'mlkem768x25519plus.native.0rtt.100-111-1111.75-0-111.50-0-3333.ptjHQxBQxTJ9MWr2cd5qWIflBSACHOevTauCQwa_71U';

function vlessUrl({
    security = 'tls',
    port = 443,
    name = 'VLESS-ENC',
    dialerProxy = '',
    encryption = ENCRYPTION,
} = {}) {
    const params = new URLSearchParams({
        encryption,
        security,
        type: 'ws',
        host: 'edge.example.invalid',
        path: '/ws',
    });
    if (dialerProxy) params.set('dp', dialerProxy);

    return `vless://00000000-0000-4000-8000-000000000000@example.invalid:${port}?${params}#${name}`;
}

function findVlessProxy(config) {
    return config.proxies.find((proxy) => proxy.type === 'vless');
}

describe('VLESS Encryption output compatibility', () => {
    it.each([
        { security: 'none', port: 80 },
        { security: 'tls', port: 443 },
    ])(
        'preserves the complete parameter in the shared parser ($security)',
        ({ security, port }) => {
            const proxy = urlToClashProxy(vlessUrl({ security, port }));

            expect(proxy.encryption).toBe(ENCRYPTION);
        }
    );

    it('emits the complete parameter in full and proxies-only Mihomo YAML', () => {
        const node = vlessUrl();
        const full = yaml.load(generateBuiltinClashConfig(node, { isMeta: true }));
        const proxiesOnly = yaml.load(generateProxiesOnly(node));

        expect(findVlessProxy(full).encryption).toBe(ENCRYPTION);
        expect(findVlessProxy(proxiesOnly).encryption).toBe(ENCRYPTION);
    });

    it('preserves encryption on a VLESS node that uses a dialer proxy', () => {
        const proxy = urlToClashProxy(vlessUrl({ dialerProxy: 'upstream' }));

        expect(proxy).toMatchObject({
            encryption: ENCRYPTION,
            'dialer-proxy': 'upstream',
        });
    });

    it('emits the complete parameter in Surge output', () => {
        const output = generateBuiltinSurgeConfig(vlessUrl());
        const nodeLine = output.split('\n').find((line) => line.includes(' = vless,'));

        expect(nodeLine).toContain(`encryption=${ENCRYPTION}`);
    });

    it('maps a documented client string to Loon Encryption parameters', () => {
        const output = generateBuiltinLoonConfig(vlessUrl({ encryption: LOON_ENCRYPTION }));
        const nodeLine = output.split('\n').find((line) => line.includes(' = vless,'));

        expect(nodeLine).toContain('encryption-mode=native');
        expect(nodeLine).toContain('encryption-rtt=0rtt');
        expect(nodeLine).not.toContain('encryption-padding=');
        expect(nodeLine).toContain(
            'encryption-public-keys=ptjHQxBQxTJ9MWr2cd5qWIflBSACHOevTauCQwa_71U'
        );
    });

    it('preserves non-default Loon padding and multiple public keys', () => {
        const secondKey = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
        const encryption = `mlkem768x25519plus.native.1rtt.99-1-2.50-3-4.25-5-6.${LOON_ENCRYPTION.split('.').at(-1)}.${secondKey}`;

        expect(getLoonVlessEncryptionParams(encryption)).toEqual([
            'encryption-mode=native',
            'encryption-rtt=1rtt',
            'encryption-padding=99-1-2.50-3-4.25-5-6',
            `encryption-public-keys=${LOON_ENCRYPTION.split('.').at(-1)}.${secondKey}`,
        ]);
    });

    it('accepts Xray post-quantum public keys', () => {
        const postQuantumKey = Buffer.alloc(1184, 1).toString('base64url');
        const encryption = `mlkem768x25519plus.xorpub.0rtt.${postQuantumKey}`;

        expect(getLoonVlessEncryptionParams(encryption)).toEqual([
            'encryption-mode=xorpub',
            'encryption-rtt=0rtt',
            `encryption-public-keys=${postQuantumKey}`,
        ]);
    });

    it('does not mistake a key-shaped numeric Base64URL value for padding', () => {
        const numericKey = `1-2-${'3'.repeat(39)}`;
        expect(Buffer.from(numericKey, 'base64url')).toHaveLength(32);

        expect(
            getLoonVlessEncryptionParams(`mlkem768x25519plus.random.0rtt.${numericKey}`)
        ).toEqual([
            'encryption-mode=random',
            'encryption-rtt=0rtt',
            `encryption-public-keys=${numericKey}`,
        ]);
    });

    it.each([
        'mlkem768x25519plus.native.0rtt.50-1-2.50-3-4.ptjHQxBQxTJ9MWr2cd5qWIflBSACHOevTauCQwa_71U',
        `mlkem768x25519plus.native.0rtt.${Buffer.alloc(31, 1).toString('base64url')}`,
    ])('fails closed for malformed Loon boundaries: %s', (encryption) => {
        expect(getLoonVlessEncryptionParams(encryption)).toEqual([]);
    });

    it('does not guess Loon fields for an unrecognized client string', () => {
        const output = generateBuiltinLoonConfig(vlessUrl());
        const nodeLine = output.split('\n').find((line) => line.includes(' = vless,'));

        expect(nodeLine).not.toContain('encryption-');
        expect(nodeLine).not.toContain(ENCRYPTION);
    });

    it('does not emit unsupported fields in sing-box, Quantumult X, or Egern', () => {
        const node = vlessUrl();
        const singbox = generateBuiltinSingboxConfig(node);
        const quanx = generateBuiltinQuanxConfig(node);
        const egern = generateBuiltinEgernConfig(node);

        expect(singbox).not.toContain(ENCRYPTION);
        expect(quanx).not.toContain(ENCRYPTION);
        expect(egern).not.toContain(ENCRYPTION);
    });
});
