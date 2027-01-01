/**
 * 内置 Sing-Box 配置生成器
 * 将节点 URL 列表转换为基础可用的 sing-box JSON 配置。
 */

import { urlToClashProxy, urlsToClashProxies } from '../../utils/url-to-clash.js';
import { getUniqueName } from './name-utils.js';
import { groupNodeLinesByRegion } from './region-groups.js';
import {
    POLICY_GROUPS,
    getBuiltinRules,
    getRemoteProviderDefinitions,
    getSingboxDnsRuleSet,
    DEFAULT_SELECT_GROUP,
    DEFAULT_RELAY_GROUP,
    pruneProxyGroups,
} from './builtin-rules-provider.js';
import { buildSingboxDnsConfig, DNS_PROXY_GROUP, SINGBOX_CN_RULE_SET } from './safe-dns.js';
import { SINGBOX_SNIFF_RULE } from './sniffing-config.js';

function cleanControlChars(str) {
    if (typeof str !== 'string') return str;
    // eslint-disable-next-line no-control-regex
    return str.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');
}

function sanitizeName(name) {
    if (!name) return 'Untitled';
    let safe = cleanControlChars(name);
    safe = safe
        .replace(/\s+/g, ' ')
        .replace(/[\r\n\t]/g, ' ')
        .trim();
    return safe || 'Untitled';
}

function parsePort(port) {
    const num = Number.parseInt(String(port), 10);
    return Number.isFinite(num) ? num : undefined;
}

// sing-box 的传输类型只有 http / ws / grpc / quic / httpupgrade，TCP（默认）不输出 transport。
// 写成 type: 'tcp' 或 'h2' 会让 sing-box 在启动时拒绝整份配置。
const SINGBOX_TRANSPORT_TYPES = new Set(['http', 'ws', 'grpc', 'quic', 'httpupgrade', 'xhttp']);

/**
 * 按 Clash 的 network 字段填充 sing-box 的 transport。
 * @returns {boolean} false 表示这种传输方式 sing-box 不支持，调用方应丢弃该节点
 */
function buildV2RayTransport(outbound, proxy) {
    const network = String(proxy.network || 'tcp').toLowerCase();
    if (!network || network === 'tcp') return true;
    // h2 是 Clash 的叫法，sing-box 里对应 http
    const transportType = network === 'h2' ? 'http' : network;
    if (!SINGBOX_TRANSPORT_TYPES.has(transportType)) return false;

    outbound.transport = { type: transportType };
    const wsOpts = proxy['ws-opts'] || proxy.wsOpts;
    if (transportType === 'ws' && wsOpts) {
        if (wsOpts.path) outbound.transport.path = wsOpts.path;
        if (wsOpts.headers?.Host) outbound.transport.headers = { Host: wsOpts.headers.Host };
    }
    const grpcOpts = proxy['grpc-opts'] || proxy.grpcOpts;
    if (transportType === 'grpc' && grpcOpts?.['grpc-service-name']) {
        outbound.transport.service_name = grpcOpts['grpc-service-name'];
    }
    const httpOpts = proxy['h2-opts'] || proxy.h2Opts || proxy['http-opts'] || proxy.httpOpts;
    if (transportType === 'http' && httpOpts) {
        if (httpOpts.path) outbound.transport.path = httpOpts.path;
        if (httpOpts.host) {
            outbound.transport.host = Array.isArray(httpOpts.host)
                ? httpOpts.host
                : [httpOpts.host];
        }
    }
    if (transportType === 'xhttp') {
        const xhttpOpts = proxy['xhttp-opts'] || proxy.xhttpOpts;
        if (xhttpOpts?.path) outbound.transport.path = xhttpOpts.path;
        if (xhttpOpts?.host) {
            outbound.transport.host = Array.isArray(xhttpOpts.host)
                ? xhttpOpts.host
                : [xhttpOpts.host];
        }
        if (xhttpOpts?.mode) outbound.transport.mode = xhttpOpts.mode;
    }
    return true;
}

