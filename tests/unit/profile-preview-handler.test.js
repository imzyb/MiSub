import { beforeEach, describe, expect, it, vi } from 'vitest';

const createAdapter = vi.fn();
const getStorageType = vi.fn();
const fetchSubscriptionNodes = vi.fn();

vi.mock('../../functions/storage-adapter.js', () => ({
    StorageFactory: {
        createAdapter: (...args) => createAdapter(...args),
        getStorageType: (...args) => getStorageType(...args),
    },
}));

vi.mock('../../functions/modules/subscription/node-fetcher.js', () => ({
    fetchSubscriptionNodes: (...args) => fetchSubscriptionNodes(...args),
}));

describe('handleProfileMode preview transforms', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        getStorageType.mockResolvedValue('d1');
    });

    it('applies profile operator-chain renaming in preview results', async () => {
        createAdapter.mockReturnValue({
            getProfileById: vi.fn().mockResolvedValue({
                id: 'profile-1',
                enabled: true,
                subscriptions: ['sub-1'],
                manualNodes: [],
                operators: [
                    {
                        id: 'rename-1',
                        type: 'rename',
                        enabled: true,
                        params: {
                            regex: {
                                enabled: true,
                                rules: [{ pattern: 'Raw', replacement: 'Renamed' }],
                            },
                        },
                    },
                ],
            }),
            getSubscriptionsByIds: vi.fn().mockResolvedValue([
                {
                    id: 'sub-1',
                    enabled: true,
                    url: 'https://example.com/sub',
                    name: 'Test Sub',
                },
            ]),
            get: vi.fn().mockResolvedValue({ defaultOperators: [] }),
        });

        fetchSubscriptionNodes.mockResolvedValue({
            success: true,
            nodes: [
                {
                    name: 'Raw Node',
                    url: 'trojan://password@example.com:443#Raw%20Node',
                    protocol: 'trojan',
                    region: '其他',
                    subscriptionName: 'Test Sub',
                },
            ],
        });

        const { handleProfileMode } =
            await import('../../functions/modules/subscription/profile-handler.js');
        const result = await handleProfileMode(
            new Request('https://example.com/api/subscription_nodes'),
            {},
            'profile-1',
            'MiSub-Test/1.0',
            true,
            false
        );

        expect(result.success).toBe(true);
        expect(result.nodes).toHaveLength(1);
        expect(result.nodes[0].name).toBe('Renamed Node');
        expect(result.nodes[0].url).toContain('#Renamed%20Node');
    });

    it('forwards profile-specific subscription overrides to protective cache lookup', async () => {
        const baseSub = {
            id: 'sub-override',
            enabled: true,
            url: 'https://example.com/sub-override',
            name: 'Override Sub',
            exclude: '',
        };
        createAdapter.mockReturnValue({
            getProfileById: vi.fn().mockResolvedValue({
                id: 'profile-override',
                enabled: true,
                subscriptions: [
                    {
                        id: baseSub.id,
                        exclude: 'keep:Profile-B',
                        operators: [{ type: 'rename', enabled: true }],
                    },
                ],
                manualNodes: [],
                operators: [],
            }),
            getSubscriptionsByIds: vi.fn().mockResolvedValue([baseSub]),
            get: vi.fn().mockResolvedValue({ defaultOperators: [] }),
        });
        fetchSubscriptionNodes.mockResolvedValue({ success: false, nodes: [], error: 'HTTP 403' });

        const { handleProfileMode } =
            await import('../../functions/modules/subscription/profile-handler.js');
        await handleProfileMode(
            new Request('https://example.com/api/subscription_nodes'),
            {},
            'profile-override',
            'MiSub-Test/1.0'
        );

        expect(fetchSubscriptionNodes).toHaveBeenCalledOnce();
        const args = fetchSubscriptionNodes.mock.calls[0];
        expect(args[5]).toBe('keep:Profile-B');
        expect(args[11]).toMatchObject({
            id: baseSub.id,
            exclude: 'keep:Profile-B',
            operators: [{ type: 'rename', enabled: true }],
        });
    });

    it('keeps an HTTP proxy subscription node separate from an HTTPS source URL', async () => {
        const targetSubscriptions = [
            {
                id: 'subscription-http',
                enabled: true,
                url: 'https://sub.example.com/link',
                name: 'HTTPS source',
            },
            {
                id: 'node-http',
                enabled: true,
                url: 'http://alice:***@192.0.2.10:8080/#office-http',
                name: 'Office HTTP',
            },
        ];
        createAdapter.mockReturnValue({
            getProfileById: vi.fn().mockResolvedValue({
                id: 'profile-http',
                enabled: true,
                subscriptions: ['subscription-http', 'node-http'],
                manualNodes: [],
                operators: [],
            }),
            getSubscriptionsByIds: vi.fn().mockResolvedValue(targetSubscriptions),
            get: vi.fn().mockResolvedValue({ defaultOperators: [] }),
        });

        const { handleProfileMode } =
            await import('../../functions/modules/subscription/profile-handler.js');
        const result = await handleProfileMode(
            new Request('https://example.com/api/subscription_nodes'),
            {},
            'profile-http',
            'MiSub-Test/1.0',
            false,
            false
        );

        expect(result.success).toBe(true);
        expect(result.nodes.map((node) => node.name)).toContain('Office HTTP');
        expect(fetchSubscriptionNodes).toHaveBeenCalledTimes(1);
        expect(fetchSubscriptionNodes).toHaveBeenCalledWith(
            'https://sub.example.com/link',
            'HTTPS source',
            expect.any(String),
            undefined,
            false,
            undefined,
            undefined,
            false,
            false,
            false,
            expect.anything(),
            expect.objectContaining({ id: 'subscription-http' })
        );
    });

    it('includes enabled manual protocol nodes in profile preview', async () => {
        createAdapter.mockReturnValue({
            getProfileById: vi.fn().mockResolvedValue({
                id: 'profile-manual',
                enabled: true,
                subscriptions: [],
                manualNodes: ['node-ss', 'node-off'],
                operators: [],
            }),
            getSubscriptionsByIds: vi.fn().mockResolvedValue([
                {
                    id: 'node-ss',
                    enabled: true,
                    name: 'Manual SS',
                    url: 'ss://YWVzLTI1Ni1nY206cGFzcw@example.com:443#Old',
                },
                {
                    id: 'node-off',
                    enabled: false,
                    name: 'Disabled',
                    url: 'vless://uuid@example.com:443#Disabled',
                },
            ]),
            get: vi.fn().mockResolvedValue({ defaultOperators: [] }),
        });

        const { handleProfileMode } =
            await import('../../functions/modules/subscription/profile-handler.js');
        const result = await handleProfileMode(
            new Request('https://example.com/api/subscription_nodes'),
            {},
            'profile-manual',
            'MiSub-Test/1.0',
            false,
            false
        );

        expect(result.success).toBe(true);
        expect(result.nodes).toHaveLength(1);
        expect(result.nodes[0].name).toBe('Manual SS');
        expect(result.nodes[0].url).toContain('#Manual%20SS');
        expect(fetchSubscriptionNodes).not.toHaveBeenCalled();
    });
});
