/**
 * API处理模块
 * 处理各种API请求
 */

import { StorageFactory, SettingsCache, STORAGE_TYPES } from '../storage-adapter.js';
import {
    getCookieSecret,
    getAdminPassword,
    setAdminPassword,
    isUsingDefaultPassword,
    createJsonResponse,
    createErrorResponse,
    migrateProfileIds,
    migrateProfileLinkIds,
    JSON_BODY_LIMITS,
    readJsonWithLimit,
} from './utils.js';
import {
    authMiddleware,
    handleLogin,
    handleLogout,
    createUnauthorizedResponse,
} from './auth-middleware.js';
import { sendTgNotification, checkAndNotify } from './notifications.js';
import { clearAllNodeCaches } from '../services/node-cache-service.js';
import {
    buildSubscriptionNodeCacheKey,
    readSubscriptionNodeCache,
} from '../services/subscription-service.js';
import { maybeRunScheduledTasks } from './scheduled-task-runner.js';
import {
    decorateSubscriptionsWithSnapshots,
    getNodePersistenceCapabilities,
    isNodePersistenceAvailable,
    isNodePersistenceEnabled,
    maybeRefreshAllDueNodes,
    maybeContinueBackfill,
    runNextBackfillBatch,
    startNodeBackfill,
    deleteNodeSnapshotsForSubscription,
} from '../services/node-persistence-service.js';

import {
    KV_KEY_SUBS,
    KV_KEY_PROFILES,
    KV_KEY_SETTINGS,
    DEFAULT_SETTINGS as defaultSettings,
} from './config.js';
import { listRuleTemplates } from './rule-template-handler.js';
import { normalizeProfileAliases, validateProfileAliases } from './profile-alias.js';

const PROFILE_DOWNLOAD_COUNT_PREFIX = 'misub_profile_download_count_';

function normalizeLoginPath(customLoginPath) {
    if (typeof customLoginPath !== 'string') return '/login';
    const normalized = customLoginPath.trim().replace(/^\/+/, '');
    return normalized && normalized !== 'login' ? `/${normalized}` : '/login';
}

function normalizeProfile(profile = {}) {
    const normalized = { ...profile };
    normalized.subscriptions = Array.isArray(profile.subscriptions) ? profile.subscriptions : [];
    normalized.manualNodes = Array.isArray(profile.manualNodes) ? profile.manualNodes : [];
    normalized.subProfiles = Array.isArray(profile.subProfiles) ? profile.subProfiles : [];
    normalized.enabled = profile.enabled !== false;
    normalized.isPublic = profile.isPublic === true;
    normalized.downloadCount = Number(profile.downloadCount) || 0;
    return normalized;
}

async function attachProfileDownloadCounts(storageAdapter, profiles) {
    if (!Array.isArray(profiles) || profiles.length === 0) return profiles;

    // [Fix] 计数 key 恒定用内部主键；legacy key（曾用 customId）读到后自愈回写
    const readCount = async (profile) => {
        const currentKey = `${PROFILE_DOWNLOAD_COUNT_PREFIX}${profile.id}`;
        const current = Number(await storageAdapter.get(currentKey));
        if (current) return current;
        if (!profile.customId) return 0;
        const legacyKey = `${PROFILE_DOWNLOAD_COUNT_PREFIX}${profile.customId}`;
        const legacy = Number(await storageAdapter.get(legacyKey));
        if (legacy) {
            await storageAdapter.put(currentKey, legacy).catch(() => {});
            return legacy;
        }
        return 0;
    };

    const counts = await Promise.all(profiles.map((profile) => readCount(profile)));

    return profiles.map((profile, index) =>
        normalizeProfile({
            ...profile,
            downloadCount: Number(counts[index]) || Number(profile.downloadCount) || 0,
        })
    );
}

function stripTransientSubscriptionFields(sub) {
    if (!sub || typeof sub !== 'object') return sub;
    if (
        !Object.prototype.hasOwnProperty.call(sub, 'nodeCacheUpdatedAt') &&
        !Object.prototype.hasOwnProperty.call(sub, 'nodeCacheCount')
    ) {
        return sub;
    }
    const { nodeCacheUpdatedAt: _updatedAt, nodeCacheCount: _count, ...clean } = sub;
    return clean;
}

async function attachSubscriptionNodeCacheMeta(storageAdapter, misubs) {
    if (!Array.isArray(misubs) || misubs.length === 0) return misubs;

    return Promise.all(
        misubs.map(async (sub) => {
            if (
                sub?.enableNodeCache !== true ||
                typeof sub?.url !== 'string' ||
                !/^https?:\/\//i.test(sub.url)
            ) {
                return sub;
            }
            const cached = await readSubscriptionNodeCache(storageAdapter, sub);
            const legacyUpdatedAt =
                typeof cached?.updatedAt === 'string' && cached.updatedAt.trim()
                    ? cached.updatedAt.trim()
                    : null;
            const legacyCount = Array.isArray(cached?.nodes) ? cached.nodes.length : 0;
            // 开启 D1 节点持久化后输出链路以快照为准，旧保护性缓存不再写入；
            // 快照就绪时优先展示快照时间/数量，旧缓存仅在快照不可用时兜底。
            const snapshotReady = sub?.nodePersistenceState === 'ready';
            const snapshotUpdatedAt =
                snapshotReady &&
                typeof sub?.nodeCacheUpdatedAt === 'string' &&
                sub.nodeCacheUpdatedAt.trim()
                    ? sub.nodeCacheUpdatedAt.trim()
                    : null;
            const snapshotCount = snapshotReady ? Number(sub?.nodeCacheCount) || 0 : 0;
            return {
                ...sub,
                nodeCacheUpdatedAt: snapshotUpdatedAt || legacyUpdatedAt || null,
                nodeCacheCount: snapshotCount || legacyCount,
            };
        })
    );
}

