import { createExternalError, getExternalApiSettings } from './external-api-utils.js';
import { timingSafeEqualString } from './security-utils.js';

export async function authenticateExternalApiRequest(request, env, storageAdapter = null) {
    const settings = await getExternalApiSettings(env, storageAdapter);
    if (settings.enabled !== true) {
        return {
            ok: false,
            response: createExternalError('forbidden', 'External API is disabled', 403),
        };
    }

    const authorization = request.headers.get('Authorization') || '';
    const match = authorization.match(/^Bearer\s+(.+)$/i);
    if (!match) {
        return {
            ok: false,
            response: createExternalError('unauthorized', 'Invalid or missing bearer token', 401),
        };
    }

    const token = match[1].trim();
    // 默认 token 是空字符串：不拦住空 Bearer（如 "Bearer  "），
    // 「已开启外部 API 但没填 token」就等于对外无鉴权。
    if (!token) {
        return {
            ok: false,
            response: createExternalError('unauthorized', 'Invalid or missing bearer token', 401),
        };
    }

    const tokens = Array.isArray(settings.tokens) ? settings.tokens : [];
    const matchedToken = tokens.find((item) => {
        const candidate = String(item?.token || '').trim();
        return candidate !== '' && timingSafeEqualString(candidate, token);
    });
    if (!matchedToken) {
        return {
            ok: false,
            response: createExternalError('unauthorized', 'Invalid or missing bearer token', 401),
        };
    }

    return {
        ok: true,
        tokenName: matchedToken.name || 'default',
    };
}
