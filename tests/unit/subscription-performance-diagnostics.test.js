import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPerformanceDiagnostics } from '../../functions/modules/subscription/performance-diagnostics.js';

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe('subscription performance diagnostics', () => {
    it('uses the foreground snapshot after background refresh replaces shared stats', () => {
        const logger = vi.fn();
        const diagnostics = createPerformanceDiagnostics({ clock: () => 1, logger });
        const context = {
            cacheStatus: 'REFRESHING',
            foregroundGenerationStats: { totalNodes: 1, sourceCount: 2, cached: true },
            generationStats: { totalNodes: 99, sourceCount: 2, successCount: 2, failCount: 0 },
        };
        diagnostics.finish(diagnostics.start(context), { status: 200 });
        expect(logger.mock.calls[0][1]).toMatchObject({ nodeCount: 1, cache: 'REFRESHING' });
        expect(logger.mock.calls[0][1]).not.toHaveProperty('successCount');
        expect(logger.mock.calls[0][1]).not.toHaveProperty('failCount');
    });
    it('measures explicit stages independently and finishes active stages once', () => {
        let now = 10;
        const logger = vi.fn();
        const diagnostics = createPerformanceDiagnostics({ clock: () => now, logger });
        const record = diagnostics.start({ cacheStatus: 'HIT' });
        diagnostics.begin(record, 'storageMs');
        now = 40;
        diagnostics.end(record, 'storageMs');
        now = 90; // Authentication and routing are outside node resolution.
        diagnostics.begin(record, 'nodesMs');
        now = 97;
        diagnostics.end(record, 'nodesMs');
        diagnostics.begin(record, 'renderMs');
        now = 110;
        diagnostics.finish(record, { status: 200 });
        diagnostics.finish(record, { status: 500 });
        expect(logger).toHaveBeenCalledExactlyOnceWith('[MiSub Performance]', {
            totalMs: 100,
            storageMs: 30,
            nodesMs: 7,
            renderMs: 13,
            status: 200,
            cache: 'HIT',
        });
    });

    it.each([null, false, true, '', '0', '12', NaN, Infinity, -1, {}, []])(
        'omits invalid numeric metrics %j',
        (value) => {
            const logger = vi.fn();
            const diagnostics = createPerformanceDiagnostics({ clock: () => 10, logger });
            const record = diagnostics.start({
                generationStats: {
                    totalNodes: value,
                    sourceCount: value,
                    successCount: value,
                    failCount: value,
                },
            });
            record.storageMs = value;
            record.nodesMs = value;
            record.renderMs = value;
            diagnostics.finish(record, {
                status: 200,
                storageMs: value,
                nodesMs: value,
                renderMs: value,
            });
            expect(logger.mock.calls[0][1]).toEqual({ totalMs: 0, status: 200, cache: 'unknown' });
        }
    );

    it('omits unstarted phases and sensitive input on early errors', () => {
        const logger = vi.fn();
        const diagnostics = createPerformanceDiagnostics({ clock: () => 0, logger });
        diagnostics.finish(diagnostics.start({ cacheStatus: 'SECRET', url: 'SECRET' }), {
            outcome: 'error',
            error: 'SECRET',
            userAgent: 'SECRET',
        });
        expect(logger.mock.calls[0][1]).toEqual({ totalMs: 0, outcome: 'error', cache: 'unknown' });
    });

    it('does not accept result-supplied phases that never started', () => {
        const logger = vi.fn();
        const diagnostics = createPerformanceDiagnostics({ clock: () => 0, logger });
        diagnostics.finish(diagnostics.start({}), { status: 404, nodesMs: 12, renderMs: 3 });
        expect(logger.mock.calls[0][1]).toEqual({ totalMs: 0, status: 404, cache: 'unknown' });
    });

    it('omits elapsed times across clock source changes and survives complete clock failure', () => {
        const logger = vi.fn();
        const performanceNow = vi
            .fn()
            .mockReturnValueOnce(10)
            .mockImplementation(() => {
                throw new Error('clock');
            });
        vi.stubGlobal('performance', { now: performanceNow });
        vi.spyOn(Date, 'now').mockReturnValue(1000);
        const diagnostics = createPerformanceDiagnostics({ logger });
        diagnostics.finish(diagnostics.start({}), { outcome: 'error' });
        expect(logger.mock.calls[0][1]).toEqual({ outcome: 'error', cache: 'unknown' });
        Date.now.mockImplementation(() => {
            throw new Error('clock');
        });
        expect(() => diagnostics.finish(diagnostics.start({}))).not.toThrow();
        expect(logger.mock.calls[1][1]).toEqual({ outcome: 'success', cache: 'unknown' });
    });

    it('omits cached upstream counts while preserving known zero values', () => {
        const logger = vi.fn();
        const diagnostics = createPerformanceDiagnostics({ clock: () => 0, logger });
        diagnostics.finish(
            diagnostics.start({
                cacheStatus: 'HIT',
                generationStats: {
                    cached: true,
                    totalNodes: 0,
                    sourceCount: 2,
                    successCount: 0,
                    failCount: 0,
                },
            }),
            { status: 200 }
        );
        expect(logger.mock.calls[0][1]).toEqual({
            totalMs: 0,
            status: 200,
            cache: 'HIT',
            nodeCount: 0,
            sourceCount: 2,
        });
    });

    it('looks up console.info at emission time across spies', () => {
        const diagnostics = createPerformanceDiagnostics({ clock: () => 0 });
        const first = vi.spyOn(console, 'info').mockImplementation(() => {});
        diagnostics.finish(diagnostics.start({}), { status: 200 });
        expect(first).toHaveBeenCalledOnce();
        first.mockRestore();
        const second = vi.spyOn(console, 'info').mockImplementation(() => {});
        diagnostics.finish(diagnostics.start({}), { status: 404 });
        expect(second).toHaveBeenCalledOnce();
    });

    it('prefers performance.now and falls back safely when unavailable', () => {
        let now = 20;
        vi.stubGlobal('performance', { now: () => now });
        const logger = vi.fn();
        const diagnostics = createPerformanceDiagnostics({ logger });
        const record = diagnostics.start({});
        now = 27;
        diagnostics.finish(record);
        expect(logger.mock.calls[0][1].totalMs).toBe(7);
        vi.stubGlobal('performance', {
            now: () => {
                throw new Error('clock');
            },
        });
        vi.spyOn(Date, 'now').mockReturnValueOnce(100).mockReturnValueOnce(109);
        diagnostics.finish(diagnostics.start({}));
        expect(logger.mock.calls[1][1].totalMs).toBe(9);
    });

    it.each([null, false, '10', NaN, Infinity])(
        'omits unavailable durations for invalid clock %j',
        (value) => {
            const logger = vi.fn();
            const diagnostics = createPerformanceDiagnostics({ clock: () => value, logger });
            const record = diagnostics.start({});
            diagnostics.begin(record, 'nodesMs');
            diagnostics.finish(record, { outcome: 'error' });
            expect(logger.mock.calls[0][1]).toEqual({ outcome: 'error', cache: 'unknown' });
        }
    );

    it('survives throwing clocks and loggers', () => {
        const diagnostics = createPerformanceDiagnostics({
            clock: () => {
                throw new Error('clock');
            },
            logger: () => {
                throw new Error('logger');
            },
        });
        const record = diagnostics.start({});
        expect(() => {
            diagnostics.begin(record, 'nodesMs');
            diagnostics.end(record, 'nodesMs');
            diagnostics.finish(record);
        }).not.toThrow();
    });
});
