import { beforeEach, describe, expect, it, vi } from 'vitest';

const createAdapter = vi.fn();

vi.mock('../../functions/storage-adapter.js', () => ({
    StorageFactory: { createAdapter: (...args) => createAdapter(...args) },
    STORAGE_TYPES: { KV: 'kv', D1: 'd1' },
}));

// 与真实的 KV 适配器保持一致：put 负责序列化，get 负责反序列化
function createStorage() {
    const store = new Map();
    const writes = [];
    const kv = {
        async get(key) {
            return store.has(key) ? store.get(key) : null;
        },
        async put(key, value, options) {
            writes.push({ key, value, options });
            store.set(key, value);
        },
    };
    const adapter = {
        kv,
        get: async (key) => {
            const raw = await kv.get(key);
            return raw ? JSON.parse(raw) : null;
        },
        put: vi.fn(async (key, value) => {
            await kv.put(key, JSON.stringify(value));
        }),
    };
    return { adapter, writes, store };
}

const RELEASE = {
    tag_name: 'v1.2.3',
    html_url: 'https://github.com/acme/app/releases/tag/v1.2.3',
    published_at: '2026-01-01T00:00:00Z',
    name: 'Release',
    body: 'notes',
};

// 这个接口不需要登录，repo 取自请求参数并直接拼进 KV 键：
// 不设过期就是永久垃圾键，不限写入就是拿它刷 KV 写入配额。
describe('GitHub release 代理的缓存写入', () => {
    let storage;
    let handleGithubReleaseRequest;

    const requestRelease = async (repo) => {
        const response = await handleGithubReleaseRequest(
            new Request(`https://example.com/api/github/release?repo=${repo}`),
            {}
        );
        return { response, data: await response.json() };
    };

    beforeEach(async () => {
        vi.resetModules();
        vi.clearAllMocks();
        storage = createStorage();
        createAdapter.mockReturnValue(storage.adapter);
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => new Response(JSON.stringify(RELEASE), { status: 200 }))
        );
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.spyOn(console, 'error').mockImplementation(() => {});
        ({ handleGithubReleaseRequest } =
            await import('../../functions/modules/handlers/github-proxy-handler.js'));
    });

    it('缓存条目带过期时间，不永久占用 KV', async () => {
        const { response, data } = await requestRelease('acme/app');

        expect(response.status).toBe(200);
        expect(data.tag_name).toBe('v1.2.3');
        expect(storage.writes).toHaveLength(1);
        expect(storage.writes[0].key).toBe('github_release_acme/app');
        expect(storage.writes[0].options?.expirationTtl).toBeGreaterThanOrEqual(86400);
    });

    it('同一仓库第二次请求命中缓存，不再访问 GitHub', async () => {
        await requestRelease('acme/app');
        const { response } = await requestRelease('acme/app');

        expect(response.headers.get('X-Cache-Status')).toBe('HIT');
        expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    });

    it('短时间内大量不同仓库的请求只写入有限条缓存，但仍然正常返回数据', async () => {
        for (let i = 0; i < 40; i += 1) {
            const { response, data } = await requestRelease(`owner/repo-${i}`);
            expect(response.status).toBe(200);
            expect(data.tag_name).toBe('v1.2.3');
        }

        expect(storage.writes.length).toBeGreaterThan(0);
        expect(storage.writes.length).toBeLessThanOrEqual(20);
    });

    it('GitHub 限流时返回已有缓存，没有缓存也不报错', async () => {
        await requestRelease('acme/app');
        // 把缓存时间拨到 24 小时新鲜期之外
        const cachedEntry = JSON.parse(storage.store.get('github_release_acme/app'));
        cachedEntry.timestamp = Date.now() - 2 * 24 * 3600 * 1000;
        storage.store.set('github_release_acme/app', JSON.stringify(cachedEntry));
        globalThis.fetch.mockImplementation(
            async () => new Response('rate limited', { status: 403 })
        );

        const cached = await requestRelease('acme/app');
        const uncached = await requestRelease('other/app');

        expect(cached.response.headers.get('X-Cache-Status')).toBe('STALE');
        expect(uncached.data.rate_limited).toBe(true);
    });
});
