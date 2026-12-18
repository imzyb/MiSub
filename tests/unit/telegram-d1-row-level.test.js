import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Miniflare } from 'miniflare';
import { StorageFactory, ensureD1Schema } from '../../functions/storage-adapter.js';

// 记录 clearAllNodeCaches 的入参并透传到真实实现
const clearAllNodeCachesSpy = vi.fn();
vi.mock('../../functions/services/node-cache-service.js', async (importOriginal) => {
    const actual = await importOriginal();
    clearAllNodeCachesSpy.mockImplementation((...args) => actual.clearAllNodeCaches(...args));
    return { ...actual, clearAllNodeCaches: (...args) => clearAllNodeCachesSpy(...args) };
});

const WEBHOOK_SECRET = 'secret-token';

let mf;
let db;
let adapter;

const subs = [
    { id: 'sub-1', name: '机场订阅', url: 'https://airport.example/sub/token', enabled: true },
    {
        id: 'node-2',
        name: 'HK 节点',
        url: 'vless://uuid@example.com:443#HK',
        enabled: true,
        group: '旧组',
    },
    { id: 'node-3', name: 'JP 节点', url: 'trojan://pass@example.org:443#JP', enabled: true },
];

async function resetState() {
    await db.prepare('DELETE FROM subscriptions').run();
    await db.prepare('DELETE FROM settings').run();
    await adapter.putAllSubscriptions(subs);
    await adapter.put('worker_settings_v1', {
        telegram_push_config: {
            enabled: true,
            bot_token: 'bot-token',
            webhook_secret: WEBHOOK_SECRET,
            allowed_user_ids: ['1'],
            auto_bind: true,
            user_bindings: {},
        },
    });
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

async function sendCommand(text) {
    global.fetch = vi.fn(
        async () => new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 })
    );
    const { handleTelegramWebhook } =
        await import('../../functions/modules/handlers/telegram-webhook-handler.js');
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
        await handleTelegramWebhook(createRequest(text), { MISUB_DB: db });
    } finally {
        errorSpy.mockRestore();
    }
    return (await adapter.getAllSubscriptions()).map((sub) => sub.id);
}

describe('Telegram 机器人与 D1 行级存储', () => {
    beforeAll(async () => {
        mf = new Miniflare({
            modules: true,
            script: "export default { async fetch() { return new Response('ok'); } }",
            d1Databases: { DB: 'misub-tg-d1' },
        });
        db = await mf.getD1Database('DB');
        await ensureD1Schema(db);
        adapter = StorageFactory.createAdapter({ MISUB_DB: db }, 'd1');
    });

    afterAll(async () => {
        if (mf) await mf.dispose();
    });

    afterEach(() => {
        // 不要 resetModules：处理器必须与 spy 指向同一个存储适配器模块实例
        vi.restoreAllMocks();
    });

    it('/delete 真正删除对应的行，而不是只把剩余条目 upsert 一遍', async () => {
        vi.spyOn(StorageFactory, 'getStorageType').mockResolvedValue('d1');
        await resetState();

        const remaining = await sendCommand('/delete 2');

        expect(remaining).toEqual(['sub-1', 'node-3']);
        const rows = await db.prepare('SELECT id FROM subscriptions').all();
        expect(rows.results.map((row) => row.id).sort()).toEqual(['node-3', 'sub-1']);
    });

    it('/delete all 清空全部行', async () => {
        vi.spyOn(StorageFactory, 'getStorageType').mockResolvedValue('d1');
        await resetState();

        const remaining = await sendCommand('/delete all');

        expect(remaining).toEqual([]);
    });

    it('节点分组重命名后用存储适配器清理节点缓存', async () => {
        vi.spyOn(StorageFactory, 'getStorageType').mockResolvedValue('d1');
        await resetState();
        await adapter.put('node_cache_stale', { nodes: [], timestamp: Date.now() });
        clearAllNodeCachesSpy.mockClear();

        await sendCommand('/grename 旧组 新组');

        const renamed = (await adapter.getAllSubscriptions()).find((sub) => sub.id === 'node-2');
        expect(renamed.group).toBe('新组');
        // 传 env 而不是适配器时，清理函数会因「不支持 list」直接返回，缓存继续吐旧分组名
        // 处理器自己创建适配器实例：按能力判断，而不是按对象引用
        expect(
            clearAllNodeCachesSpy.mock.calls.some(([arg]) => arg && typeof arg.list === 'function')
        ).toBe(true);
        expect(await adapter.get('node_cache_stale')).toBeNull();
    });
});
