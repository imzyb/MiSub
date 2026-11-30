import { describe, it, expect } from 'vitest';
import { parseNodeList } from '../../functions/modules/utils/node-parser.js';

describe('node-parser inline proxy-providers', () => {
    it('extracts nodes from Mihomo JSON inline proxy-providers payload', () => {
        const jsonConfig = JSON.stringify({
            'proxy-providers': {
                'demo-ss': {
                    type: 'inline',
                    payload: [
                        {
                            name: 'ss-demo',
                            type: 'ss',
                            server: '198.51.100.10',
                            port: 8388,
                            cipher: 'chacha20-poly1305',
                            password: 'sample-password-1',
                        },
                    ],
                },
                'demo-other': {
                    type: 'inline',
                    payload: [
                        {
                            name: 'vless-demo',
                            type: 'vless',
                            server: '192.0.2.10',
                            port: 443,
                            uuid: '11111111-1111-4111-8111-111111111111',
                            tls: true,
                            servername: 'example.invalid',
                            network: 'tcp',
                        },
                        {
                            name: 'hy2-demo',
                            type: 'hysteria2',
                            server: '192.0.2.20',
                            port: 8443,
                            password: 'sample-password-2',
                            sni: 'example.invalid',
                        },
                    ],
                },
                'demo-http': {
                    type: 'http',
                    url: 'https://example.invalid/sub.yaml',
                },
            },
        });
        const nodes = parseNodeList(jsonConfig);
        expect(nodes).toHaveLength(3);
        expect(nodes[0].url).toContain('ss://');
        expect(nodes[1].url).toContain('vless://');
        expect(nodes[2].url).toContain('hysteria2://');
    });
});