function isStorageUnavailableError(error) {
    const message = String(error?.message || error || '').toLowerCase();
    return (
        message.includes('kv storage is paused') ||
        message.includes('storage is paused') ||
        message.includes('namespace is paused')
    );
}

/**
 * 获取存储适配器实例
 * @param {Object} env - Cloudflare环境对象
 * @returns {Promise<Object>} 存储适配器实例
 */
async function getStorageAdapter(env) {
    const storageType = await StorageFactory.getStorageType(env);
    return StorageFactory.createAdapter(env, storageType);
}

function isSimpleArrayDiff(diff) {
    if (!diff || typeof diff !== 'object') return false;
    const allowedKeys = ['added', 'updated', 'removed'];
    if (!Object.keys(diff).every((key) => allowedKeys.includes(key))) return false;
    return ['added', 'updated', 'removed'].every((key) => Array.isArray(diff[key] || []));
}

function isPlainSettingsObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * 为「读-改-写」读取现有集合：存储读失败时抛错而不是返回空集合。
 * 适配器不支持严格读取时退回普通读取（保持原有行为）。
 */
async function readCollectionForUpdate(storageAdapter, key) {
    if (typeof storageAdapter.readCollectionStrictly === 'function') {
        return storageAdapter.readCollectionStrictly(key);
    }
    const getAll =
        key === KV_KEY_PROFILES
            ? storageAdapter.getAllProfiles
            : storageAdapter.getAllSubscriptions;
    const items =
        typeof getAll === 'function'
            ? await getAll.call(storageAdapter)
            : (await storageAdapter.get(key)) || [];
    return Array.isArray(items) ? items : [];
}

async function applyRowLevelDiff(storageAdapter, type, diff) {
    const isProfile = type === 'profiles';
    const putItem = isProfile
        ? storageAdapter.putProfile?.bind(storageAdapter)
        : storageAdapter.putSubscription?.bind(storageAdapter);
    const deleteItem = isProfile
        ? storageAdapter.deleteProfileById?.bind(storageAdapter)
        : storageAdapter.deleteSubscriptionById?.bind(storageAdapter);

    if (!putItem || !deleteItem || !isSimpleArrayDiff(diff)) {
        return false;
    }

    // KV 模式下不支持行级 Diff，必须使用全量覆盖以保证原子性
    if (storageAdapter.type === STORAGE_TYPES.KV) {
        return false;
    }

    const { added = [], updated = [], removed = [] } = diff;

    await Promise.all([
        ...added.map((item) => putItem(item)),
        ...updated.map((item) => putItem(item)),
        ...removed.map((id) => deleteItem(id)),
    ]);

    return true;
}

async function syncCollectionRowLevel(storageAdapter, type, finalItems) {
    const isProfile = type === 'profiles';
    const getAll = isProfile
        ? storageAdapter.getAllProfiles?.bind(storageAdapter)
        : storageAdapter.getAllSubscriptions?.bind(storageAdapter);
    const putItem = isProfile
        ? storageAdapter.putProfile?.bind(storageAdapter)
        : storageAdapter.putSubscription?.bind(storageAdapter);
    const deleteItem = isProfile
        ? storageAdapter.deleteProfileById?.bind(storageAdapter)
        : storageAdapter.deleteSubscriptionById?.bind(storageAdapter);

    if (!getAll || !putItem || !deleteItem || !Array.isArray(finalItems)) {
        return false;
    }

    // KV 模式下不支持行级同步，必须使用全量覆盖以保证原子性
    if (storageAdapter.type === STORAGE_TYPES.KV) {
        return false;
    }

    const currentItems = await getAll();
    const currentMap = new Map(currentItems.map((item) => [item.id, item]));
    const finalMap = new Map(finalItems.map((item) => [item.id, item]));

    const puts = [];
    const deletes = [];

    for (const item of finalItems) {
        const existing = currentMap.get(item.id);
        if (!existing || JSON.stringify(existing) !== JSON.stringify(item)) {
            puts.push(putItem(item));
        }
    }

    for (const existing of currentItems) {
        if (!finalMap.has(existing.id)) {
            deletes.push(deleteItem(existing.id));
        }
    }

    await Promise.all([...puts, ...deletes]);
    return true;
}

/**
 * 处理数据获取API
 * @param {Object} env - Cloudflare环境对象
 * @returns {Promise<Response>} HTTP响应
 */
