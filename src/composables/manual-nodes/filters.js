import { NODE_PROTOCOL_REGEX } from '@/constants/nodeProtocols.js';
import { DEFAULT_GROUP_KEY } from './groups.js';

export const countryCodeMap = {
    hk: ['🇭🇰', '香港', 'HK'],
    tw: ['🇨🇳', '台湾', '臺灣'],
    sg: ['🇸🇬', '新加坡', '狮城'],
    jp: ['🇯🇵', '日本'],
    us: ['🇺🇸', '美国', '美國'],
    kr: ['🇰🇷', '韩国', '韓國'],
    gb: ['🇬🇧', '英国', '英國'],
    de: ['🇩🇪', '德国', '德國'],
    fr: ['🇫🇷', '法国', '法國'],
    ca: ['🇨🇦', '加拿大'],
    au: ['🇦🇺', '澳大利亚', '澳洲', '澳大利亞'],
    cn: ['🇨🇳', '中国', '大陸', '内地'],
    my: ['🇲🇾', '马来西亚', '馬來西亞'],
    th: ['🇹🇭', '泰国', '泰國'],
    vn: ['🇻🇳', '越南'],
    ph: ['🇵🇭', '菲律宾', '菲律賓'],
    id: ['🇮🇩', '印度尼西亚', '印尼'],
    in: ['🇮🇳', '印度'],
    pk: ['🇵🇰', '巴基斯坦'],
    bd: ['🇧🇩', '孟加拉国', '孟加拉國'],
    ae: ['🇦🇪', '阿联酋', '阿聯酋'],
    sa: ['🇸🇦', '沙特阿拉伯'],
    tr: ['🇹🇷', '土耳其'],
    ru: ['🇷🇺', '俄罗斯', '俄羅斯'],
    br: ['🇧🇷', '巴西'],
    mx: ['🇲🇽', '墨西哥'],
    ar: ['🇦🇷', '阿根廷'],
    cl: ['🇨🇱', '智利'],
    za: ['🇿🇦', '南非'],
    eg: ['🇪🇬', '埃及'],
    ng: ['🇳🇬', '尼日利亚', '尼日利亞'],
    ke: ['🇰🇪', '肯尼亚', '肯尼亞'],
    il: ['🇮🇱', '以色列'],
    ir: ['🇮🇷', '伊朗'],
    iq: ['🇮🇶', '伊拉克'],
    ua: ['🇺🇦', '乌克兰', '烏克蘭'],
    pl: ['🇵🇱', '波兰', '波蘭'],
    cz: ['🇨🇿', '捷克'],
    hu: ['🇭🇺', '匈牙利'],
    ro: ['🇷🇴', '罗马尼亚', '羅馬尼亞'],
    gr: ['🇬🇷', '希腊', '希臘'],
    pt: ['🇵🇹', '葡萄牙'],
    es: ['🇪🇸', '西班牙'],
    it: ['🇮🇹', '意大利'],
    nl: ['🇳🇱', '荷兰', '荷蘭'],
    be: ['🇧🇪', '比利时', '比利時'],
    se: ['🇸🇪', '瑞典'],
    no: ['🇳🇴', '挪威'],
    dk: ['🇩🇰', '丹麦', '丹麥'],
    fi: ['🇫🇮', '芬兰', '芬蘭'],
    ch: ['🇨🇭', '瑞士'],
    at: ['🇦🇹', '奥地利', '奧地利'],
    ie: ['🇮🇪', '爱尔兰', '愛爾蘭'],
    nz: ['🇳🇿', '新西兰', '紐西蘭'],
};

export function isManualNodeEntry(item) {
    if (!item.url) return false;
    if (typeof item.url !== 'string') return false;

    const trimmedUrl = item.url.trim();
    if (!trimmedUrl) return false;

    if (!/^https?:\/\//i.test(trimmedUrl)) return NODE_PROTOCOL_REGEX.test(trimmedUrl);

    // Explicitly marked manual HTTP(S) proxy nodes (e.g. gost HTTPS proxies added
    // from the Manual Nodes tab) stay manual nodes instead of subscriptions.
    if (item.isManualNode === true) {
        try {
            const parsed = new URL(trimmedUrl);
            return Boolean(parsed.hostname);
        } catch {
            return false;
        }
    }

    // Unmarked HTTP(S) endpoints are manual proxy nodes only when the URI authority
    // contains userinfo and a host:port. Plain HTTP(S) URLs remain subscriptions.
    try {
        const parsed = new URL(trimmedUrl);
        return Boolean(parsed.username && parsed.password && parsed.hostname && parsed.port);
    } catch {
        return false;
    }
}

export function filterManualNodes(nodes, searchTerm, activeColorFilter) {
    let filtered = nodes;

    if (activeColorFilter) {
        if (activeColorFilter === DEFAULT_GROUP_KEY) {
            filtered = filtered.filter((n) => !n.group);
        } else {
            filtered = filtered.filter((n) => n.group === activeColorFilter);
        }
    }

    if (!searchTerm) {
        return filtered;
    }

    const searchQuery = searchTerm.toLowerCase().trim();
    const alternativeTerms = countryCodeMap[searchQuery] || [];

    return filtered.filter((node) => {
        if (!node.name) return false;
        const nodeName = node.name.toLowerCase();
        if (nodeName.includes(searchQuery)) return true;
        for (const altTerm of alternativeTerms) {
            if (nodeName.includes(altTerm.toLowerCase())) return true;
        }
        return false;
    });
}
