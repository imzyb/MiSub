import { describe, expect, it } from 'vitest';
import { runOperatorChain } from '../../functions/utils/operator-runner.js';

describe('rename operator {subName} template variable', () => {
    const sampleUrl = 'ss://YWVzLTI1Ni1nY206cGFzcw==@1.2.3.4:443#HK-01';

    it('renders {subName} in regex rename replacement', async () => {
        const result = await runOperatorChain(
            [sampleUrl],
            [
                {
                    type: 'rename',
                    enabled: true,
                    params: {
                        regex: {
                            enabled: true,
                            rules: [{ pattern: '^HK-01$', replacement: '{subName}-{name}' }],
                        },
                    },
                },
            ],
            { subName: 'MyAirport' }
        );
        expect(decodeURIComponent(result[0].split('#')[1])).toBe('MyAirport-HK-01');
    });

    it('renders {subName} in template rename rewrite', async () => {
        const result = await runOperatorChain(
            [sampleUrl],
            [
                {
                    type: 'rename',
                    enabled: true,
                    params: {
                        template: {
                            enabled: true,
                            template: '{subName}-{region}-{index}',
                        },
                    },
                },
            ],
            { subName: 'MyAirport' }
        );
        expect(decodeURIComponent(result[0].split('#')[1])).toBe('MyAirport-HK-1');
    });
});