export async function handleDataRequest(env, context = null) {
    let storageType = 'unknown';
    try {
        storageType = await StorageFactory.getStorageType(env);
        if (storageType === 'd1' && !env.MISUB_DB) {
            console.error('[API Error /data] D1 binding missing while storageType=d1');
        }
        if (storageType === 'kv' && !StorageFactory.resolveKV(env)) {
            console.error('[API Error /data] KV binding missing while storageType=kv');
        }
        const storageAdapter = StorageFactory.createAdapter(env, storageType);
        const cachedSettings = await SettingsCache.get(env);
        const [rawMisubs, rawProfiles, settings, ruleTemplates] = await Promise.all([
            typeof storageAdapter.getAllSubscriptions === 'function'
                ? storageAdapter.getAllSubscriptions()
                : storageAdapter.get(KV_KEY_SUBS).then((res) => res || []),
            typeof storageAdapter.getAllProfiles === 'function'
                ? storageAdapter.getAllProfiles()
                : storageAdapter.get(KV_KEY_PROFILES).then((res) => res || []),
            Promise.resolve(cachedSettings || {}).then((res) => res || {}),
            listRuleTemplates(storageAdapter).catch((error) => {
                console.warn(
                    '[API /data] Failed to load custom rule templates:',
                    error?.message || error
                );
                return [];
            }),
        ]);
        const profiles = await attachProfileDownloadCounts(storageAdapter, rawProfiles);

        // 自动迁移旧版 profile ID（去除 'profile_' 前缀）
        // 并为存量订阅组补齐 linkId（= 原 id），保证升级后旧订阅链接不断
        const profileIdsMigrated = migrateProfileIds(profiles);
        const profileLinkIdsMigrated = migrateProfileLinkIds(profiles);
        if (profileIdsMigrated || profileLinkIdsMigrated) {
            const persisted =
                typeof storageAdapter.putAllProfiles === 'function'
                    ? storageAdapter.putAllProfiles(profiles)
                    : storageAdapter.put(KV_KEY_PROFILES, profiles);
            Promise.resolve(persisted).catch((err) =>
                console.error('[Migration] Failed to persist migrated profile IDs:', err)
            );
        }
        const config = {
            ...defaultSettings,
            ...settings,
            storageType,
            isDefaultPassword: await isUsingDefaultPassword(env),
        };

        // D1 节点持久化：订阅列表的 nodeCount/userInfo 以快照为准，
        // 同时借这次管理端访问做一次到期检查（免费版 Worker 没有可靠定时）。
        const persistenceEnabled = isNodePersistenceEnabled(env, config);
        let misubs = rawMisubs;
        if (persistenceEnabled) {
            misubs = await decorateSubscriptionsWithSnapshots(env, rawMisubs);
            const taskContext = context || { env };
            maybeRefreshAllDueNodes({ ...taskContext, env, config }, { reason: 'admin-api' }).catch(
                (error) =>
                    console.warn('[NodePersistence] due refresh failed:', error?.message || error)
            );
            // 未完成的全量回填也借这次管理端访问继续推进
            maybeContinueBackfill({ ...taskContext, env, config }).catch((error) =>
                console.warn('[NodePersistence] backfill continue failed:', error?.message || error)
            );
        }
        misubs = await attachSubscriptionNodeCacheMeta(storageAdapter, misubs);

        try {
            const taskContext = context || { env };
            const runPromise = maybeRunScheduledTasks(taskContext, { source: 'admin-api' });
            if (typeof taskContext.waitUntil !== 'function') {
                runPromise.catch((error) =>
                    console.warn('[ScheduledTasks] lazy check failed:', error?.message || error)
                );
            }
        } catch (taskError) {
            console.warn(
                '[ScheduledTasks] lazy check init failed:',
                taskError?.message || taskError
            );
        }
        return createJsonResponse({
            misubs,
            profiles,
            ruleTemplates,
            config,
            capabilities: getNodePersistenceCapabilities(env, config),
        });
    } catch (e) {
        console.error('[API Error /data] Failed to read from storage', {
            error: e?.message,
            storageType,
            hasKv: !!StorageFactory.resolveKV(env),
            hasD1: !!env?.MISUB_DB,
        });
        return createErrorResponse(e, 500);
    }
}

/**
 * 处理订阅和配置保存API
 * @param {Object} request - HTTP请求对象
 * @param {Object} env - Cloudflare环境对象
 * @returns {Promise<Response>} HTTP响应
 */
import { applyPatch } from './patch-utils.js';

// ... (existing imports)

/**
 * 处理订阅和配置保存API
 * @param {Object} request - HTTP请求对象
 * @param {Object} env - Cloudflare环境对象
 * @returns {Promise<Response>} HTTP响应
 */
