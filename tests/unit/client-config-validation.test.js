// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import yaml from 'js-yaml';
import { commandFor } from '../../scripts/check-client-configs.mjs';
import { assertSha256, GEO_FILES, platformKey } from '../../scripts/install-client-validators.mjs';

describe('client validator pure helpers', () => {
    it('runs real kernel validation as a read-only CI job', async () => {
        const workflow = yaml.load(
            await readFile(new URL('../../.github/workflows/quality.yml', import.meta.url), 'utf8')
        );
        const job = workflow.jobs.clients;
        expect(job['runs-on']).toBe('ubuntu-24.04');
        expect(job.steps.filter((step) => step.run).map((step) => step.run)).toEqual([
            'npm ci',
            'npm run install:clients',
            'npm run test:clients',
        ]);
        expect(
            job.steps.find((step) => step.uses?.startsWith('actions/checkout')).with[
                'persist-credentials'
            ]
        ).toBe(false);
        expect(job.steps.find((step) => step.uses?.startsWith('actions/upload-artifact')).if).toBe(
            'failure()'
        );
    });
    it('accepts and rejects SHA-256 digests', () => {
        const bytes = Buffer.from('misub');
        expect(
            assertSha256(bytes, 'cb4bbeae7ceda7754f1c77779f64ec5ac9d7ae2dd2d942bbffe230b45d129b8e')
        ).toBeTruthy();
        expect(() => assertSha256(bytes, '0'.repeat(64))).toThrow(/sha256 mismatch/);
    });
    it('constructs no-service validation commands', () => {
        expect(commandFor('mihomo', '/bin/mihomo', '/tmp/a.yaml', '/tmp/data')).toEqual({
            file: '/bin/mihomo',
            args: ['-t', '-d', '/tmp/data', '-f', '/tmp/a.yaml'],
        });
        expect(commandFor('singbox', '/bin/singbox', '/tmp/a.json', '/tmp/data')).toEqual({
            file: '/bin/singbox',
            args: ['check', '-c', '/tmp/a.json'],
        });
    });
    it('pins the two geography files to the release commit and digest', () => {
        expect(GEO_FILES.country[1]).toContain('/7bd0550c88c70afdc5111539c65d9ae71398691c/');
        expect(GEO_FILES.site[2]).toMatch(/^[0-9a-f]{64}$/);
    });
    it('supports only Linux x64 and arm64', () => {
        if (process.platform === 'linux' && ['x64', 'arm64'].includes(process.arch))
            expect(platformKey()).toBeTruthy();
    });
});
