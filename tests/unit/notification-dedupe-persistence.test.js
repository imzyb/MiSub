import { beforeEach, describe, expect, it, vi } from 'vitest';

const sendTgNotification = vi.fn(async () => true);
const store = { subscriptions: [] };

vi.mock('../../functions/services/notification-service.js', async (importOriginal) => {
    const actual = await importOriginal();
    return {
        ...actual,
        sendTgNotification: (...args) => sendTgNotification(...args),
    };
});

vi.mock('../../functions/storage-adapter.js', async (importOriginal) => ({
    ...(await importOriginal()),
    StorageFactory: {
        ...(await importOriginal()).StorageFactory,
        getStorageType: vi.fn(async () => 'kv'),
        createAdapter: vi.fn(() => ({
            async getAllSubscriptions() {
                return store.subscriptions;
            },
            async updateSubscriptionById(id, updater) {
                const index = store.subscriptions.findIndex((item) => item.id === id);
                if (index === -1) return null;
                const updated = updater({ ...store.subscriptions[index] });
                store.subscriptions[index] = updated;
                return updated;
            },
        })),
    },
}));

vi.mock('../../functions/services/node-persistence-service.js', async (importOriginal) => {
    const actual = await importOriginal();
    return {
        ...actual,
        completeNodeBackfill: vi.fn(async () => false),
        isNodePersistenceEnabled: vi.fn(() => false),
    };
});

const DAY_MS = 24 * 60 * 60 * 1000;

describe('订阅临期 / 流量通知去重', () => {
    beforeEach(() => {
        sendTgNotification.mockClear();
        store.subscriptions = [];
    });

    it('去重时间戳写入存储：一天内的下一次检查不再重复发送', async () => {
        const { checkAndNotify } = await import('../../functions/modules/notifications.js');
        store.subscriptions = [
            {
                id: 'sub-1',
                name: 'Airport',
                enabled: true,
                url: 'https://airport.example/sub',
                userInfo: {
                    expire: Math.floor((Date.now() + 2 * DAY_MS) / 1000),
                    upload: 0,
                    download: 0,
                    total: 0,
                },
            },
        ];
        const settings = { NotifyThresholdDays: 7 };
        // 每次检查拿到的都是存储里读出来的新副本（定时任务、后台加载都是这样）
        const readSub = () => ({ ...store.subscriptions[0] });

        await checkAndNotify(readSub(), settings, {});
        expect(sendTgNotification).toHaveBeenCalledTimes(1);
        expect(typeof store.subscriptions[0].lastNotifiedExpire).toBe('number');

        await checkAndNotify(readSub(), settings, {});
        expect(sendTgNotification).toHaveBeenCalledTimes(1);
    });

    it('超过一天后再次提醒', async () => {
        const { checkAndNotify } = await import('../../functions/modules/notifications.js');
        store.subscriptions = [
            {
                id: 'sub-1',
                name: 'Airport',
                enabled: true,
                url: 'https://airport.example/sub',
                lastNotifiedExpire: Date.now() - DAY_MS - 60 * 1000,
                userInfo: {
                    expire: Math.floor((Date.now() + 2 * DAY_MS) / 1000),
                    upload: 0,
                    download: 0,
                    total: 0,
                },
            },
        ];

        await checkAndNotify({ ...store.subscriptions[0] }, { NotifyThresholdDays: 7 }, {});

        expect(sendTgNotification).toHaveBeenCalledTimes(1);
    });

    it('发送失败时不记录去重时间戳', async () => {
        const { checkAndNotify } = await import('../../functions/modules/notifications.js');
        sendTgNotification.mockResolvedValueOnce(false);
        store.subscriptions = [
            {
                id: 'sub-1',
                name: 'Airport',
                enabled: true,
                url: 'https://airport.example/sub',
                userInfo: {
                    expire: Math.floor((Date.now() + 2 * DAY_MS) / 1000),
                    upload: 0,
                    download: 0,
                    total: 0,
                },
            },
        ];

        await checkAndNotify({ ...store.subscriptions[0] }, { NotifyThresholdDays: 7 }, {});

        expect(sendTgNotification).toHaveBeenCalledTimes(1);
        expect(store.subscriptions[0]).not.toHaveProperty('lastNotifiedExpire');
    });
});
