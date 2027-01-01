import { describe, expect, it } from 'vitest';
import { getDashboardTraffic } from '../../src/utils/dashboard-traffic.js';

describe('dashboard traffic aggregation', () => {
    it('adds numeric strings as numbers and respects excluded sources', () => {
        expect(
            getDashboardTraffic([
                { userInfo: { upload: '10', download: '20', total: '100' } },
                { userInfo: { upload: 5, download: 5, total: 100 } },
                { excludeTraffic: true, userInfo: { upload: 999, total: Infinity } },
            ])
        ).toEqual({ used: '40 B', total: '200 B', percentage: 20 });
    });
    it.each([Infinity, 'Infinity', NaN, -1, null, undefined, 0, ''])(
        'marks unknown totals without claiming unlimited traffic (%s)',
        (total) => {
            const result = getDashboardTraffic([{ userInfo: { upload: 10, download: 5, total } }]);
            expect(result).toEqual({ used: '15 B', total: null, percentage: 0 });
        }
    );
    it('does not present a partial total as the complete quota', () => {
        expect(
            getDashboardTraffic([{ userInfo: { total: 100 } }, { userInfo: {} }]).total
        ).toBeNull();
    });
    it('handles invalid usage and sum overflow without non-finite UI values', () => {
        const result = getDashboardTraffic([
            { userInfo: { upload: Infinity, download: -1, total: Number.MAX_VALUE } },
            { userInfo: { upload: 'bad', download: 0, total: Number.MAX_VALUE } },
        ]);
        expect(result).toEqual({ used: '0 B', total: null, percentage: 0 });
    });
    it('keeps empty data neutral and clamps over-quota usage', () => {
        expect(getDashboardTraffic([])).toEqual({ used: '0 B', total: '0 B', percentage: 0 });
        expect(getDashboardTraffic([{ userInfo: { upload: 200, total: 100 } }]).percentage).toBe(
            100
        );
    });
});