export async function handleMisubsSave(request, env) {
    try {
        // 步骤1: 解析请求体
        let requestData;
        try {
            requestData = await readJsonWithLimit(request, JSON_BODY_LIMITS.large);
        } catch (parseError) {
            console.error('[API Error /misubs] JSON解析失败:', parseError);
            return createJsonResponse(
                {
                    success: false,
                    message:
                        parseError.status === 413
                            ? parseError.message
                            : '请求数据格式错误，请检查数据格式',
                },
                parseError.status || 400
            );
        }

        const { misubs, profiles, diff } = requestData;
        const storageAdapter = await getStorageAdapter(env);

        let finalMisubs = misubs;
        let finalProfiles = profiles;
        // 校验存量豁免需要「已落库的列表」做基线，diff 分支顺带读取一次
        let previousProfiles = null;

        // 步骤1.5: 检查是否为 Diff 模式
        if (diff) {
            console.info('[API] Processing Diff Patch...');
            // 获取当前数据
            // 读-改-写整个集合：读失败必须中止保存。
            // 把读失败当成空集合，算出来的「只含 diff 的列表」会被整包写回去，清掉其他数据。
            let currentMisubs;
            let currentProfiles;
            try {
                [currentMisubs, currentProfiles] = await Promise.all([
                    readCollectionForUpdate(storageAdapter, KV_KEY_SUBS),
                    readCollectionForUpdate(storageAdapter, KV_KEY_PROFILES),
                ]);
            } catch (readError) {
                console.error(
                    '[API /misubs] 读取现有数据失败，已中止保存:',
                    readError?.message || readError
                );
                return createJsonResponse(
                    {
                        success: false,
                        message: '存储暂时不可用，为避免覆盖现有数据已取消本次保存，请稍后重试',
                    },
                    503
                );
            }

            // 应用补丁
            if (diff.subscriptions) {
                finalMisubs = applyPatch(currentMisubs, diff.subscriptions);
            } else {
                finalMisubs = currentMisubs; // 无变动
            }

            previousProfiles = currentProfiles;
            if (diff.profiles) {
                finalProfiles = applyPatch(currentProfiles, diff.profiles);
            } else {
                finalProfiles = currentProfiles; // 无变动
            }

            if (!Array.isArray(finalMisubs) || !Array.isArray(finalProfiles)) {
                return createJsonResponse(
                    {
                        success: false,
                        message: '增量更新结果格式错误，请检查补丁数据',
                    },
                    400
                );
            }
        } else {
            // 步骤2: 验证必需字段 (仅在非Diff模式下)
            if (typeof misubs === 'undefined' || typeof profiles === 'undefined') {
                return createJsonResponse(
                    {
                        success: false,
                        message: '请求体中缺少 misubs 或 profiles 字段',
                    },
                    400
                );
            }

            // 步骤3: 验证数据类型
            if (!Array.isArray(misubs) || !Array.isArray(profiles)) {
                return createJsonResponse(
                    {
                        success: false,
                        message: 'misubs 和 profiles 必须是数组格式',
                    },
                    400
                );
            }
        }

        if (Array.isArray(finalProfiles)) {
            finalProfiles = finalProfiles.map((p, index) => ({
                ...normalizeProfile(p),
                sortIndex: index,
            }));

            // [Fix] Sync sortIndex back to diff for correct row-level persistence
            if (diff?.profiles) {
                const profileMap = new Map(finalProfiles.map((p) => [p.id, p]));
                if (diff.profiles.added)
                    diff.profiles.added = diff.profiles.added.map((p) => ({
                        ...p,
                        sortIndex: profileMap.get(p.id)?.sortIndex,
                    }));
                if (diff.profiles.updated)
                    diff.profiles.updated = diff.profiles.updated.map((p) => ({
                        ...p,
                        sortIndex: profileMap.get(p.id)?.sortIndex,
                    }));
            }
        }

        if (Array.isArray(finalProfiles)) {
            // [新增] 「订阅 ID」统一校验：字符集、长度、全局唯一、保留字
            // 存量豁免：customId 早期没有长度限制，库里可能留着超长历史值。
            // 校验覆盖整个列表，若不豁免，一条历史值会让用户保存任何改动都失败。
            normalizeProfileAliases(finalProfiles);
            // 全量保存（非 diff）同样需要基线，否则存量豁免不生效
            if (!Array.isArray(previousProfiles)) {
                previousProfiles = await Promise.resolve(
                    typeof storageAdapter.getAllProfiles === 'function'
                        ? storageAdapter.getAllProfiles()
                        : storageAdapter.get(KV_KEY_PROFILES)
                ).catch((error) => {
                    console.warn('[API /misubs] Failed to load profiles baseline:', error);
                    return null;
                });
            }
            const aliasSettings = (await SettingsCache.get(env).catch(() => null)) || {};
            const aliasCheck = validateProfileAliases(finalProfiles, {
                mytoken: aliasSettings.mytoken,
                profileToken: aliasSettings.profileToken,
                previousProfiles,
            });
            if (!aliasCheck.ok) {
                return createJsonResponse(
                    {
                        success: false,
                        code: aliasCheck.code,
                        message:
                            aliasCheck.code === 'profile_alias_conflict'
                                ? `订阅 ID "${aliasCheck.alias}" 已被占用`
                                : aliasCheck.code === 'profile_alias_reserved'
                                  ? `订阅 ID "${aliasCheck.alias}" 为系统保留值`
                                  : `订阅 ID "${aliasCheck.alias}" 不合法：仅允许小写字母、数字、- 和 _，长度 2-${aliasCheck.field === 'linkId' ? 64 : 32}`,
                    },
                    400
                );
            }
        }

        if (Array.isArray(finalMisubs)) {
            finalMisubs = finalMisubs.map((s, index) => ({
                ...stripTransientSubscriptionFields(s),
                sortIndex: index,
            }));

            // [Fix] Sync sortIndex back to diff for correct row-level persistence
            if (diff?.subscriptions) {
                const subMap = new Map(finalMisubs.map((s) => [s.id, s]));
                if (diff.subscriptions.added)
                    diff.subscriptions.added = diff.subscriptions.added.map((s) => ({
                        ...stripTransientSubscriptionFields(s),
                        sortIndex: subMap.get(s.id)?.sortIndex,
                    }));
                if (diff.subscriptions.updated)
                    diff.subscriptions.updated = diff.subscriptions.updated.map((s) => ({
                        ...stripTransientSubscriptionFields(s),
                        sortIndex: subMap.get(s.id)?.sortIndex,
                    }));
            }
        }

        // 步骤4: 获取设置（带错误处理）
        let settings;
        try {
            settings = (await storageAdapter.get(KV_KEY_SETTINGS)) || defaultSettings;
        } catch (settingsError) {
            settings = defaultSettings; // 使用默认设置继续
        }

        // 步骤5: 处理通知（非阻塞，错误不影响保存）
        // 仅在有订阅数据时处理
        if (finalMisubs && finalMisubs.length > 0) {
            try {
                const notificationPromises = finalMisubs
                    .filter((sub) => sub?.enabled && sub.url && sub.url.startsWith('http'))
                    .map((sub) =>
                        checkAndNotify(sub, settings, env).catch((notifyError) => {
                            console.warn(
                                '[API] Notification failed for subscription:',
                                sub?.name || sub?.url,
                                notifyError
                            );
                        })
                    );

                // 并行处理通知，但不等待完成
                Promise.all(notificationPromises).catch((e) => {
                    console.warn('[API] Notification batch error:', e);
                });
            } catch (notificationError) {
                console.warn('[API] Notification system error:', notificationError);
            }
        }

        // 步骤6: 保存数据到存储（使用存储适配器）
        try {
            if (
                storageAdapter.type === STORAGE_TYPES.D1 &&
                typeof storageAdapter.replaceAllCollections === 'function'
            ) {
                await storageAdapter.replaceAllCollections(finalMisubs, finalProfiles, { diff });
            } else if (diff) {
                const [subsHandled, profilesHandled] = await Promise.all([
                    diff.subscriptions
                        ? applyRowLevelDiff(storageAdapter, 'subscriptions', diff.subscriptions)
                        : false,
                    diff.profiles
                        ? applyRowLevelDiff(storageAdapter, 'profiles', diff.profiles)
                        : false,
                ]);

                const saveTasks = [];
                if (!subsHandled) saveTasks.push(storageAdapter.put(KV_KEY_SUBS, finalMisubs));
                if (!profilesHandled)
                    saveTasks.push(storageAdapter.put(KV_KEY_PROFILES, finalProfiles));
                if (saveTasks.length > 0) {
                    await Promise.all(saveTasks);
                }

                // 删除订阅时同步清理它的节点快照，避免 D1 里留下孤儿数据。
                const removedIds = Array.isArray(diff.subscriptions?.removed)
                    ? diff.subscriptions.removed
                    : [];
                if (removedIds.length > 0 && env?.MISUB_DB) {
                    await Promise.all(
                        removedIds.map((id) =>
                            deleteNodeSnapshotsForSubscription(env, id).catch(() => false)
                        )
                    );
                }
            } else {
                const [subsHandled, profilesHandled] = await Promise.all([
                    syncCollectionRowLevel(storageAdapter, 'subscriptions', finalMisubs),
                    syncCollectionRowLevel(storageAdapter, 'profiles', finalProfiles),
                ]);

                const saveTasks = [];
                if (!subsHandled) saveTasks.push(storageAdapter.put(KV_KEY_SUBS, finalMisubs));
                if (!profilesHandled)
                    saveTasks.push(storageAdapter.put(KV_KEY_PROFILES, finalProfiles));
                if (saveTasks.length > 0) {
                    await Promise.all(saveTasks);
                }
            }
        } catch (storageError) {
            console.error('[API Error /misubs] Storage put failed:', storageError);
            return createJsonResponse(
                {
                    success: false,
                    message: `数据保存失败: ${storageError.message || '存储服务暂时不可用，请稍后重试'}`,
                },
                500
            );
        }

        // 步骤6.5: 清除节点缓存（订阅变动后确保拉取最新数据）
        try {
            const preserveKeys = (Array.isArray(finalMisubs) ? finalMisubs : [])
                .filter((sub) => sub?.enableNodeCache === true)
                .map((sub) => buildSubscriptionNodeCacheKey(sub));
            const cacheResult = await clearAllNodeCaches(storageAdapter, { preserveKeys });
            console.info(
                `[API] Cleared ${cacheResult.cleared} node caches after subscription update, preserved ${cacheResult.skipped || 0}`
            );
        } catch (cacheError) {
            // 缓存清除失败不影响保存结果
            console.warn('[API] Failed to clear node caches:', cacheError.message);
        }

        let responseMisubs = finalMisubs;
        try {
            const effectiveSettings = { ...defaultSettings, ...settings };
            effectiveSettings.storageType = await StorageFactory.getStorageType(env);
            if (isNodePersistenceEnabled(env, effectiveSettings)) {
                responseMisubs = await decorateSubscriptionsWithSnapshots(env, finalMisubs);
            }
        } catch (decorateError) {
            console.warn(
                '[API /misubs] Failed to decorate saved subscriptions with snapshots:',
                decorateError?.message || decorateError
            );
        }
        responseMisubs = await attachSubscriptionNodeCacheMeta(storageAdapter, responseMisubs);

        // 步骤7: 返回保存后的数据，确保前端能更新状态
        return createJsonResponse({
            success: true,
            message: diff ? '增量更新已保存' : '订阅源及订阅组已保存',
            data: {
                misubs: responseMisubs,
                profiles: finalProfiles,
            },
        });
    } catch (e) {
        console.error('[API Error /misubs] Uncaught error:', e);
        return createJsonResponse(
            {
                success: false,
                message: `保存失败: ${e.message || '服务器内部错误，请稍后重试'}`,
            },
            500
        );
    }
}

