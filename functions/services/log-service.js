/**
 * 日志服务模块
 * 处理订阅访问日志的存储和检索
 */

import { StorageFactory, STORAGE_TYPES } from '../storage-adapter.js';

const LOG_KV_KEY = 'misub_system_logs';
const LOG_INDEX_KV_KEY = 'misub_system_logs:index';
const LOG_BUCKET_PREFIX = 'misub_system_logs:';
const MAX_LOG_BUCKET_ENTRIES = 200;
const MAX_LOG_QUERY_ENTRIES = 1000;
const MAX_LOG_AGE_DAYS = 30;
const MAX_LOG_AGE_MS = MAX_LOG_AGE_DAYS * 24 * 60 * 60 * 1000;
const SUCCESS_LOG_COOLDOWN_MS = 5 * 60 * 1000;
const ERROR_LOG_COOLDOWN_MS = 60 * 1000;
const MAX_PERSISTED_LOGS_PER_MINUTE = 12;

export function anonymizeLogToken(value, type = 'token') {
    const text = String(value ?? '');
    const normalizedType = type === 'profile' ? 'profile' : 'token';
    if (!text) return '';
    if (new RegExp(`^${normalizedType}:[a-f0-9]{12}$`).test(text)) return text;

    let hash1 = 0x811c9dc5;
    let hash2 = 0x01000193;
    for (let i = 0; i < text.length; i += 1) {
        const code = text.charCodeAt(i);
        hash1 ^= code;
        hash1 = Math.imul(hash1, 0x01000193) >>> 0;
        hash2 ^= code + i;
        hash2 = Math.imul(hash2, 0x811c9dc5) >>> 0;
    }

    const fingerprint =
        `${hash1.toString(16).padStart(8, '0')}${hash2.toString(16).padStart(8, '0')}`.slice(0, 12);
    return `${normalizedType}:${fingerprint}`;
}

function sanitizeLogEntry(logEntry = {}) {
    const type = logEntry?.type === 'profile' ? 'profile' : 'token';
    return {
        ...logEntry,
        type,
        token: anonymizeLogToken(logEntry?.token, type),
    };
}

async function resolvePrimaryLogStorage(env) {
    const storageType = await StorageFactory.getStorageType(env);
    const storage = StorageFactory.createAdapter(env, storageType);
    if (
        !storage ||
        typeof storage.get !== 'function' ||
        typeof storage.put !== 'function' ||
        typeof storage.delete !== 'function'
    ) {
        return null;
    }

    return {
        storageType: storage.type || storageType,
        storage,
    };
}

function resolveLegacyLogStorage(env, primaryStorageType) {
    if (primaryStorageType !== STORAGE_TYPES.D1) {
        return null;
    }

    const kv = StorageFactory.resolveKV(env);
    if (!kv) {
        return null;
    }

    const storage = StorageFactory.createAdapter(env, STORAGE_TYPES.KV);
    if (
        !storage ||
        typeof storage.get !== 'function' ||
        typeof storage.put !== 'function' ||
        typeof storage.delete !== 'function'
    ) {
        return null;
    }

    return storage;
}

function getLogBucketKey(timestamp) {
    const date = new Date(timestamp);
    const yyyy = date.getUTCFullYear();
    const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(date.getUTCDate()).padStart(2, '0');
    return `${LOG_BUCKET_PREFIX}${yyyy}-${mm}-${dd}`;
}

async function getLogBucketIndex(storage) {
    const index = await storage.get(LOG_INDEX_KV_KEY);
    return Array.isArray(index) ? index : [];
}

async function saveLogBucketIndex(storage, keys) {
    const unique = Array.from(new Set(keys)).sort().reverse();
    await storage.put(LOG_INDEX_KV_KEY, unique.slice(0, MAX_LOG_AGE_DAYS + 2));
}

async function readLogsFromStorage(storage) {
    const [bucketIndex, legacyLogs] = await Promise.all([
        getLogBucketIndex(storage),
        storage.get(LOG_KV_KEY),
    ]);

    const bucketEntries = await Promise.all(
        bucketIndex.map((key) =>
            storage
                .get(key)
                .then((raw) => (Array.isArray(raw) ? raw : []))
                .catch(() => [])
        )
    );

    return [...bucketEntries.flat(), ...(Array.isArray(legacyLogs) ? legacyLogs : [])].filter(
        (log) => Date.now() - log.timestamp <= MAX_LOG_AGE_MS
    );
}

