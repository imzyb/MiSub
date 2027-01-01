const CACHE_STATES = new Set(['HIT', 'REFRESHING', 'MISS', 'BYPASS']);
const OUTCOMES = new Set(['success', 'error']);
const STAGES = ['storageMs', 'nodesMs', 'renderMs'];

function finiteNonNegative(value) {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function readClock(clock) {
    try {
        return finiteNonNegative(clock());
    } catch {
        return undefined;
    }
}

function defaultSample() {
    try {
        const time = finiteNonNegative(globalThis.performance?.now());
        if (time !== undefined) return { time, source: 'performance' };
    } catch {
        // Older runtimes may not provide a usable monotonic clock.
    }
    return { time: readClock(() => Date.now()), source: 'date' };
}

function elapsed(start, end) {
    if (start?.time === undefined || end?.time === undefined || start.source !== end.source) {
        return undefined;
    }
    return Math.max(0, end.time - start.time);
}

export function createPerformanceDiagnostics({
    clock,
    logger = (...args) => console.info(...args),
} = {}) {
    const sample =
        clock === undefined
            ? defaultSample
            : () => ({ time: readClock(clock), source: 'injected' });

    function endAt(record, field, now) {
        if (!record?.active?.has(field)) return;
        const duration = elapsed(record.active.get(field), now);
        record.active.delete(field);
        if (duration !== undefined) record[field] = duration;
    }

    return {
        start(context) {
            return { startedAt: sample(), context, active: new Map() };
        },
        begin(record, field) {
            if (!record || record.finished || !STAGES.includes(field) || record.active.has(field))
                return;
            record.active.set(field, sample());
        },
        end(record, field) {
            if (!record || record.finished || !STAGES.includes(field)) return;
            endAt(record, field, sample());
        },
        finish(record, result = {}) {
            if (!record || record.finished) return;
            record.finished = true;
            try {
                const now = sample();
                for (const field of STAGES) endAt(record, field, now);
                const summary = {};
                const totalMs = elapsed(record.startedAt, now);
                if (totalMs !== undefined) summary.totalMs = totalMs;
                if (
                    Number.isInteger(result.status) &&
                    result.status >= 100 &&
                    result.status <= 599
                ) {
                    summary.status = result.status;
                } else {
                    summary.outcome = OUTCOMES.has(result.outcome) ? result.outcome : 'success';
                }
                const cache = record.context?.cacheStatus;
                summary.cache = CACHE_STATES.has(cache) ? cache : 'unknown';
                for (const field of STAGES) {
                    const value = finiteNonNegative(record[field]);
                    if (value !== undefined) summary[field] = value;
                }
                const stats =
                    record.context?.foregroundGenerationStats ?? record.context?.generationStats;
                if (stats && typeof stats === 'object') {
                    for (const [target, source] of [
                        ['nodeCount', 'totalNodes'],
                        ['sourceCount', 'sourceCount'],
                        ['successCount', 'successCount'],
                        ['failCount', 'failCount'],
                    ]) {
                        const value = finiteNonNegative(stats[source]);
                        if (
                            value !== undefined &&
                            !(
                                stats.cached === true &&
                                ['successCount', 'failCount'].includes(target)
                            )
                        ) {
                            summary[target] = value;
                        }
                    }
                }
                logger('[MiSub Performance]', summary);
            } catch {
                // Diagnostics must not alter the subscription response or error.
            }
        },
    };
}

export function safePerformanceLog(diagnostics, record, result) {
    try {
        diagnostics.finish(record, result);
    } catch {
        // Defensive boundary for injected diagnostics.
    }
}
