// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import { describe, expect, it } from 'vitest';

const root = new URL('../../', import.meta.url);
const workflowPath = new URL('.github/workflows/quality.yml', root);
const manifest = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'));

function readWorkflow() {
    expect(existsSync(workflowPath), 'quality workflow must exist').toBe(true);
    return yaml.load(readFileSync(workflowPath, 'utf8'));
}

function runCommands(job) {
    return job.steps.filter((step) => step.run).map((step) => step.run);
}

describe('quality workflow contract', () => {
    it('runs for pull requests, main pushes, and manual dispatch with read-only permissions', () => {
        const workflow = readWorkflow();
        expect(Object.keys(workflow.on).sort()).toEqual([
            'pull_request',
            'push',
            'workflow_dispatch',
        ]);
        expect(workflow.on.push.branches).toEqual(['main']);
        expect(workflow.permissions).toEqual({ contents: 'read' });
        expect(workflow.concurrency.group).toContain('github.workflow');
        expect(workflow.concurrency.group).toContain('github.ref');
        expect(workflow.concurrency['cancel-in-progress']).toBe(true);
    });

    it.each(['quality', 'browser'])(
        '%s uses a clean Node 22 install and no checkout credentials',
        (name) => {
            const job = readWorkflow().jobs[name];
            expect(job['runs-on']).toBe('ubuntu-latest');
            expect(job['timeout-minutes']).toBeGreaterThan(0);
            const checkout = job.steps.find((step) => step.uses?.startsWith('actions/checkout@'));
            expect(checkout.with['persist-credentials']).toBe(false);
            const setup = job.steps.find((step) => step.uses?.startsWith('actions/setup-node@'));
            expect(String(setup.with['node-version'])).toBe('22');
            expect(setup.with.cache).toBe('npm');
            expect(runCommands(job)[0]).toBe('npm ci');
            expect(job['continue-on-error']).toBeUndefined();
            expect(job.steps.some((step) => step['continue-on-error'])).toBe(false);
        }
    );

    it('gates quality on unit tests, lint, and production build in order', () => {
        const job = readWorkflow().jobs.quality;
        expect(runCommands(job)).toEqual([
            'npm ci',
            'node scripts/check-changed-format.mjs --base "$FORMAT_BASE"',
            'npm run test:run',
            'npm run lint',
            'npm run build',
        ]);
        expect(job.needs).toBeUndefined();
    });

    it('runs the browser gate independently with Chromium and uploads failure evidence', () => {
        const job = readWorkflow().jobs.browser;
        expect(job.needs).toBeUndefined();
        expect(runCommands(job)).toEqual([
            'npm ci',
            'npx playwright install --with-deps chromium',
            'npm run test:browser',
        ]);
        const upload = job.steps.find((step) => step.uses?.startsWith('actions/upload-artifact@'));
        expect(upload.if).toBe('failure()');
        expect(upload.with.path).toBe('test-results/');
        expect(upload.with['if-no-files-found']).toBe('warn');
        expect(upload.with.name).toBeTruthy();
    });

    it('exposes stable local quality and browser commands without adding dependencies', () => {
        expect(manifest.scripts['test:browser']).toBe('node scripts/browser-regression.mjs');
        expect(manifest.scripts.quality).toBe('npm run test:run && npm run lint && npm run build');
        expect(manifest.scripts['format:check']).toContain('prettier --check');
    });

    it('documents local checks and the incremental formatting rollout', () => {
        const path = new URL('docs/quality-checks.md', root);
        expect(existsSync(path), 'quality checks documentation must exist').toBe(true);
        const documentation = readFileSync(fileURLToPath(path), 'utf8');
        for (const command of ['npm ci', 'npm run quality', 'npm run test:browser']) {
            expect(documentation).toContain(command);
        }
        expect(documentation).toContain('test-results/');
        expect(documentation).toContain('format:check');
        expect(documentation).toContain('changed-files');
    });
});
