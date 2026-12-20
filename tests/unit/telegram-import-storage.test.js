import { beforeEach, describe, expect, it, vi } from 'vitest';

const createAdapter = vi.fn();
const getStorageType = vi.fn();
const clearAllNodeCaches = vi.fn();

vi.mock('../../functions/storage-adapter.js', () => ({
    StorageFactory: {
        createAdapter: (...args) => createAdapter(...args),
        getStorageType: (...args) => getStorageType(...args),
    },
}));

vi.mock('../../functions/services/node-cache-service.js', () => ({
    clearAllNodeCaches: (...args) => clearAllNodeCaches(...args),
}));

vi.mock('../../functions/modules/utils.js', () => ({
    createJsonResponse: (data, status = 200) => new Response(JSON.stringify(data), { status }),
    JSON_BODY_LIMITS: {
        auth: 16 * 1024,
        small: 128 * 1024,
        normal: 1024 * 1024,
        large: 5 * 1024 * 1024,
    },
    readJsonWithLimit: async (request) => request.json(),
    escapeHtml: (value = '') =>
        String(value)
            .replaceAll('&', '&amp;')
            .replaceAll('<', '&lt;')
            .replaceAll('>', '&gt;')
            .replaceAll('"', '&quot;'),
}));

const WEBHOOK_SECRET = 'secret-token';
const NODE_LINES = ['trojan://pass@a.example.com:443#A', 'trojan://pass@b.example.com:443#B'];

function createState({ type = 'd1' } = {}) {
    const state = {
        settings: {
            telegram_push_config: {
                enabled: true,
                bot_token: 'bot-token',
                webhook_secret: WEBHOOK_SECRET,
                allowed_user_ids: ['1'],
                auto_bind: true,
                user_bindings: {},
            },
        },
        subscriptions: [
            { id: 'existing-1', name: '已有订阅', url: 'https://x.example/sub', enabled: true },
        ],
        profiles: [],
    };
    const adapter = {
        // 行级存储（d1）新增时逐条写入；KV 是整包存储，读一次、写一次
        type,
        get: vi.fn(async () => state.settings),
        put: vi.fn(async () => true),
        getAllSubscriptions: vi.fn(async () => state.subscriptions),
        getAllProfiles: vi.fn(async () => state.profiles),
        // 与真实 D1 适配器一致：putSubscription 只写单行
        putSubscription: vi.fn(async (item) => item),
        putAllSubscriptions: vi.fn(async () => true),
        putAllProfiles: vi.fn(async () => true),
    };
    return { state, adapter };
}

function createRequest(text) {
    return new Request('https://example.com/api/telegram/webhook', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'X-Telegram-Bot-Api-Secret-Token': WEBHOOK_SECRET,
        },
        body: JSON.stringify({ message: { text, chat: { id: 1001 }, from: { id: 1 } } }),
    });
}

async function runImport(text, options) {
    const { adapter } = createState(options);
    createAdapter.mockReturnValue(adapter);
    global.fetch = vi.fn(
        async () => new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 })
    );
    const { handleTelegramWebhook } =
        await import('../../functions/modules/handlers/telegram-webhook-handler.js');
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
        await handleTelegramWebhook(createRequest(text), { MISUB_KV: null });
    } finally {
        errorSpy.mockRestore();
    }
    const replies = global.fetch.mock.calls
        .filter(([url]) => String(url).includes('sendMessage'))
        .map(([, init]) => JSON.parse(init.body).text);
    return { adapter, replies };
}

describe('Telegram /import', () => {
    beforeEach(() => {
        vi.resetModules();
        vi.clearAllMocks();
        getStorageType.mockResolvedValue('d1');
        clearAllNodeCaches.mockResolvedValue({ cleared: 0, failed: 0 });
    });

    it('逐条 upsert 新节点，不把整个数组写进 legacy main 行', async () => {
        const { adapter, replies } = await runImport(
            `/import ${Buffer.from(NODE_LINES.join('\n')).toString('base64')}`
        );

        expect(adapter.putSubscription).toHaveBeenCalledTimes(2);
        const savedUrls = adapter.putSubscription.mock.calls.map(([item]) => item.url);
        expect(savedUrls).toEqual(NODE_LINES);
        // D1 行级存储下，整包 put 会落进 'main' 行：之后删除订阅不会清理它，已删订阅会“复活”
        expect(adapter.put).not.toHaveBeenCalledWith('misub_subscriptions_v1', expect.anything());
        expect(replies.some((text) => text.includes('成功导入 2 个节点'))).toBe(true);
    });

    it('KV 是整包存储：读一次、写一次，不逐条写同一个键', async () => {
        const { adapter } = await runImport(
            `/import ${Buffer.from(NODE_LINES.join('\n')).toString('base64')}`,
            { type: 'kv' }
        );

        expect(adapter.putSubscription).not.toHaveBeenCalled();
        expect(adapter.putAllSubscriptions).toHaveBeenCalledTimes(1);
        const savedUrls = adapter.putAllSubscriptions.mock.calls[0][0].map((item) => item.url);
        expect(savedUrls).toEqual(['https://x.example/sub', ...NODE_LINES]);
    });

    it('拒绝抓取私网/本机地址的订阅链接', async () => {
        const { replies } = await runImport('/import http://127.0.0.1:8787/sub');

        expect(global.fetch.mock.calls.some(([url]) => String(url).includes('127.0.0.1'))).toBe(
            false
        );
        expect(replies.some((text) => text.includes('获取订阅失败'))).toBe(true);
    });

    it('抓取订阅链接时带超时中止信号', async () => {
        await runImport('/import https://sub.example.com/link');

        const outbound = global.fetch.mock.calls.find(([url]) =>
            String(url).startsWith('https://sub.example.com')
        );
        expect(outbound).toBeDefined();
        expect(outbound[1].signal).toBeInstanceOf(AbortSignal);
    });
});
