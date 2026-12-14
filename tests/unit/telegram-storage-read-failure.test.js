import { beforeEach, describe, expect, it, vi } from 'vitest';

const createAdapter = vi.fn();
const getStorageType = vi.fn();

vi.mock('../../functions/storage-adapter.js', () => ({
    StorageFactory: {
        createAdapter: (...args) => createAdapter(...args),
        getStorageType: (...args) => getStorageType(...args),
    },
}));

vi.mock('../../functions/services/node-cache-service.js', () => ({
    clearAllNodeCaches: vi.fn(async () => ({ cleared: 0, failed: 0 })),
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
    escapeHtml: (value = '') => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;'),
}));

const WEBHOOK_SECRET = 'secret-token';
const EXISTING = [
    { id: 'existing-1', name: '已有订阅', url: 'https://x.example/sub', enabled: true },
    { id: 'existing-2', name: '另一个订阅', url: 'https://y.example/sub', enabled: true },
];

/**
 * 行为与真实的 D1 适配器一致：
 * - 宽松读取（getAllSubscriptions）读失败时返回空集合，严格读取读失败时抛错；
 * - replaceAllSubscriptions 会删除不在列表里的行，putSubscription 只写单行。
 * remainingFailures 表示接下来几次读取会瞬时失败，之后恢复。
 */
function createD1LikeStorage() {
    const state = {
        remainingFailures: 0,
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
    };
    const rows = [...EXISTING];
    const upsert = (item) => {
        const index = rows.findIndex((row) => row.id === item.id);
        if (index === -1) rows.push(item);
        else rows[index] = item;
    };
    const adapter = {
        type: 'd1',
        get: vi.fn(async () => state.settings),
        put: vi.fn(async () => true),
        getAllSubscriptions: vi.fn(async () => {
            if (state.remainingFailures > 0) {
                state.remainingFailures -= 1;
                return [];
            }
            return [...rows];
        }),
        getAllProfiles: vi.fn(async () => []),
        readCollectionStrictly: vi.fn(async (key) => {
            if (state.remainingFailures > 0) {
                state.remainingFailures -= 1;
                throw new Error('D1_ERROR: network timeout');
            }
            return key === 'misub_subscriptions_v1' ? [...rows] : [];
        }),
        putSubscription: vi.fn(async (item) => {
            upsert(item);
            return true;
        }),
        replaceAllSubscriptions: vi.fn(async (items) => {
            for (let index = rows.length - 1; index >= 0; index -= 1) {
                if (!items.some((item) => item.id === rows[index].id)) rows.splice(index, 1);
            }
            items.forEach(upsert);
            return true;
        }),
        putAllProfiles: vi.fn(async () => true),
    };
    return { state, rows, adapter };
}

// 发送一条节点链接，返回存储里的行、适配器与机器人的回复
async function sendNodeLink({ failures = 0 } = {}) {
    const storage = createD1LikeStorage();
    storage.state.remainingFailures = failures;
    createAdapter.mockReturnValue(storage.adapter);
    global.fetch = vi.fn(
        async () => new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 })
    );
    const { handleTelegramWebhook } =
        await import('../../functions/modules/handlers/telegram-webhook-handler.js');
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
        await handleTelegramWebhook(
            new Request('https://example.com/api/telegram/webhook', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'X-Telegram-Bot-Api-Secret-Token': WEBHOOK_SECRET,
                },
                body: JSON.stringify({
                    message: {
                        text: 'trojan://pass@new.example.com:443#New',
                        chat: { id: 1001 },
                        from: { id: 1 },
                    },
                }),
            }),
            { MISUB_KV: null }
        );
    } finally {
        errorSpy.mockRestore();
    }
    const replies = global.fetch.mock.calls
        .filter(([url]) => String(url).includes('sendMessage'))
        .map(([, init]) => JSON.parse(init.body).text);
    return { ...storage, replies };
}

// 机器人按读到的列表整包替换订阅集合。读取瞬时失败时如果拿到的是空集合，
// 写回去就只剩这次新增的那一条，其余订阅全部被删。
describe('Telegram 读取订阅集合失败时的写回', () => {
    beforeEach(() => {
        vi.resetModules();
        vi.clearAllMocks();
        getStorageType.mockResolvedValue('d1');
    });

    it('首次读取瞬时失败时中止操作，已有订阅一条不少', async () => {
        const { rows, adapter, replies } = await sendNodeLink({ failures: 1 });

        expect(rows.map((row) => row.id)).toEqual(['existing-1', 'existing-2']);
        expect(adapter.replaceAllSubscriptions).not.toHaveBeenCalled();
        expect(replies.some((text) => text.includes('存储暂时不可用'))).toBe(true);
    });

    it('读取正常时新增节点逐行写入，不整包替换', async () => {
        const { rows, adapter, replies } = await sendNodeLink();

        expect(adapter.putSubscription).toHaveBeenCalledTimes(1);
        expect(adapter.replaceAllSubscriptions).not.toHaveBeenCalled();
        expect(rows.map((row) => row.id)).toEqual(['existing-1', 'existing-2', expect.any(String)]);
        expect(replies.some((text) => text.includes('添加成功'))).toBe(true);
    });
});
