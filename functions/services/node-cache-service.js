/**
 * 节点缓存服务
 * 解决订阅拉取超时问题：缓存节点数据，快速响应客户端请求
 * @author MiSub Team
 */

/**
 * 缓存配置
 * 策略：仅首次缓存 - 首次同步获取，后续返回缓存+后台刷新
 */
const CACHE_CONFIG = {
    KEY_PREFIX: 'node_cache_', // 缓存键前缀
    FRESH_TTL: 3 * 60 * 1000, // 新鲜期：3 分钟（命中时不触发后台刷新）
    STALE_TTL: 60 * 60 * 1000, // 可用期：1 小时（超过后同步获取）
    MAX_AGE: 12 * 60 * 60 * 1000, // 最大缓存时间：12 小时
    BACKGROUND_REFRESH_TIMEOUT: 25000, // 后台刷新超时：25 秒
};

// A truncated upstream response can still contain a few valid nodes. Protect
// a previously healthy large cache from being replaced by that partial result.
const SHRINK_PROTECTION_MIN_CACHED_NODES = 10;
const SHRINK_PROTECTION_MAX_RATIO = 0.3;

export function isSuspiciousNodeCountDrop(previousCount, nextCount) {
    const previous = Number(previousCount);
    const next = Number(nextCount);
    if (!Number.isFinite(previous) || !Number.isFinite(next)) return false;
    if (previous < SHRINK_PROTECTION_MIN_CACHED_NODES || next >= previous) return false;
    return next / previous < SHRINK_PROTECTION_MAX_RATIO;
}

