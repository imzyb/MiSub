import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    handleBatchUpdateNodesRequest,
    handleCleanNodesRequest,
    handleNodeCountRequest,
} from '../../functions/modules/handlers/node-handler.js';
import { StorageFactory } from '../../functions/storage-adapter.js';
import { createJsonResponse } from '../../functions/modules/utils.js';

const SUBSCRIPTIONS_KEY = 'misub_subscriptions_v1';
const SETTINGS_KEY = 'worker_settings_v1';

const makeEnv = (subscriptions, settings = null) => ({
    KV: {
        async get(key) {
            if (key === SUBSCRIPTIONS_KEY) return JSON.stringify(subscriptions);
            if (key === SETTINGS_KEY && settings) return JSON.stringify(settings);
            return null;
        },
        async put() {},
        async delete() {},
        async list() {
            return { keys: [] };
        },
    },
});

const post = (path, body) =>
    new Request(`http://local${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
    });

const clashYaml = `proxies:\n  - name: HK 1\n    type: trojan\n    server: example.com\n    port: 443\n    password: pass\n`;

const privateSources = [
    'http://127.0.0.1:8787/sub',
    'http://localhost/sub',
    'http://10.0.0.5/sub',
    'http://169.254.169.254/latest/meta-data',
    'http://[::1]/sub',
];

vi.mock('../../functions/modules/subscription-handler.js', () => ({
    handleSubscriptionNodesRequest: vi.fn(),
}));

describe('节点接口出站请求防护', () => {
    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    describe('handleNodeCountRequest（非持久化路径）', () => {
        it.each(privateSources)('私网地址 %s 在发请求前被拒绝', async (url) => {
            vi.spyOn(StorageFactory, 'getStorageType').mockResolvedValue('kv');
            const fetchSpy = vi.fn();
            vi.stubGlobal('fetch', fetchSpy);

            const response = await handleNodeCountRequest(
                post('/api/node_count', { url }),
                makeEnv([])
            );

            expect(response.status).toBe(400);
            expect(fetchSpy).not.toHaveBeenCalled();
        });

        it('拒绝指向私网的 Fetch Proxy', async () => {
            vi.spyOn(StorageFactory, 'getStorageType').mockResolvedValue('kv');
            const fetchSpy = vi.fn();
            vi.stubGlobal('fetch', fetchSpy);

            const response = await handleNodeCountRequest(
                post('/api/node_count', {
                    url: 'https://example.com/sub',
                    fetchProxy: 'http://192.168.1.2/proxy?url=',
                }),
                makeEnv([])
            );

            expect(response.status).toBe(400);
            expect(fetchSpy).not.toHaveBeenCalled();
        });

        it('出站请求带超时中止信号', async () => {
            vi.spyOn(StorageFactory, 'getStorageType').mockResolvedValue('kv');
            const timeoutSpy = vi.spyOn(AbortSignal, 'timeout');
            const fetchSpy = vi.fn(async () => new Response(clashYaml, { status: 200 }));
            vi.stubGlobal('fetch', fetchSpy);

            await handleNodeCountRequest(
                post('/api/node_count', { url: 'https://example.com/sub' }),
                makeEnv([])
            );

            expect(fetchSpy).toHaveBeenCalledTimes(2);
            expect(timeoutSpy).toHaveBeenCalledTimes(2);
            expect(timeoutSpy).toHaveBeenCalledWith(15000);
            for (const [request] of fetchSpy.mock.calls) {
                expect(request.signal.aborted).toBe(false);
            }
        });
    });

    describe('handleBatchUpdateNodesRequest（非持久化路径）', () => {
        const subscription = {
            id: 'sub-1',
            name: '机场',
            url: 'https://example.com/sub',
            enabled: true,
        };

        it('默认不跳过上游证书校验', async () => {
            vi.spyOn(StorageFactory, 'getStorageType').mockResolvedValue('kv');
            const fetchSpy = vi.fn(async () => new Response(clashYaml, { status: 200 }));
            vi.stubGlobal('fetch', fetchSpy);

            const response = await handleBatchUpdateNodesRequest(
                post('/api/batch_update_nodes', { subscriptionIds: ['sub-1'] }),
                makeEnv([subscription])
            );

            expect((await response.json()).results[0].success).toBe(true);
            expect(fetchSpy).toHaveBeenCalledTimes(1);
            expect(fetchSpy.mock.calls[0][1]).toEqual({});
        });

        it('用户显式开启后才跳过上游证书校验', async () => {
            vi.spyOn(StorageFactory, 'getStorageType').mockResolvedValue('kv');
            const fetchSpy = vi.fn(async () => new Response(clashYaml, { status: 200 }));
            vi.stubGlobal('fetch', fetchSpy);

            const response = await handleBatchUpdateNodesRequest(
                post('/api/batch_update_nodes', { subscriptionIds: ['sub-1'] }),
                makeEnv([subscription], { builtinSkipCertVerify: true })
            );

            expect((await response.json()).results[0].success).toBe(true);
            expect(fetchSpy.mock.calls[0][1]).toEqual({ cf: { insecureSkipVerify: true } });
        });

        it.each(privateSources)('私网订阅地址 %s 在发请求前被拒绝', async (url) => {
            vi.spyOn(StorageFactory, 'getStorageType').mockResolvedValue('kv');
            const fetchSpy = vi.fn();
            vi.stubGlobal('fetch', fetchSpy);

            const response = await handleBatchUpdateNodesRequest(
                post('/api/batch_update_nodes', { subscriptionIds: ['sub-1'] }),
                makeEnv([{ ...subscription, url }])
            );

            const data = await response.json();
            expect(data.results[0].success).toBe(false);
            expect(data.results[0].error).toContain('URL host is not allowed');
            expect(fetchSpy).not.toHaveBeenCalled();
        });

        it('出站请求带超时中止信号', async () => {
            vi.spyOn(StorageFactory, 'getStorageType').mockResolvedValue('kv');
            const timeoutSpy = vi.spyOn(AbortSignal, 'timeout');
            const fetchSpy = vi.fn(async () => new Response(clashYaml, { status: 200 }));
            vi.stubGlobal('fetch', fetchSpy);

            await handleBatchUpdateNodesRequest(
                post('/api/batch_update_nodes', { subscriptionIds: ['sub-1'] }),
                makeEnv([subscription])
            );

            // 超时必须中止底层请求本身，而不是只让等待方先返回
            expect(timeoutSpy).toHaveBeenCalledWith(15000);
            expect(fetchSpy.mock.calls[0][0].signal).toBe(timeoutSpy.mock.results[0].value);
        });
    });

    describe('handleCleanNodesRequest', () => {
        it('按订阅组去重并返回清理结果', async () => {
            vi.spyOn(StorageFactory, 'getStorageType').mockResolvedValue('kv');
            const { handleSubscriptionNodesRequest } =
                await import('../../functions/modules/subscription-handler.js');
            handleSubscriptionNodesRequest.mockResolvedValue(
                createJsonResponse({
                    success: true,
                    nodes: [{ url: 'a' }, { url: 'a' }, { url: 'b' }, { name: 'no-url' }],
                })
            );

            const response = await handleCleanNodesRequest(
                post('/api/nodes/clean', { profileId: 'profile-1' }),
                makeEnv([])
            );

            expect(await response.json()).toEqual({
                success: true,
                profileId: 'profile-1',
                originalCount: 4,
                cleanedCount: 2,
                removedDuplicates: 2,
                cleanedNodes: [{ url: 'a' }, { url: 'b' }],
            });
            // 请求体只能读一次：必须用重新构造的 Request 调用订阅节点处理器
            expect(handleSubscriptionNodesRequest.mock.calls[0][0].url).not.toBe(
                'http://local/api/nodes/clean'
            );
        });

        it('订阅节点获取失败时返回 400 与具体原因', async () => {
            vi.spyOn(StorageFactory, 'getStorageType').mockResolvedValue('kv');
            const { handleSubscriptionNodesRequest } =
                await import('../../functions/modules/subscription-handler.js');
            handleSubscriptionNodesRequest.mockResolvedValue(
                createJsonResponse({ success: false, error: '订阅不存在' }, 404)
            );

            const response = await handleCleanNodesRequest(
                post('/api/nodes/clean', { profileId: 'missing' }),
                makeEnv([])
            );

            expect(response.status).toBe(400);
            expect(await response.json()).toMatchObject({
                error: '获取订阅组节点失败: 订阅不存在',
            });
        });
    });
});
