/**
 * 节点处理器模块
 * 处理节点数量统计、批量更新等节点相关API请求
 */

import { StorageFactory } from '../../storage-adapter.js';
import { DEFAULT_SETTINGS, KV_KEY_SETTINGS } from '../config.js';
import {
    createJsonResponse,
    createErrorResponse,
    JSON_BODY_LIMITS,
    readJsonWithLimit,
} from '../utils.js';
import { parseNodeList } from '../utils/node-parser.js';
import { getProcessedUserAgent } from '../../utils/format-utils.js';
import { buildFetchProxyUrl } from '../../utils/fetch-proxy-utils.js';
import { isSuspiciousNodeCountDrop } from '../../services/node-cache-service.js';
import { filterAutoUpdateSubscriptions, isAutoUpdatePaused } from '../../utils/auto-update.js';
import { assertPublicNetworkUrl } from '../security-utils.js';
import {
    isNodePersistenceEnabled,
    refreshSubscriptionSnapshot,
} from '../../services/node-persistence-service.js';

// 单个订阅的出站抓取超时（毫秒）
const SINGLE_SUBSCRIPTION_TIMEOUT_MS = 15000;

// 与订阅输出链路共用同一道公网校验：本地 / 内网 / 元数据地址在发请求前拒绝。
function assertSubscriptionFetchUrl(subUrl, requestUrl) {
    assertPublicNetworkUrl(subUrl);
    return assertPublicNetworkUrl(requestUrl).toString();
}

// 创建用于全局匹配的协议正则表达式
const NODE_PROTOCOL_GLOBAL_REGEX = new RegExp(
    '^(ss|ssr|vmess|vless|trojan|hysteria2?|hy|hy2|tuic|anytls|socks5|socks):\\/\\/',
    'gm'
);

const SUBSCRIPTION_BODY_ERROR_PATTERNS = [
    /failed to fetch remote profile/i,
    /\bbad request\b/i,
    /\bforbidden\b/i,
    /\bunauthori[sz]ed\b/i,
    /\bnot authorized\b/i,
    /\bsubscription protection\b/i,
    /\bstatus\s*[:=]?\s*(400|401|403|404|429|5\d\d)\b/i,
    /\bhttp\s*(400|401|403|404|429|5\d\d)\b/i,
];

