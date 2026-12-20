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
// Telegram 文本导入的默认分组名：URL 编码后 42 字符，超过旧的 40 字符截断线
const LONG_GROUP = 'TG-导入-2026-09-15 18:30';
const state = {};

function resetState() {
    state.settings = {
        telegram_push_config: {
            enabled: true,
            bot_token: 'bot-token',
            webhook_secret: WEBHOOK_SECRET,
            allowed_user_ids: ['1'],
            auto_bind: true,
            user_bindings: {},
        },
    };
    state.subscriptions = [
        {
            id: 'node-a',
            name: 'Node A',
            url: 'vless://uuid@a.example.com:443#A',
            enabled: true,
            group: LONG_GROUP,
        },
        {
            id: 'node-b',
            name: 'Node B',
            url: 'vless://uuid@b.example.com:443#B',
            enabled: true,
            group: '另一个分组',
        },
    ];
    state.profiles = [];
}

function callbackRequest(data) {
    return new Request('https://example.com/api/telegram/webhook', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'X-Telegram-Bot-Api-Secret-Token': WEBHOOK_SECRET,
        },
        body: JSON.stringify({
            callback_query: {
                id: 'callback-1',
                data,
                from: { id: 1 },
                message: { message_id: 88, chat: { id: 4002 } },
            },
        }),
    });
}

async function sendCallback(data) {
    const { handleTelegramWebhook } =
        await import('../../functions/modules/handlers/telegram-webhook-handler.js');
    await handleTelegramWebhook(callbackRequest(data), { MISUB_KV: null });
    return global.fetch.mock.calls
        .filter(([url]) => String(url).includes('editMessageText'))
        .map(([, init]) => JSON.parse(init.body))
        .at(-1);
}

const allButtons = (body) => body.reply_markup.inline_keyboard.flat();

describe('Telegram 分组按钮的回调数据', () => {
    beforeEach(() => {
        vi.resetModules();
        vi.clearAllMocks();
        getStorageType.mockResolvedValue('d1');
        clearAllNodeCaches.mockResolvedValue({ cleared: 0, failed: 0 });
        resetState();
        createAdapter.mockReturnValue({
            get: vi.fn(async () => state.settings),
            put: vi.fn(async () => true),
            getAllSubscriptions: vi.fn(async () =>
                state.subscriptions.map((item) => ({ ...item }))
            ),
            putAllSubscriptions: vi.fn(async (items) => {
                // 与真实 D1 适配器一致：只 upsert，不删行
                state.subscriptions = [
                    ...state.subscriptions.filter(
                        (existing) => !items.some((item) => item.id === existing.id)
                    ),
                    ...items,
                ];
                return true;
            }),
            replaceAllSubscriptions: vi.fn(async (items) => {
                state.subscriptions = items.map((item) => ({ ...item }));
                return true;
            }),
            getAllProfiles: vi.fn(async () => state.profiles),
            putAllProfiles: vi.fn(async () => true),
            putSubscription: vi.fn(async () => true),
            deleteSubscriptionById: vi.fn(async () => true),
            list: vi.fn(async () => []),
        });
        global.fetch = vi.fn(
            async () => new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 })
        );
    });

    it('分组管理里的按钮回调数据不超过 64 字节，且能打开对应分组的操作面板', async () => {
        const manage = await sendCallback('gmls_node');
        const buttons = allButtons(manage);
        const longGroupButton = buttons.find((button) => button.text.includes('TG-导入'));

        expect(longGroupButton).toBeDefined();
        expect(longGroupButton.callback_data.length).toBeLessThanOrEqual(64);
        expect(longGroupButton.callback_data).not.toContain('…');

        const panel = await sendCallback(longGroupButton.callback_data);

        expect(panel.text).toContain('TG-导入-2026-09-15 18:30');
        expect(panel.text).toContain('包含 1 项');
    });

    it('长组名的「查看列表」能列出该分组的节点', async () => {
        const manage = await sendCallback('gmls_node');
        const longGroupButton = allButtons(manage).find((button) =>
            button.text.includes('TG-导入')
        );
        const panel = await sendCallback(longGroupButton.callback_data);
        const viewButton = allButtons(panel).find((button) => button.text.includes('查看列表'));

        const list = await sendCallback(viewButton.callback_data);

        expect(list.text).toContain('Node A');
        expect(list.text).not.toContain('暂无');
    });

    it('长组名的「删除分组」只删除该分组的成员', async () => {
        const manage = await sendCallback('gmls_node');
        const longGroupButton = allButtons(manage).find((button) =>
            button.text.includes('TG-导入')
        );
        const panel = await sendCallback(longGroupButton.callback_data);
        const deleteButton = allButtons(panel).find((button) => button.text.includes('删除分组'));

        await sendCallback(deleteButton.callback_data);

        expect(state.subscriptions.map((item) => item.id)).toEqual(['node-b']);
    });

    it('分组已被重命名后，旧消息里的删除按钮不会作用到别的分组', async () => {
        const manage = await sendCallback('gmls_node');
        const longGroupButton = allButtons(manage).find((button) =>
            button.text.includes('TG-导入')
        );
        const panel = await sendCallback(longGroupButton.callback_data);
        const deleteButton = allButtons(panel).find((button) => button.text.includes('删除分组'));

        // 面板出现之后分组被改名
        state.subscriptions = state.subscriptions.map((item) =>
            item.id === 'node-a' ? { ...item, group: LONG_GROUP + ' 改' } : item
        );
        await sendCallback(deleteButton.callback_data);

        expect(state.subscriptions.map((item) => item.id).sort()).toEqual(['node-a', 'node-b']);
        expect(state.subscriptions.find((item) => item.id === 'node-b').group).toBe('另一个分组');
    });
});
