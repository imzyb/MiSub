import { beforeEach, describe, expect, it, vi } from 'vitest';

const storage = {
    getAllSubscriptions: vi.fn(),
    getAllProfiles: vi.fn(),
    get: vi.fn(),
};

vi.mock('../../functions/storage-adapter.js', () => ({
    StorageFactory: {
        createAdapter: vi.fn(() => storage),
        getStorageType: vi.fn(async () => 'd1'),
    },
}));

vi.mock('../../functions/modules/subscription-handler.js', () => ({
    handleSubscriptionNodesRequest: vi.fn(),
}));

const post = (path, body) =>
    new Request(`http://local${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
    });

describe('handleDebugSubscriptionRequest', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('订阅节点处理器返回 Response，必须解析响应体而不是读属性', async () => {
        const { handleSubscriptionNodesRequest } =
            await import('../../functions/modules/subscription-handler.js');
        handleSubscriptionNodesRequest.mockResolvedValue(
            new Response(
                JSON.stringify({
                    success: true,
                    totalCount: 2,
                    subscriptions: [
                        {
                            subscriptionName: '机场 A',
                            url: 'https://a.example/sub',
                            success: true,
                            nodes: [
                                {
                                    name: 'HK 1',
                                    protocol: 'trojan',
                                    url: 'trojan://p@a.example:443#HK 1',
                                },
                                {
                                    name: 'HK 2',
                                    protocol: 'trojan',
                                    url: 'trojan://p@a.example:444#HK 2',
                                },
                            ],
                        },
                    ],
                    nodes: [
                        { name: 'HK 1', protocol: 'trojan', url: 'trojan://p@a.example:443#HK 1' },
                        { name: 'HK 2', protocol: 'trojan', url: 'trojan://p@a.example:444#HK 2' },
                    ],
                }),
                { status: 200, headers: { 'content-type': 'application/json' } }
            )
        );
        const { handleDebugSubscriptionRequest } =
            await import('../../functions/modules/handlers/debug-handler.js');

        const response = await handleDebugSubscriptionRequest(
            post('/api/debug_subscription', { subscriptionId: 'sub-1' }),
            {}
        );

        expect(response.status).toBe(200);
        const data = await response.json();
        expect(data.success).toBe(true);
        expect(data.debugInfo.subscriptionInfo).toEqual({
            totalSubscriptions: 1,
            successfulSubscriptions: 1,
            failedSubscriptions: 0,
        });
        expect(data.debugInfo.nodeInfo.totalNodes).toBe(2);
        expect(data.debugInfo.sampleNodes).toHaveLength(2);
        // 订阅源地址与节点链接必须脱敏后才能返回
        expect(JSON.stringify(data)).not.toContain('trojan://p@a.example');
        expect(handleSubscriptionNodesRequest.mock.calls[0][0].url).toBe('https://debug.local/');
    });

    it('订阅节点处理器失败时返回 400 与具体原因', async () => {
        const { handleSubscriptionNodesRequest } =
            await import('../../functions/modules/subscription-handler.js');
        handleSubscriptionNodesRequest.mockResolvedValue(
            new Response(JSON.stringify({ error: '订阅不存在' }), {
                status: 500,
                headers: { 'content-type': 'application/json' },
            })
        );
        const { handleDebugSubscriptionRequest } =
            await import('../../functions/modules/handlers/debug-handler.js');

        const response = await handleDebugSubscriptionRequest(
            post('/api/debug_subscription', { profileId: 'missing' }),
            {}
        );

        expect(response.status).toBe(400);
        expect(await response.json()).toEqual({
            error: '获取订阅信息失败',
            details: '订阅不存在',
        });
    });

    it('内部异常不向客户端暴露调用栈', async () => {
        const { handleSubscriptionNodesRequest } =
            await import('../../functions/modules/subscription-handler.js');
        handleSubscriptionNodesRequest.mockRejectedValue(new Error('boom'));
        const { handleDebugSubscriptionRequest } =
            await import('../../functions/modules/handlers/debug-handler.js');

        const response = await handleDebugSubscriptionRequest(
            post('/api/debug_subscription', { subscriptionId: 'sub-1' }),
            {}
        );

        const data = await response.json();
        expect(response.status).toBe(500);
        expect(data.error).toBe('调试失败: boom');
        expect(data).not.toHaveProperty('stack');
    });
});

describe('handleExportDataRequest', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('D1 行级模式下通过集合接口导出，并读取正确的设置键', async () => {
        storage.getAllSubscriptions.mockResolvedValue([
            { id: 'sub-1', name: '机场 A', url: 'https://a.example/sub' },
        ]);
        storage.getAllProfiles.mockResolvedValue([{ id: 'profile-1', name: '订阅组 A' }]);
        storage.get.mockImplementation(async (key) =>
            key === 'worker_settings_v1' ? { FileName: 'MiSub' } : null
        );
        const { handleExportDataRequest } =
            await import('../../functions/modules/handlers/debug-handler.js');

        const response = await handleExportDataRequest(
            post('/api/system/export', {
                includeSubscriptions: true,
                includeProfiles: true,
                includeSettings: true,
            }),
            {}
        );

        expect(response.status).toBe(200);
        const data = await response.json();
        expect(data.metadata).toEqual({
            size: expect.any(Number),
            subscriptionsCount: 1,
            profilesCount: 1,
            settingsCount: 1,
        });
        expect(storage.get).toHaveBeenCalledWith('worker_settings_v1');
        // 不再按原始键读 legacy 'main' 行
        expect(storage.get).not.toHaveBeenCalledWith('misub_subscriptions_v1');
        expect(storage.get).not.toHaveBeenCalledWith('misub_profiles_v1');
    });
});
