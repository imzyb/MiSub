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

const WEBHOOK_SECRET = 'webhook-secret-value';
const EXTERNAL_TOKEN = 'external-api-token-value';
const WEBDAV_PASSWORD = 'webdav-password-value';

function createState() {
    const state = {
        settings: {
            // 与 Telegram 无关的敏感配置：绝不能出现在发往 Telegram API 的请求体里
            externalApi: { enabled: true, tokens: [{ name: 'default', token: EXTERNAL_TOKEN }] },
            webdavBackup: { enabled: true, username: 'admin', password: WEBDAV_PASSWORD },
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
            {
                id: 'sub-1',
                name: '机场 A',
                url: 'https://sub.example.com/link/secret-path',
                enabled: true,
            },
        ],
        profiles: [
            { id: 'profile-1', name: 'Profile One', subscriptions: ['sub-1'], manualNodes: [] },
        ],
    };

    return {
        state,
        adapter: {
            get: vi.fn(async () => state.settings),
            put: vi.fn(async (_key, value) => {
                state.settings = value;
                return true;
            }),
            getAllSubscriptions: vi.fn(async () => state.subscriptions),
            putAllSubscriptions: vi.fn(async (value) => {
                state.subscriptions = value;
                return true;
            }),
            getAllProfiles: vi.fn(async () => state.profiles),
            putAllProfiles: vi.fn(async (value) => {
                state.profiles = value;
                return true;
            }),
        },
    };
}

function createRequest(update) {
    return new Request('https://example.com/api/telegram/webhook', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'X-Telegram-Bot-Api-Secret-Token': WEBHOOK_SECRET,
        },
        body: JSON.stringify(update),
    });
}

async function collectTelegramApiBodies(update) {
    const { adapter } = createState();
    createAdapter.mockReturnValue(adapter);
    global.fetch = vi.fn(
        async () => new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 })
    );

    const { handleTelegramWebhook } =
        await import('../../functions/modules/handlers/telegram-webhook-handler.js');
    await handleTelegramWebhook(createRequest(update), { MISUB_KV: null });

    return global.fetch.mock.calls
        .filter(([url]) => String(url).startsWith('https://api.telegram.org/'))
        .map(([url, init]) => ({ url: String(url), body: JSON.parse(init.body) }));
}

describe('Telegram API 请求体', () => {
    it('编辑消息（带键盘）保留 message_id、正文与键盘', async () => {
        const bodies = await collectTelegramApiBodies({
            callback_query: {
                id: 'callback-1',
                data: 'node_action_sub_0',
                from: { id: 1 },
                message: { message_id: 88, chat: { id: 4002 } },
            },
        });

        const edit = bodies.find(({ url }) => url.includes('editMessageText'));
        expect(edit).toBeDefined();
        expect(edit.body).toMatchObject({
            chat_id: 4002,
            message_id: 88,
            parse_mode: 'HTML',
            // 详情视图的键盘（启用/复制、重命名/删除、返回列表）必须照常带上
            reply_markup: {
                inline_keyboard: expect.arrayContaining([
                    expect.arrayContaining([
                        expect.objectContaining({ callback_data: 'copy_sub_0' }),
                    ]),
                ]),
            },
        });
        expect(edit.body.text).toContain('机场 A');
        expect(JSON.stringify(edit.body)).not.toContain('secret-path');
    });

    beforeEach(() => {
        vi.resetModules();
        vi.clearAllMocks();
        getStorageType.mockResolvedValue('d1');
        clearAllNodeCaches.mockResolvedValue({ cleared: 0, failed: 0 });
    });

    it.each([
        ['/start', { text: '/start' }],
        ['/list', { text: '/list' }],
        ['/help', { text: '/help' }],
        ['/profiles', { text: '/profiles' }],
    ])('%s 命令只把 Telegram 字段发给 Telegram，不携带请求缓存', async (_label, message) => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
        try {
            const bodies = await collectTelegramApiBodies({
                message: { ...message, chat: { id: 1001 }, from: { id: 1 } },
            });

            expect(bodies.length).toBeGreaterThan(0);
            for (const { url, body } of bodies) {
                // sendMessage: chat_id + text；editMessageText: chat_id + message_id + text
                expect(body.chat_id).toBe(1001);
                expect(typeof body.text).toBe('string');
                expect(body).not.toHaveProperty('requestCache');
                const allowedKeys = new Set([
                    'chat_id',
                    'message_id',
                    'text',
                    'parse_mode',
                    'reply_markup',
                ]);
                expect(Object.keys(body).every((key) => allowedKeys.has(key))).toBe(true);
                if (body.reply_markup) {
                    // 键盘必须照常带上
                    expect(body.reply_markup).toHaveProperty('inline_keyboard');
                }
                const serialized = JSON.stringify(body);
                expect(serialized).not.toContain(WEBHOOK_SECRET);
                expect(serialized).not.toContain(EXTERNAL_TOKEN);
                expect(serialized).not.toContain(WEBDAV_PASSWORD);
                expect(serialized).not.toContain('externalApi');
                expect(serialized).not.toContain('webdavBackup');
            }
        } finally {
            warnSpy.mockRestore();
            errorSpy.mockRestore();
        }
    });
});
