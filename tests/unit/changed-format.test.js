// @vitest-environment node
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const cli = fileURLToPath(new URL('../../scripts/check-changed-format.mjs', import.meta.url));
let cwd;
const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const write = (name, text) => writeFileSync(join(cwd, name), text);
function commit() {
    git('add', '-A');
    git('commit', '-qm', 'fixture');
    return git('rev-parse', 'HEAD');
}
function run(...args) {
    return spawnSync(process.execPath, [cli, '--cwd', cwd, ...args], { encoding: 'utf8' });
}

describe('incremental format workflow', () => {
    it('compares the event base with the current checkout using full history', () => {
        const workflow = yaml.load(
            readFileSync(new URL('../../.github/workflows/quality.yml', import.meta.url), 'utf8')
        );
        const steps = workflow.jobs.quality.steps;
        expect(
            steps.find((step) => step.uses?.startsWith('actions/checkout@')).with['fetch-depth']
        ).toBe(0);
        const format = steps.find((step) => step.env?.FORMAT_BASE);
        expect(format.env.FORMAT_BASE).toBe(
            "${{ github.event.pull_request.base.sha || github.event.before || 'HEAD^' }}"
        );
        expect(format.run).toBe('node scripts/check-changed-format.mjs --base "$FORMAT_BASE"');
    });
});

describe('changed-files format CLI', () => {
    beforeEach(() => {
        cwd = mkdtempSync(join(tmpdir(), 'changed-format-'));
        git('init', '-q');
        git('config', 'user.email', 'test@example.com');
        git('config', 'user.name', 'Test');
        write('.prettierrc.json', '{ "singleQuote": true, "tabWidth": 4 }\n');
        write('historical.js', 'const old={a:1}');
        commit();
    });
    afterEach(() => rmSync(cwd, { recursive: true, force: true }));

    it('checks additions and modifications without touching historical files', () => {
        const base = git('rev-parse', 'HEAD');
        write('new.js', "const value = 'ok';\n");
        write('historical.js', 'const old = { a: 1 };\n');
        commit();
        expect(run('--base', base).status).toBe(0);
        expect(readFileSync(join(cwd, 'new.js'), 'utf8')).toBe("const value = 'ok';\n");
    });

    it('fails for bad formatting and leaves all content unchanged', () => {
        const base = git('rev-parse', 'HEAD');
        const name = '空 格\nfile.js';
        write(name, 'const bad={a:1}');
        commit();
        const result = run('--base', base);
        expect(result.status).toBe(1);
        expect(result.stdout + result.stderr).toContain(JSON.stringify(name));
        expect(readFileSync(join(cwd, name), 'utf8')).toBe('const bad={a:1}');
        expect(readFileSync(join(cwd, 'historical.js'), 'utf8')).toBe('const old={a:1}');
    });

    it('checks rename destinations and skips deletions, ignored files, and unknown parsers', () => {
        const base = git('rev-parse', 'HEAD');
        git('mv', 'historical.js', 'renamed.js');
        write('.prettierignore', 'ignored.js\n');
        write('ignored.js', 'const ignored={a:1}');
        write('data.unknown', 'unformatted data');
        commit();
        expect(run('--base', base).status).toBe(1);
        rmSync(join(cwd, 'renamed.js'));
        commit();
        expect(run('--base', base).status).toBe(0);
    });

    it('reads checkout content and honors an explicit head range', () => {
        const base = git('rev-parse', 'HEAD');
        write('selected.js', 'const selected = 1;\n');
        const head = commit();
        write('later.js', 'const later={a:1}');
        commit();
        expect(run('--base', base, '--head', head).status).toBe(0);
        write('selected.js', 'const selected={a:1}');
        expect(run('--base', base, '--head', head).status).toBe(1);
    });

    it('passes empty diffs and skips files removed from the checkout', () => {
        const base = git('rev-parse', 'HEAD');
        expect(run('--base', base).status).toBe(0);
        write('removed.js', 'const bad={a:1}');
        commit();
        rmSync(join(cwd, 'removed.js'));
        expect(run('--base', base).status).toBe(0);
    });

    it('uses the empty tree for an all-zero push base', () => {
        expect(run('--base', '0'.repeat(40)).status).toBe(1);
        write('historical.js', 'const old = { a: 1 };\n');
        expect(run('--base', '0'.repeat(40)).status).toBe(0);
    });

    it.each([
        [],
        ['--base', 'missing-ref'],
        ['--base', 'HEAD', '--head', 'missing-ref'],
        ['--wat'],
    ])('rejects invalid arguments or references %j', (...args) => {
        const result = run(...args);
        expect(result.status).toBe(1);
        expect(result.stderr).toMatch(/base|head|argument|usage|git/i);
    });

    it('reports parser errors with the failing path', () => {
        const base = git('rev-parse', 'HEAD');
        write('broken.js', 'const = ;');
        commit();
        const result = run('--base', base);
        expect(result.status).toBe(1);
        expect(result.stdout + result.stderr).toContain('broken.js');
    });
});
