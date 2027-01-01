import { formatBytes } from '../lib/utils.js';

// Upstream traffic fields may be numeric strings. Missing quotas are unknown,
// not evidence that a source offers unlimited traffic.
export function getDashboardTraffic(subscriptions = []) {
    let used = 0;
    let total = 0;
    let unknownTotal = false;
    const bytes = (value) => {
        const number = Number(value);
        return Number.isFinite(number) && number >= 0 ? number : 0;
    };
    for (const sub of subscriptions) {
        if (sub.excludeTraffic) continue;
        const info = sub.userInfo || {};
        used = Math.min(Number.MAX_VALUE, used + bytes(info.upload));
        used = Math.min(Number.MAX_VALUE, used + bytes(info.download));
        const quota = bytes(info.total);
        total += quota;
        if (!quota || !Number.isFinite(total)) unknownTotal = true;
    }
    return {
        used: formatBytes(used),
        total: unknownTotal ? null : formatBytes(total),
        percentage: !unknownTotal && total > 0 ? Math.min(100, (used / total) * 100) : 0,
    };
}
