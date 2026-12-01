import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';

describe('Cloudflare Pages public/_headers', () => {
    it('sets no-cache on root routes and immutable long cache on /assets/*', () => {
        const content = readFileSync(resolve(process.cwd(), 'public/_headers'), 'utf8');
        expect(content).toContain('/*');
        expect(content).toContain('Cache-Control: no-cache');
        expect(content).toContain('/assets/*');
        expect(content).toContain('! Cache-Control');
        expect(content).toContain('Cache-Control: public, max-age=31536000, immutable');
    });
});
