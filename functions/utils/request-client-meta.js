/**
 * 客户端 IP 与地理信息采集工具
 * 统一 Cloudflare 请求头与 request.cf 的取值顺序，避免各调用点不一致。
 */

const MAX_CLIENT_IP_LENGTH = 64;
const IP_PATTERN = /^[0-9a-fA-F:.]+$/;

function sanitizeIpCandidate(value) {
    if (typeof value !== 'string') return '';
    const trimmed = value.trim();
    if (!trimmed || trimmed.length > MAX_CLIENT_IP_LENGTH) return '';
    return IP_PATTERN.test(trimmed) ? trimmed : '';
}

export function getClientIp(request) {
    const headers = request?.headers;
    if (!headers || typeof headers.get !== 'function') return 'N/A';

    const directIp =
        sanitizeIpCandidate(headers.get('CF-Connecting-IP')) ||
        sanitizeIpCandidate(headers.get('X-Real-IP'));
    if (directIp) return directIp;

    const forwardedFor = headers.get('X-Forwarded-For');
    if (typeof forwardedFor === 'string') {
        const firstHop = sanitizeIpCandidate(forwardedFor.split(',')[0]);
        if (firstHop) return firstHop;
    }

    return 'N/A';
}

export function getClientGeoInfo(request) {
    const cf = request?.cf;
    const headerCountry =
        request?.headers && typeof request.headers.get === 'function'
            ? request.headers.get('CF-IPCountry')
            : '';
    const rawCountry = cf?.country || headerCountry || '';
    const country = rawCountry ? String(rawCountry).trim().toUpperCase() : 'N/A';

    return {
        country: country || 'N/A',
        region: cf?.region || '',
        city: cf?.city || '',
        isp: cf?.asOrganization || '',
        asn: cf?.asn ?? '',
    };
}

export function getClientMeta(request) {
    return {
        clientIp: getClientIp(request),
        geoInfo: getClientGeoInfo(request),
    };
}
