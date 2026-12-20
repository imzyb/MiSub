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

// 分组视图里只有 B、C；按类型过滤的完整节点列表是 A、B、C
function createState() {
    return {
        settings: {
            telegram_push_config: {
                enabled: true,
                bot_token: 'bot-token',
                webhook_secret: WEBHOOK_SECRET,
                allowed_user_ids: ['1'],
                auto_bind: true,
                user_bindings: { 1: 'profile-1' },
            },
        },
        subscriptions: [
            {
                id: 'node-a',
                name: 'Node A',
                url: 'vless://uuid@a.example.com:443#A',
                enabled: true,
                group: '',
            },
            {
                id: 'node-b',
                name: 'Node B',
                url: 'vless://uuid@b.example.com:443#B',
                enabled: true,
                group: 'g1',
            },
            {
                id: 'node-c',
                name: 'Node C',
                url: 'vless://uuid@c.example.com:443#C',
                enabled: true,
                group: 'g1',
            },
        ],
        profiles: [
            {
                id: 'profile-1',
                name: 'Profile One',
                subscriptions: [],
                manualNodes: [],
            },
        ],
    };
}

function createAdapterFor(state) {
    return {
        get: vi.fn(async () => state.settings),
        put: vi.fn(async () => true),
        getAllSubscriptions: vi.fn(async () => state.subscriptions),
        putAllSubscriptions: vi.fn(async () => true),
        getAllProfiles: vi.fn(async () => state.profiles),
        putAllProfiles: vi.fn(async () => true),
        putSubscription: vi.fn(async () => true),
        deleteSubscriptionById: vi.fn(async () => true),
        list: vi.fn(async () => []),
    };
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
        .map(([, init]) => JSON.parse(init.body));
}

function nodeButtons(body) {
    return body.reply_markup.inline_keyboard[0].map((button) => button.callback_data);
}

describe('Telegram 分组视图的序号', () => {
    beforeEach(() => {
        vi.resetModules();
        vi.clearAllMocks();
        getStorageType.mockResolvedValue('d1');
        clearAllNodeCaches.mockResolvedValue({ cleared: 0, failed: 0 });
        createAdapter.mockReturnValue(createAdapterFor(createState()));
        global.fetch = vi.fn(
            async () => new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 })
        );
    });

    it('分组视图里的按钮序号对应该节点在完整类型列表中的位置', async () => {
        const bodies = await sendCallback('grp_node_g1');
        const list = bodies.at(-1);

        // 列表里只有 B、C，但回调端按「节点类型的完整列表 A、B、C」解析序号
        expect(list.text).toContain('Node B');
        expect(list.text).toContain('Node C');
        expect(list.text).not.toContain('Node A');
        expect(nodeButtons(list)).toEqual(['node_action_node_1', 'node_action_node_2']);
    });

    it('点击分组视图的第一个节点，打开的是列表里显示的那个节点', async () => {
        const list = (await sendCallback('grp_node_g1')).at(-1);
        const firstButton = nodeButtons(list)[0];

        const detail = (await sendCallback(firstButton)).at(-1);

        expect(detail.text).toContain('Node B');
        expect(detail.text).not.toContain('Node A');
    });
});
