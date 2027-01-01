import { execFile } from 'node:child_process';
import { lstat, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import * as prettier from 'prettier';

const execute = promisify(execFile);

async function main() {
    const options = { head: 'HEAD', cwd: process.cwd() };
    const args = process.argv.slice(2);
    for (let index = 0; index < args.length; index += 2) {
        const key = args[index];
        const value = args[index + 1];
        if (!['--base', '--head', '--cwd'].includes(key) || !value || value.startsWith('--')) {
            throw new Error('Usage: --base SHA [--head SHA] [--cwd directory]');
        }
        options[key.slice(2)] = value;
    }
    if (!options.base) throw new Error('--base is required');
    process.chdir(resolve(options.cwd));
    const git = async (...parameters) => {
        const pending = execute('git', parameters, {
            encoding: 'utf8',
            maxBuffer: 16 * 1024 * 1024,
        });
        pending.child.stdin.end();
        const { stdout } = await pending;
        return stdout;
    };
    const root = (await git('rev-parse', '--show-toplevel')).trim();
    process.chdir(root);
    const revision = async (value) =>
        (await git('rev-parse', '--verify', '--end-of-options', `${value}^{commit}`)).trim();
    const base = /^0{40,64}$/.test(options.base)
        ? (await git('hash-object', '-t', 'tree', '--stdin')).trim()
        : await revision(options.base);
    const head = await revision(options.head);
    const changed = await git('diff', '--name-only', '-z', '--diff-filter=ACMR', base, head, '--');
    let checked = 0;
    let failed = false;
    for (const name of new Set(changed.split('\0').filter(Boolean))) {
        const path = resolve(root, name);
        try {
            let stat;
            try {
                stat = await lstat(path);
            } catch (error) {
                if (error.code === 'ENOENT') continue;
                throw error;
            }
            if (!stat.isFile()) continue;
            const info = await prettier.getFileInfo(path, {
                ignorePath: resolve(root, '.prettierignore'),
            });
            if (info.ignored || !info.inferredParser) continue;
            const config = await prettier.resolveConfig(path, { editorconfig: true });
            checked += 1;
            if (
                !(await prettier.check(await readFile(path, 'utf8'), { ...config, filepath: path }))
            ) {
                console.error(`Format mismatch ${JSON.stringify(name)}`);
                failed = true;
            }
        } catch (error) {
            console.error(`Cannot check ${JSON.stringify(name)}\n${error.message}`);
            failed = true;
        }
    }
    console.log(`Checked ${checked} changed files.`);
    if (failed) process.exitCode = 1;
}

main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
});
