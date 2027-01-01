import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as source from '../../functions/modules/subscription/template-source.js';
import { DEFAULT_SUBCONVERTER_BACKEND } from '../../functions/modules/config.js';

const {
    resolveTemplateUrl,
    resolveTemplateSource,
    resolveExternalTemplateConfigUrl,
    normalizeExternalTemplateConfigUrl,
    normalizeSubconverterBackend,
    buildExternalSubconverterUrl,
} = source;
const backend = 'convert.example.com';
const flags = ['udp', 'emoji', 'scv', 'sort', 'tfo', 'list'];
let fetchMock;

beforeEach(() => {
    fetchMock = vi.fn(() => {
        throw new Error('Template source helpers must not fetch');
    });
    vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
    try {
        expect(fetchMock).not.toHaveBeenCalled();
    } finally {
        vi.unstubAllGlobals();
    }
});

describe('template-source direct contracts', () => {
    it.each([
        [' BUILTIN ', 'remote', ' fallback ', ''],
        [' GLOBAL ', 'ignored', ' fallback ', 'fallback'],
        ['custom_template', ' custom:local ', 'fallback', 'custom:local'],
        ['custom_template', 'Custom:local', 'fallback', ''],
        ['custom_template', 'https://example.com/a.ini', 'fallback', ''],
        ['preset', ' value ', 'fallback', 'value'],
        ['custom', ' value ', 'fallback', 'value'],
        ['preset', '', 'fallback', ''],
        ['custom', null, 'fallback', ''],
        ['unknown', ' value ', 'fallback', 'value'],
        ['', '', ' fallback ', 'fallback'],
        [undefined, undefined, ' fallback ', 'fallback'],
        [42, {}, false, ''],
    ])(
        'resolves mode %s with existing trimming and fallback rules',
        (mode, value, fallback, expected) => {
            expect(resolveTemplateUrl(mode, value, fallback)).toBe(expected);
        }
    );

    it('keeps omitted fallback defaults', () => {
        expect(resolveTemplateUrl()).toBe('');
        expect(resolveTemplateUrl('global', 'ignored')).toBe('');
    });

    it.each([
        [undefined, { kind: 'none', value: '' }],
        [42, { kind: 'none', value: '' }],
        ['  ', { kind: 'none', value: '' }],
        [' builtin:demo ', { kind: 'builtin', value: 'demo' }],
        ['custom:local', { kind: 'custom', value: 'local' }],
        ['builtin:', { kind: 'builtin', value: '' }],
        ['custom:', { kind: 'custom', value: '' }],
        ['Builtin:demo', { kind: 'remote', value: 'Builtin:demo' }],
        [
            ' https://example.com/a.ini?x=1 ',
            { kind: 'remote', value: 'https://example.com/a.ini?x=1' },
        ],
        ['invalid link', { kind: 'remote', value: 'invalid link' }],
    ])('parses source %s without remote validation', (value, expected) => {
        expect(resolveTemplateSource(value)).toEqual(expected);
    });

    it.each([
        [
            ' https://github.com/owner/repo/blob/main/dir/a.ini?raw=1&x=a%20b#part ',
            'https://raw.githubusercontent.com/owner/repo/main/dir/a.ini?raw=1&x=a%20b',
        ],
        [
            'https://GITHUB.com/owner/repo/raw/dev/a.yaml?q=1',
            'https://raw.githubusercontent.com/owner/repo/dev/a.yaml?q=1',
        ],
        [
            'https://raw.githubusercontent.com/owner/repo/main/a.ini?q=1#part',
            'https://raw.githubusercontent.com/owner/repo/main/a.ini?q=1#part',
        ],
        [
            ' HTTPS://Example.com:443/a.ini?q=a%20b#part ',
            'HTTPS://Example.com:443/a.ini?q=a%20b#part',
        ],
        [
            'https://github.com/owner/repo/blob/main?x=1#part',
            'https://github.com/owner/repo/blob/main?x=1#part',
        ],
        [
            'https://github.com/owner/blob/main/a.ini?x=1',
            'https://github.com/owner/blob/main/a.ini?x=1',
        ],
        [' not a URL?x=1#part ', 'not a URL?x=1#part'],
        [null, ''],
        ['', ''],
    ])('normalizes only recognized GitHub file URL %s', (input, expected) => {
        expect(normalizeExternalTemplateConfigUrl(input)).toBe(expected);
    });

    it.each([
        undefined,
        null,
        '',
        42,
        {},
        { kind: 'builtin', value: 'demo' },
        { kind: 'custom', value: 'local' },
        { kind: 'Remote', value: 'https://example.com/a' },
    ])('ignores non-remote external template %j', (template) => {
        expect(resolveExternalTemplateConfigUrl(template)).toBe('');
    });

    it('coerces remote values and retains invalid remote text', () => {
        expect(resolveExternalTemplateConfigUrl({ kind: 'remote', value: 123 })).toBe('123');
        expect(resolveExternalTemplateConfigUrl({ kind: 'remote', value: 0 })).toBe('');
        expect(resolveExternalTemplateConfigUrl({ kind: 'remote', value: ' invalid link ' })).toBe(
            'invalid link'
        );
        expect(
            resolveExternalTemplateConfigUrl({
                kind: 'remote',
                value: 'https://github.com/o/r/blob/main/a.ini?q=1',
            })
        ).toBe('https://raw.githubusercontent.com/o/r/main/a.ini?q=1');
    });

    it.each([
        [' Convert.Example.com ', 'https://convert.example.com/sub'],
        [
            'http://Convert.Example.com:8080/old/path?key=existing#frag',
            'http://convert.example.com:8080/sub?key=existing',
        ],
        ['https://convert.example.com/sub?', 'https://convert.example.com/sub?'],
        [' con vert.example.com /old ', 'https://convert.example.com/sub'],
        ['https://8.8.8.8/path', 'https://8.8.8.8/sub'],
    ])('normalizes backend %s using public network URL validation', (input, expected) => {
        const result = normalizeSubconverterBackend(input);
        expect(result).toBeInstanceOf(URL);
        expect(result.toString()).toBe(expected);
    });

    it('retains default backend and historical label fallback', () => {
        expect(normalizeSubconverterBackend().toString()).toBe(
            `https://${DEFAULT_SUBCONVERTER_BACKEND}/sub`
        );
        expect(normalizeSubconverterBackend('', backend).hostname).toBe(backend);
        expect(normalizeSubconverterBackend('后端地址', backend).hostname).toBe(backend);
        expect(normalizeSubconverterBackend('参数错误', backend).hostname).toBe(backend);
        expect(normalizeSubconverterBackend('', '').hostname).toBe(DEFAULT_SUBCONVERTER_BACKEND);
        expect(normalizeSubconverterBackend(' ', backend).hostname).toBe(backend);
    });

    it.each([
        'localhost',
        'LOCALHOST.',
        '127.0.0.1',
        '10.0.0.1',
        '172.16.0.1',
        '192.168.0.1',
        '169.254.169.254',
        'metadata.google.internal',
        'service.local',
        'service.internal',
        '[::1]',
        '[fc00::1]',
        'https://[',
        'https://',
    ])('rejects unsafe or invalid backend %s with existing status', (input) => {
        expect(() => normalizeSubconverterBackend(input)).toThrow();
        try {
            normalizeSubconverterBackend(input);
        } catch (error) {
            expect(error.status).toBe(400);
        }
    });

    it('clears all callback conversion controls, keeps filters and profile path, and adds only callback markers', () => {
        const controls = [
            'target',
            'engine',
            'builtin',
            'clash',
            'singbox',
            'sbver',
            'surge',
            'loon',
            'quanx',
            'egern',
            'base64',
            'v2ray',
            'trojan',
            'nodes',
            'list',
            'backend',
            'refresh',
            'nocache',
            'debug',
        ];
        const request = new URL(
            'https://misub.example.com/public-token/profile-id?include=HK&exclude=US&profile=demo'
        );
        for (const key of controls) {
            request.searchParams.append(key, 'old');
            request.searchParams.append(key, 'duplicate');
        }
        const snapshot = request.toString();
        const query = new URLSearchParams(
            'udp=true&admin_secret=not-forwarded&api_key=not-forwarded'
        );
        const querySnapshot = query.toString();
        const result = buildExternalSubconverterUrl({
            backend,
            targetFormat: 'surge&ver=4',
            requestUrl: request,
            nodeList: 'ignored',
            searchParams: query,
            profileSub: { secret: 'profile-secret' },
            globalSub: { secret: 'global-secret' },
            subName: '订阅 A',
        });
        const callback = new URL(result.searchParams.get('url'));
        expect(callback.origin).toBe(request.origin);
        expect(callback.pathname).toBe('/public-token/profile-id');
        expect(Object.fromEntries(callback.searchParams)).toEqual({
            include: 'HK',
            exclude: 'US',
            profile: 'demo',
            base64: '',
            callback_token: 'external',
        });
        expect(result.searchParams.get('target')).toBe('surge');
        expect(result.searchParams.get('ver')).toBe('4');
        expect(result.searchParams.get('filename')).toBe('订阅 A');
        expect([...result.searchParams.keys()].sort()).toEqual(
            ['target', 'ver', 'url', ...flags, 'filename'].sort()
        );
        expect(result.toString()).not.toContain('not-forwarded');
        expect(result.toString()).not.toContain('profile-secret');
        expect(result.toString()).not.toContain('global-secret');
        expect(request.toString()).toBe(snapshot);
        expect(query.toString()).toBe(querySnapshot);
    });

    it('preserves callback parameters outside the existing cleanup list', () => {
        const result = buildExternalSubconverterUrl({
            backend,
            requestUrl:
                'https://misub.example.com/token/profile?ver=4&custom=keep&callback_token=old',
        });
        const callback = new URL(result.searchParams.get('url'));
        expect(callback.searchParams.get('ver')).toBe('4');
        expect(callback.searchParams.get('custom')).toBe('keep');
        expect(callback.searchParams.getAll('callback_token')).toEqual(['external']);
    });

    it.each(flags)(
        'uses query > profile > global options for %s without mutating inputs',
        (flag) => {
            const globalSub = { defaultOptions: { [flag]: true } };
            const profileSub = { options: { [flag]: false } };
            const build = (extra = {}) =>
                buildExternalSubconverterUrl({ backend, globalSub, ...extra }).searchParams.get(
                    flag
                );
            expect(build()).toBe('true');
            expect(build({ profileSub })).toBe('false');
            expect(build({ profileSub, searchParams: new URLSearchParams(`${flag}=true`) })).toBe(
                'true'
            );
            for (const value of ['false', '', '1', 'TRUE']) {
                expect(build({ searchParams: new URLSearchParams([[flag, value]]) })).toBe('false');
            }
            expect(globalSub).toEqual({ defaultOptions: { [flag]: true } });
            expect(profileSub).toEqual({ options: { [flag]: false } });
        }
    );

    it.each([
        ['Mihomo/1.0', '', 'true'],
        ['', 'meta=true', 'true'],
        ['', 'meta=1', 'true'],
        ['', 'meta=false', null],
        ['clash-for-windows', '', null],
    ])('uses the existing Meta helper for UA %s and query %s', (userAgent, query, expected) => {
        expect(
            buildExternalSubconverterUrl({
                backend,
                userAgent,
                searchParams: new URLSearchParams(query),
            }).searchParams.get('meta')
        ).toBe(expected);
    });

    it.each(['builtin:demo', 'custom:local', ''])(
        'omits external config for local source %s',
        (value) => {
            expect(
                buildExternalSubconverterUrl({
                    backend,
                    templateSource: resolveTemplateSource(value),
                }).searchParams.has('config')
            ).toBe(false);
        }
    );

    it('forwards only remote template config and joins inline nodes in original newline order', () => {
        const result = buildExternalSubconverterUrl({
            backend,
            nodeList:
                ' \r\n ss://second#B \r\n\r\n ss://first#A \n \n #comment \n ss://second#B \n',
            templateSource: resolveTemplateSource('https://github.com/o/r/blob/main/a.ini?x=1'),
        });
        expect(result.searchParams.get('url')).toBe(
            'ss://second#B|ss://first#A|#comment|ss://second#B'
        );
        expect(result.searchParams.get('config')).toBe(
            'https://raw.githubusercontent.com/o/r/main/a.ini?x=1'
        );
    });

    it('preserves builder defaults, empty inline handling and request URL errors', () => {
        const result = buildExternalSubconverterUrl();
        expect(result.hostname).toBe(DEFAULT_SUBCONVERTER_BACKEND);
        expect(result.searchParams.get('target')).toBe('clash');
        expect(result.searchParams.get('filename')).toBe('');
        expect(result.searchParams.has('url')).toBe(false);
        for (const flag of flags) expect(result.searchParams.get(flag)).toBe('false');
        expect(
            buildExternalSubconverterUrl({ backend, nodeList: ' \r\n ' }).searchParams.has('url')
        ).toBe(false);
        expect(() => buildExternalSubconverterUrl({ backend, requestUrl: 'invalid' })).toThrow(
            TypeError
        );
        expect(() => buildExternalSubconverterUrl(null)).toThrow(TypeError);
    });

    it('imports and invokes the direct module without network effects', async () => {
        const direct =
            await import('../../functions/modules/subscription/template-source.js?network-contract');
        expect(Object.keys(direct).sort()).toEqual(
            [
                'resolveTemplateUrl',
                'resolveTemplateSource',
                'resolveExternalTemplateConfigUrl',
                'normalizeExternalTemplateConfigUrl',
                'normalizeSubconverterBackend',
                'buildExternalSubconverterUrl',
            ].sort()
        );
        direct.buildExternalSubconverterUrl({ backend });
    });

    it('preserves all six main-handler exports as identical function objects', async () => {
        const main = await import('../../functions/modules/subscription/main-handler.js');
        for (const [name, fn] of Object.entries(source)) {
            expect(main[name], name).toBe(fn);
        }
    });
});
