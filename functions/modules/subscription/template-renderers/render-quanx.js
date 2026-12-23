import { urlsToClashProxies } from '../../../utils/url-to-clash.js';
import { normalizeUnifiedTemplateModel } from '../template-model.js';
import { pinRemoteRuleUrl } from '../builtin-rules-provider.js';

function buildProxyLine(proxy) {
    const type = String(proxy.type || '').toLowerCase();
    const name = proxy.name || 'Untitled';
    const server = proxy.server;
    const port = proxy.port;
    if (!server || !port) return null;

    if (type === 'trojan') {
        const extras = [];
        if (proxy.network === 'ws') {
            extras.push('obfs=ws');
            const wsOpts = proxy['ws-opts'] || proxy.wsOpts;
            if (wsOpts?.path) extras.push(`obfs-uri=${wsOpts.path}`);
            if (wsOpts?.headers?.Host) extras.push(`obfs-host=${wsOpts.headers.Host}`);
        } else {
            extras.push('over-tls=true');
        }
        const sni = proxy.servername ?? proxy.sni;
        if (sni !== undefined) extras.push(`tls-host=${sni}`);
        if (proxy['skip-cert-verify'] === true || proxy.skipCertVerify === true)
            extras.push('tls-verification=false');
        return `trojan=${server}:${port}, password=${proxy.password || ''}${extras.length ? `, ${extras.join(', ')}` : ''}, tag=${name}`;
    }
    if (type === 'ss' || type === 'shadowsocks') {
        const extras = [];
        const plugin = proxy.plugin || '';
        const opts = proxy['plugin-opts'] || proxy.pluginOpts || {};
        if ((plugin === 'obfs-local' || plugin === 'obfs') && (opts.mode || proxy.obfs)) {
            extras.push(`obfs=${proxy.obfs || opts.mode}`);
            if (proxy['obfs-host'] || opts.host)
                extras.push(`obfs-host=${proxy['obfs-host'] || opts.host}`);
        } else if (plugin === 'v2ray-plugin' || opts.mode === 'websocket') {
            extras.push(opts.tls || opts.mode === 'websocket-tls' ? 'obfs=wss' : 'obfs=ws');
            if (opts.path) extras.push(`obfs-uri=${opts.path}`);
            if (opts.host) extras.push(`obfs-host=${opts.host}`);
        }
        if (proxy.udp) extras.push('udp-relay=true');
        return `shadowsocks=${server}:${port}, method=${proxy.cipher || 'aes-128-gcm'}, password=${proxy.password || ''}${extras.length ? `, ${extras.join(', ')}` : ''}, tag=${name}`;
    }
    if (type === 'vmess') {
        const extras = [];
        const sni = proxy.servername ?? proxy.sni;
        const hasTlsLayer = proxy.tls || sni !== undefined;
        if (proxy.network === 'ws') {
            extras.push(hasTlsLayer ? 'obfs=wss' : 'obfs=ws');
            const wsOpts = proxy['ws-opts'] || proxy.wsOpts;
            if (wsOpts?.path) extras.push(`obfs-uri=${wsOpts.path}`);
            if (wsOpts?.headers?.Host) extras.push(`obfs-host=${wsOpts.headers.Host}`);
            else if (sni !== undefined) extras.push(`obfs-host=${sni}`);
        } else {
            if (hasTlsLayer) extras.push('over-tls=true');
            if (sni !== undefined) extras.push(`tls-host=${sni}`);
        }
        if (proxy['skip-cert-verify'] === true || proxy.skipCertVerify === true)
            extras.push('tls-verification=false');
        return `vmess=${server}:${port}, method=${normalizeQxVmessMethod(proxy.cipher)}, password=${proxy.uuid || ''}${extras.length ? `, ${extras.join(', ')}` : ''}, tag=${name}`;
    }
    if (type === 'vless') {
        const extras = ['method=none'];
        const transport = proxy.network || 'tcp';
        const isReality = proxy.security === 'reality' || !!proxy['reality-opts'];
        const hasTlsLayer = proxy.tls || isReality;
        const hostValue = proxy.sni ?? proxy.servername;

        if (transport === 'ws' || proxy['ws-opts']) {
            extras.push(hasTlsLayer ? 'obfs=wss' : 'obfs=ws');
            const wsOpts = proxy['ws-opts'] || proxy.wsOpts;
            if (wsOpts?.headers?.Host) extras.push(`obfs-host=${wsOpts.headers.Host}`);
            else if (hostValue !== undefined) extras.push(`obfs-host=${hostValue}`);
            if (wsOpts?.path) extras.push(`obfs-uri=${wsOpts.path}`);
        } else if (transport === 'grpc' || proxy['grpc-opts']) {
            extras.push(hasTlsLayer ? 'obfs=over-tls' : 'obfs=grpc');
            if (hostValue !== undefined) extras.push(`obfs-host=${hostValue}`);
            const grpcOpts = proxy['grpc-opts'] || proxy.grpcOpts;
            if (!hasTlsLayer && grpcOpts?.['grpc-service-name'])
                extras.push(`obfs-uri=${grpcOpts['grpc-service-name']}`);
        } else if (transport === 'xhttp' || proxy['xhttp-opts']) {
            extras.push(hasTlsLayer ? 'obfs=over-tls' : 'obfs=http');
            const xhttpOpts = proxy['xhttp-opts'] || proxy.xhttpOpts;
            if (xhttpOpts?.host) extras.push(`obfs-host=${xhttpOpts.host}`);
            else if (hostValue !== undefined) extras.push(`obfs-host=${hostValue}`);
            if (!hasTlsLayer && xhttpOpts?.path) extras.push(`obfs-uri=${xhttpOpts.path}`);
        } else if (hasTlsLayer) {
            extras.push('obfs=over-tls');
            if (hostValue !== undefined) extras.push(`obfs-host=${hostValue}`);
        }

        if (isReality) {
            const realityOpts = proxy['reality-opts'] || {};
            if (realityOpts['public-key'])
                extras.push(`reality-base64-pubkey=${realityOpts['public-key']}`);
            if (realityOpts['short-id'])
                extras.push(`reality-hex-shortid=${realityOpts['short-id']}`);
        }
        if (proxy.flow) extras.push(`vless-flow=${proxy.flow}`);
        if (proxy['skip-cert-verify'] === true || proxy.skipCertVerify === true)
            extras.push('tls-verification=false');
        return `vless=${server}:${port}, password=${proxy.uuid || ''}${extras.length ? `, ${extras.join(', ')}` : ''}, tag=${name}`;
    }
    if (type === 'http' || type === 'https') {
        const extras = [];
        const sni = proxy.servername ?? proxy.sni;
        if (type === 'https') extras.push('over-tls=true');
        if (sni !== undefined) extras.push(`tls-host=${sni}`);
        return `http=${server}:${port}, username=${proxy.username || ''}, password=${proxy.password || ''}${extras.length ? `, ${extras.join(', ')}` : ''}, tag=${name}`;
    }
    if (type === 'hysteria2' || type === 'hy2') {
        // Quantumult X rejects the Hysteria2 server syntax emitted by MiSub; omit it
        // from rendered QuanX templates rather than breaking the entire import.
        return null;
    }
    if (type === 'tuic') {
        const extras = [];
        if (proxy.uuid) extras.push(proxy.uuid || '');
        if (proxy.password) extras.push(proxy.password || '');
        const sni = proxy.servername ?? proxy.sni;
        if (sni !== undefined) extras.push(`sni=${sni}`);
        const congestionControl = proxy['congestion-control'] || proxy['congestion-controller'];
        if (congestionControl) extras.push(`congestion-controller=${congestionControl}`);
        if (proxy['udp-relay-mode']) extras.push(`udp-relay=${proxy['udp-relay-mode']}`);
        if (proxy.alpn) {
            const alpn = Array.isArray(proxy.alpn) ? proxy.alpn.join(',') : proxy.alpn;
            extras.push(`alpn=${alpn}`);
        }
        if (proxy['skip-cert-verify'] === true || proxy.skipCertVerify === true)
            extras.push('tls-verification=false');
        return `tuic=${server}:${port}, ${extras.join(', ')}, tag=${name}`;
    }
    if (type === 'anytls') {
        const extras = [`password=${proxy.password || ''}`];
        extras.push('over-tls=true');

        if (proxy['skip-cert-verify'] === true || proxy.skipCertVerify === true) {
            extras.push('tls-verification=false');
        } else {
            extras.push('tls-verification=true');
        }

        const sni = proxy.servername ?? proxy.sni;
        if (sni !== undefined) {
            extras.push(`tls-host=${sni}`);
        }

        if (proxy.security === 'reality' || proxy['reality-opts']) {
            const realityOpts = proxy['reality-opts'] || {};
            if (realityOpts['public-key'])
                extras.push(`reality-base64-pubkey=${realityOpts['public-key']}`);
            if (realityOpts['short-id'])
                extras.push(`reality-hex-shortid=${realityOpts['short-id']}`);
        }

        extras.push(`fast-open=${proxy.tfo ? 'true' : 'false'}`);
        extras.push(`udp-relay=${proxy.udp ? 'true' : 'false'}`);

        return `anytls=${server}:${port}, ${extras.join(', ')}, tag=${name}`;
    }
    return null;
}