function buildOutbound(proxy) {
    if (!proxy || !proxy.server || !proxy.port) return null;

    const type = (proxy.type || '').toLowerCase();
    const tag = sanitizeName(proxy.name);
    const server = proxy.server;
    const port = parsePort(proxy.port);
    if (!port) return null;

    const outbound = { tag, type: 'direct' };

    if (type === 'ss' || type === 'shadowsocks') {
        outbound.type = 'shadowsocks';
        outbound.server = server;
        outbound.server_port = port;
        outbound.method = proxy.cipher || 'aes-128-gcm';
        outbound.password = proxy.password || '';
        if (proxy.udp || proxy['udp-over-tcp'] !== undefined) {
            outbound.udp_over_tcp = proxy['udp-over-tcp'] ?? false;
        }

        // sing-box 的 Shadowsocks 出站使用 SIP003 plugin/plugin_opts；
        // `transport` 仅属于 V2Ray 传输协议，SFA 会严格拒绝它。
        const plugin = proxy.plugin || '';
        const opts = proxy['plugin-opts'] || proxy.pluginOpts || {};
        if (plugin === 'obfs' || plugin === 'obfs-local') {
            outbound.plugin = 'obfs-local';
            const pluginOptions = [];
            if (opts.mode) pluginOptions.push(`obfs=${opts.mode}`);
            if (opts.host) pluginOptions.push(`obfs-host=${opts.host}`);
            outbound.plugin_opts = pluginOptions.join(';');
        } else if (plugin === 'v2ray-plugin' || opts.mode === 'websocket') {
            outbound.plugin = 'v2ray-plugin';
            const pluginOptions = ['mode=websocket'];
            if (opts.host) pluginOptions.push(`host=${opts.host}`);
            if (opts.path) pluginOptions.push(`path=${opts.path}`);
            if (opts.tls || opts.mode === 'websocket-tls') pluginOptions.push('tls');
            outbound.plugin_opts = pluginOptions.join(';');
        }
    } else if (type === 'vmess') {
        outbound.type = 'vmess';
        outbound.server = server;
        outbound.server_port = port;
        outbound.uuid = proxy.uuid || '';
        outbound.security = proxy.cipher || 'auto';
        outbound.alter_id = Number.isFinite(Number(proxy.alterId)) ? Number(proxy.alterId) : 0;
        if (proxy.tls || proxy.sni || proxy.servername || proxy['skip-cert-verify']) {
            outbound.tls = {
                enabled: true,
                server_name: proxy.sni || proxy.servername || server,
            };
            if (proxy['skip-cert-verify'] === true || proxy.skipCertVerify === true) {
                outbound.tls.insecure = true;
            }
        }
        if (!buildV2RayTransport(outbound, proxy)) return null;
    } else if (type === 'vless') {
        outbound.type = 'vless';
        outbound.server = server;
        outbound.server_port = port;
        outbound.uuid = proxy.uuid || '';
        if (!buildV2RayTransport(outbound, proxy)) return null;
        if (proxy.flow) outbound.flow = proxy.flow;
        const reality = proxy.reality_opts || proxy['reality-opts'];
        // vless 的 TLS 不只来自 Reality：普通 tls 节点也必须显式 enabled，
        // 否则 sing-box 视为未启用 TLS，节点会静默连不上。
        if (reality || proxy.tls) {
            outbound.tls = {
                enabled: true,
                server_name: proxy.sni || proxy.servername || server,
            };
        }
        if (reality) {
            outbound.tls.utls = {
                enabled: true,
                fingerprint: proxy['client-fingerprint'] || 'chrome',
            };
            outbound.tls.reality = {
                enabled: true,
                public_key: reality['public-key'] || reality.public_key,
                short_id: reality['short-id'] || reality.short_id,
            };
        }
    } else if (type === 'trojan') {
        outbound.type = 'trojan';
        outbound.server = server;
        outbound.server_port = port;
        outbound.password = proxy.password || '';
        outbound.tls = {
            enabled: true,
            server_name: proxy.sni || proxy.servername || server,
        };
        if (proxy.network === 'ws') {
            const wsOpts = proxy['ws-opts'] || proxy.wsOpts;
            outbound.transport = {
                type: 'ws',
                path: wsOpts?.path || '/',
                headers: wsOpts?.headers || {},
            };
        } else if (!buildV2RayTransport(outbound, proxy)) {
            return null;
        }
    } else if (type === 'hysteria2' || type === 'hy2') {
        outbound.type = 'hysteria2';
        outbound.server = server;
        outbound.server_port = port;
        outbound.password = proxy.password || '';
        if (proxy.obfs === 'salamander') {
            outbound.obfs = {
                type: 'salamander',
                password: proxy['obfs-password'] || '',
            };
        }
        outbound.tls = {
            enabled: true,
            server_name: proxy.sni || proxy.servername || server,
        };
    } else if (type === 'tuic') {
        outbound.type = 'tuic';
        outbound.server = server;
        outbound.server_port = port;
        outbound.uuid = proxy.uuid || '';
        outbound.password = proxy.password || '';

        const congestionControl =
            proxy['congestion-controller'] || proxy['congestion-control'] || proxy.congestion;
        if (congestionControl) outbound.congestion_control = congestionControl;
        // sing-box TUIC schema has no udp_relay_mode field; do not emit Clash-only option.
        if (proxy['udp-over-stream'] !== undefined)
            outbound.udp_over_stream = Boolean(proxy['udp-over-stream']);
        if (proxy['zero-rtt-handshake'] !== undefined || proxy['reduce-rtt'] !== undefined) {
            outbound.zero_rtt_handshake = Boolean(
                proxy['zero-rtt-handshake'] ?? proxy['reduce-rtt']
            );
        }
        if (proxy.heartbeat) outbound.heartbeat = String(proxy.heartbeat);
        if (proxy.network) outbound.network = proxy.network;

        outbound.tls = {
            enabled: true,
            server_name: proxy.sni || proxy.servername || server,
        };
    } else if (type === 'anytls') {
        outbound.type = 'anytls';
        outbound.server = server;
        outbound.server_port = port;
        outbound.password = proxy.password || '';
        outbound.tls = {
            enabled: true,
            server_name: proxy.sni || proxy.servername || server,
        };
    } else if (type === 'wireguard') {
        outbound.type = 'wireguard';
        outbound.server = server;
        outbound.server_port = port;
        outbound.private_key = proxy['private-key'] || '';
        outbound.local_address = Array.isArray(proxy.ip) ? proxy.ip : proxy.ip ? [proxy.ip] : [];
        outbound.peer_public_key = proxy['public-key'] || '';
        outbound.pre_shared_key = proxy['preshared-key'] || '';
        outbound.reserved = proxy.reserved;
    } else if (type === 'http' || type === 'https') {
        outbound.type = 'http';
        outbound.server = server;
        outbound.server_port = port;
        if (proxy.username) outbound.username = proxy.username;
        if (proxy.password) outbound.password = proxy.password;
        if (type === 'https' || proxy.tls || proxy.sni || proxy.servername) {
            outbound.tls = {
                enabled: true,
                server_name: proxy.sni || proxy.servername || server,
                insecure: proxy['skip-cert-verify'] === true || proxy.skipCertVerify === true,
            };
        }
    } else if (type === 'socks5' || type === 'socks5-tls') {
        outbound.type = 'socks';
        outbound.server = server;
        outbound.server_port = port;
        if (proxy.username) outbound.username = proxy.username;
        if (proxy.password) outbound.password = proxy.password;
        if (type === 'socks5-tls') {
            outbound.tls = {
                enabled: true,
                server_name: proxy.sni || proxy.servername || server,
            };
        }
    } else {
        return null;
    }

    // Shadowsocks 的 TLS 由 SIP003 插件处理，出站 schema 不接受顶层 tls。
    if (type !== 'ss' && type !== 'shadowsocks') {
        if (proxy['skip-cert-verify'] === true || proxy.skipCertVerify === true) {
            outbound.tls = outbound.tls || {};
            outbound.tls.enabled = true;
            outbound.tls.insecure = true;
        }
        if (proxy.sni || proxy.servername) {
            outbound.tls = outbound.tls || {};
            outbound.tls.server_name = proxy.sni || proxy.servername;
        }
        if (proxy['client-fingerprint']) {
            outbound.tls = outbound.tls || {};
            outbound.tls.utls = { enabled: true, fingerprint: proxy['client-fingerprint'] };
        }
        if (outbound.tls?.enabled && proxy.alpn) {
            outbound.tls.alpn = Array.isArray(proxy.alpn) ? proxy.alpn : [proxy.alpn];
        }
    }

    if (proxy.tfo) {
        outbound.tcp_fast_open = true;
    }

    return outbound;
}

