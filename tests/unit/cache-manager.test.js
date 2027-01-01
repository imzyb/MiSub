import { describe, it, expect, vi } from 'vitest';
import { resolveNodeListWithCache } from '../../functions/modules/subscription/cache-manager.js';

function createStorage(cachedData) {
    return {
        get: vi.fn().mockResolvedValue(cachedData),
    };
}

describe('resolveNodeListWithCache', () => {
    it('preserves optional context compatibility', async () => {
        const result = await resolveNodeListWithCache({
            storageAdapter: createStorage(null),
            cacheKey: 'optional-context',
            refreshNodes: async () => 'trojan://synthetic@192.0.2.1:443',
            targetMisubsCount: 1,
        });
        expect(result.cacheHeaders['X-Cache-Status']).toBe('MISS');
    });

    it('records forced refresh as BYPASS without changing the MISS response header', async () => {
        const context = {};
        const storageAdapter = createStorage(null);
        const result = await resolveNodeListWithCache({
            storageAdapter,
            cacheKey: 'force-refresh',
            forceRefresh: true,
            refreshNodes: async () => 'trojan://synthetic@192.0.2.1:443',
            context,
            targetMisubsCount: 1,
        });
        expect(context.cacheStatus).toBe('BYPASS');
        expect(storageAdapter.get).not.toHaveBeenCalled();
        expect(result.cacheHeaders['X-Cache-Status']).toBe('MISS');
    });
    it('returns a fresh non-empty cache without refreshing', async () => {
        const refreshNodes = vi.fn().mockResolvedValue('trojan://password@1.2.3.5:443#JP-01');
        const context = {};

        const result = await resolveNodeListWithCache({
            storageAdapter: createStorage({
                nodes: 'trojan://password@1.2.3.4:443#HK-01',
                timestamp: Date.now(),
                nodeCount: 1,
                sources: ['airport'],
            }),
            cacheKey: 'node_cache_token_test',
            forceRefresh: false,
            refreshNodes,
            context,
            targetMisubsCount: 1,
        });

        expect(result.combinedNodeList).toBe('trojan://password@1.2.3.4:443#HK-01');
        expect(result.cacheHeaders['X-Cache-Status']).toBe('HIT');
        expect(result.cacheHeaders['X-Node-Count']).toBe('1');
        expect(refreshNodes).not.toHaveBeenCalled();
        expect(context.generationStats.totalNodes).toBe(1);
        expect(context.generationStats.cached).toBe(true);
        expect(context.generationStats.successCount).toBe(0);
        context.generationStats = { totalNodes: 99, successCount: 2 };
        expect(context.foregroundGenerationStats.totalNodes).toBe(1);
        expect(context.foregroundGenerationStats.cached).toBe(true);
    });

    it('refreshes synchronously when a fresh cache contains zero nodes', async () => {
        const refreshNodes = vi.fn().mockResolvedValue('trojan://password@1.2.3.4:443#HK-01');

        const result = await resolveNodeListWithCache({
            storageAdapter: createStorage({
                nodes: '',
                timestamp: Date.now(),
                nodeCount: 0,
                sources: ['airport'],
            }),
            cacheKey: 'node_cache_token_test',
            forceRefresh: false,
            refreshNodes,
            context: {},
            targetMisubsCount: 1,
        });

        expect(result.combinedNodeList).toBe('trojan://password@1.2.3.4:443#HK-01');
        expect(result.cacheHeaders['X-Cache-Status']).toBe('MISS');
        expect(result.cacheHeaders['X-Node-Count']).toBe('1');
        expect(refreshNodes).toHaveBeenCalledTimes(1);
        expect(refreshNodes).toHaveBeenCalledWith(false);
    });

    it('ignores a fresh aggregate cache that is far below the known subscription node count', async () => {
        const refreshNodes = vi.fn().mockResolvedValue('trojan://fresh@example.com:443#Fresh');

        const result = await resolveNodeListWithCache({
            storageAdapter: createStorage({
                nodes: 'trojan://cached@example.com:443#Cached\n',
                timestamp: Date.now(),
                nodeCount: 2,
                sources: ['airport'],
            }),
            cacheKey: 'node_cache_token_test',
            forceRefresh: false,
            refreshNodes,
            context: {},
            targetMisubsCount: 1,
            expectedNodeCount: 156,
        });

        expect(result.combinedNodeList).toBe('trojan://fresh@example.com:443#Fresh');
        expect(result.cacheHeaders['X-Cache-Status']).toBe('MISS');
        expect(refreshNodes).toHaveBeenCalledWith(false);
    });

    it('ignores the known partial-result signature even when no expected node count is available', async () => {
        const refreshNodes = vi.fn().mockResolvedValue('trojan://fresh@example.com:443#Fresh');
        const partialNodes =
            [
                'trojan://00000000-0000-0000-0000-000000000000@127.0.0.1:443#%E6%B5%81%E9%87%8F%E5%89%A9%E4%BD%99',
                'vless://11111111-1111-1111-1111-111111111111@example.com:443#11111111-1111-1111-1111-111111111111',
            ].join('\n') + '\n';

        const result = await resolveNodeListWithCache({
            storageAdapter: createStorage({
                nodes: partialNodes,
                timestamp: Date.now(),
                nodeCount: 2,
                sources: ['airport'],
            }),
            cacheKey: 'node_cache_token_test',
            forceRefresh: false,
            refreshNodes,
            context: {},
            targetMisubsCount: 1,
        });

        expect(result.combinedNodeList).toBe('trojan://fresh@example.com:443#Fresh');
        expect(result.cacheHeaders['X-Cache-Status']).toBe('MISS');
        expect(refreshNodes).toHaveBeenCalledWith(false);
    });
});