async function readLogsWithMeta(env) {
    try {
        const primaryStorage = await resolvePrimaryLogStorage(env);
        if (!primaryStorage) return { logs: [], total: 0, truncated: false };

        const logs = await readLogsFromStorage(primaryStorage.storage);
        const legacyStorage = resolveLegacyLogStorage(env, primaryStorage.storageType);
        const legacyLogs = legacyStorage ? await readLogsFromStorage(legacyStorage) : [];

        const sorted = [...logs, ...legacyLogs].sort((a, b) => b.timestamp - a.timestamp);
        return {
            logs: sorted.slice(0, MAX_LOG_QUERY_ENTRIES),
            total: sorted.length,
            truncated: sorted.length > MAX_LOG_QUERY_ENTRIES,
        };
    } catch (error) {
        console.error('[LogService] Failed to get logs:', error);
        return { logs: [], total: 0, truncated: false };
    }
}
// 全局内存队列，用于削峰填谷和防写竞争
let logBatch = [];
let isFlushing = false;
let recentLogFingerprints = new Map();
let persistedLogTimestamps = [];

function cleanupLogBudgets(now = Date.now()) {
    persistedLogTimestamps = persistedLogTimestamps.filter((ts) => now - ts < 60 * 1000);
    for (const [fingerprint, expiresAt] of recentLogFingerprints.entries()) {
        if (expiresAt <= now) {
            recentLogFingerprints.delete(fingerprint);
        }
    }
}

function getLogFingerprint(logEntry) {
    const type = logEntry?.type || 'unknown';
    const token = anonymizeLogToken(logEntry?.token || 'unknown', type);
    const format = logEntry?.format || 'unknown';
    const status = logEntry?.status || 'unknown';
    const domain = logEntry?.domain || 'unknown';
    const clientIp = String(logEntry?.clientIp || 'unknown')
        .trim()
        .toLowerCase();
    const message = logEntry?.details?.error || logEntry?.summary || '';
    return `${status}|${type}|${token}|${format}|${domain}|${clientIp}|${message}`;
}

function shouldPersistLog(logEntry) {
    const now = Date.now();
    cleanupLogBudgets(now);

    const mode = logEntry?.persistenceMode === 'full' ? 'full' : 'light';
    if (mode === 'full') {
        return true;
    }

    const isError = logEntry?.status === 'error';
    const fingerprint = getLogFingerprint(logEntry);
    const cooldownMs = isError ? ERROR_LOG_COOLDOWN_MS : SUCCESS_LOG_COOLDOWN_MS;
    const fingerprintExpiresAt = recentLogFingerprints.get(fingerprint) || 0;

    if (fingerprintExpiresAt > now) {
        return false;
    }

    if (!isError && persistedLogTimestamps.length >= MAX_PERSISTED_LOGS_PER_MINUTE) {
        return false;
    }

    recentLogFingerprints.set(fingerprint, now + cooldownMs);
    persistedLogTimestamps.push(now);
    return true;
}

