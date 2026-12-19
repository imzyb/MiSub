import { LogService, anonymizeLogToken } from '../../services/log-service.js';
import { getClientMeta } from '../../utils/request-client-meta.js';

export function shouldSkipLogging(userAgentHeader) {
    const userAgent = String(userAgentHeader || '');
    return userAgent.includes('MiSub-Backend') || userAgent.includes('TelegramBot');
}

function buildIdentity({ profileIdentifier, token }) {
    const type = profileIdentifier ? 'profile' : 'token';
    return {
        type,
        token: anonymizeLogToken(profileIdentifier ? profileIdentifier : token, type),
    };
}

function resolveSuccessStatus(stats, statusOverride) {
    if (statusOverride) return statusOverride;
    if (stats?.cached) return 'success';
    const failCount = Number(stats?.failCount) || 0;
    const successCount = Number(stats?.successCount) || 0;
    if (failCount > 0 && successCount === 0) return 'error';
    if (failCount > 0) return 'partial';
    return 'success';
}

function buildSuccessSummary(stats, status, errorText) {
    const totalNodes = Number(stats?.totalNodes) || 0;
    const sourceCount = Number(stats?.sourceCount) || 0;
    const successCount = Number(stats?.successCount) || 0;
    const failCount = Number(stats?.failCount) || 0;
    if (stats?.cached) {
        return `缓存命中：${totalNodes} 个节点 (来源: ${sourceCount})`;
    }
    if (status === 'error') {
        return `转换失败: ${errorText || '未知错误'}`;
    }
    if (status === 'partial' && errorText) {
        return `部分成功: ${errorText}`;
    }
    return `生成 ${totalNodes} 个节点 (成功: ${successCount}, 失败: ${failCount})`;
}

export function logAccessSuccess({
    context,
    env,
    request,
    userAgentHeader,
    targetFormat,
    token,
    profileIdentifier,
    profileId,
    subName,
    domain,
    statusOverride,
    errorMessage,
}) {
    const stats = context?.generationStats || {};
    const { clientIp, geoInfo } = getClientMeta(request);
    const identity = buildIdentity({ profileIdentifier, token });
    const errorText = errorMessage ? String(errorMessage) : '';
    const status = resolveSuccessStatus(stats, statusOverride);
    const isCached = stats.cached === true;
    const details = {
        totalNodes: stats.totalNodes || 0,
        sourceCount: stats.sourceCount || 0,
        successCount: isCached ? 0 : stats.successCount || 0,
        failCount: isCached ? 0 : stats.failCount || 0,
        duration: stats.duration || 0,
        ...(isCached ? { cached: true } : {}),
        ...(errorText ? { error: errorText } : {}),
    };

    const payload = {
        profileName: subName || 'Unknown Profile',
        // [Fix] 日志归属使用内部唯一 ID：同名订阅组不会串台，改名也不影响历史归属
        profileId: profileId || null,
        clientIp,
        geoInfo,
        userAgent: userAgentHeader || 'Unknown',
        status,
        format: targetFormat,
        type: identity.type,
        token: identity.token,
        domain,
        persistenceMode: context?.accessLogPersistenceMode || 'light',
        details,
        summary: buildSuccessSummary(stats, status, errorText),
    };

    if (context?.waitUntil) {
        context.waitUntil(LogService.addLog(env, payload));
    }
}

export function logAccessError({
    context,
    env,
    request,
    userAgentHeader,
    targetFormat,
    token,
    profileIdentifier,
    profileId,
    subName,
    domain,
    errorMessage,
}) {
    const stats = context?.generationStats || {};
    const { clientIp, geoInfo } = getClientMeta(request);
    const identity = buildIdentity({ profileIdentifier, token });
    const errorText = errorMessage ? String(errorMessage) : 'Unknown error';

    const payload = {
        profileName: subName || 'Unknown Profile',
        // [Fix] 日志归属使用内部唯一 ID：同名订阅组不会串台，改名也不影响历史归属
        profileId: profileId || null,
        clientIp,
        geoInfo,
        userAgent: userAgentHeader || 'Unknown',
        status: 'error',
        format: targetFormat,
        type: identity.type,
        token: identity.token,
        domain,
        persistenceMode: context?.accessLogPersistenceMode || 'light',
        details: {
            totalNodes: stats.totalNodes || 0,
            sourceCount: stats.sourceCount || 0,
            successCount: stats.successCount || 0,
            failCount: stats.failCount || 0,
            duration: stats.duration || 0,
            error: errorText,
        },
        summary: `转换失败: ${errorText}`,
    };

    if (context?.waitUntil) {
        context.waitUntil(LogService.addLog(env, payload));
    }
}
