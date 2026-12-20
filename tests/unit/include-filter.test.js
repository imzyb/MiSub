import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyFilterRules } from '../../functions/services/subscription-node-transform.js';

vi.mock('../../functions/storage-adapter.js', () => ({
    StorageFactory: {
        createAdapter: vi.fn(),
        getStorageType: vi.fn(async () => 'kv'),
        resolveKV: (env) => env?.MISUB_KV || null,
    },
    STORAGE_TYPES: { KV: 'kv', D1: 'd1' },
}));

// 域名里不要带地区字母，否则关键字会匹配到域名
const NODES = [
    'trojan://pass@node1.example.com:443#HK 01',
    'trojan://pass@node2.example.com:443#JP 01',
    'trojan://pass@node3.example.com:443#US 01',
];
const names = (nodes) => nodes.map((node) => decodeURIComponent(node.split('#')[1]));

// include 与 exclude 共用同一套规则语法（正则，可用 | 写在一行），
// 区别只在于「保留命中的」还是「去掉命中的」。
describe('include 过滤', () => {
    describe('applyFilterRules', () => {
        it('include 只保留命中的节点', () => {
            expect(names(applyFilterRules(NODES, { include: 'HK|JP' }))).toEqual([
                'HK 01',
                'JP 01',
            ]);
        });

        it('include 与 exclude 同时给出时先保留再排除', () => {
            expect(names(applyFilterRules(NODES, { include: 'HK|JP', exclude: 'JP' }))).toEqual([
                'HK 01',
            ]);
        });

        it('exclude 原有的 --- 分隔与 keep: 写法不变', () => {
            expect(names(applyFilterRules(NODES, { exclude: 'JP\n---\nUS' }))).toEqual(['US 01']);
            expect(names(applyFilterRules(NODES, { exclude: 'keep:HK' }))).toEqual(['HK 01']);
        });

        it('没有任何规则时原样返回', () => {
            expect(applyFilterRules(NODES, {})).toBe(NODES);
            expect(applyFilterRules(NODES, { include: '   ' })).toBe(NODES);
        });

        it('include 不是字符串时忽略', () => {
            expect(applyFilterRules(NODES, { include: false })).toBe(NODES);
            expect(applyFilterRules(NODES, { include: { rules: ['HK'] } })).toBe(NODES);
        });
    });

    describe('订阅输出', () => {
        let adapter;

        const requestNodes = async (query) => {
            const { handleMisubRequest } =
                await import('../../functions/modules/subscription/main-handler.js');
            const response = await handleMisubRequest({
                request: new Request(`https://misub.example/stable-token?target=nodes${query}`, {
                    headers: { 'User-Agent': 'ClashMeta' },
                }),
                env: {},
                waitUntil: vi.fn(),
            });
            return response.text();
        };

        beforeEach(async () => {
            vi.resetModules();
            const store = new Map([
                [
                    'worker_settings_v1',
                    { mytoken: 'stable-token', enableFlagEmoji: false, enableTrafficNode: false },
                ],
                [
                    'misub_subscriptions_v1',
                    [{ id: 'sub-a', name: 'A', url: 'https://airport.example/sub', enabled: true }],
                ],
                ['misub_profiles_v1', []],
            ]);
            adapter = {
                store,
                get: vi.fn(async (key) => (store.has(key) ? store.get(key) : null)),
                put: vi.fn(async (key, value) => {
                    store.set(key, value);
                    return true;
                }),
                getAllSubscriptions: vi.fn(async () => store.get('misub_subscriptions_v1')),
                getAllProfiles: vi.fn(async () => []),
            };
            const { StorageFactory } = await import('../../functions/storage-adapter.js');
            StorageFactory.createAdapter.mockReturnValue(adapter);
            vi.stubGlobal(
                'fetch',
                vi.fn(async () => new Response(NODES.join('\n'), { status: 200 }))
            );
            vi.spyOn(console, 'log').mockImplementation(() => {});
            vi.spyOn(console, 'warn').mockImplementation(() => {});
            vi.spyOn(console, 'info').mockImplementation(() => {});
        });

        afterEach(() => {
            vi.unstubAllGlobals();
            vi.restoreAllMocks();
        });

        const nodeCount = (text) => text.split(/\r?\n/).filter((line) => line.trim()).length;

        it('URL 的 include 参数只保留命中的节点', async () => {
            const text = await requestNodes('&include=JP');
            expect(nodeCount(text)).toBe(1);
            expect(text).toContain('JP');
        });

        it('全局设置里的 include 对订阅输出生效', async () => {
            adapter.store.set('worker_settings_v1', {
                mytoken: 'stable-token',
                enableFlagEmoji: false,
                enableTrafficNode: false,
                include: 'HK|US',
            });

            const text = await requestNodes('');
            expect(nodeCount(text)).toBe(2);
            expect(text).not.toContain('JP');
        });
    });
});