function buildPolicyLine(group) {
    const type = String(group.type || 'select').toLowerCase();
    const rawMembers = Array.isArray(group.members) ? group.members.filter(Boolean) : [];
    const members = (
        ['url-test', 'fallback', 'load-balance'].includes(type)
            ? rawMembers.filter(
                  (member) =>
                      !['DIRECT', 'REJECT', 'REJECT-DROP', 'PASS'].includes(
                          String(member).toUpperCase()
                      )
              )
            : rawMembers
    ).join(', ');
    const tolerance = group.options?.tolerance || 50;
    const interval = group.options?.interval || 300;

    if (type === 'url-test' || type === 'url-latency-benchmark') {
        return `url-latency-benchmark=${group.name}, ${members}, check-interval=${interval}, tolerance=${tolerance}`;
    }
    if (type === 'fallback' || type === 'available') {
        return `available=${group.name}, ${members}`;
    }
    if (type === 'load-balance') {
        // Quantumult X round-robin/load-balance isn't natively identical, but 'available' or 'static' is usually the fallback.
        // Or we can just fallback to static
        return `static=${group.name}, ${members}`;
    }
    return `static=${group.name}, ${members}`;
}

function buildRuleLine(rule) {
    const type = String(rule.type || '').toUpperCase();
    if (!type) return null;
    if (type === 'RULE-SET') return null; // Remote rules moved to filter_remote
    if (type === 'MATCH' || type === 'FINAL') return `FINAL,${rule.policy}`;
    if (type === 'GEOIP') return `GEOIP,${rule.value || 'CN'},${rule.policy}`;
    return `${type},${rule.value},${rule.policy}`;
}

