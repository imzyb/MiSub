import { describe, expect, it } from 'vitest';
import {
    CRON_REFRESH_CONCURRENCY,
    CRON_REFRESH_TIMEOUT_MS,
} from '../../functions/modules/notifications.js';
import { SNAPSHOT_FETCH_TIMEOUT_MS } from '../../functions/services/node-persistence-service.js';

// /api/cron/status 把这两个值当作「真实运行参数」展示给管理员。
describe('Cron 运行参数', () => {
    it('报告的单订阅超时就是快照刷新实际使用的超时', () => {
        expect(SNAPSHOT_FETCH_TIMEOUT_MS).toBeGreaterThan(0);
        expect(CRON_REFRESH_TIMEOUT_MS).toBe(SNAPSHOT_FETCH_TIMEOUT_MS);
    });

    it('并发数为 6', () => {
        expect(CRON_REFRESH_CONCURRENCY).toBe(6);
    });
});
