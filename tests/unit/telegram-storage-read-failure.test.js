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
const PROFILE = { id: 'profile-1', name: '订阅组一' };
// 只用环境变量配置机器人时，鉴权不依赖存储里的设置；设置读失败后请求仍会继续往下走
const ENV_BOT = {
    MISUB_KV: null,
    TELEGRAM_PUSH_BOT_TOKEN: 'bot-token',
    TELEGRAM_PUSH_WEBHOOK_SECRET: WEBHOOK_SECRET,
    TELEGRAM_PUSH_ALLOWED_USERS: '1',
};

/**
 * 行为与真实的 D1 适配器一致：
 * - 宽松读取（get / getAllSubscriptions）读失败时返回空值，严格读取读失败时抛错；
 * - replaceAllSubscriptions 会删除不在列表里的行，putSubscription 只写单行。
 * state.failNext 表示接下来几次读取会瞬时失败，之后恢复。
 */
function createD1LikeStorage() {
    const state = {
        failNext: { settings: 0, collections: 0 },
        settings: {
            mytoken: 'stable-token',
            telegram_push_config: {
                enabled: true,
                bot_token: 'bot-token',
                webhook_secret: WEBHOOK_SECRET,
                allowed_user_ids: ['1'],
                auto_bind: true,
                user_bindings: {},
            },
        },
        profiles: [PROFILE],
    };
    const rows = [...EXISTING];
    const upsert = (item) => {
        const index = rows.findIndex((row) => row.id === item.id);
        if (index === -1) rows.push(item);
        else rows[index] = item;
    };
    const adapter = {
        type: 'd1',
        get: vi.fn(async (key) => {
            // 与真实适配器一致：宽松读取读失败时返回 null
            if (key === 'worker_settings_v1' && state.failNext.settings > 0) {
                state.failNext.settings -= 1;
                return null;
            }
            return state.settings;
        }),
        put: vi.fn(async (key, value) => {
            if (key === 'worker_settings_v1') state.settings = JSON.parse(JSON.stringify(value));
            return true;
        }),
        getAllSubscriptions: vi.fn(async () => {
            if (state.failNext.collections > 0) {
                state.failNext.collections -= 1;
                return [];
            }
            return [...rows];
        }),
        getAllProfiles: vi.fn(async () => [...state.profiles]),
        readSettingsStrictly: vi.fn(async () => {
            if (state.failNext.settings > 0) {
                state.failNext.settings -= 1;
                throw new Error('D1_ERROR: network timeout');
            }
            return state.settings;
        }),
        readCollectionStrictly: vi.fn(async (key) => {
            if (state.failNext.collections > 0) {
                state.failNext.collections -= 1;
                throw new Error('D1_ERROR: network timeout');
            }
            return key === 'misub_subscriptions_v1' ? [...rows] : [...state.profiles];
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

// 发送一条 Update，返回存储里的行、适配器与机器人的回复；fail 指定哪类读取接下来会瞬时失败
async function sendUpdate(update, { fail = {} } = {}) {
    const storage = createD1LikeStorage();
    Object.assign(storage.state.failNext, fail);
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
                body: JSON.stringify(update),
            }),
            ENV_BOT
        );
    } finally {
        errorSpy.mockRestore();
    }
    const replies = global.fetch.mock.calls
        .filter(([url]) => String(url).includes('sendMessage'))
        .map(([, init]) => JSON.parse(init.body).text);
    return { ...storage, replies };
}

const textMessage = (text) => ({
    message: { text, chat: { id: 1001 }, from: { id: 1 } },
});

// 机器人按读到的列表整包替换订阅集合。读取瞬时失败时如果拿到的是空集合，
// 写回去就只剩这次新增的那一条，其余订阅全部被删。
describe('Telegram 读取订阅集合失败时的写回', () => {
    beforeEach(() => {
        vi.resetModules();
        vi.clearAllMocks();
        getStorageType.mockResolvedValue('d1');
    });

    it('首次读取瞬时失败时中止操作，已有订阅一条不少', async () => {
        const { rows, adapter, replies } = await sendUpdate(
            textMessage('trojan://pass@new.example.com:443#New'),
            { fail: { collections: 1 } }
        );

        expect(rows.map((row) => row.id)).toEqual(['existing-1', 'existing-2']);
        expect(adapter.replaceAllSubscriptions).not.toHaveBeenCalled();
        expect(replies.some((text) => text.includes('存储暂时不可用'))).toBe(true);
    });

    it('读取正常时新增节点逐行写入，不整包替换', async () => {
        const { rows, adapter, replies } = await sendUpdate(
            textMessage('trojan://pass@new.example.com:443#New')
        );

        expect(adapter.putSubscription).toHaveBeenCalledTimes(1);
        expect(adapter.replaceAllSubscriptions).not.toHaveBeenCalled();
        expect(rows.map((row) => row.id)).toEqual(['existing-1', 'existing-2', expect.any(String)]);
        expect(replies.some((text) => text.includes('添加成功'))).toBe(true);
    });
});

// 机器人改设置时也是读出来、改一个字段、整包写回。读取瞬时失败时如果拿到的是空对象，
// 写回去就只剩改过的那个字段，令牌、存储类型、机器人配置全部丢失。
describe('Telegram 读取设置失败时的写回', () => {
    beforeEach(() => {
        vi.resetModules();
        vi.clearAllMocks();
        getStorageType.mockResolvedValue('d1');
    });

    it('读取设置瞬时失败时不写回，原有设置原样保留', async () => {
        const { state, adapter } = await sendUpdate(textMessage('/bind 1'), {
            fail: { settings: 1 },
        });

        expect(state.settings.mytoken).toBe('stable-token');
        expect(state.settings.telegram_push_config.user_bindings).toEqual({});
        expect(adapter.put).not.toHaveBeenCalledWith('worker_settings_v1', expect.anything());
    });

    it('读取正常时照常写入绑定，其余设置不受影响', async () => {
        const { state, adapter, replies } = await sendUpdate(textMessage('/bind 1'));

        expect(state.settings.telegram_push_config.user_bindings['1']).toBe(PROFILE.id);
        expect(state.settings.mytoken).toBe('stable-token');
        expect(adapter.put).toHaveBeenCalledWith('worker_settings_v1', expect.anything());
        expect(replies.some((text) => text.includes('绑定成功'))).toBe(true);
    });
});