function normalizeQxVmessMethod(method) {
    const normalized = String(method || '')
        .trim()
        .toLowerCase();
    if (!normalized || normalized === 'auto') return 'none';
    return normalized;
}

export function renderQuanxFromTemplateModel(model, options = {}) {
    const { isChinaClient = false } = options;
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

    // Extraction of remote rules for Quantumult X
    const remoteRules = normalizedModel.rules.filter(
        (r) => String(r.type).toUpperCase() === 'RULE-SET' && r.value.startsWith('http')
    );
    const filterRemoteLines = remoteRules.map(
        (r) =>
            `filter_remote, ${pinRemoteRuleUrl(r.value, { isChinaClient })}, tag=${r.policy}, force-policy=${r.policy}, update-interval=86400, enabled=true`
    );
    const localRules = normalizedModel.rules.filter((r) => !remoteRules.includes(r));

    return [
        '[general]',
        '; 监听端口',
        'network_check_url=http://www.gstatic.com/generate_204',
        'server_check_url=http://www.gstatic.com/generate_204',
        '',
        '[dns]',
        'no-ipv6',
        'server = 223.5.5.5',
        'server = 114.114.114.114',
        '',
        '[server_local]',
        ...proxies.map(buildProxyLine).filter(Boolean),
        '',
        '[policy]',
        ...normalizedModel.groups
            .filter((group) => Array.isArray(group.members) && group.members.length > 0)
            .map(buildPolicyLine)
            .filter(Boolean),
        '',
        '[filter_remote]',
        ...filterRemoteLines,
        '',
        '[filter_local]',
        ...localRules.map(buildRuleLine).filter(Boolean),
        '',
    ].join('\n');
}