/**
 * 处理设置获取API
 * @param {Object} env - Cloudflare环境对象
 * @returns {Promise<Response>} HTTP响应
 */
function redactSettingsForResponse(settings = {}) {
    return {
        ...settings,
        webdavBackup: settings.webdavBackup
            ? { ...settings.webdavBackup, password: '' }
            : settings.webdavBackup,
    };
}

export async function handleSettingsGet(env) {
    try {
        const storageType = await StorageFactory.getStorageType(env);
        const settings = (await SettingsCache.get(env)) || {};
        const merged = { ...defaultSettings, ...settings };
        return createJsonResponse({
            ...redactSettingsForResponse(merged),
            capabilities: getNodePersistenceCapabilities(env, {
                ...merged,
                storageType,
            }),
        });
    } catch (e) {
        if (isStorageUnavailableError(e)) {
            return createJsonResponse({
                ...defaultSettings,
                storageType: 'kv',
                storageUnavailable: true,
            });
        }
        return createErrorResponse('读取设置失败', 500);
    }
}

/**
 * 处理设置保存API
 * @param {Object} request - HTTP请求对象
 * @param {Object} env - Cloudflare环境对象
 * @returns {Promise<Response>} HTTP响应
 */
export async function handleSettingsSave(request, env, context = null) {
    try {
        // 请求体问题是客户端错误：非法 JSON 回 400，超过大小上限回 413
        let newSettings;
        try {
            newSettings = await readJsonWithLimit(request, JSON_BODY_LIMITS.large);
        } catch (parseError) {
            console.error('[API Error /settings] 请求体解析失败:', parseError.message);
            return createJsonResponse(
                {
                    success: false,
                    message:
                        parseError.status === 413
                            ? parseError.message
                            : '请求数据格式错误，请检查数据格式',
                },
                parseError.status || 400
            );
        }
        // 设置必须是普通对象：数组会把下标当成键合并进设置并持久化，null 则直接 500
        if (!isPlainSettingsObject(newSettings)) {
            return createJsonResponse({ success: false, message: '设置必须是 JSON 对象' }, 400);
        }
        // capabilities 是服务端派生的只读描述，任何客户端都不该把它写进设置。
        delete newSettings.capabilities;

        const reservedPathRoots = new Set([
            'settings',
            'login',
            'groups',
            'nodes',
            'subscriptions',
            'dashboard',
            'api',
            'explore',
            'sub',
            'cron',
            'assets',
            '@vite',
            'public',
            'profile',
            'logout',
            'auth_debug',
            'auth_check',
            'data',
            'kv_test',
            'clients',
            'system',
            'github',
            'telegram',
            'test_notification',
            'misubs',
            'node_count',
            'nodes',
            'fetch_external_url',
            'batch_update_nodes',
            'subscription_nodes',
            'debug_subscription',
            'preview',
        ]);

        const normalizePathRoot = (value) => {
            if (typeof value !== 'string') return '';
            return value.trim().replace(/^\/+/, '').split('/')[0].toLowerCase();
        };

        const rejectReservedValue = (value, fieldLabel) => {
            const pathRoot = normalizePathRoot(value);
            if (pathRoot && reservedPathRoots.has(pathRoot)) {
                return createJsonResponse(
                    {
                        success: false,
                        message: `"/${pathRoot}" 是系统保留路径，不可用作${fieldLabel}`,
                    },
                    400
                );
            }
            return null;
        };

        // 校验 customLoginPath 是否为系统保留路径
        if (newSettings.customLoginPath) {
            const rejected = rejectReservedValue(newSettings.customLoginPath, '自定义登录路径');
            if (rejected) return rejected;
        }

        // 订阅 Token 也不能使用会和路由冲突的保留路径
        if (newSettings.mytoken && newSettings.mytoken !== 'auto') {
            const rejected = rejectReservedValue(newSettings.mytoken, '自定义订阅Token');
            if (rejected) return rejected;
        }
        if (newSettings.profileToken && newSettings.profileToken !== 'profiles') {
            const rejected = rejectReservedValue(newSettings.profileToken, '订阅组分享Token');
            if (rejected) return rejected;
        }

        const storageAdapter = await getStorageAdapter(env);
        const oldSettings = (await storageAdapter.get(KV_KEY_SETTINGS)) || {};
        if (newSettings.webdavBackup && oldSettings.webdavBackup) {
            const incomingPassword = newSettings.webdavBackup.password;
            if (incomingPassword === '' || incomingPassword == null) {
                newSettings.webdavBackup = {
                    ...newSettings.webdavBackup,
                    password: oldSettings.webdavBackup.password,
                };
            }
        }
        const finalSettings = { ...oldSettings, ...newSettings };

        // 节点持久化只能建立在 D1 上；未满足条件时强制关闭，避免 UI 残留脏状态。
        // 注意：这里必须用「本次保存后」的 storageType，否则用户在系统设置里
        // 从 KV 切到 D1 的保存请求会被旧值覆盖回去。
        const previousStorageType = await StorageFactory.getStorageType(env);
        const nextStorageType =
            finalSettings.storageType === 'd1' || finalSettings.storageType === 'kv'
                ? finalSettings.storageType
                : previousStorageType;
        finalSettings.storageType = nextStorageType;
        const persistenceAvailable = isNodePersistenceAvailable(env, {
            ...finalSettings,
            storageType: nextStorageType,
        });
        if (!persistenceAvailable) {
            finalSettings.enableNodePersistence = false;
            finalSettings.autoUpdateInterval = 0;
        } else if (finalSettings.enableNodePersistence !== true) {
            finalSettings.autoUpdateInterval = 0;
        }

        // 使用存储适配器保存设置
        try {
            await storageAdapter.put(KV_KEY_SETTINGS, finalSettings);
        } catch (storageError) {
            if (isStorageUnavailableError(storageError)) {
                return createJsonResponse(
                    {
                        success: false,
                        message:
                            'KV 存储已暂停，设置当前无法保存。请先恢复 KV 绑定，或配置 D1 后切换到 D1 存储。',
                    },
                    503
                );
            }
            throw storageError;
        }

        // 双存储同步：尽量保持 KV / D1 一致
        try {
            const d1Adapter = StorageFactory.createAdapter(env, STORAGE_TYPES.D1);
            await d1Adapter.put(KV_KEY_SETTINGS, finalSettings);
        } catch (syncError) {
            console.warn('[API] Failed to sync settings to D1:', syncError?.message || syncError);
        }
        try {
            const kvAdapter = StorageFactory.createAdapter(env, STORAGE_TYPES.KV);
            await kvAdapter.put(KV_KEY_SETTINGS, finalSettings);
        } catch (syncError) {
            console.warn('[API] Failed to sync settings to KV:', syncError?.message || syncError);
        }
        SettingsCache.clear();

        // 启用节点持久化（首次或关闭后重开）= 立刻做一次全量拉取，等价一次 Cron。
        // 用户无感：后台通过内部接口自触发链推进，页面关掉也能继续。
        const persistenceJustEnabled =
            finalSettings.enableNodePersistence === true &&
            isNodePersistenceEnabled(env, finalSettings) &&
            (oldSettings.enableNodePersistence !== true ||
                oldSettings.storageType !== finalSettings.storageType);
        if (persistenceJustEnabled) {
            try {
                await clearAllNodeCaches(storageAdapter);
            } catch (cacheError) {
                console.warn(
                    '[API] Failed to purge node caches:',
                    cacheError?.message || cacheError
                );
            }
            const backfillContext = { ...(context || {}), env };
            const backfillRun = (async () => {
                const started = await startNodeBackfill(env, { requestUrl: request.url });
                if (started.started && started.total > 0) {
                    await runNextBackfillBatch(env, {
                        requestUrl: request.url,
                        state: started.state,
                    });
                }
                return started;
            })().catch((error) =>
                console.warn('[NodePersistence] backfill start failed:', error?.message || error)
            );
            if (typeof backfillContext.waitUntil === 'function') {
                backfillContext.waitUntil(backfillRun);
            } else {
                void backfillRun;
            }
        }

        // 纯界面偏好的保存（客户端用 X-MiSub-Save-Scope: preferences 声明，
        // 目前只有「忽略的待处理项」走这条路）不需要让整站节点缓存失效，
        // 也不该给用户发一条「设置已更新」的 TG 消息 ——
        // 「忽略」是轻量动作，每次都触发通知 + 全量缓存重建会很扰民。
        // 用请求头而不是在 body 里塞标记：body 会被 { ...oldSettings, ...newSettings }
        // 合并进设置并持久化，标记会变成脏数据。
        // 注意：只有确实不影响节点处理的载荷才允许带这个头，
        // 否则会漏掉必要的缓存失效。
        const preferencesOnly = request.headers.get('x-misub-save-scope') === 'preferences';

        if (!preferencesOnly) {
            // 清除节点缓存（设置变更可能影响节点处理逻辑；保留开启保护性缓存的单源节点缓存）
            try {
                const currentMisubs =
                    typeof storageAdapter.getAllSubscriptions === 'function'
                        ? await storageAdapter.getAllSubscriptions()
                        : (await storageAdapter.get(KV_KEY_SUBS)) || [];
                const preserveKeys = (Array.isArray(currentMisubs) ? currentMisubs : [])
                    .filter((sub) => sub?.enableNodeCache === true)
                    .map((sub) => buildSubscriptionNodeCacheKey(sub));
                await clearAllNodeCaches(storageAdapter, { preserveKeys });
            } catch (cacheError) {
                console.warn('[API] Failed to clear node caches:', cacheError.message);
            }

            const message = `⚙️ *MiSub 设置更新* ⚙️\n\n您的 MiSub 应用设置已成功更新。`;
            await sendTgNotification(finalSettings, message);
        }

        return createJsonResponse({
            success: true,
            message: '设置已保存',
            data: redactSettingsForResponse(finalSettings),
        });
    } catch (e) {
        return createErrorResponse('保存设置失败', 500);
    }
}