export function isLikelyPartialAggregateNodeList(nodes) {
    const lines = String(nodes || '')
        .split(/\r?\n+/)
        .map((line) => line.trim())
        .filter(Boolean);
    if (lines.length < 2 || lines.length > 3) return false;
    const hasTrafficNode = lines.some((line) => /@127\.0\.0\.1(?::443)?(?:[/?#]|$)/i.test(line));
    const hasUuidNamedNode = lines.some((line) =>
        /^(?:vless|vmess|trojan):\/\/.*#[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:$|[?&])/i.test(
            line
        )
    );
    return hasTrafficNode && hasUuidNamedNode;
}

/**
 * 生成缓存键
 * @param {string} type - 缓存类型 ('profile' | 'token')
 * @param {string} identifier - 标识符
 * @returns {string} 缓存键
 */
export function generateCacheKey(type, identifier) {
    return `${CACHE_CONFIG.KEY_PREFIX}${type}_${identifier}`;
}

// 64 位 FNV-1a 变体：两路不同初值的 32 位哈希拼在一起，碰撞概率可以忽略
function hashCacheVariant(text) {
    let high = 0x5bd1e995;
    let low = 0x811c9dc5;
    for (let index = 0; index < text.length; index += 1) {
        const code = text.charCodeAt(index);
        high = Math.imul(high ^ code, 0x01000193);
        low = Math.imul(low ^ code, 0x01000193);
    }
    return ((BigInt(high >>> 0) << 32n) | BigInt(low >>> 0)).toString(36);
}

/**
 * 生成带请求级参数的聚合缓存键。
 *
 * exclude / rename / emoji 等请求级参数会改变生成结果：带参数的请求必须使用独立的缓存键，
 * 否则处理后的节点会被写进共享缓存，串到随后不带参数的请求上。
 * 不带参数时与 generateCacheKey 完全一致，老缓存照常命中。
 *
 * @param {string} type - 缓存类型 ('profile' | 'token')
 * @param {string} identifier - 标识符
 * @param {{include?: string|null, exclude?: string|null, rename?: string|null, emoji?: string|null}} [params]
 * @returns {string} 缓存键
 */
export function generateRequestVariantCacheKey(type, identifier, params = {}) {
    const base = generateCacheKey(type, identifier);
    const parts = [];
    if (params.include) parts.push(`i:${params.include}`);
    if (params.exclude) parts.push(`e:${params.exclude}`);
    if (params.rename) parts.push(`r:${params.rename}`);
    if (params.emoji) parts.push(`m:${params.emoji}`);
    if (parts.length === 0) return base;
    return `${base}_${hashCacheVariant(parts.join('|'))}`;
}

function isSubscriptionNodeCacheKey(key) {
    return (
        typeof key === 'string' &&
        (key.startsWith(`${CACHE_CONFIG.KEY_PREFIX}subscription_`) ||
            key.startsWith(`${CACHE_CONFIG.KEY_PREFIX}subscription_url_`))
    );
}

/**
 * 缓存数据结构
 * @typedef {Object} CacheEntry
 * @property {string} nodes - Base64 编码的节点列表
 * @property {number} timestamp - 缓存时间戳
 * @property {number} nodeCount - 节点数量
 * @property {string[]} sources - 来源订阅名称列表
 */

/**
 * 获取缓存
 * @param {Object} storageAdapter - 存储适配器
 * @param {string} cacheKey - 缓存键
 * @returns {Promise<{data: CacheEntry|null, status: 'fresh'|'stale'|'expired'|'miss'}>}
 */
export async function getCache(storageAdapter, cacheKey) {
    try {
        const cached = await storageAdapter.get(cacheKey);
        if (!cached) {
            return { data: null, status: 'miss' };
        }

        const now = Date.now();
        const age = now - cached.timestamp;

        if (age < CACHE_CONFIG.FRESH_TTL) {
            return { data: cached, status: 'fresh' };
        } else if (age < CACHE_CONFIG.STALE_TTL) {
            return { data: cached, status: 'stale' };
        } else if (age < CACHE_CONFIG.MAX_AGE) {
            return { data: cached, status: 'expired' };
        } else {
            return { data: null, status: 'miss' };
        }
    } catch (error) {
        console.error('[Cache] Failed to get cache:', error);
        return { data: null, status: 'miss' };
    }
}

/**
 * 设置缓存
 * @param {Object} storageAdapter - 存储适配器
 * @param {string} cacheKey - 缓存键
 * @param {string} nodes - 节点列表字符串
 * @param {string[]} sources - 来源订阅名称列表
 * @returns {Promise<boolean>}
 */
export async function setCache(storageAdapter, cacheKey, nodes, sources = [], flags = null) {
    try {
        const nodeCount = nodes.split('\n').filter((line) => line.trim()).length;
        if (isLikelyPartialAggregateNodeList(nodes)) {
            console.warn(
                `[Cache] Refusing to cache a likely partial aggregate node list for ${cacheKey}`
            );
            return false;
        }
        const existing = await storageAdapter.get(cacheKey);
        const existingNodeCount =
            existing?.nodeCount ||
            String(existing?.nodes || '')
                .split('\n')
                .filter((line) => line.trim()).length;
        if (nodeCount === 0) {
            if (existingNodeCount > 0) {
                console.warn(
                    `[Cache] Refusing to overwrite non-empty cache ${cacheKey} with empty node list`
                );
                return false;
            }
        }
        if (isSuspiciousNodeCountDrop(existingNodeCount, nodeCount)) {
            console.warn(
                `[Cache] Refusing to overwrite cache ${cacheKey} after suspicious node-count drop (${existingNodeCount} -> ${nodeCount})`
            );
            return false;
        }

        const cacheEntry = {
            nodes,
            timestamp: Date.now(),
            nodeCount,
            sources,
            // 记录生成这份缓存时的行为开关（目前只有“流量/到期伪节点”），
            // 命中缓存时与当前设置比对，避免关掉开关后仍返回旧伪节点。
            ...(flags ? { flags } : {}),
        };

        // 计算 TTL（秒），使用 MAX_AGE 作为过期时间
        const ttlSeconds = Math.ceil(CACHE_CONFIG.MAX_AGE / 1000);

        // 尝试使用 KV 原生 TTL
        if (storageAdapter.kv && typeof storageAdapter.kv.put === 'function') {
            await storageAdapter.kv.put(cacheKey, JSON.stringify(cacheEntry), {
                expirationTtl: ttlSeconds,
            });
        } else {
            // 降级：使用普通 put（无 TTL）
            await storageAdapter.put(cacheKey, cacheEntry);
        }

        return true;
    } catch (error) {
        console.error('[Cache] Failed to set cache:', error);
        return false;
    }
}

/**
 * 触发后台刷新（使用 waitUntil）
 * @param {Object} context - Cloudflare 上下文
 * @param {Function} refreshFn - 刷新函数
 */
export function triggerBackgroundRefresh(context, refreshFn) {
    if (context && typeof context.waitUntil === 'function') {
        // 使用 waitUntil 在响应后继续执行
        const refreshPromise = Promise.race([
            refreshFn(),
            new Promise((_, reject) =>
                setTimeout(
                    () => reject(new Error('Background refresh timeout')),
                    CACHE_CONFIG.BACKGROUND_REFRESH_TIMEOUT
                )
            ),
        ]).catch((error) => {
            console.warn('[Cache] Background refresh failed:', error.message);
        });

        context.waitUntil(refreshPromise);
    } else {
        // 降级：不等待刷新完成
        console.warn('[Cache] waitUntil not available, skipping background refresh');
    }
}

/**
 * 创建缓存响应头
 * @param {string} status - 缓存状态
 * @param {number} nodeCount - 节点数量
 * @returns {Object} 响应头对象
 */
export function createCacheHeaders(status, nodeCount) {
    return {
        'X-Cache-Status': status,
        'X-Node-Count': String(nodeCount),
        'X-Cache-Time': new Date().toISOString(),
    };
}

/**
 * 获取缓存配置（供外部使用）
 */
export function getCacheConfig() {
    return { ...CACHE_CONFIG };
}

/**
 * 清除指定缓存
 * @param {Object} storageAdapter - 存储适配器
 * @param {string} cacheKey - 缓存键
 * @returns {Promise<boolean>}
 */
export async function clearCache(storageAdapter, cacheKey) {
    try {
        await storageAdapter.delete(cacheKey);

        return true;
    } catch (error) {
        console.error('[Cache] Failed to clear cache:', error);
        return false;
    }
}

/**
 * 清除所有节点缓存
 * @param {Object} storageAdapter - 存储适配器
 * @returns {Promise<{cleared: number, failed: number}>}
 */
export async function clearAllNodeCaches(storageAdapter, options = {}) {
    try {
        let cleared = 0;
        let failed = 0;
        let skipped = 0;
        let cursor = null;
        const preserveKeys = new Set(
            Array.isArray(options?.preserveKeys)
                ? options.preserveKeys.filter(isSubscriptionNodeCacheKey)
                : []
        );

        // 循环处理分页，KV list 默认最多返回 1000 个 key
        do {
            let keys = [];
            let listComplete = true;

            // 判断存储适配器类型并正确调用
            if (storageAdapter.kv && typeof storageAdapter.kv.list === 'function') {
                // 直接使用 KV namespace
                const listOptions = { prefix: CACHE_CONFIG.KEY_PREFIX };
                if (cursor) {
                    listOptions.cursor = cursor;
                }
                const result = await storageAdapter.kv.list(listOptions);
                keys = result.keys || [];
                cursor = result.list_complete ? null : result.cursor;
                listComplete = result.list_complete !== false;
            } else if (typeof storageAdapter.list === 'function') {
                // 使用适配器的 list 方法（KVStorageAdapter 或 D1StorageAdapter）
                // 注意：适配器的 list 方法接受 prefix 字符串参数
                const result = await storageAdapter.list(CACHE_CONFIG.KEY_PREFIX);
                keys = Array.isArray(result) ? result : result.keys || [];
                cursor = null; // 适配器可能不支持分页，一次性返回所有
                listComplete = true;
            } else {
                console.warn('[Cache] Storage adapter does not support list operation');
                break;
            }

            // 删除缓存
            for (const keyInfo of keys) {
                const key = typeof keyInfo === 'string' ? keyInfo : keyInfo.name || keyInfo;
                if (preserveKeys.has(key)) {
                    skipped++;
                    continue;
                }
                try {
                    if (storageAdapter.kv && typeof storageAdapter.kv.delete === 'function') {
                        await storageAdapter.kv.delete(key);
                    } else {
                        await storageAdapter.delete(key);
                    }
                    cleared++;
                } catch {
                    failed++;
                }
            }

            // 如果列表完成或没有更多数据，退出循环
            if (listComplete || keys.length === 0) {
                cursor = null;
            }
        } while (cursor);

        return { cleared, failed, skipped };
    } catch (error) {
        console.error('[Cache] Failed to clear all caches:', error);
        return { cleared: 0, failed: 0, skipped: 0 };
    }
}

/**
 * 使指定 Profile 或 Token 的缓存失效
 * @param {Object} storageAdapter - 存储适配器
 * @param {string[]} profileIds - Profile ID 列表
 * @param {string} token - Token（可选）
 * @returns {Promise<number>} 清除的缓存数量
 */
export async function invalidateCaches(storageAdapter, profileIds = [], token = null) {
    let clearedCount = 0;

    // 清除 Profile 缓存
    for (const profileId of profileIds) {
        const cacheKey = generateCacheKey('profile', profileId);
        if (await clearCache(storageAdapter, cacheKey)) {
            clearedCount++;
        }
    }

    // 清除 Token 缓存（主订阅）
    if (token) {
        const cacheKey = generateCacheKey('token', token);
        if (await clearCache(storageAdapter, cacheKey)) {
            clearedCount++;
        }
    }

    return clearedCount;
}