export function generateBuiltinSingboxConfig(nodeList, options = {}) {
    const {
        managedConfigUrl = '',
        skipCertVerify = false,
        enableUdp = false,
        enableTfo = false,
        ruleLevel = 'std',
    } = options;

    const cleanedNodeList = cleanControlChars(nodeList);
    const nodeUrls = cleanedNodeList
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line && !line.startsWith('#'));

    const outbounds = [];
    const usedNames = new Map();
    const nodeEntries = [];

    const proxies = urlsToClashProxies(nodeUrls, options);

    // 应用 UDP 开关
    // (已在 urlsToClashProxies 中全局处理)

    for (const clashProxy of proxies) {
        const baseName = sanitizeName(clashProxy.name);
        clashProxy.name = getUniqueName(baseName, usedNames);

        const outbound = buildOutbound(clashProxy);
        if (outbound) {
            outbounds.push(outbound);
            nodeEntries.push({ tag: outbound.tag, outbound });
        }
    }

    const proxyOutboundTags = outbounds.map((item) => item.tag);
    if (outbounds.length === 0) {
        outbounds.push({ tag: 'DIRECT', type: 'direct' });
    }

    const levelKey = (ruleLevel || 'std').toUpperCase();
    // 获取内置策略组
    const policyGroupsFactory = POLICY_GROUPS[levelKey] || POLICY_GROUPS.STD;
    let proxyGroups = policyGroupsFactory(outbounds, options);
    proxyGroups = pruneProxyGroups(proxyGroups, outbounds);

    if (levelKey === 'RELAY') {
        const chainOutbounds = nodeEntries.map(({ tag, outbound }) => ({
            ...outbound,
            tag: `🔗 链式代理 - ${tag}`,
            detour: '入口节点',
        }));
        const chainTags = chainOutbounds.map((outbound) => outbound.tag);
        outbounds.push(...chainOutbounds);
        proxyGroups = proxyGroups
            .map((group) => {
                if (group.name === '🔗 链式代理') {
                    return {
                        ...group,
                        // Sing-box 通过 detour 表达链式出站。保持上一版可用结构：
                        // “链式代理”直接选择带 detour 的落地副本；同时隐藏“落地节点”分组。
                        type: 'select',
                        proxies: chainTags,
                    };
                }
                if (group.name === '落地节点') {
                    return null;
                }
                return group;
            })
            .filter(Boolean);
        proxyGroups = pruneProxyGroups(proxyGroups, outbounds);
    }

    // 将抽象分组转换为 Sing-Box Outbounds
    const groupOutbounds = proxyGroups.map((group) => {
        let type = 'selector';
        if (group.type === 'url-test') type = 'urltest';
        if (group.type === 'fallback') type = 'urltest'; // Sing-Box 暂时映射为 urltest

        return {
            tag: group.name,
            type: type,
            outbounds: group.proxies,
            ...(type === 'urltest'
                ? {
                      url: 'http://www.gstatic.com/generate_204',
                      interval: '10m',
                      tolerance: 50,
                  }
                : {}),
        };
    });

    // 从统一规则库获取分流规则
    const rawRules = getBuiltinRules(levelKey, 'singbox', options);

    // 提取远程 Rule Set 定义 (Sing-Box 格式)
    const ruleSetsMap = getRemoteProviderDefinitions('singbox', rawRules, options);
    const ruleSets = [
        getSingboxDnsRuleSet(options),
        ...Object.values(ruleSetsMap).filter((ruleSet) => ruleSet.tag !== SINGBOX_CN_RULE_SET),
    ];

    const dnsConfig = buildSingboxDnsConfig(options.customDnsOverride || '', {
        mode: options.dnsMode,
        proxyGroup: DNS_PROXY_GROUP,
    });

    // 国内 DNS 服务器 IP 直连（DNS 本身不再 detour 到 DIRECT，见 safe-dns.js），
    // 保证国内域名解析走直连、不经过代理。
    const domesticDnsIps = (dnsConfig.servers || [])
        .filter((s) => String(s.tag || '').startsWith('dns-cn-'))
        .map((s) => s.server)
        .filter(Boolean);

    // 转换路由规则：将中间对象映射为 Sing-Box 语法
    // （首条为域名嗅探；国内域名直连由规则集内的 RULE-SET,CN_DOMAIN/DOMAIN-SUFFIX,cn
    // 在 GEOIP 之前承载，不再在末尾追加兜底 .cn 规则，保证与其它平台的分流顺序一致）
    const routeRules = [
        SINGBOX_SNIFF_RULE,
        {
            ip_cidr: ['127.0.0.0/8', '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16'],
            outbound: 'DIRECT',
        },
        ...(domesticDnsIps.length
            ? [{ ip_cidr: domesticDnsIps.map((ip) => `${ip}/32`), outbound: 'DIRECT' }]
            : []),
        { domain_suffix: ['localhost'], outbound: 'DIRECT' },
        ...rawRules.map((r) => {
            if (r.type === 'rule_set') return { rule_set: [r.tag], outbound: r.outbound };
            return r; // 已经是 Sing-Box 格式的普通规则
        }),
    ];

    const config = {
        log: { level: 'info' },
        dns: dnsConfig,
        inbounds: [
            {
                type: 'tun',
                tag: 'tun-in',
                address: ['172.19.0.1/30'],
                auto_route: true,
                strict_route: true,
                stack: 'mixed',
            },
        ],
        outbounds: [
            { tag: 'DIRECT', type: 'direct' },
            { tag: 'REJECT', type: 'block' },
            ...outbounds,
            ...groupOutbounds,
        ],
        route: {
            auto_detect_interface: true,
            default_domain_resolver: dnsConfig.servers[0]?.tag || 'dns-cn-1',
            final: levelKey === 'RELAY' ? DEFAULT_RELAY_GROUP : DEFAULT_SELECT_GROUP,
            rule_set: ruleSets,
            rules: routeRules,
        },
    };

    return JSON.stringify(config, null, 2) + '\n';
}
