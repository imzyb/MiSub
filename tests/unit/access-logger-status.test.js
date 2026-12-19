import { afterEach, describe, expect, it, vi } from 'vitest';
import { LogService } from '../../functions/services/log-service.js';
import {
    logAccessError,
    logAccessSuccess,
} from '../../functions/modules/subscription/access-logger.js';

function createRequest(ip = '203.0.113.8', country = 'JP') {
    return {
        headers: new Headers({
            'CF-Connecting-IP': ip,
            'CF-IPCountry': country,
        }),
        cf: {
            country,
            region: 'Tokyo',
            city: 'Tokyo',
            asOrganization: 'Example ISP',
            asn: 64500,
        },
    };
}

function baseArgs(overrides = {}) {
    return {
        context: {
            generationStats: {},
            accessLogPersistenceMode: 'light',
            waitUntil: (promise) => promise,
        },
        env: {},
        request: createRequest(),
        userAgentHeader: 'clash-verge/v2.4.5',
        targetFormat: 'builtin-clash',
        token: 'unit-test-token',
        profileIdentifier: null,
        profileId: null,
        subName: 'Profile',
        domain: 'sub.example.com',
        ...overrides,
    };
}

describe('access logger status and details', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('derives partial/error status from generation stats', () => {
        const spy = vi.spyOn(LogService, 'addLog').mockResolvedValue(null);

        logAccessSuccess(
            baseArgs({
                context: {
                    generationStats: {
                        totalNodes: 8,
                        sourceCount: 2,
                        successCount: 1,
                        failCount: 1,
                        duration: 12,
                    },
                    waitUntil: (promise) => promise,
                },
            })
        );
        let payload = spy.mock.calls.at(-1)[1];
        expect(payload.status).toBe('partial');
        expect(payload.summary).toBe('生成 8 个节点 (成功: 1, 失败: 1)');
        expect(payload.geoInfo).toMatchObject({
            country: 'JP',
            region: 'Tokyo',
            city: 'Tokyo',
            isp: 'Example ISP',
            asn: 64500,
        });

        logAccessSuccess(
            baseArgs({
                context: {
                    generationStats: {
                        totalNodes: 0,
                        sourceCount: 2,
                        successCount: 0,
                        failCount: 2,
                        duration: 10,
                    },
                    waitUntil: (promise) => promise,
                },
            })
        );
        payload = spy.mock.calls.at(-1)[1];
        expect(payload.status).toBe('error');
        expect(payload.summary).toContain('转换失败');
    });

    it('marks cached stats without fabricating source success counts', () => {
        const spy = vi.spyOn(LogService, 'addLog').mockResolvedValue(null);
        logAccessSuccess(
            baseArgs({
                context: {
                    generationStats: {
                        totalNodes: 12,
                        sourceCount: 2,
                        successCount: 0,
                        failCount: 0,
                        duration: 0,
                        cached: true,
                    },
                    waitUntil: (promise) => promise,
                },
            })
        );
        const payload = spy.mock.calls.at(-1)[1];
        expect(payload.status).toBe('success');
        expect(payload.details).toMatchObject({
            totalNodes: 12,
            sourceCount: 2,
            successCount: 0,
            failCount: 0,
            cached: true,
        });
        expect(payload.summary).toBe('缓存命中：12 个节点 (来源: 2)');
    });

    it('records partial override with error details for fallback logging', () => {
        const spy = vi.spyOn(LogService, 'addLog').mockResolvedValue(null);
        logAccessSuccess(
            baseArgs({
                statusOverride: 'partial',
                errorMessage: 'render exploded',
            })
        );
        const payload = spy.mock.calls.at(-1)[1];
        expect(payload.status).toBe('partial');
        expect(payload.details.error).toBe('render exploded');
        expect(payload.summary).toBe('部分成功: render exploded');
    });

    it('logAccessError stores error status, message and normalized geo info', () => {
        const spy = vi.spyOn(LogService, 'addLog').mockResolvedValue(null);
        logAccessError(
            baseArgs({
                targetFormat: 'external-clash',
                errorMessage: 'Upstream timeout',
            })
        );
        const payload = spy.mock.calls.at(-1)[1];
        expect(payload.status).toBe('error');
        expect(payload.details.error).toBe('Upstream timeout');
        expect(payload.summary).toBe('转换失败: Upstream timeout');
        expect(payload.geoInfo.region).toBe('Tokyo');
    });
});
