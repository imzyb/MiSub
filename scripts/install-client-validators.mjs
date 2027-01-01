import { createHash } from 'node:crypto';
import { chmod, mkdir, rename, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const CLIENT_CACHE_DIR = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../node_modules/.cache/misub-clients'
);
const TIMEOUT_MS = 120_000;
const RELEASES = {
    mihomo: {
        repo: 'MetaCubeX/mihomo',
        tag: 'v1.19.36',
        assets: {
            x64: [
                'mihomo-linux-amd64-compatible-v1.19.36.gz',
                'fd5dffb1d8b3a9428fc63b42dc31c7620165cb46a76e0fe313eb1d41ef4d0f69',
            ],
            arm64: [
                'mihomo-linux-arm64-v1.19.36.gz',
                '8ded8c0519e8c10cecdc0e41f1317e798c47947f7337c91a562600ab3ce60925',
            ],
        },
    },
    singbox: {
        repo: 'SagerNet/sing-box',
        tag: 'v1.14.13',
        assets: {
            x64: [
                'sing-box-1.14.13-linux-amd64.tar.gz',
                '330664c1c5e10594ca2800a92365459afff3edaf1fae23d8231704f9c136bdb6',
            ],
            arm64: [
                'sing-box-1.14.13-linux-arm64.tar.gz',
                '7575d2f2cbf7b94a69d3d2d14e7c999eb1f26ead5b8fed0679e3170a0fe70b6b',
            ],
        },
    },
};
export const GEO_COMMIT = '7bd0550c88c70afdc5111539c65d9ae71398691c';
export const GEO_FILES = {
    country: [
        'geoip.db',
        'https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/7bd0550c88c70afdc5111539c65d9ae71398691c/geoip.db',
        '71078dadfc9aa7353e684a4bdf60ad19ecfeb173ca390412924350ec71ccff59',
    ],
    site: [
        'geosite.dat',
        'https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/7bd0550c88c70afdc5111539c65d9ae71398691c/geosite.dat',
        '5a8c5a5733c9589b94a93373842d430c219e0f7e050cd753c4db7629548bae68',
    ],
};

export function sha256(buffer) {
    return createHash('sha256').update(buffer).digest('hex');
}
export function assertSha256(buffer, expected, label = 'asset') {
    const actual = sha256(buffer);
    if (actual !== expected)
        throw new Error(`${label} sha256 mismatch: expected ${expected}, got ${actual}`);
    return actual;
}
export function platformKey() {
    if (process.platform !== 'linux')
        throw new Error(`unsupported platform ${process.platform}, Linux is required`);
    if (process.arch === 'x64') return 'x64';
    if (process.arch === 'arm64') return 'arm64';
    throw new Error(`unsupported architecture ${process.arch}`);
}
async function fetchBytes(url) {
    const response = await fetch(url, {
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { accept: 'application/octet-stream' },
    });
    if (!response.ok) throw new Error(`download failed ${response.status} ${url}`);
    return Buffer.from(await response.arrayBuffer());
}
async function releaseAsset(name, key) {
    const spec = RELEASES[name];
    const [assetName, expected] = spec.assets[key];
    const api = `https://api.github.com/repos/${spec.repo}/releases/tags/${spec.tag}`;
    const response = await fetch(api, {
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { accept: 'application/vnd.github+json', 'user-agent': 'misub-client-validator' },
    });
    if (!response.ok) throw new Error(`GitHub release API failed ${response.status}`);
    const release = await response.json();
    const asset = release.assets?.find((item) => item.name === assetName);
    if (!asset || asset.digest !== `sha256:${expected}`)
        throw new Error(`unapproved ${name} asset or digest for ${assetName}`);
    return { assetName, expected, bytes: await fetchBytes(asset.browser_download_url) };
}
async function installBinary(name, key, root) {
    const { assetName, expected, bytes } = await releaseAsset(name, key);
    assertSha256(bytes, expected, assetName);
    const temp = path.join(root, `${name}.download`);
    await writeFile(temp, bytes);
    const target = path.join(root, name);
    if (assetName.endsWith('.tar.gz')) {
        const { execFile } = await import('node:child_process');
        const { promisify } = await import('node:util');
        const entry = assetName.replace(/\.tar\.gz$/, '') + '/sing-box';
        await promisify(execFile)('tar', ['-xzf', temp, '-C', root, '--', entry], {
            timeout: TIMEOUT_MS,
        });
        await rename(path.join(root, entry), target);
    } else if (assetName.endsWith('.gz')) {
        const { gunzip } = await import('node:zlib');
        const { promisify } = await import('node:util');
        await writeFile(`${temp}.bin`, await promisify(gunzip)(bytes));
        await rename(`${temp}.bin`, target);
    } else if (assetName.endsWith('.tar.gz')) {
        throw new Error(
            'tar.gz extraction requires a platform archive extractor and is intentionally unsupported by the shell-free installer'
        );
    }
    await chmod(target, 0o755);
    return target;
}
async function installGeo(root) {
    const dataDir = path.join(root, 'mihomo-data');
    await mkdir(dataDir, { recursive: true });
    for (const [key, [file, url, expected]] of Object.entries(GEO_FILES)) {
        const bytes = await fetchBytes(url);
        const digest = assertSha256(bytes, expected, file);
        const target = path.join(dataDir, file);
        await writeFile(target, bytes);
        await writeFile(`${target}.sha256`, `${digest}  ${file}\n`);
        console.log(`installed ${key} ${file} ${digest}`);
    }
    return dataDir;
}
export async function installClients(root = CLIENT_CACHE_DIR) {
    const key = platformKey();
    await mkdir(root, { recursive: true });
    const mihomo = await installBinary('mihomo', key, root);
    const singbox = await installBinary('singbox', key, root);
    const dataDir = await installGeo(root);
    await writeFile(
        path.join(root, 'manifest.json'),
        JSON.stringify(
            {
                mihomo: RELEASES.mihomo.tag,
                singbox: RELEASES.singbox.tag,
                geoCommit: GEO_COMMIT,
                platform: key,
            },
            null,
            2
        )
    );
    return { mihomo, singbox, dataDir };
}
if (process.argv[1] === fileURLToPath(import.meta.url))
    installClients()
        .then((result) => console.log(JSON.stringify(result, null, 2)))
        .catch((error) => {
            console.error(error.stack || error);
            process.exitCode = 1;
        });
