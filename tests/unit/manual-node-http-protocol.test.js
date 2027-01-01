import { describe, it, expect } from 'vitest';
import { isManualNodeEntry } from '../../src/composables/manual-nodes/filters.js';

describe('manual HTTP/HTTPS proxy nodes (#515)', () => {
    it('treats explicitly flagged manual http/https proxy nodes as manual nodes', () => {
        expect(
            isManualNodeEntry({
                url: 'https://gost.example.com:8443#gost-https',
                isManualNode: true,
            })
        ).toBe(true);
        expect(
            isManualNodeEntry({
                url: 'http://proxy.example.com:8080#http-proxy',
                isManualNode: true,
            })
        ).toBe(true);
    });

    it('keeps unmarked plain http/https URLs classified as subscriptions', () => {
        expect(isManualNodeEntry({ url: 'https://example.com/subscription' })).toBe(false);
        expect(isManualNodeEntry({ url: 'http://proxy.example.com:8080' })).toBe(false);
    });

    it('still recognizes credentialed http/https proxy URIs without explicit flag', () => {
        expect(
            isManualNodeEntry({ url: 'https://user:pass@proxy.example.com:8443#auth-https' })
        ).toBe(true);
    });
});
