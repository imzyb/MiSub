import { describe, expect, it, vi } from 'vitest';

const INTERNAL_DETAIL = 'D1_ERROR: no such table: subscriptions (SELECT * FROM profiles)';

vi.mock('../../functions/modules/api-router.js', () => ({
    handleApiRequest: vi.fn(async () => {
        throw new Error(INTERNAL_DETAIL);
    }),
}));

vi.mock('../../functions/storage-adapter.js', () => ({
    StorageFactory: {
        createAdapter: vi.fn(),
        getStorageType: vi.fn(async () => 'kv'),
        resolveKV: vi.fn(() => null),
    },
    SettingsCache: { get: vi.fn(async () => ({})), clear: vi.fn() },
}));

// 未处理的异常可能带着存储细节（表名、SQL、键名）。任何访客都能触发这个分支。
describe('全局兜底错误响应', () => {
    it('返回 500，但不把内部错误信息回显给调用方', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const { onRequest } = await import('../../functions/[[path]].js');

        const response = await onRequest({
            request: new Request('https://example.com/api/public/profiles'),
            env: {},
            waitUntil: vi.fn(),
            next: vi.fn(),
        });
        const body = await response.json();

        expect(response.status).toBe(500);
        expect(body.error).toBe('Internal Server Error');
        expect(JSON.stringify(body)).not.toContain('D1_ERROR');
        // 细节只进服务端日志
        expect(console.error).toHaveBeenCalledWith(
            '[Main Handler Error]',
            expect.objectContaining({ message: INTERNAL_DETAIL })
        );
    });
});
