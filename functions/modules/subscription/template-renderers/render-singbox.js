import { urlsToClashProxies } from '../../../utils/url-to-clash.js';
import { normalizeUnifiedTemplateModel } from '../template-model.js';
import { buildSingboxDnsConfig, DNS_PROXY_GROUP, SINGBOX_CN_RULE_SET } from '../safe-dns.js';
import {
    getSingboxDnsRuleSet,
    pinRemoteRuleUrl,
} from '../builtin-rules-provider.js';
import { SINGBOX_SNIFF_RULE } from '../sniffing-config.js';

function sanitizeTag(value) {
    return String(value || '').trim() || 'Untitled';
}

function parsePort(port) {
    const num = Number.parseInt(String(port), 10);
    return Number.isFinite(num) ? num : undefined;
}

function buildOutbound(proxy) {
    if (!proxy || !proxy.server || !proxy.port) return null;

    const type = String(proxy.type || '').toLowerCase();
    const tag = sanitizeTag(proxy.name);
    const server = proxy.server;
    const serverPort = parsePort(proxy.port);
    if (!serverPort) return null;

    if (type === 'http' || type === 'https') {
        const outbound = {
            tag,
            type: 'http',
            server,
            server_port: serverPort,
            username: proxy.username || undefined,
            password: proxy.password || undefined,
        };
        if (type === 'https' || proxy.tls || proxy.sni || proxy.servername) {
            outbound.tls = {
                enabled: true,
                server_name: proxy.servername ?? proxy.sni ?? server,
                insecure: proxy['skip-cert-verify'] === true || proxy.skipCertVerify === true,
            };
        }
        return outbound;
    }

    if (type === 'trojan') {
        return {
            tag,
            type: 'trojan',
            server,
            server_port: serverPort,
            password: proxy.password || '',
            tls: {
                enabled: true,
                server_name: proxy.servername ?? proxy.sni ?? server,
                insecure: proxy['skip-cert-verify'] === true || proxy.skipCertVerify === true,
            },
        };
    }

    if (type === 'ss' || type === 'shadowsocks') {
        const outbound = {
            tag,
            type: 'shadowsocks',
            server,
            server_port: serverPort,
            method: proxy.cipher || 'aes-128-gcm',
            password: proxy.password || '',
        };
        if (proxy['udp-over-tcp'] !== undefined) {
            outbound.udp_over_tcp = proxy['udp-over-tcp'];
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
        return outbound;
    }

    if (type === 'vmess') {
        const outbound = {
            tag,
            type: 'vmess',
            server,
            server_port: serverPort,
            uuid: proxy.uuid || '',
            security: proxy.cipher || 'auto',
            congestion_control: proxy['congestion-control'] || 'cubic',
            alter_id: Number.isFinite(Number(proxy.alterId)) ? Number(proxy.alterId) : 0,
        };

        const network = proxy.network || '';
        if (network === 'ws') {
            const wsOpts = proxy['ws-opts'] || proxy.wsOpts;
            outbound.transport = {
                type: 'ws',
                path: wsOpts?.path || '/',
                headers: wsOpts?.headers || {},
            };
        } else if (network === 'grpc') {
            const grpcOpts = proxy['grpc-opts'] || proxy.grpcOpts;
            outbound.transport = {
                type: 'grpc',
                service_name: grpcOpts?.['grpc-service-name'] || grpcOpts?.serviceName || 'grpc',
            };
        } else if (network === 'h2' || network === 'http') {
            const opts = proxy[`${network}-opts`] || proxy[`${network}Opts`];
            outbound.transport = {
                // h2 是 Clash 的叫法，sing-box 里对应 http
                type: 'http',
                host: opts?.host ? (Array.isArray(opts.host) ? opts.host : [opts.host]) : [],
                path: opts?.path || '/',
            };
        }

        if (proxy.tls || proxy.sni || proxy.servername) {
            outbound.tls = {
                enabled: true,
                server_name: proxy.servername ?? proxy.sni ?? server,
                insecure: proxy['skip-cert-verify'] === true || proxy.skipCertVerify === true,
            };
            if (proxy.alpn)
                outbound.tls.alpn = Array.isArray(proxy.alpn) ? proxy.alpn : [proxy.alpn];
        }
        return outbound;
    }

    if (type === 'vless') {
        const outbound = {
            tag,
            type: 'vless',
            server,
            server_port: serverPort,
            uuid: proxy.uuid || '',
        };
        if (proxy.flow) outbound.flow = proxy.flow;

        const network = proxy.network || '';
        if (network === 'ws') {
            const wsOpts = proxy['ws-opts'] || proxy.wsOpts;
            outbound.transport = {
                type: 'ws',
                path: wsOpts?.path || '/',
                headers: wsOpts?.headers || {},
            };
        } else if (network === 'grpc') {
            const grpcOpts = proxy['grpc-opts'] || proxy.grpcOpts;
            outbound.transport = {
                type: 'grpc',
                service_name: grpcOpts?.['grpc-service-name'] || grpcOpts?.serviceName || 'grpc',
            };
        } else if (network === 'httpupgrade') {
            const httpupgradeOpts = proxy['httpupgrade-opts'] || proxy.httpupgradeOpts;
            outbound.transport = {
                type: 'httpupgrade',
                path: httpupgradeOpts?.path || '/',
                host: httpupgradeOpts?.host || '',
            };
        } else if (network === 'h2' || network === 'http') {
            const opts = proxy[`${network}-opts`] || proxy[`${network}Opts`];
            outbound.transport = {
                // h2 是 Clash 的叫法，sing-box 里对应 http
                type: 'http',
                host: opts?.host ? (Array.isArray(opts.host) ? opts.host : [opts.host]) : [],
                path: opts?.path || '/',
            };
        }

        if (proxy.tls || proxy.sni || proxy.servername) {
            outbound.tls = {
                enabled: true,
                server_name: proxy.servername ?? proxy.sni ?? server,
                insecure: proxy['skip-cert-verify'] === true || proxy.skipCertVerify === true,
            };

            const fingerprint = proxy['client-fingerprint'] || proxy.clientFingerprint || proxy.fp;
            if (fingerprint) {
                outbound.tls.utls = {
                    enabled: true,
                    fingerprint: fingerprint,
                };
            }

            const realityOpts = proxy['reality-opts'] || proxy.realityOpts;
            if (realityOpts) {
                outbound.tls.reality = {
                    enabled: true,
                    public_key: realityOpts['public-key'] || realityOpts.publicKey || '',
                    short_id: realityOpts['short-id'] || realityOpts.shortId || '',
                };
                if (realityOpts['spider-x'] || realityOpts.spiderX) {
                    outbound.tls.reality.spider_x = realityOpts['spider-x'] || realityOpts.spiderX;
                }
            }
        }
        return outbound;
    }

    if (type === 'hysteria2' || type === 'hy2') {
        return {
            tag,
            type: 'hysteria2',
            server,
            server_port: serverPort,
            password: proxy.password || '',
            tls: {
                enabled: true,
                server_name: proxy.servername ?? proxy.sni ?? server,
                insecure: proxy['skip-cert-verify'] === true || proxy.skipCertVerify === true,
            },
        };
    }

    if (type === 'tuic') {
        const outbound = {
            tag,
            type: 'tuic',
            server,
            server_port: serverPort,
            uuid: proxy.uuid || '',
            password: proxy.password || '',
            tls: {
                enabled: true,
                server_name: proxy.servername ?? proxy.sni ?? server,
                insecure: proxy['skip-cert-verify'] === true || proxy.skipCertVerify === true,
            },
        };
        if (proxy.alpn) outbound.tls.alpn = Array.isArray(proxy.alpn) ? proxy.alpn : [proxy.alpn];
        const congestionControl =
            proxy['congestion-control'] || proxy['congestion-controller'] || proxy.congestion;
        if (congestionControl) outbound.congestion_control = congestionControl;
        // sing-box TUIC schema has no udp_relay_mode field.
        if (proxy['udp-over-stream'] !== undefined)
            outbound.udp_over_stream = Boolean(proxy['udp-over-stream']);
        if (proxy['zero-rtt-handshake'] !== undefined || proxy['reduce-rtt'] !== undefined) {
            outbound.zero_rtt_handshake = Boolean(
                proxy['zero-rtt-handshake'] ?? proxy['reduce-rtt']
            );
        }
        if (proxy.heartbeat) outbound.heartbeat = String(proxy.heartbeat);
        if (proxy.network) outbound.network = proxy.network;
        return outbound;
    }

    if (type === 'wireguard') {
        return {
            tag,
            type: 'wireguard',
            server,
            server_port: serverPort,
            local_address: Array.isArray(proxy.ip) ? proxy.ip : proxy.ip ? [proxy.ip] : [],
            private_key: proxy['private-key'] || '',
            peer_public_key: proxy['public-key'] || '',
            pre_shared_key: proxy['preshared-key'] || '',
        };
    }

    // anytls 在内置生成器里已支持，模板路径不认会在 sing-box 输出里静默丢节点
    if (type === 'anytls') {
        return {
            tag,
            type: 'anytls',
            server,
            server_port: serverPort,
            password: proxy.password || '',
            tls: {
                enabled: true,
                server_name: proxy.servername ?? proxy.sni ?? server,
                insecure: proxy['skip-cert-verify'] === true || proxy.skipCertVerify === true,
            },
        };
    }

    return null;
}

function mapGroupType(type) {
    const normalized = String(type || '').toLowerCase();
    if (normalized === 'select') return 'selector';
    if (normalized === 'url-test') return 'urltest';
    // fallback 语义最接近按可用性择优，与内置生成器的映射保持一致
    if (normalized === 'fallback') return 'urltest';
    if (normalized === 'load-balance') return 'selector';
    return 'selector';
}

// urltest 组的成员只留节点和策略组：与 Clash / Surge 等渲染器一致，DIRECT / REJECT 不参与测速
function keepsUrltestMember(member) {
    return !['DIRECT', 'REJECT', 'REJECT-DROP', 'PASS'].includes(String(member).toUpperCase());
}

function buildGroupOutbound(group, members) {
    const mappedType = mapGroupType(group.type);
    const outbound = {
        tag: sanitizeTag(group.name),
        type: mappedType,
        outbounds: members,
    };

    if (mappedType === 'urltest') {
        outbound.url = group.options?.url || 'http://www.gstatic.com/generate_204';
        outbound.interval = `${group.options?.interval || 300}s`;
    } else {
        // default 只属于 selector：urltest 带上它会因未知字段被 sing-box 拒绝
        outbound.default = members[0];
    }

    return outbound;
}

// 拿不到任何可用成员时的兜底：DNS 出口与 AI 分组拒绝，其余直连，与内置生成器的 pruneProxyGroups 一致
function fallbackMemberFor(group) {
    const name = String(group.name || '');
    return name.startsWith('🤖') || name === DNS_PROXY_GROUP ? 'REJECT' : 'DIRECT';
}

/**
 * 渲染策略组，并保证没有悬空引用。
 * 组一律保留、不剔除：引用它的规则和 DNS detour 才不会落空。解析后没有任何可用成员的组
 * 用兜底成员顶替。
 */
function resolveGroupOutbounds(groups, proxyOutbounds) {
    const fixedTags = new Set(['DIRECT', 'REJECT', ...proxyOutbounds.map((item) => item.tag)]);
    const pending = groups.filter(
        (group) => Array.isArray(group.members) && group.members.length > 0
    );
    const knownTags = new Set([...fixedTags, ...pending.map((group) => sanitizeTag(group.name))]);
    const resolvedMembers = new Map(
        pending.map((group) => {
            const mappedType = mapGroupType(group.type);
            const members = group.members
                .filter(Boolean)
                // 成员必须是真实存在的出站：悬空引用会让 sing-box 拒绝启动整份配置
                .map((member) =>
                    String(member).toUpperCase() === 'REJECT-DROP' ? 'REJECT' : member
                )
                .filter(
                    (member) =>
                        knownTags.has(member) &&
                        (mappedType !== 'urltest' || keepsUrltestMember(member))
                );
            return [sanitizeTag(group.name), members];
        })
    );

    // 自底向上找出最终能落到节点或内置出站的组：只互相引用的组不算，避免成环
    const grounded = new Set();
    let grew = true;
    while (grew) {
        grew = false;
        for (const [tag, members] of resolvedMembers) {
            if (grounded.has(tag)) continue;
            if (members.some((member) => fixedTags.has(member) || grounded.has(member))) {
                grounded.add(tag);
                grew = true;
            }
        }
    }

    return pending.map((group) => {
        const tag = sanitizeTag(group.name);
        return buildGroupOutbound(
            group,
            grounded.has(tag) ? resolvedMembers.get(tag) : [fallbackMemberFor(group)]
        );
    });
}

/**
 * 规则只能指向这份配置里真实存在的出站。模板里写了不存在的策略、或 sing-box 不支持的节点时，
 * 丢弃这条规则：悬空引用会让 sing-box 拒绝整份配置。
 */
function resolveRuleOutbound(rule, knownOutbounds) {
    if (typeof rule?.outbound !== 'string') return rule;
    const outbound = rule.outbound.toUpperCase() === 'REJECT-DROP' ? 'REJECT' : rule.outbound;
    if (!knownOutbounds.has(outbound)) {
        console.warn(
            `[Template Renderer][sing-box] 规则指向不存在的出站，已丢弃: ${rule.outbound}`
        );
        return null;
    }
    return outbound === rule.outbound ? rule : { ...rule, outbound };
}

function mapRuleToSingbox(rule) {
    const type = String(rule.type || '').toLowerCase();
    if (type === 'rule-set') {
        return {
            rule_set: sanitizeTag(`${rule.policy}_${rule.value}`),
            outbound: rule.policy,
        };
    }
    if (type === 'geoip') {
        const value = String(rule.value || 'cn').toLowerCase();
        return {
            rule_set: [`geoip-${value}`],
            outbound: rule.policy,
        };
    }
    if (type === 'geosite') {
        const value = String(rule.value || 'cn').toLowerCase();
        return {
            rule_set: [`geosite-${value}`],
            outbound: rule.policy,
        };
    }
    if (type === 'match' || type === 'final') {
        return {
            outbound: rule.policy,
        };
    }
    if (type === 'domain-suffix') {
        return {
            domain_suffix: [rule.value],
            outbound: rule.policy,
        };
    }
    if (type === 'domain-keyword') {
        return {
            domain_keyword: [rule.value],
            outbound: rule.policy,
        };
    }
    return null;
}

function detectRuleSetFormat(url) {
    const raw = String(url || '')
        .trim()
        .toLowerCase();
    if (!raw) return 'source';
    return raw.endsWith('.srs') ? 'binary' : 'source';
}

function buildRuleSets(
    rules,
    { isChinaClient = false, singboxLegacy = false, downloadDetour = DNS_PROXY_GROUP } = {}
) {
    const remoteRuleSets = rules
        .filter(
            (rule) =>
                String(rule.type || '').toLowerCase() === 'rule-set' && rule.source === 'remote'
        )
        .map((rule) => ({
            tag: sanitizeTag(`${rule.policy}_${rule.value}`),
            type: 'remote',
            format: detectRuleSetFormat(rule.value),
            url: pinRemoteRuleUrl(rule.value, { isChinaClient }),
            update_interval: '24h',
            ...(singboxLegacy
                ? { download_detour: downloadDetour }
                : { http_client: { detour: downloadDetour } }),
        }));

    const implicitRuleSets = [];
    const seen = new Set();

    rules.forEach((rule) => {
        const type = String(rule.type || '').toLowerCase();
        if (type === 'geoip' || type === 'geosite') {
            const value = String(rule.value || 'cn').toLowerCase();
            const tag = `${type}-${value}`;
            if (!seen.has(tag)) {
                seen.add(tag);
                implicitRuleSets.push({
                    tag,
                    type: 'remote',
                    format: 'binary',
                    url:
                        type === 'geoip'
                            ? pinRemoteRuleUrl(
                                  `https://raw.githubusercontent.com/SagerNet/sing-geoip/rule-set/geoip-${value}.srs`
                              )
                            : pinRemoteRuleUrl(
                                  `https://raw.githubusercontent.com/SagerNet/sing-geosite/rule-set/geosite-${value}.srs`
                              ),
                    update_interval: '24h',
                    ...(singboxLegacy
                        ? { download_detour: downloadDetour }
                        : { http_client: { detour: downloadDetour } }),
                });
            }
        }
    });

    return [...remoteRuleSets, ...implicitRuleSets];
}

export function renderSingboxFromTemplateModel(model, options = {}) {
    const normalizedModel = normalizeUnifiedTemplateModel(model);
    const nodeList = typeof options.nodeList === 'string' ? options.nodeList : '';
    const proxyUrls = nodeList
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line && !line.startsWith('#'));
    const proxies =
        Array.isArray(normalizedModel.proxies) && normalizedModel.proxies.length > 0
            ? normalizedModel.proxies
            : urlsToClashProxies(proxyUrls);
    const proxyOutbounds = proxies.map(buildOutbound).filter(Boolean);
    const groupOutbounds = resolveGroupOutbounds(normalizedModel.groups, proxyOutbounds);
    const knownOutbounds = new Set([
        'DIRECT',
        'REJECT',
        ...proxyOutbounds.map((item) => item.tag),
        ...groupOutbounds.map((item) => item.tag),
    ]);
    // DNS 出口组在模板里声明了却没有成员时不渲染，此时 DNS 与规则集改为直连
    const detour = knownOutbounds.has(DNS_PROXY_GROUP) ? DNS_PROXY_GROUP : 'DIRECT';
    const ruleSetObjects = [
        getSingboxDnsRuleSet(options),
        ...buildRuleSets(normalizedModel.rules, {
            isChinaClient: options.isChinaClient,
            downloadDetour: detour,
            singboxLegacy: options.singboxLegacy,
        }).filter((ruleSet) => ruleSet.tag !== SINGBOX_CN_RULE_SET),
    ];
    // 首条为域名嗅探：还原硬编码 IP 直连流量的真实域名后再进入模板分流规则
    const routeRules = [
        SINGBOX_SNIFF_RULE,
        ...normalizedModel.rules
            .map(mapRuleToSingbox)
            .map((rule) => resolveRuleOutbound(rule, knownOutbounds))
            .filter(Boolean),
    ];
    // final 必须指向仍然存在的策略组
    const defaultOutbound =
        groupOutbounds.find((group) => group.tag !== DNS_PROXY_GROUP)?.tag || 'DIRECT';
    const dnsConfig = buildSingboxDnsConfig(normalizedModel.settings?.customDnsOverride, {
        mode: normalizedModel.settings?.dnsMode,
        proxyGroup: detour,
    });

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
            ...proxyOutbounds,
            ...groupOutbounds,
        ],
        route: {
            auto_detect_interface: true,
            default_domain_resolver: dnsConfig.servers[0]?.tag || 'dns-cn-1',
            final: defaultOutbound,
            rule_set: ruleSetObjects,
            rules: routeRules,
        },
    };

    return JSON.stringify(config, null, 2) + '\n';
}