/**
 * 处理设置重置API
 * @param {Object} env - Cloudflare环境对象
 * @returns {Promise<Response>} HTTP响应
 */
export async function handleSettingsReset(env) {
    try {
        const storageAdapter = await getStorageAdapter(env);

        // 使用存储适配器删除设置（会自动处理 KV 和 D1 映射）
        await storageAdapter.delete(KV_KEY_SETTINGS);

        // 如果存在双存储配置，尝试同时清理另一端
        try {
            if (storageAdapter.type === STORAGE_TYPES.D1) {
                const kvNs = StorageFactory.resolveKV(env);
                if (kvNs) await kvNs.delete(KV_KEY_SETTINGS);
            } else if (env.MISUB_DB) {
                const d1Adapter = StorageFactory.createAdapter(env, STORAGE_TYPES.D1);
                await d1Adapter.delete(KV_KEY_SETTINGS);
            }
        } catch (syncError) {
            console.warn('[API Reset] Dual storage sync cleanup failed:', syncError.message);
        }

        // 清除内存缓存
        SettingsCache.clear();

        return createJsonResponse({
            success: true,
            message: '设置已恢复出厂状态',
            data: defaultSettings,
        });
    } catch (e) {
        console.error('[API Error /settings/reset]', e);
        return createErrorResponse('重置设置失败', 500);
    }
}

