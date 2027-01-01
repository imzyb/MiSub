import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { promisify } from 'node:util';
import path from 'node:path';
import yaml from 'js-yaml';
import { protocolFixtures } from '../tests/fixtures/protocol-compatibility.js';
import { extractValidNodes } from '../functions/modules/utils/node-parser.js';
import { generateBuiltinClashConfig } from '../functions/modules/subscription/builtin-clash-generator.js';
import { generateBuiltinSingboxConfig } from '../functions/modules/subscription/builtin-singbox-generator.js';

const run = promisify(execFile);
export function commandFor(kind, binary, config, dataDir) {
    return kind === 'mihomo'
        ? { file: binary, args: ['-t', '-d', dataDir, '-f', config] }
        : { file: binary, args: ['check', '-c', config] };
}
async function resolveBinary(explicit, kind) {
    const candidates =
        kind === 'mihomo'
            ? [
                  explicit,
                  path.join(path.dirname(explicit), 'mihomo-linux-amd64-compatible-v1.19.36'),
              ]
            : [
                  explicit,
                  path.join(path.dirname(explicit), 'sing-box-1.14.13-linux-arm64', 'sing-box'),
                  path.join(path.dirname(explicit), 'sing-box-1.14.13-linux-amd64', 'sing-box'),
                  path.join(path.dirname(explicit), 'sing-box'),
              ];
    for (const candidate of candidates) {
        try {
            await import('node:fs/promises').then(({ access }) => access(candidate));
            return candidate;
        } catch {}
    }
    return explicit;
}
export async function validateConfig(kind, binary, config, dataDir) {
    const command = commandFor(kind, binary, config, dataDir);
    return run(command.file, command.args, { timeout: 120_000, maxBuffer: 10 * 1024 * 1024 });
}
function nodes() {
    const nodes = extractValidNodes(protocolFixtures.map(({ uri }) => uri).join('\n'));
    assert.equal(nodes.length, protocolFixtures.length);
    return nodes.join('\n');
}
export async function createConfigs(outDir) {
    await mkdir(outDir, { recursive: true });
    const input = nodes();
    const files = [];
    for (const ruleLevel of ['base', 'std', 'full', 'relay']) {
        const clash = path.join(outDir, `clash-${ruleLevel}.yaml`);
        const singbox = path.join(outDir, `singbox-${ruleLevel}.json`);
        const clashText = generateBuiltinClashConfig(input, { ruleLevel, isMeta: true });
        const singboxText = generateBuiltinSingboxConfig(input, { ruleLevel });
        const expectedCount = protocolFixtures.length * (ruleLevel === 'relay' ? 2 : 1);
        assert.equal(yaml.load(clashText).proxies.length, expectedCount);
        assert.equal(
            JSON.parse(singboxText).outbounds.filter((node) => node.server).length,
            expectedCount
        );
        await writeFile(clash, clashText);
        await writeFile(singbox, singboxText);
        files.push({ ruleLevel, clash, singbox });
    }
    return files;
}
async function main() {
    const args = process.argv.slice(2);
    const binDir = args.includes('--bin-dir') ? args[args.indexOf('--bin-dir') + 1] : undefined;
    const root = path.resolve('test-results/clients');
    const configs = await createConfigs(root);
    const mihomo = await resolveBinary(
        process.env.MIHOMO_BIN ||
            (binDir && path.join(binDir, 'mihomo')) ||
            path.resolve('node_modules/.cache/misub-clients/mihomo'),
        'mihomo'
    );
    const singbox = await resolveBinary(
        process.env.SINGBOX_BIN ||
            (binDir && path.join(binDir, 'singbox')) ||
            path.resolve('node_modules/.cache/misub-clients/singbox'),
        'singbox'
    );
    const dataDir =
        process.env.MIHOMO_DATA_DIR ||
        path.resolve('node_modules/.cache/misub-clients/mihomo-data');
    const logs = [];
    for (const item of configs) {
        for (const [kind, binary, config] of [
            ['mihomo', mihomo, item.clash],
            ['singbox', singbox, item.singbox],
        ]) {
            try {
                await validateConfig(kind, binary, config, dataDir);
                logs.push(`${kind} ${item.ruleLevel} ok`);
            } catch (error) {
                logs.push(
                    `${kind} ${item.ruleLevel} failed\n${error.stdout || ''}\n${error.stderr || error.message}`
                );
            }
        }
    }
    await writeFile(path.join(root, 'summary.log'), `${logs.join('\n')}\n`);
    console.log(logs.join('\n'));
    if (logs.some((line) => line.includes(' failed')))
        throw new Error('Client configuration validation failed');
}
if (process.argv[1] === new URL(import.meta.url).pathname)
    main().catch((error) => {
        console.error(error.stack || error);
        process.exitCode = 1;
    });