export const LogService = {
    /**
     * 添加一条新日志 (支持 Isolate 级别的批量异步写入)
     * @param {Object} env - Cloudflare Environment
     * @param {Object} logEntry - 日志内容
     */
    async addLog(env, logEntry) {
        const primaryStorage = await resolvePrimaryLogStorage(env);
        if (!primaryStorage) return;
        const sanitizedLogEntry = sanitizeLogEntry(logEntry);
        if (!shouldPersistLog(sanitizedLogEntry)) return null;

        const enrichedLog = {
            id: crypto.randomUUID(),
            timestamp: Date.now(),
            ...sanitizedLogEntry,
        };

        // 放入全局内存队列
        logBatch.push(enrichedLog);

        // 如果没有正在刷盘的任务，则启动刷盘。
        // 由于调用点通常在 ctx.waitUntil 中，这保证了请求结束后仍有执行时间。
        if (!isFlushing) {
            isFlushing = true;
            // 简单的防抖：给并发请求一点时间累积日志
            await new Promise((resolve) => setTimeout(resolve, 500));
            await this._flush(env);
        }

        return enrichedLog;
    },

    /**
     * 内部方法：将内存队列中的日志批量刷入 KV
     */
    async _flush(env) {
        if (logBatch.length === 0) {
            isFlushing = false;
            return;
        }

        // 把当前队列的数据取出
        const batchToFlush = [...logBatch];
        logBatch = [];

        try {
            const primaryStorage = await resolvePrimaryLogStorage(env);
            if (!primaryStorage) {
                return;
            }

            const { storage } = primaryStorage;
            const now = Date.now();
            const bucketKey = getLogBucketKey(now);
            let logs = await storage.get(bucketKey);
            if (!Array.isArray(logs)) logs = [];

            // 把新收集到的一批日志插入到头部 (倒序输入保证时间线不乱)
            logs.unshift(...batchToFlush.reverse());

            // 1. 过滤过期日志 (30天)
            logs = logs.filter((log) => now - log.timestamp <= MAX_LOG_AGE_MS);

            // 2. 单桶限制数量，避免单 key 无限增长
            const perBucketLimit = MAX_LOG_BUCKET_ENTRIES;
            if (logs.length > perBucketLimit) {
                logs = logs.slice(0, perBucketLimit);
            }

            await storage.put(bucketKey, logs);

            const bucketIndex = await getLogBucketIndex(storage);
            if (!bucketIndex.includes(bucketKey)) {
                bucketIndex.push(bucketKey);
            }

            const validBucketKeys = bucketIndex.filter((key) => {
                const suffix = key.replace(LOG_BUCKET_PREFIX, '');
                const bucketTime = Date.parse(`${suffix}T00:00:00Z`);
                return (
                    !Number.isNaN(bucketTime) &&
                    now - bucketTime <= MAX_LOG_AGE_MS + 24 * 60 * 60 * 1000
                );
            });

            await saveLogBucketIndex(storage, validBucketKeys);
        } catch (error) {
            console.error('[LogService] Failed to flush batch logs:', error);
            // 写入失败时尝试把日志塞回队列前部
            logBatch.unshift(...batchToFlush);
        } finally {
            // 检查是否有在刷盘期间新进来的日志
            if (logBatch.length > 0) {
                await new Promise((resolve) => setTimeout(resolve, 500));
                await this._flush(env);
            } else {
                isFlushing = false;
            }
        }
    },

    /**
     * 获取日志列表
     * @param {Object} env - Cloudflare Environment
     */
    async getLogs(env) {
        const { logs } = await readLogsWithMeta(env);
        return logs;
    },

    /**
     * 获取日志列表及总数/截断信息
     * @param {Object} env - Cloudflare Environment
     */
    async getLogsWithMeta(env) {
        return await readLogsWithMeta(env);
    },

    /**
     * 清空日志
     *
     * 不传筛选条件时清空全部；传入 profileId（可选 profileName 兼容老日志）时，
     * 只移除该订阅组的记录，其余订阅组的日志原样保留。
     *
     * @param {Object} env - Cloudflare Environment
     * @param {{profileId?: string, profileName?: string}} [scope]
     */
    async clearLogs(env, scope = {}) {
        try {
            const primaryStorage = await resolvePrimaryLogStorage(env);
            if (!primaryStorage) return false;

            const storages = [primaryStorage.storage];
            const legacyStorage = resolveLegacyLogStorage(env, primaryStorage.storageType);
            if (legacyStorage && legacyStorage !== primaryStorage.storage) {
                storages.push(legacyStorage);
            }

            const profileId = String(scope?.profileId || '').trim();
            const profileName = String(scope?.profileName || '').trim();
            const isScoped = Boolean(profileId);

            // 老日志没有 profileId，只能按名称判定归属；此时仅剔除同名且缺 profileId 的记录
            const matchesScope = (log) => {
                if (!isScoped) return true;
                if (log?.profileId) return log.profileId === profileId;
                return Boolean(profileName) && log?.profileName === profileName;
            };

            await Promise.all(
                storages.map(async (storage) => {
                    const bucketIndex = await getLogBucketIndex(storage);

                    if (!isScoped) {
                        await Promise.all([
                            storage.delete(LOG_KV_KEY),
                            storage.delete(LOG_INDEX_KV_KEY),
                            ...bucketIndex.map((key) => storage.delete(key)),
                        ]);
                        return;
                    }

                    const bucketKeys = [...bucketIndex, LOG_KV_KEY];
                    await Promise.all(
                        bucketKeys.map(async (key) => {
                            const raw = await storage.get(key).catch(() => null);
                            if (!Array.isArray(raw) || raw.length === 0) return;
                            const remaining = raw.filter((log) => !matchesScope(log));
                            if (remaining.length === raw.length) return;
                            if (remaining.length === 0) {
                                await storage.delete(key);
                                return;
                            }
                            await storage.put(key, remaining);
                        })
                    );
                })
            );
            return true;
        } catch (error) {
            console.error('[LogService] Failed to clear logs:', error);
            return false;
        }
    },
};
