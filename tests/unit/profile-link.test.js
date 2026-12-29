import { describe, expect, it } from 'vitest';
import { resolveProfilePublicOrigin } from '../../src/utils/profile-link.js';

describe('resolveProfilePublicOrigin', () => {
    it('uses the configured HTTPS domain and adds the scheme when omitted', () => {
        expect(resolveProfilePublicOrigin('https://dashboard.example.com', 'rule.x-xj.eu.cc')).toBe(
            'https://rule.x-xj.eu.cc'
        );
    });

    it('uses the current origin when no custom domain is configured', () => {
        expect(resolveProfilePublicOrigin('https://dashboard.example.com', '')).toBe(
            'https://dashboard.example.com'
        );
    });

    it.each([
        'http://rule.x-xj.eu.cc',
        'https://rule.x-xj.eu.cc/path',
        'https://user:pass@rule.x-xj.eu.cc',
        'not a domain',
    ])('rejects an invalid custom domain: %s', (domain) => {
        expect(resolveProfilePublicOrigin('https://dashboard.example.com', domain)).toBe('');
    });
});