/**
 * 处理公开订阅组获取API
 * @param {Object} env - Cloudflare环境对象
 * @returns {Promise<Response>} HTTP响应
 */
export async function handlePublicProfilesRequest(env) {
    try {
        const storageAdapter = await getStorageAdapter(env);
        const cachedSettings = await SettingsCache.get(env);
        const [profiles, settings] = await Promise.all([
            typeof storageAdapter.getAllProfiles === 'function'
                ? storageAdapter.getAllProfiles()
                : storageAdapter.get(KV_KEY_PROFILES).then((res) => res || []),
            Promise.resolve(cachedSettings || {}).then((res) => res || {}),
        ]);

        const profileToken = settings.profileToken || 'profiles';
        const defaultLocale = settings.defaultLocale || 'zh-CN';

        // 获取公告配置（仅当启用时返回）
        const announcement = settings.announcement?.enabled
            ? {
                  enabled: true, // [修复] 必须包含此字段，否则前端 v-if 判断会失败
                  title: settings.announcement.title || '',
                  content: settings.announcement.content || '',
                  type: settings.announcement.type || 'info',
                  dismissible: settings.announcement.dismissible !== false,
                  updatedAt: settings.announcement.updatedAt,
              }
            : null;

        // Hero Configuration
        const hero = {
            title1: settings.heroTitle1 || '发现',
            title2: settings.heroTitle2 || '优质订阅',
            description:
                settings.heroDescription ||
                '浏览并获取由管理员分享的精选订阅组合，一键导入到您的客户端。',
        };

        // Guestbook Config (Safe subset)
        const guestbook = {
            enabled: settings.guestbook?.enabled,
            requireAudit: settings.guestbook?.requireAudit,
            allowAnonymous: settings.guestbook?.allowAnonymous,
        };

        // 过滤出公开且启用的订阅组
        const publicProfiles = profiles
            .map(normalizeProfile)
            .filter((p) => p.isPublic && p.enabled)
            .map((p) => ({
                id: p.id,
                name: p.name,
                description: p.description || '',
                customId: p.customId,
                updatedAt: p.updatedAt,
                subscriptionCount: (p.subscriptions || []).length,
                manualNodeCount: (p.manualNodes || []).length,
            }));

        // Custom Page Config
        // iframe 相关字段与默认设置保持一致：渲染器靠它们决定嵌入地址与排版，
        // 缺少 iframeUrl 时前端会回退成站点自身地址，公开页就会嵌套自己。
        const customPageSource = settings.customPage || {};
        const customPage = {
            enabled: customPageSource.enabled || false,
            type: customPageSource.type || 'html',
            content: customPageSource.content || '',
            css: customPageSource.css || '',
            iframeUrl:
                typeof customPageSource.iframeUrl === 'string' ? customPageSource.iframeUrl : '',
            iframeHeight: customPageSource.iframeHeight || '100vh',
            iframeFullWidth: customPageSource.iframeFullWidth !== false,
            iframeAllowFullscreen: customPageSource.iframeAllowFullscreen !== false,
            iframeFillViewport: customPageSource.iframeFillViewport === true,
            iframePaddingY: customPageSource.iframePaddingY || '0px',
            iframeRadius: customPageSource.iframeRadius || '0px',
            iframeShadow: customPageSource.iframeShadow === true,
            useDefaultLayout: customPageSource.useDefaultLayout !== false,
            allowExternalStylesheets: customPageSource.allowExternalStylesheets === true,
            allowScripts: customPageSource.allowScripts === true,
            hideBranding: customPageSource.hideBranding === true,
            hideHeader: customPageSource.hideHeader === true,
            hideFooter: customPageSource.hideFooter === true,
        };

        return createJsonResponse({
            success: true,
            data: publicProfiles,
            config: {
                profileToken,
                announcement,
                hero,
                guestbook,
                customPage,
                defaultLocale,
            },
        });
    } catch (e) {
        console.error('[API Error /public/profiles]', e);
        return createErrorResponse('获取公开订阅组失败', 500);
    }
}