function summarizeResponseText(text) {
    return String(text || '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 180);
}

function detectSubscriptionBodyError(text) {
    const summary = summarizeResponseText(text);
    if (!summary) return null;

    const hasErrorText = SUBSCRIPTION_BODY_ERROR_PATTERNS.some((pattern) => pattern.test(summary));
    if (!hasErrorText) return null;

    const statusMatch =
        summary.match(/\b(?:status|http)\s*[:=]?\s*(\d{3})\b/i) ||
        summary.match(/\b(400|401|403|404|429|5\d\d)\b/);
    const status = statusMatch ? Number(statusMatch[1]) : undefined;
    const message = status ? `HTTP ${status}: ${summary}` : summary;
    const error = new Error(message);
    if (status) error.status = status;
    return error;
}

async function resolveNodePersistenceSettings(env) {
    try {
        const storageAdapter = StorageFactory.createAdapter(
            env,
            await StorageFactory.getStorageType(env)
        );
        return (
            (await storageAdapter.get(KV_KEY_SETTINGS)) || {
                storageType: await StorageFactory.getStorageType(env),
            }
        );
    } catch (error) {
        console.warn('[NodeHandler] Failed to load persistence settings:', error?.message || error);
        return {};
    }
}

async function resolveNodeCountFetchCfOptions(env) {
    try {
        const storageAdapter = StorageFactory.createAdapter(
            env,
            await StorageFactory.getStorageType(env)
        );
        const settings = (await storageAdapter.get(KV_KEY_SETTINGS)) || DEFAULT_SETTINGS;
        if (settings?.builtinSkipCertVerify === true) {
            return { cf: { insecureSkipVerify: true } };
        }
    } catch (error) {
        console.warn(
            '[NodeHandler] Failed to load certificate verification setting, using secure default:',
            error
        );
    }
    return {};
}

/**
 * 获取订阅节点数量和用户信息
 * @param {Object} request - HTTP请求对象
 * @param {Object} env - Cloudflare环境对象
 * @returns {Promise<Response>} HTTP响应
 */
export async function handleNodeCountRequest(request, env) {
    if (request.method !== 'POST') {
        return createErrorResponse('Method Not Allowed', 405);
    }

    try {
        const {
            url: subUrl,
            fetchProxy,
            plusAsSpace,
            userAgent: customUserAgent,
        } = await readJsonWithLimit(request, JSON_BODY_LIMITS.normal);
        if (!subUrl || typeof subUrl !== 'string' || !/^https?:\/\//i.test(subUrl)) {
            return createErrorResponse('Invalid or missing url', 400);
        }

        // D1 节点持久化：手动刷新直接刷新快照，并从快照结果回填，
        // 避免「刷新快照 + 再拉一遍计数」的重复请求。
        if (isNodePersistenceEnabled(env, await resolveNodePersistenceSettings(env))) {
            const persistenceAdapter = StorageFactory.createAdapter(
                env,
                await StorageFactory.getStorageType(env)
            );
            const allSubs =
                (typeof persistenceAdapter.getAllSubscriptions === 'function'
                    ? await persistenceAdapter.getAllSubscriptions()
                    : await persistenceAdapter.get('misub_subscriptions_v1')) || [];
            const target = allSubs.find((item) => item.url === subUrl);
            if (target) {
                const refreshed = await refreshSubscriptionSnapshot(env, target, {
                    reason: 'manual-refresh',
                });
                if (!refreshed.success) {
                    return createJsonResponse({
                        success: false,
                        error: refreshed.error || '刷新失败',
                        errorType: 'fetch_failed',
                        count: Number(target.nodeCount) || 0,
                        userInfo: target.userInfo || null,
                    });
                }
                // 持久化模式下唯一事实源是快照：不再回写 subscriptions 的运行时字段。
                return createJsonResponse({
                    success: true,
                    data: {
                        count: refreshed.nodeCount,
                        userInfo: refreshed.userInfo || null,
                        fromPersistence: true,
                    },
                });
            }
        }

        const result = { count: 0, userInfo: null };
        let trafficRequestSucceeded = false;
        let nodeCountRequestSucceeded = false;
        let fetchError = null;

        let requestUrl = subUrl;
        const requestedUserAgent =
            typeof customUserAgent === 'string' ? customUserAgent.trim() : '';
        const processedUserAgent =
            requestedUserAgent || getProcessedUserAgent('v2rayN/7.23', subUrl);
        if (fetchProxy && typeof fetchProxy === 'string' && fetchProxy.trim()) {
            requestUrl = buildFetchProxyUrl(fetchProxy, subUrl, processedUserAgent);
        }
        try {
            requestUrl = assertSubscriptionFetchUrl(subUrl, requestUrl);
        } catch (urlError) {
            return createErrorResponse(urlError.message, 400);
        }

        try {
            // 使用统一的User-Agent策略
            const fetchOptions = {
                headers: { 'User-Agent': processedUserAgent },
                redirect: 'follow',
                // 没有超时信号时，不可达的地址会一直挂到平台层才返回
                signal: AbortSignal.timeout(SINGLE_SUBSCRIPTION_TIMEOUT_MS),
            };
            const trafficFetchOptions = {
                headers: { 'User-Agent': 'clash-verge/v2.4.3' },
                redirect: 'follow',
                signal: AbortSignal.timeout(SINGLE_SUBSCRIPTION_TIMEOUT_MS),
            };

            // cf 选项需传给 fetch() 而非 Request()：仅在用户显式启用跳过证书验证时传递
            const cfOptions = await resolveNodeCountFetchCfOptions(env);
            const trafficRequest = fetch(new Request(requestUrl, trafficFetchOptions), cfOptions);
            const nodeCountRequest = fetch(new Request(requestUrl, fetchOptions), cfOptions);

            // 使用 Promise.allSettled 替换 Promise.all
            const responses = await Promise.allSettled([trafficRequest, nodeCountRequest]);

            // 1. 处理流量请求的结果
            // 辅助函数：从响应头提取用户信息
            const extractUserInfo = (response) => {
                const userInfoHeader = response.headers.get('subscription-userinfo');
                if (userInfoHeader) {
                    const info = {};
                    userInfoHeader.split(';').forEach((part) => {
                        const [key, value] = part.trim().split('=');
                        if (key && value) info[key] = /^\d+$/.test(value) ? Number(value) : value;
                    });
                    return info;
                }
                return null;
            };

            // 辅助函数：从响应体伪节点名称中解析流量和到期信息
            // 许多机场会在节点列表中嵌入 "剩余流量：985.4 GB" / "套餐到期：2025-12-31" 等伪节点
            const extractUserInfoFromBody = (decodedText) => {
                if (!decodedText) return null;

                const info = {};
                // 解析所有 URI fragment（# 后面的部分）
                const fragments = [];
                const lines = decodedText.split('\n');
                for (const line of lines) {
                    const hashIdx = line.indexOf('#');
                    if (hashIdx !== -1) {
                        try {
                            fragments.push(decodeURIComponent(line.slice(hashIdx + 1).trim()));
                        } catch {
                            fragments.push(line.slice(hashIdx + 1).trim());
                        }
                    }
                }
                const fullText = fragments.join('\n');

                // 解析剩余流量（支持多种格式）
                const trafficPatterns = [
                    /剩余流量[：:]\s*([\d.]+)\s*(GB|MB|TB|KB)/i,
                    /Remaining[：:]\s*([\d.]+)\s*(GB|MB|TB|KB)/i,
                    /剩余[：:]\s*([\d.]+)\s*(GB|MB|TB|KB)/i,
                    /Traffic[：:]\s*([\d.]+)\s*(GB|MB|TB|KB)/i,
                ];
                for (const pattern of trafficPatterns) {
                    const match = fullText.match(pattern);
                    if (match) {
                        const value = parseFloat(match[1]);
                        const unit = match[2].toUpperCase();
                        const multipliers = {
                            KB: 1024,
                            MB: 1024 ** 2,
                            GB: 1024 ** 3,
                            TB: 1024 ** 4,
                        };
                        const bytes = Math.round(value * (multipliers[unit] || 1));
                        // 用 total = bytes, upload = 0, download = 0 表示剩余流量
                        info.total = bytes;
                        info.upload = 0;
                        info.download = 0;
                        break;
                    }
                }

                // 解析到期时间
                const expirePatterns = [/(?:套餐到期|到期时间|过期时间|Expire)[：:]\s*(.+)/i];
                for (const pattern of expirePatterns) {
                    const match = fullText.match(pattern);
                    if (match) {
                        const expireStr = match[1].trim();
                        if (/长期有效|永久|永不过期|unlimited|forever/i.test(expireStr)) {
                            // 设置一个非常远的到期时间表示长期有效
                            info.expire = Math.floor(new Date('2099-12-31').getTime() / 1000);
                        } else {
                            // 尝试解析日期
                            const dateMatch = expireStr.match(/(\d{4}[-/.]\d{1,2}[-/.]\d{1,2})/);
                            if (dateMatch) {
                                const ts = new Date(dateMatch[1].replace(/\//g, '-')).getTime();
                                if (!isNaN(ts)) {
                                    info.expire = Math.floor(ts / 1000);
                                }
                            }
                        }
                        break;
                    }
                }

                // 只有当至少解析到一项信息时才返回
                return Object.keys(info).length > 0 ? info : null;
            };

            // 1. 处理流量请求的结果
            if (responses[0].status === 'fulfilled' && responses[0].value.ok) {
                const info = extractUserInfo(responses[0].value);
                if (info) {
                    result.userInfo = info;
                    trafficRequestSucceeded = true;
                }
            } else {
                // 仅记录警告，不视为严重错误，因为我们还有 fallback
                const reason =
                    responses[0].status === 'fulfilled'
                        ? `HTTP ${responses[0].value.status}`
                        : responses[0].reason?.message || 'Unknown Error';
                console.warn(
                    `[NodeHandler] Traffic specific request failed (${reason}). Will attempt fallback extraction.`
                );
            }

            // 2. 处理节点数请求的结果
            if (responses[1].status === 'fulfilled' && responses[1].value.ok) {
                const nodeCountResponse = responses[1].value;
                const buffer = await nodeCountResponse.arrayBuffer();
                const text = new TextDecoder('utf-8').decode(buffer);

                // 使用与预览功能相同的节点解析逻辑
                try {
                    // [回退1] 如果之前的流量请求失败或没拿到数据，尝试从节点请求的响应头中提取
                    if (!result.userInfo) {
                        const info = extractUserInfo(responses[1].value);
                        if (info) {
                            console.info(
                                '[NodeHandler] Successfully extracted traffic info from node response header (Fallback 1).'
                            );
                            result.userInfo = info;
                            trafficRequestSucceeded = true;
                        }
                    }

                    const bodyError = detectSubscriptionBodyError(text);
                    if (bodyError) {
                        fetchError = bodyError;
                        console.warn(
                            `[NodeHandler] Node count response contains upstream error: ${bodyError.message}`
                        );
                        throw bodyError;
                    }

                    // 使用 parseNodeList 函数，与预览功能完全一致
                    const parsedNodes = parseNodeList(text, { plusAsSpace: Boolean(plusAsSpace) });

                    // [回退2] 如果响应头中也没有流量信息，尝试从 body 伪节点中解析
                    // 这在使用 FetchProxy（如 Vercel）时非常重要，因为代理会丢弃上游响应头
                    if (!result.userInfo) {
                        // 需要先解码 base64（如果是 base64 编码的话）
                        let decodedText = text;
                        try {
                            const cleanedText = text.replace(/\s/g, '');
                            let normalized = cleanedText.replace(/-/g, '+').replace(/_/g, '/');
                            const padding = normalized.length % 4;
                            if (padding) normalized += '='.repeat(4 - padding);
                            if (/^[A-Za-z0-9+/=]+$/.test(normalized) && normalized.length >= 20) {
                                const binaryString = atob(normalized);
                                const bytes = new Uint8Array(binaryString.length);
                                for (let i = 0; i < binaryString.length; i++) {
                                    bytes[i] = binaryString.charCodeAt(i);
                                }
                                decodedText = new TextDecoder('utf-8').decode(bytes);
                            }
                        } catch {
                            /* 已经是明文 */
                        }

                        const bodyInfo = extractUserInfoFromBody(decodedText);
                        if (bodyInfo) {
                            console.info(
                                '[NodeHandler] Successfully extracted traffic info from body fake nodes (Fallback 2).'
                            );
                            result.userInfo = bodyInfo;
                            trafficRequestSucceeded = true;
                        }
                    }

                    if (parsedNodes.length > 0) {
                        result.count = parsedNodes.length;
                        nodeCountRequestSucceeded = true;
                    } else {
                        fetchError =
                            fetchError || new Error('No valid nodes returned from subscription');
                        console.warn(
                            `[NodeHandler] Node count response parsed successfully but contained no valid nodes for ${subUrl}.`
                        );
                    }
                } catch (e) {
                    if (e === fetchError) {
                        console.warn(
                            `[NodeHandler] Skipping node count fallback because upstream returned an error body: ${e.message}`
                        );
                    } else {
                        // 解析失败，尝试简单统计
                        console.error('Node count parse error:', e);

                        try {
                            const cleanedText = text.replace(/\s/g, '');
                            let normalized = cleanedText.replace(/-/g, '+').replace(/_/g, '/');
                            const padding = normalized.length % 4;
                            if (padding) {
                                normalized += '='.repeat(4 - padding);
                            }
                            const base64Regex = /^[A-Za-z0-9+\/=]+$/;
                            if (base64Regex.test(normalized) && normalized.length >= 20) {
                                const binaryString = atob(normalized);
                                const bytes = new Uint8Array(binaryString.length);
                                for (let i = 0; i < binaryString.length; i++) {
                                    bytes[i] = binaryString.charCodeAt(i);
                                }
                                const processedText = new TextDecoder('utf-8').decode(bytes);
                                const lineMatches = processedText.match(NODE_PROTOCOL_GLOBAL_REGEX);
                                if (lineMatches) {
                                    result.count = lineMatches.length;
                                    nodeCountRequestSucceeded = true;
                                }
                            } else {
                                const lineMatches = text.match(NODE_PROTOCOL_GLOBAL_REGEX);
                                if (lineMatches) {
                                    result.count = lineMatches.length;
                                    nodeCountRequestSucceeded = true;
                                }
                            }
                        } catch (error) {
                            // 最后降级到原始文本统计
                            console.debug(
                                '[NodeHandler] Failed to decode node count response, falling back to raw text:',
                                error
                            );
                            const lineMatches = text.match(NODE_PROTOCOL_GLOBAL_REGEX);
                            if (lineMatches) {
                                result.count = lineMatches.length;
                                nodeCountRequestSucceeded = true;
                            }
                        }
                    }
                }
            } else if (responses[1].status === 'rejected') {
                if (!fetchError) fetchError = responses[1].reason;
                console.error('Node count request failed:', responses[1].reason);
            } else if (responses[1].status === 'fulfilled' && !responses[1].value.ok) {
                if (!fetchError)
                    fetchError = new Error(
                        `HTTP ${responses[1].value.status}: ${responses[1].value.statusText}`
                    );
                console.error('Node count request returned error:', responses[1].value.status);
            }

            // 检查是否两个请求都失败了
            if (!nodeCountRequestSucceeded) {
                // 两个请求都失败,返回错误信息
                let errorType = 'fetch_failed';
                let errorMessage = 'No valid nodes returned from subscription';

                if (fetchError) {
                    if (
                        fetchError.name === 'AbortError' ||
                        fetchError.message?.includes('timeout')
                    ) {
                        errorType = 'timeout';
                        errorMessage = '订阅请求超时';
                    } else if (fetchError.message?.includes('HTTP')) {
                        errorType = 'server';
                        errorMessage = fetchError.message;
                    } else if (
                        fetchError.message?.includes('network') ||
                        fetchError.message?.includes('fetch')
                    ) {
                        errorType = 'network';
                        errorMessage = '网络连接失败';
                    } else if (fetchError.message) {
                        errorMessage = fetchError.message;
                    }
                }

                console.error(
                    `[Node Count] Node count update failed for ${subUrl}: ${errorMessage}`
                );
                return createJsonResponse({
                    success: false,
                    error: errorMessage,
                    errorType: errorType,
                    status: fetchError?.status || null,
                    count: 0,
                    userInfo: result.userInfo || null,
                });
            }

            // 只有在至少获取到一个有效信息时，才更新数据库
            if (result.count > 0) {
                const storageAdapter = StorageFactory.createAdapter(
                    env,
                    await StorageFactory.getStorageType(env)
                );
                const originalSubs =
                    (typeof storageAdapter.getAllSubscriptions === 'function'
                        ? await storageAdapter.getAllSubscriptions()
                        : await storageAdapter.get('misub_subscriptions_v1')) || [];
                const subToUpdate = originalSubs.find((s) => s.url === subUrl);

                if (subToUpdate) {
                    const knownNodeCount = Math.max(
                        Number(subToUpdate.lastGoodNodeCount) || 0,
                        Number(subToUpdate.nodeCount) || 0
                    );

                    // This endpoint is also called automatically while loading a subscription
                    // group. A truncated Base64 prefix may still parse as one node, so preserve
                    // the last healthy count instead of destroying the shrink-protection baseline.
                    if (isSuspiciousNodeCountDrop(knownNodeCount, result.count)) {
                        console.warn(
                            `[Node Count] Rejecting suspicious node-count drop for ${subUrl} (${knownNodeCount} known -> ${result.count} fetched)`
                        );
                        result.count = knownNodeCount;
                        result.protected = true;
                        result.lastGoodNodeCount = knownNodeCount;
                        return createJsonResponse({
                            success: true,
                            data: result,
                        });
                    }

                    if (typeof storageAdapter.updateSubscriptionById === 'function') {
                        await storageAdapter.updateSubscriptionById(subToUpdate.id, (current) => ({
                            ...current,
                            nodeCount: result.count,
                            ...(result.count >= 10 ? { lastGoodNodeCount: result.count } : {}),
                            userInfo: result.userInfo,
                            lastError: null,
                            lastUpdate: new Date().toISOString(),
                        }));
                    } else {
                        const allSubs = JSON.parse(JSON.stringify(originalSubs));
                        const target = allSubs.find((s) => s.url === subUrl);
                        if (target) {
                            target.nodeCount = result.count;
                            if (result.count >= 10) target.lastGoodNodeCount = result.count;
                            target.userInfo = result.userInfo;
                            target.lastError = null;
                            target.lastUpdate = new Date().toISOString();
                            await storageAdapter.put('misub_subscriptions_v1', allSubs);
                        }
                    }
                }
            } else {
                // 如果 count 为 0 且没有用户信息，但请求成功了（可能机场真的没节点），也要更新错误状态（可选，此处暂不作为错误）
            }
        } catch (e) {
            // 节点计数处理错误
            console.error('Node count processing error:', e);
            return createJsonResponse({
                success: false,
                error: `处理失败: ${e.message}`,
                errorType: 'processing_error',
            });
        }

        return createJsonResponse({
            success: true,
            data: result,
        });
    } catch (e) {
        return createErrorResponse(`获取节点数量失败: ${e.message}`, 500);
    }
}

/**
 * 批量更新节点信息
 * @param {Object} request - HTTP请求对象
 * @param {Object} env - Cloudflare环境对象
 * @returns {Promise<Response>} HTTP响应
 */
export async function handleBatchUpdateNodesRequest(request, env) {
    if (request.method !== 'POST') {
        return createJsonResponse('Method Not Allowed', 405);
    }

    try {
        const requestData = await readJsonWithLimit(request, JSON_BODY_LIMITS.normal);
        const { subscriptionIds, userAgent = 'MiSub-Batch-Update/1.0' } = requestData;

        // 验证必需参数
        if (!subscriptionIds || !Array.isArray(subscriptionIds) || subscriptionIds.length === 0) {
            return createJsonResponse(
                {
                    error: '请提供要更新的订阅ID列表',
                },
                400
            );
        }

        const storageAdapter = StorageFactory.createAdapter(
            env,
            await StorageFactory.getStorageType(env)
        );
        const allSubscriptions =
            (typeof storageAdapter.getAllSubscriptions === 'function'
                ? await storageAdapter.getAllSubscriptions()
                : await storageAdapter.get('misub_subscriptions_v1')) || [];

        // 过滤出要更新的订阅；暂停自动更新的机场不参与批量刷新
        const requestSubscriptions = allSubscriptions.filter(
            (sub) =>
                subscriptionIds.includes(sub.id) &&
                sub.enabled &&
                sub.url &&
                sub.url.startsWith('http')
        );
        const targetSubscriptions = filterAutoUpdateSubscriptions(requestSubscriptions);
        const skippedPausedSubscriptions = requestSubscriptions.filter(isAutoUpdatePaused);

        if (targetSubscriptions.length === 0) {
            // 全部命中「暂停自动更新」属于正常跳过，不按无效订阅报 400
            if (skippedPausedSubscriptions.length > 0) {
                return createJsonResponse({
                    success: true,
                    results: [],
                    skipped: skippedPausedSubscriptions.map((sub) => ({
                        subscriptionId: sub.id,
                        subscriptionName: sub.name || '',
                        reason: 'auto_update_paused',
                    })),
                    summary: {
                        totalSubscriptions: 0,
                        successfulUpdates: 0,
                        failedUpdates: 0,
                        skippedSubscriptions: skippedPausedSubscriptions.length,
                        totalNodes: 0,
                    },
                });
            }
            return createJsonResponse(
                {
                    error: '没有找到需要更新的有效订阅',
                },
                400
            );
        }

        // D1 节点持久化：批量刷新的唯一数据源是快照，
        // 直接刷新快照并从快照回填订阅元数据，避免「先拉一遍再拉一遍」。
        if (isNodePersistenceEnabled(env, await resolveNodePersistenceSettings(env))) {
            const persistenceResults = await Promise.all(
                targetSubscriptions.map(async (subscription) => {
                    const refreshed = await refreshSubscriptionSnapshot(env, subscription, {
                        reason: 'batch-refresh',
                    });
                    // 持久化模式下唯一事实源是快照：不再回写 subscriptions 的运行时字段。
                    return {
                        subscriptionId: subscription.id,
                        subscriptionName: subscription.name || '',
                        success: Boolean(refreshed.success),
                        nodeCount: Number(refreshed.nodeCount) || 0,
                        userInfo: refreshed.userInfo || null,
                        error: refreshed.error || null,
                    };
                })
            );
            const ok = persistenceResults.filter((item) => item.success);
            return createJsonResponse({
                success: true,
                results: persistenceResults,
                skipped: skippedPausedSubscriptions.map((sub) => ({
                    subscriptionId: sub.id,
                    subscriptionName: sub.name || '',
                    reason: 'auto_update_paused',
                })),
                summary: {
                    totalSubscriptions: targetSubscriptions.length,
                    successfulUpdates: ok.length,
                    failedUpdates: persistenceResults.length - ok.length,
                    skippedSubscriptions: skippedPausedSubscriptions.length,
                    totalNodes: ok.reduce((sum, item) => sum + item.nodeCount, 0),
                },
            });
        }

        // 单个订阅超时时间（毫秒）
        const SINGLE_SUB_TIMEOUT = SINGLE_SUBSCRIPTION_TIMEOUT_MS;
        // 证书校验只在用户显式开启时跳过，与单订阅刷新、订阅输出链路一致
        const batchCfOptions = await resolveNodeCountFetchCfOptions(env);

        // 并行获取所有订阅的节点（带超时）
        const updatePromises = targetSubscriptions.map(async (subscription) => {
            try {
                const effectiveUserAgent =
                    (typeof subscription.customUserAgent === 'string' &&
                        subscription.customUserAgent.trim()) ||
                    getProcessedUserAgent(userAgent, subscription.url);
                let requestUrl = subscription.url;
                if (
                    subscription.fetchProxy &&
                    typeof subscription.fetchProxy === 'string' &&
                    subscription.fetchProxy.trim()
                ) {
                    requestUrl = buildFetchProxyUrl(
                        subscription.fetchProxy,
                        subscription.url,
                        effectiveUserAgent
                    );
                }
                requestUrl = assertSubscriptionFetchUrl(subscription.url, requestUrl);

                // 超时直接中止底层请求，而不是只让等待方先返回
                let response;
                try {
                    response = await fetch(
                        new Request(requestUrl, {
                            headers: { 'User-Agent': effectiveUserAgent },
                            redirect: 'follow',
                            signal: AbortSignal.timeout(SINGLE_SUB_TIMEOUT),
                        }),
                        batchCfOptions
                    );
                } catch (fetchError) {
                    const timedOut =
                        fetchError?.name === 'TimeoutError' || fetchError?.name === 'AbortError';
                    throw new Error(
                        timedOut ? '请求超时' : fetchError?.message || String(fetchError)
                    );
                }

                if (!response.ok) {
                    throw new Error(`HTTP ${response.status}: ${response.statusText}`);
                }

                const text = await response.text();

                // 使用与预览功能相同的解码和节点统计逻辑
                let nodeCount = 0;
                try {
                    // 使用 parseNodeList 函数，与预览功能完全一致
                    const parsedNodes = parseNodeList(text);
                    nodeCount = parsedNodes.length;
                } catch (e) {
                    // 解码失败，尝试简单统计
                    console.error('Batch update decode error:', e);
                    try {
                        const cleanedText = text.replace(/\s/g, '');
                        const base64Regex = /^[A-Za-z0-9+\/=]+$/;
                        if (base64Regex.test(cleanedText) && cleanedText.length >= 20) {
                            const binaryString = atob(cleanedText);
                            const bytes = new Uint8Array(binaryString.length);
                            for (let i = 0; i < binaryString.length; i++) {
                                bytes[i] = binaryString.charCodeAt(i);
                            }
                            const processedText = new TextDecoder('utf-8').decode(bytes);
                            nodeCount = (processedText.match(NODE_PROTOCOL_GLOBAL_REGEX) || [])
                                .length;
                        } else {
                            nodeCount = (text.match(NODE_PROTOCOL_GLOBAL_REGEX) || []).length;
                        }
                    } catch {
                        // 如果都失败，使用原始文本进行统计
                        nodeCount = (text.match(NODE_PROTOCOL_GLOBAL_REGEX) || []).length;
                    }
                }

                return {
                    subscriptionId: subscription.id,
                    subscriptionName: subscription.name,
                    success: true,
                    nodeCount,
                    error: null,
                    lastUpdated: new Date().toISOString(),
                };
            } catch (e) {
                return {
                    subscriptionId: subscription.id,
                    subscriptionName: subscription.name,
                    success: false,
                    nodeCount: 0,
                    error: e.message,
                    lastUpdated: new Date().toISOString(),
                };
            }
        });

        // 等待所有更新完成
        const results = await Promise.all(updatePromises);

        // 统计结果
        const successfulUpdates = results.filter((r) => r.success);
        const totalNodes = successfulUpdates.reduce((sum, r) => sum + r.nodeCount, 0);

        return createJsonResponse({
            success: true,
            results,
            skipped: skippedPausedSubscriptions.map((sub) => ({
                subscriptionId: sub.id,
                subscriptionName: sub.name || '',
                reason: 'auto_update_paused',
            })),
            summary: {
                totalSubscriptions: targetSubscriptions.length,
                successfulUpdates: successfulUpdates.length,
                failedUpdates: targetSubscriptions.length - successfulUpdates.length,
                skippedSubscriptions: skippedPausedSubscriptions.length,
                totalNodes,
            },
        });
    } catch (e) {
        return createErrorResponse(`批量更新失败: ${e.message}`, 500);
    }
}

/**
 * 清理无效节点（移除重复节点、无效节点等）
 * @param {Object} request - HTTP请求对象
 * @param {Object} env - Cloudflare环境对象
 * @returns {Promise<Response>} HTTP响应
 */
export async function handleCleanNodesRequest(request, env) {
    if (request.method !== 'POST') {
        return createJsonResponse('Method Not Allowed', 405);
    }

    try {
        const requestData = await readJsonWithLimit(request, JSON_BODY_LIMITS.normal);
        const { profileId } = requestData;

        const storageAdapter = StorageFactory.createAdapter(
            env,
            await StorageFactory.getStorageType(env)
        );

        if (profileId) {
            // 清理指定订阅组的节点
            const { handleSubscriptionNodesRequest } = await import('../subscription-handler.js');
            // 请求体上面已经读过，必须用解析结果重新构造一个 Request
            const nodeRequest = new Request('https://nodes-clean.local', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(requestData),
            });
            const previewResponse = await handleSubscriptionNodesRequest(nodeRequest, env);
            const previewResult = await previewResponse.json().catch(() => ({}));

            if (!previewResponse.ok || !previewResult.success) {
                return createErrorResponse(
                    `获取订阅组节点失败: ${previewResult.error || `HTTP ${previewResponse.status}`}`,
                    400
                );
            }

            // 去重处理
            const uniqueNodes = [];
            const seenUrls = new Set();

            previewResult.nodes.forEach((node) => {
                if (node.url && !seenUrls.has(node.url)) {
                    seenUrls.add(node.url);
                    uniqueNodes.push(node);
                }
            });

            return createJsonResponse({
                success: true,
                profileId,
                originalCount: previewResult.nodes.length,
                cleanedCount: uniqueNodes.length,
                removedDuplicates: previewResult.nodes.length - uniqueNodes.length,
                cleanedNodes: uniqueNodes,
            });
        } else {
            // 清理所有订阅的节点（全局清理）
            return createErrorResponse('全局节点清理功能暂未实现，请指定profileId', 501);
        }
    } catch (e) {
        return createErrorResponse(`节点清理失败: ${e.message}`, 500);
    }
}

/**
 * 节点健康检查（测试节点连通性）
 * @param {Object} request - HTTP请求对象
 * @param {Object} env - Cloudflare环境对象
 * @returns {Promise<Response>} HTTP响应
 */
export async function handleHealthCheckRequest(request, env) {
    if (request.method !== 'POST') {
        return createJsonResponse('Method Not Allowed', 405);
    }

    try {
        const requestData = await readJsonWithLimit(request, JSON_BODY_LIMITS.normal);
        const { nodeUrls, timeout = 5000 } = requestData;

        if (!nodeUrls || !Array.isArray(nodeUrls) || nodeUrls.length === 0) {
            return createJsonResponse(
                {
                    error: '请提供要检查的节点URL列表',
                },
                400
            );
        }

        // 在Cloudflare环境中，我们只能进行基本的格式检查
        // 实际的连通性测试需要在外部进行
        const healthResults = nodeUrls.map((nodeUrl) => {
            try {
                const url = new URL(nodeUrl);
                const isValidProtocol = [
                    'ss:',
                    'ssr:',
                    'vmess:',
                    'vless:',
                    'trojan:',
                    'hysteria:',
                    'hysteria2:',
                    'tuic:',
                    'snell:',
                ].includes(url.protocol);

                return {
                    nodeUrl,
                    healthy: isValidProtocol,
                    error: isValidProtocol ? null : '不支持的协议',
                    checkTime: new Date().toISOString(),
                };
            } catch (e) {
                return {
                    nodeUrl,
                    healthy: false,
                    error: '无效的URL格式',
                    checkTime: new Date().toISOString(),
                };
            }
        });

        const healthyNodes = healthResults.filter((r) => r.healthy).length;

        return createJsonResponse({
            success: true,
            results: healthResults,
            summary: {
                totalNodes: nodeUrls.length,
                healthyNodes,
                unhealthyNodes: nodeUrls.length - healthyNodes,
            },
        });
    } catch (e) {
        return createJsonResponse(
            {
                error: `健康检查失败: ${e.message}`,
            },
            500
        );
    }
}
