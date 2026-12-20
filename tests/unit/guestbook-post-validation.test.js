import { beforeEach, describe, expect, it, vi } from 'vitest';

const createAdapter = vi.fn();
const getStorageType = vi.fn();
const sendTgNotification = vi.fn(async () => true);

vi.mock('../../functions/storage-adapter.js', () => ({
    StorageFactory: {
        createAdapter: (...args) => createAdapter(...args),
        getStorageType: (...args) => getStorageType(...args),
    },
    STORAGE_TYPES: { KV: 'kv', D1: 'd1' },
}));

vi.mock('../../functions/modules/notifications.js', () => ({
    sendTgNotification: (...args) => sendTgNotification(...args),
}));

const guestbookSettings = (overrides = {}) => ({ guestbook: { enabled: true, ...overrides } });

function createStorageAdapter(settings = guestbookSettings()) {
    const store = new Map([['worker_settings_v1', settings]]);
    return {
        store,
        get: vi.fn(async (key) => (store.has(key) ? store.get(key) : null)),
        put: vi.fn(async (key, value) => {
            store.set(key, value);
            return true;
        }),
        delete: vi.fn(async (key) => {
            store.delete(key);
            return true;
        }),
    };
}

const post = (body, { ip = '203.0.113.10' } = {}) =>
    handleGuestbookPost(
        new Request('https://example.com/api/public/guestbook', {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                ...(ip ? { 'CF-Connecting-IP': ip } : {}),
            },
            body: JSON.stringify(body),
        }),
        {}
    );

let handleGuestbookPost;

// 留言接口匿名可写：每条留言是 2 次 KV 写入加一条管理员通知。
describe('公开留言提交', () => {
    let adapter;

    beforeEach(async () => {
        vi.resetModules();
        vi.clearAllMocks();
        getStorageType.mockResolvedValue('kv');
        adapter = createStorageAdapter();
        createAdapter.mockReturnValue(adapter);
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        ({ handleGuestbookPost } =
            await import('../../functions/modules/handlers/guestbook-handler.js'));
    });

    const storedMessages = () =>
        [...adapter.store.entries()]
            .filter(([key]) => key.startsWith('misub_guestbook_v1:item:'))
            .map(([, value]) => value);

    it('正常留言被保存', async () => {
        const response = await post({ nickname: 'Tom', content: '你好', type: 'bug' });

        expect(response.status).toBe(200);
        expect(storedMessages()).toHaveLength(1);
        expect(storedMessages()[0]).toMatchObject({
            nickname: 'Tom',
            content: '你好',
            type: 'bug',
        });
    });

    it('字段类型不对时返回 400，而不是 500', async () => {
        for (const body of [
            { content: 123 },
            { content: { text: 'hi' } },
            { content: 'hi', nickname: ['Tom'] },
            { content: 'hi', nickname: { name: 'Tom' } },
            'just a string',
            null,
        ]) {
            const response = await post(body);
            expect(response.status, JSON.stringify(body)).toBe(400);
            await response.text();
        }

        expect(adapter.put).not.toHaveBeenCalled();
        expect(sendTgNotification).not.toHaveBeenCalled();
    });

    it('未知的留言类型按普通留言保存，不把任意值写进存储', async () => {
        await post({ content: 'hi', type: '<script>' }, { ip: '203.0.113.11' });
        await post({ content: 'hi', type: { arbitrary: 'object' } }, { ip: '203.0.113.12' });

        expect(storedMessages().map((message) => message.type)).toEqual(['general', 'general']);
    });

    it('同一 IP 短时间内连续提交被限速', async () => {
        expect((await post({ content: '第一条' })).status).toBe(200);
        const second = await post({ content: '第二条' });

        expect(second.status).toBe(429);
        expect(storedMessages()).toHaveLength(1);
        expect(sendTgNotification).toHaveBeenCalledTimes(1);
    });

    it('不同 IP 互不影响，取不到 IP 时不限速', async () => {
        expect((await post({ content: 'a' }, { ip: '203.0.113.21' })).status).toBe(200);
        expect((await post({ content: 'b' }, { ip: '203.0.113.22' })).status).toBe(200);
        expect((await post({ content: 'c' }, { ip: null })).status).toBe(200);
        expect((await post({ content: 'd' }, { ip: null })).status).toBe(200);

        expect(storedMessages()).toHaveLength(4);
    });

    it('留言板未启用时仍然拒绝', async () => {
        adapter = createStorageAdapter(guestbookSettings({ enabled: false }));
        createAdapter.mockReturnValue(adapter);

        const response = await post({ content: 'hi' });

        expect(response.status).toBe(403);
        expect(adapter.put).not.toHaveBeenCalled();
    });
});