/**
 * 处理公开配置获取API
 * @param {Object} env - Cloudflare环境对象
 * @returns {Promise<Response>} HTTP响应
 */
export async function handlePublicConfig(request, env) {
    try {
        const storageAdapter = await getStorageAdapter(env);
        const settings = (await storageAdapter.get(KV_KEY_SETTINGS)) || {};

        // Merge with default settings to ensure enablePublicPage exists
        const mergedSettings = { ...defaultSettings, ...settings };
        const configuredLoginPath = normalizeLoginPath(mergedSettings.customLoginPath);
        let isLoginPath = configuredLoginPath === '/login';
        try {
            const clientPath = request?.headers?.get('X-MiSub-Path');
            const referer = request?.headers?.get('Referer');
            const sourcePath = clientPath || (referer ? new URL(referer).pathname : '');
            if (sourcePath) {
                isLoginPath = new URL(sourcePath, request.url).pathname === configuredLoginPath;
            }
        } catch {
            // Keep the safe default when the browser sends an invalid/missing path.
        }

        return createJsonResponse({
            enablePublicPage: mergedSettings.enablePublicPage,
            isLoginPath,
            customPage: {
                enabled: mergedSettings.customPage?.enabled || false,
                useDefaultLayout: mergedSettings.customPage?.useDefaultLayout !== false,
                allowExternalStylesheets:
                    mergedSettings.customPage?.allowExternalStylesheets === true,
                allowScripts: mergedSettings.customPage?.allowScripts === true,
                hideBranding: mergedSettings.customPage?.hideBranding === true,
                hideHeader: mergedSettings.customPage?.hideHeader === true,
                hideFooter: mergedSettings.customPage?.hideFooter === true,
            },
        });
    } catch (e) {
        console.error('[API Error /public/config]', e);
        return createErrorResponse('获取公开配置失败', 500);
    }
}

/**
 * 处理密码更新API
 * @param {Object} request - HTTP请求对象
 * @param {Object} env - Cloudflare环境对象
 * @returns {Promise<Response>} HTTP响应
 */
export async function handleUpdatePassword(request, env) {
    if (request.method !== 'POST') {
        return createErrorResponse('Method Not Allowed', 405);
    }

    try {
        const { password } = await readJsonWithLimit(request, JSON_BODY_LIMITS.auth);

        if (!password || typeof password !== 'string' || password.length < 6) {
            return createErrorResponse('密码必须至少6位字符', 400);
        }

        await setAdminPassword(env, password);
        return createJsonResponse({ success: true, message: '密码已更新' });
    } catch (e) {
        console.error('[API Error /settings/password]', e);
        return createErrorResponse('Failed to update password', 500);
    }
}
