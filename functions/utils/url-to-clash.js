/**
 * 支持特殊参数：dialer-proxy、reality-opts 等
 */

import { extractNodeMetadata } from '../modules/utils/metadata-extractor.js';
import { isLocalProxyEndpoint } from './node-utils.js';
import { parseXhttpExtra, applyDownloadInheritanceGuard } from './xhttp-extra.js';

const VIRTUAL_INFO_NODE_PASSWORD = '00000000-0000-0000-0000-000000000000';

function isVirtualInfoProxy(proxy) {
    if (!proxy || typeof proxy !== 'object') return false;

    const type = String(proxy.type || '').toLowerCase();
    const server = String(proxy.server || '')
        .trim()
        .toLowerCase();
    const password = String(proxy.password || '').trim();
    const name = String(proxy.name || '').trim();

    return (
        type === 'trojan' &&
        server === '127.0.0.1' &&
        Number(proxy.port) === 443 &&
        password === VIRTUAL_INFO_NODE_PASSWORD &&
        /(?:流量剩余|到期时间|您的订阅已到期)/.test(name)
    );
}

/**
 * 解析 URL 查询参数
 * @param {string} url - 节点 URL
 * @returns {URLSearchParams} 查询参数对象
 */
function parseQueryParams(url) {
    const queryIndex = url.indexOf('?');
    if (queryIndex === -1) return new URLSearchParams();

    const hashIndex = url.indexOf('#');
    const queryString =
        hashIndex > queryIndex
            ? url.substring(queryIndex + 1, hashIndex)
            : url.substring(queryIndex + 1);

    return new URLSearchParams(queryString);
}

/**
 * 从 URL 提取节点名称
 * @param {string} url - 节点 URL
 * @returns {string} 节点名称
 */
function extractName(url) {
    const hashIndex = url.lastIndexOf('#');
    if (hashIndex === -1) return '';
    try {
        return decodeURIComponent(url.substring(hashIndex + 1));
    } catch {
        return url.substring(hashIndex + 1);
    }
}

/**
 * Base64 解码支持 (处理 URL Safe)
 */
function base64Decode(str) {
    try {
        let normalized = str.replace(/-/g, '+').replace(/_/g, '/');
        while (normalized.length % 4) normalized += '=';
        return decodeURIComponent(escape(atob(normalized)));
    } catch {
        // 回退到纯 atob
        try {
            return atob(str.replace(/-/g, '+').replace(/_/g, '/'));
        } catch {
            return str;
        }
    }
}

/**
 * 解析服务器和端口
 * @param {string} hostPort - host:port 字符串
 * @returns {{server: string, port: number}}
 */
function parseHostPort(hostPort) {
    // 处理 IPv6: [::1]:port
    if (hostPort.startsWith('[')) {
        const closeBracket = hostPort.indexOf(']');
        if (closeBracket !== -1) {
            const server = hostPort.substring(1, closeBracket);
            const after = hostPort.substring(closeBracket + 1);
            const port = after.startsWith(':') ? parseInt(after.substring(1)) : 443;
            return { server, port };
        }
    }

    const parts = hostPort.split(':');
    if (parts.length > 2 && parts[0] === '') {
        const port = parseInt(parts[parts.length - 1]) || 443;
        return { server: parts.slice(0, -1).join(':'), port };
    }
    return {
        server: parts[0],
        port: parseInt(parts[1]) || 443,
    };
}

/**
 * 将 VLESS URL 转换为 Clash 代理对象
 * @param {string} url - VLESS URL
 * @returns {Object|null} Clash 代理对象
 */
function parseVlessUrl(url) {
    try {
        // vless://uuid@server:port?params#name
        const body = url.substring(8); // 去掉 vless://
        const atIndex = body.indexOf('@');
        if (atIndex === -1) return null;

        const uuid = body.substring(0, atIndex);

        // 解析 server:port
        let serverPart = body.substring(atIndex + 1);
        const queryIndex = serverPart.indexOf('?');
        const hashIndex = serverPart.indexOf('#');

        if (queryIndex !== -1) {
            serverPart = serverPart.substring(0, queryIndex);
        } else if (hashIndex !== -1) {
            serverPart = serverPart.substring(0, hashIndex);
        }

        if (/^[0-9a-f:]+$/i.test(serverPart) && serverPart.split(':').length > 2) {
            const lastColon = serverPart.lastIndexOf(':');
            serverPart = `[${serverPart.slice(0, lastColon)}]:${serverPart.slice(lastColon + 1)}`;
        }

        const { server, port } = parseHostPort(serverPart);
        const params = parseQueryParams(url);
        const name = extractName(url);

        const proxy = {
            name: name || `VLESS-${server}`,
            type: 'vless',
            server,
            port,
            uuid,
        };

        if (params.has('encryption')) {
            proxy.encryption = params.get('encryption');
        }

        // 网络类型
        const network = params.get('type') || 'tcp';
        if (network !== 'tcp') {
            proxy.network = network;
        }

        // WebSocket 配置
        if (network === 'ws') {
            const wsOpts = {};
            if (params.get('path')) wsOpts.path = params.get('path');
            if (params.get('host')) {
                wsOpts.headers = { Host: params.get('host') };
            }
            if (Object.keys(wsOpts).length > 0) {
                proxy['ws-opts'] = wsOpts;
            }
        }

        // H2 (HTTP/2) 配置：path / host 与 ws 同名参数，格式与 vmess 解析保持一致
        if (network === 'h2') {
            const h2Opts = {};
            if (params.get('path')) h2Opts.path = params.get('path');
            if (params.get('host')) {
                h2Opts.host = params
                    .get('host')
                    .split(',')
                    .map((host) => host.trim())
                    .filter(Boolean);
            }
            if (Object.keys(h2Opts).length > 0) {
                proxy['h2-opts'] = h2Opts;
            }
        }

        // xHTTP 配置
        if (network === 'xhttp') {
            const xhttpOpts = {};

            const path = params.get('xhttp-path') || params.get('path');

            const host = params.get('xhttp-host') || params.get('host') || params.get('sni');

            if (path) {
                xhttpOpts.path = path;
            }

            if (host) {
                xhttpOpts.host = host;

                // 保留 MiSub 原有逻辑
                xhttpOpts.headers = {
                    Host: host,
                };
            }

            // XHTTP mode
            if (params.get('mode')) {
                xhttpOpts.mode = params.get('mode');
            }

            const extraParam = params.get('extra');
            if (extraParam) {
                try {
                    const extraFields = parseXhttpExtra(JSON.parse(extraParam));
                    const { headers: extraHeaders, ...rest } = extraFields;
                    Object.assign(xhttpOpts, rest);
                    // URL 的 host 参数是分享链接的显式声明，优先级高于 extra 里的同名头；
                    // HTTP 头名大小写不敏感，小写 host 也要让位，避免同一头出现两份。
                    if (extraHeaders) {
                        const mergedHeaders = { ...extraHeaders };
                        if (xhttpOpts.headers?.Host) {
                            for (const key of Object.keys(mergedHeaders)) {
                                if (key.toLowerCase() === 'host') {
                                    delete mergedHeaders[key];
                                }
                            }
                        }
                        xhttpOpts.headers = { ...mergedHeaders, ...(xhttpOpts.headers || {}) };
                    }
                } catch (e) {
                    // extra 非法时不能让整个订阅转换失败。
                    console.warn('[MiSub] XHTTP extra 参数解析失败:', e);
                }
            }

            if (Object.keys(xhttpOpts).length > 0) {
                proxy['xhttp-opts'] = xhttpOpts;
            }
        }

        // gRPC 配置
        if (network === 'grpc') {
            const grpcOpts = {};
            if (params.get('serviceName')) {
                grpcOpts['grpc-service-name'] = params.get('serviceName');
            }
            if (params.get('mode')) {
                grpcOpts['grpc-mode'] = params.get('mode');
            }
            if (Object.keys(grpcOpts).length > 0) {
                proxy['grpc-opts'] = grpcOpts;
            }
        }

        // HTTPUpgrade 配置
        if (network === 'httpupgrade') {
            const httpupgradeOpts = {};
            if (params.get('path')) httpupgradeOpts.path = params.get('path');
            if (params.get('host')) httpupgradeOpts.host = params.get('host');
            if (Object.keys(httpupgradeOpts).length > 0) {
                proxy['httpupgrade-opts'] = httpupgradeOpts;
            }
        }

        // 安全配置
        const security = params.get('security') || 'none';

        if (security === 'reality') {
            proxy.tls = true;
            const realityOpts = {};
            if (params.get('pbk')) realityOpts['public-key'] = params.get('pbk');
            if (params.get('sid')) realityOpts['short-id'] = params.get('sid');
            if (params.get('spx')) realityOpts['spider-x'] = params.get('spx');
            const sxm =
                params.get('support-x25519mlkem768') ||
                params.get('support_x25519mlkem768') ||
                params.get('sxm');
            if (sxm === '0' || sxm === 'false') {
                // 显式禁用
            } else if (sxm === '1' || sxm === 'true') {
                realityOpts['support-x25519mlkem768'] = true;
            }
            if (Object.keys(realityOpts).length > 0) {
                proxy['reality-opts'] = realityOpts;
            }
        } else if (security === 'tls') {
            proxy.tls = true;
        }

        // Skip cert verify (统一支持 allowInsecure 和 insecure)
        if (params.get('allowInsecure') === '1' || params.get('insecure') === '1') {
            proxy['skip-cert-verify'] = true;
        }

        // SNI (支持 sni 和 peer 两种参数名，Shadowrocket 使用 peer)
        if (params.get('sni')) {
            proxy.servername = params.get('sni');
            proxy.sni = params.get('sni');
        } else if (params.get('peer')) {
            proxy.servername = params.get('peer');
            proxy.sni = params.get('peer');
        }

        // Fingerprint
        if (params.get('fp')) {
            proxy['client-fingerprint'] = params.get('fp');
        }

        // Flow (XTLS)
        if (params.get('flow')) {
            proxy.flow = params.get('flow');
        }

        // VLESS Encryption（mlkem768x25519plus）
        const encryption = params.get('encryption');
        if (encryption && encryption !== 'none') {
            proxy.encryption = encryption;
        }

        // ALPN
        if (params.get('alpn')) {
            proxy.alpn = params.get('alpn').split(',');
        }

        // [重要] dialer-proxy 链式代理
        if (params.get('dp')) {
            proxy['dialer-proxy'] = params.get('dp');
        }

        const xhttpOpts = proxy['xhttp-opts'];
        if (xhttpOpts) {
            const upstreamPublicKey = proxy['reality-opts'] && proxy['reality-opts']['public-key'];
            applyDownloadInheritanceGuard(xhttpOpts, {
                upstreamReality: typeof upstreamPublicKey === 'string' && upstreamPublicKey !== '',
            });
        }

        return proxy;
    } catch (e) {
        console.error('解析 VLESS URL 失败:', e);
        return null;
    }
}

/**
 * 将 Trojan URL 转换为 Clash 代理对象
 * @param {string} url - Trojan URL
 * @returns {Object|null} Clash 代理对象
 */
function parseTrojanUrl(url) {
    try {
        // trojan://password@server:port?params#name
        const body = url.substring(9); // 去掉 trojan://
        const atIndex = body.indexOf('@');
        if (atIndex === -1) return null;

        let password = body.substring(0, atIndex);
        try {
            password = decodeURIComponent(password);
        } catch {}

        let serverPart = body.substring(atIndex + 1);
        const queryIndex = serverPart.indexOf('?');
        const hashIndex = serverPart.indexOf('#');

        if (queryIndex !== -1) {
            serverPart = serverPart.substring(0, queryIndex);
        } else if (hashIndex !== -1) {
            serverPart = serverPart.substring(0, hashIndex);
        }

        const { server, port } = parseHostPort(serverPart);
        const params = parseQueryParams(url);
        const name = extractName(url);

        const proxy = {
            name: name || `Trojan-${server}`,
            type: 'trojan',
            server,
            port,
            password,
        };

        // 网络类型
        const network = params.get('type') || 'tcp';
        if (network !== 'tcp') {
            proxy.network = network;
        }

        // WebSocket 配置
        if (network === 'ws') {
            const wsOpts = {};
            if (params.get('path')) wsOpts.path = params.get('path');
            if (params.get('host')) {
                wsOpts.headers = { Host: params.get('host') };
            }
            if (Object.keys(wsOpts).length > 0) {
                proxy['ws-opts'] = wsOpts;
            }
        }

        // H2 (HTTP/2) 配置：path / host 与 ws 同名参数，格式与 vmess 解析保持一致
        if (network === 'h2') {
            const h2Opts = {};
            if (params.get('path')) h2Opts.path = params.get('path');
            if (params.get('host')) {
                h2Opts.host = params
                    .get('host')
                    .split(',')
                    .map((host) => host.trim())
                    .filter(Boolean);
            }
            if (Object.keys(h2Opts).length > 0) {
                proxy['h2-opts'] = h2Opts;
            }
        }

        // gRPC 配置
        if (network === 'grpc') {
            const grpcOpts = {};
            if (params.get('serviceName'))
                grpcOpts['grpc-service-name'] = params.get('serviceName');
            if (params.get('mode')) grpcOpts['grpc-mode'] = params.get('mode');
            if (Object.keys(grpcOpts).length > 0) {
                proxy['grpc-opts'] = grpcOpts;
            }
        }

        // SNI (支持 sni 和 peer 两种参数名，Shadowrocket 使用 peer)
        if (params.get('sni')) {
            proxy.servername = params.get('sni');
            proxy.sni = params.get('sni');
        } else if (params.get('peer')) {
            proxy.servername = params.get('peer');
            proxy.sni = params.get('peer');
        }

        // Fingerprint
        if (params.get('fp')) {
            proxy['client-fingerprint'] = params.get('fp');
        }

        // Skip cert verify
        if (params.get('allowInsecure') === '1') {
            proxy['skip-cert-verify'] = true;
        }

        // [重要] dialer-proxy 链式代理
        if (params.get('dp')) {
            proxy['dialer-proxy'] = params.get('dp');
        }

        // Reality 配置 (支持 Trojan Reality)
        const security = params.get('security');
        if (security === 'reality') {
            proxy.tls = true;
            const realityOpts = {};
            if (params.get('pbk')) realityOpts['public-key'] = params.get('pbk');
            if (params.get('sid')) realityOpts['short-id'] = params.get('sid');
            if (params.get('spx')) realityOpts['spider-x'] = params.get('spx');
            const sxm =
                params.get('support-x25519mlkem768') ||
                params.get('support_x25519mlkem768') ||
                params.get('sxm');
            if (sxm === '0' || sxm === 'false') {
                // 显式禁用
            } else if (sxm === '1' || sxm === 'true') {
                realityOpts['support-x25519mlkem768'] = true;
            }
            if (Object.keys(realityOpts).length > 0) {
                proxy['reality-opts'] = realityOpts;
            }
        }

        return proxy;
    } catch (e) {
        console.error('解析 Trojan URL 失败:', e);
        return null;
    }
}

/**
 * 将 VMess URL 转换为 Clash 代理对象
 * @param {string} url - VMess URL
 * @returns {Object|null} Clash 代理对象
 */
function parseVmessUrl(url) {
    try {
        // vmess://base64(json)
        const base64Part = url.substring(8);

        // 标准化 Base64
        let normalized = base64Part.replace(/-/g, '+').replace(/_/g, '/');
        while (normalized.length % 4) normalized += '=';

        // 使用 TextDecoder 正确解码 UTF-8 内容
        const binaryString = atob(normalized);
        const bytes = new Uint8Array(binaryString.length);
        for (let i = 0; i < binaryString.length; i++) {
            bytes[i] = binaryString.charCodeAt(i);
        }
        const jsonStr = new TextDecoder('utf-8').decode(bytes);
        const config = JSON.parse(jsonStr);

        const proxy = {
            name: config.ps || `VMess-${config.add}`,
            type: 'vmess',
            server: config.add || config.host || config.sni || '',
            port: parseInt(config.port),
            uuid: config.id,
            alterId: parseInt(config.aid) || 0,
            cipher: config.scy || 'auto',
        };

        // 网络类型
        const network = config.net || 'tcp';
        if (network !== 'tcp') {
            proxy.network = network;
        }

        // WebSocket 配置
        if (network === 'ws') {
            const wsOpts = {};
            if (config.path) wsOpts.path = config.path;
            if (config.host) {
                wsOpts.headers = { Host: config.host };
            }
            if (Object.keys(wsOpts).length > 0) {
                proxy['ws-opts'] = wsOpts;
            }
        }

        // gRPC 配置
        if (network === 'grpc') {
            const grpcOpts = {};
            if (config.path) grpcOpts['grpc-service-name'] = config.path; // vmess json sometimes use path for serviceName
            if (config.host) grpcOpts['grpc-service-name'] = config.host;
            if (Object.keys(grpcOpts).length > 0) {
                proxy['grpc-opts'] = grpcOpts;
            }
        }

        // H2 (HTTP/2) 配置
        if (network === 'h2') {
            const h2Opts = {};
            if (config.path) h2Opts.path = config.path;
            if (config.host) h2Opts.host = config.host.split(',').map((h) => h.trim());
            if (Object.keys(h2Opts).length > 0) {
                proxy['h2-opts'] = h2Opts;
            }
        }

        // HTTP 配置
        if (network === 'http') {
            const httpOpts = {
                path: config.path || '/',
                headers: {
                    Host: config.host ? config.host.split(',').map((h) => h.trim()) : [],
                },
            };
            proxy['http-opts'] = httpOpts;
        }

        // QUIC 配置
        if (network === 'quic') {
            const quicOpts = {};
            if (config.type) quicOpts.header = { type: config.type };
            if (config.host) quicOpts.security = config.host;
            if (config.path) quicOpts.key = config.path;
            if (Object.keys(quicOpts).length > 0) {
                proxy['quic-opts'] = quicOpts;
            }
        }

        // TLS
        if (config.tls === 'tls' || config.tls === 'reality') {
            proxy.tls = true;
            if (config.sni) proxy.servername = config.sni;
            if (config.fp) proxy['client-fingerprint'] = config.fp;
            if (config.alpn)
                proxy.alpn = String(config.alpn)
                    .split(',')
                    .map((s) => s.trim());
        }

        // UDP
        // proxy.udp = true;

        return proxy;
    } catch (e) {
        console.error('解析 VMess URL 失败:', e);
        return null;
    }
}

/**
 * 解析 Shadowsocks 插件参数 (SIP002)
 * 格式: plugin-name;opt1=val1;opt2=val2
 */
function normalizeSsPluginOption(key, value) {
    if (key === 'mux') {
        if (value === '1' || value === 'true') return true;
        if (value === '0' || value === 'false') return false;
    }
    return value;
}

function parseSsPlugin(pluginStr) {
    if (!pluginStr) return null;
    // 插件参数内部通常用分号分隔
    const parts = pluginStr.split(';');
    const name = parts[0] === 'obfs-local' ? 'obfs' : parts[0];
    const opts = {};
    for (let i = 1; i < parts.length; i++) {
        const item = parts[i];
        if (!item) continue;
        const eqIndex = item.indexOf('=');
        if (eqIndex === -1) {
            // 布尔值标识位，例如 "tls"
            opts[item] = true;
        } else {
            let key = item.substring(0, eqIndex);
            if (name === 'obfs' && key === 'obfs') key = 'mode';
            if (name === 'obfs' && key === 'obfs-host') key = 'host';
            let val = item.substring(eqIndex + 1);
            // 处理 SIP002 转义：\= -> =, \; -> ;, \? -> ?
            val = val
                .replace(/\\=/g, '=')
                .replace(/\\;/g, ';')
                .replace(/\\\?/g, '?')
                .replace(/\\:/g, ':');
            // 尝试处理布尔值字符串
            if (val === 'true') val = true;
            if (val === 'false') val = false;
            opts[key] = normalizeSsPluginOption(key, val);
        }
    }
    return { name, opts };
}

/**
 * 将 Shadowsocks URL 转换为 Clash 代理对象
 * @param {string} url - Shadowsocks URL
 * @returns {Object|null} Clash 代理对象
 */
function parseSsUrl(url) {
    try {
        // ss://base64(method:password)@server:port#name
        // 或 ss://base64(method:password@server:port)#name
        // [SIP002] 格式支持插件：ss://userInfo@server:port?plugin=xxx#name
        let body = url.substring(5); // 去掉 ss://
        const name = extractName(url);
        const params = parseQueryParams(url);

        // 去掉 fragment
        const hashIndex = body.indexOf('#');
        if (hashIndex !== -1) body = body.substring(0, hashIndex);

        // 去掉 query 部分，保留核心 body 用于解析用户信息和服务器
        const queryIndex = body.indexOf('?');
        if (queryIndex !== -1) {
            body = body.substring(0, queryIndex);
        }

        let method, password, server, port;

        const atIndex = body.lastIndexOf('@');
        if (atIndex !== -1) {
            // SIP002 格式: base64(method:password)@server:port
            const userInfo = body.substring(0, atIndex);
            const serverPart = body.substring(atIndex + 1);

            // 解码 userInfo
            let decoded;
            try {
                let normalized = userInfo.replace(/-/g, '+').replace(/_/g, '/');
                while (normalized.length % 4) normalized += '=';
                decoded = atob(normalized);
            } catch {
                decoded = userInfo;
            }

            const colonIndex = decoded.indexOf(':');
            if (colonIndex !== -1) {
                method = decoded.substring(0, colonIndex);
                password = decoded.substring(colonIndex + 1);
            }

            const parsed = parseHostPort(serverPart);
            server = parsed.server;
            port = parsed.port;
        } else {
            // 旧格式: base64(method:password@server:port)
            let normalized = body.replace(/-/g, '+').replace(/_/g, '/');
            while (normalized.length % 4) normalized += '=';
            const decoded = atob(normalized);

            const atIdx = decoded.lastIndexOf('@');
            if (atIdx !== -1) {
                const userPart = decoded.substring(0, atIdx);
                const serverPart = decoded.substring(atIdx + 1);

                const colonIndex = userPart.indexOf(':');
                if (colonIndex !== -1) {
                    method = userPart.substring(0, colonIndex);
                    password = userPart.substring(colonIndex + 1);
                }

                const parsed = parseHostPort(serverPart);
                server = parsed.server;
                port = parsed.port;
            }
        }

        if (!method || !password || !server || !port) {
            return null;
        }

        const proxy = {
            name: name || `SS-${server}`,
            type: 'ss',
            server,
            port,
            cipher: method,
            password,
        };

        // [核心修复] 解析并补全插件信息
        const pluginStr = params.get('plugin');
        if (pluginStr) {
            const pluginDetails = parseSsPlugin(pluginStr);
            if (pluginDetails) {
                proxy.plugin = pluginDetails.name;
                proxy['plugin-opts'] = pluginDetails.opts;

                const obfsMode = params.get('obfs');
                const obfsHost = params.get('obfs-host');
                if (obfsMode) proxy['plugin-opts'].mode = obfsMode;
                if (obfsHost) proxy['plugin-opts'].host = obfsHost;

                // obfs 的 TLS 是混淆，不能生成普通 TLS 配置。
                if (
                    pluginDetails.name !== 'obfs' &&
                    (pluginDetails.opts.tls ||
                        pluginDetails.opts.mode?.includes('tls') ||
                        pluginDetails.opts.security === 'tls')
                ) {
                    proxy.tls = true;
                }
                // v2ray-plugin 的 host 是 WebSocket Host，可映射为 SNI；
                // obfs 的 obfs-host 只是混淆域名，与 TLS/SNI 无关，不能写进 sni。
                if (pluginDetails.opts.host && pluginDetails.name !== 'obfs') {
                    proxy.sni = pluginDetails.opts.host;
                    proxy.servername = pluginDetails.opts.host;
                }
            }
        }

        const uot = params.get('uot');
        if (uot === '1' || uot === 'true') {
            proxy.udp = true;
            proxy['udp-over-tcp'] = true;
        }

        return proxy;
    } catch (e) {
        console.error('解析 SS URL 失败:', e);
        return null;
    }
}

/**
 * 将 Hysteria2 URL 转换为 Clash 代理对象
 * @param {string} url - Hysteria2 URL
 * @returns {Object|null} Clash 代理对象
 */
function parseHysteria2Url(url) {
    try {
        // hysteria2://password@server:port?params#name
        // hy2://password@server:port?params#name
        const prefixLen = url.startsWith('hysteria2://') ? 12 : 6;
        const body = url.substring(prefixLen);

        const atIndex = body.indexOf('@');
        if (atIndex === -1) return null;

        let password = body.substring(0, atIndex);
        try {
            password = decodeURIComponent(password);
        } catch {}

        let serverPart = body.substring(atIndex + 1);
        const queryIndex = serverPart.indexOf('?');
        const hashIndex = serverPart.indexOf('#');

        if (queryIndex !== -1) {
            serverPart = serverPart.substring(0, queryIndex);
        } else if (hashIndex !== -1) {
            serverPart = serverPart.substring(0, hashIndex);
        }

        const { server, port } = parseHostPort(serverPart);
        const params = parseQueryParams(url);
        const name = extractName(url);

        const proxy = {
            name: name || `Hysteria2-${server}`,
            type: 'hysteria2',
            server,
            port,
            password,
            // Stash 使用 auth 字段而非 password，同时输出双字段以兼容 Stash/Clash Meta
            auth: password,
        };

        // SNI（兼容 Shadowrocket 的 peer 参数）
        const sniParam = params.get('sni') || params.get('peer');
        if (sniParam) {
            proxy.servername = sniParam;
            proxy.sni = sniParam;
        }

        // Skip cert verify
        if (params.get('insecure') === '1' || params.get('allowInsecure') === '1') {
            proxy['skip-cert-verify'] = true;
        }

        // [Hysteria2] handshake timeout
        const handshakeTimeout = params.get('handshake-timeout');
        if (handshakeTimeout) {
            proxy['handshake-timeout'] = parseInt(handshakeTimeout, 10);
        }

        // 证书指纹固定（兼容 pinSHA256 / hpkp / fingerprint），自签证书场景必需
        const pinParam = params.get('pinSHA256') || params.get('hpkp') || params.get('fingerprint');
        if (pinParam) proxy.fingerprint = pinParam;

        // Obfs
        if (params.get('obfs')) {
            proxy.obfs = params.get('obfs');
            if (params.get('obfs-password')) {
                proxy['obfs-password'] = params.get('obfs-password');
            }
        }

        if (params.get('ports') || params.get('mport')) {
            proxy.ports = params.get('ports') || params.get('mport');
        }
        if (params.get('hop-interval')) proxy['hop-interval'] = params.get('hop-interval');
        if (params.get('up')) proxy.up = params.get('up');
        if (params.get('down')) proxy.down = params.get('down');
        // 兼容 Shadowrocket / v2rayN 的 upmbps / downmbps
        if (!proxy.up && params.get('upmbps')) proxy.up = `${params.get('upmbps')} Mbps`;
        if (!proxy.down && params.get('downmbps')) proxy.down = `${params.get('downmbps')} Mbps`;
        const fastOpen = params.get('fast_open') || params.get('fast-open');
        if (fastOpen === '1' || fastOpen === 'true') {
            proxy['fast-open'] = true;
        } else if (fastOpen === '0' || fastOpen === 'false') {
            proxy['fast-open'] = false;
        }

        const realmId = params.get('realm-id');
        const realmToken = params.get('realm-token') || params.get('token');
        const realmServerUrl = params.get('realm-server') || params.get('server-url');
        const stunServers = params.get('stun-servers');
        if (realmId || realmToken || realmServerUrl || stunServers) {
            proxy['realm-opts'] = {
                enable: true,
            };
            if (realmId) proxy['realm-opts']['realm-id'] = realmId;
            if (realmToken) proxy['realm-opts'].token = realmToken;
            if (realmServerUrl) proxy['realm-opts']['server-url'] = realmServerUrl;
            if (stunServers) {
                proxy['realm-opts']['stun-servers'] = stunServers
                    .split(',')
                    .map((item) => item.trim())
                    .filter(Boolean);
            }
        }

        // [重要] dialer-proxy 链式代理
        if (params.get('dp')) {
            proxy['dialer-proxy'] = params.get('dp');
        }

        return proxy;
    } catch (e) {
        console.error('解析 Hysteria2 URL 失败:', e);
        return null;
    }
}

/**
 * 将 TUIC URL 转换为 Clash 代理对象
 * @param {string} url - TUIC URL
 * @returns {Object|null} Clash 代理对象
 */
function parseTuicUrl(url) {
    try {
        // tuic://token@server:port?sni=xxx&alpn=xxx#name
        const body = url.substring(7); // 去掉 tuic://

        const atIndex = body.lastIndexOf('@');
        if (atIndex === -1) return null;

        const userInfo = body.substring(0, atIndex);
        const separatorIndex = userInfo.indexOf(':');

        const safeDecode = (value) => {
            try {
                return decodeURIComponent(value);
            } catch {
                return value;
            }
        };

        const credentials =
            separatorIndex === -1
                ? { token: safeDecode(userInfo) }
                : {
                      uuid: safeDecode(userInfo.substring(0, separatorIndex)),
                      password: safeDecode(userInfo.substring(separatorIndex + 1)),
                  };

        let serverPart = body.substring(atIndex + 1);
        const queryIndex = serverPart.indexOf('?');
        const hashIndex = serverPart.indexOf('#');

        if (queryIndex !== -1) {
            serverPart = serverPart.substring(0, queryIndex);
        } else if (hashIndex !== -1) {
            serverPart = serverPart.substring(0, hashIndex);
        }

        const { server, port } = parseHostPort(serverPart);
        const params = parseQueryParams(url);
        const name = extractName(url);

        const proxy = {
            name: name || `TUIC-${server}`,
            type: 'tuic',
            server,
            port,
            ...credentials,
        };

        // SNI
        const sni = params.get('sni');
        if (sni) {
            proxy.servername = sni;
            proxy.sni = sni;
        }

        // ALPN
        if (params.get('alpn')) {
            proxy.alpn = params.get('alpn').split(',');
        }

        // Skip cert verify
        if (
            params.get('allowInsecure') === '1' ||
            params.get('insecure') === '1' ||
            params.get('allow_insecure') === '1'
        ) {
            proxy['skip-cert-verify'] = true;
        }

        // 拥塞控制
        const congestionControl =
            params.get('congestion_control') ||
            params.get('congestion-control') ||
            params.get('congestion-controller');
        if (congestionControl) {
            proxy['congestion-controller'] = congestionControl;
        }

        // UDP Relay Mode
        const udpRelayMode = params.get('udp_relay_mode') || params.get('udp-relay-mode');
        if (udpRelayMode) {
            proxy['udp-relay-mode'] = udpRelayMode;
        }

        // sing-box extension: UDP over stream. Conflicts with udp-relay-mode in sing-box,
        // but preserve both input fields so target renderers can decide how to emit them.
        const udpOverStream = params.get('udp_over_stream') || params.get('udp-over-stream');
        if (udpOverStream === '1' || udpOverStream === 'true') {
            proxy['udp-over-stream'] = true;
        } else if (udpOverStream === '0' || udpOverStream === 'false') {
            proxy['udp-over-stream'] = false;
        }

        const zeroRttHandshake =
            params.get('zero_rtt_handshake') ||
            params.get('zero-rtt-handshake') ||
            params.get('reduce_rtt') ||
            params.get('reduce-rtt');
        if (zeroRttHandshake === '1' || zeroRttHandshake === 'true') {
            proxy['zero-rtt-handshake'] = true;
            proxy['reduce-rtt'] = true;
        } else if (zeroRttHandshake === '0' || zeroRttHandshake === 'false') {
            proxy['zero-rtt-handshake'] = false;
            proxy['reduce-rtt'] = false;
        }

        if (params.get('heartbeat')) {
            proxy.heartbeat = params.get('heartbeat');
        }
        if (params.get('heartbeat_interval') || params.get('heartbeat-interval')) {
            proxy['heartbeat-interval'] =
                params.get('heartbeat_interval') || params.get('heartbeat-interval');
        }
        if (params.get('request_timeout') || params.get('request-timeout')) {
            proxy['request-timeout'] = Number(
                params.get('request_timeout') || params.get('request-timeout')
            );
        }
        if (params.get('cwnd')) {
            proxy.cwnd = Number(params.get('cwnd'));
        }
        if (params.get('bbr_profile') || params.get('bbr-profile')) {
            proxy['bbr-profile'] = params.get('bbr_profile') || params.get('bbr-profile');
        }
        if (params.get('max_udp_relay_packet_size') || params.get('max-udp-relay-packet-size')) {
            proxy['max-udp-relay-packet-size'] = Number(
                params.get('max_udp_relay_packet_size') || params.get('max-udp-relay-packet-size')
            );
        }
        if (params.get('max_open_streams') || params.get('max-open-streams')) {
            proxy['max-open-streams'] = Number(
                params.get('max_open_streams') || params.get('max-open-streams')
            );
        }

        const disableSni = params.get('disable_sni') || params.get('disable-sni');
        if (disableSni === '1' || disableSni === 'true') {
            proxy['disable-sni'] = true;
        } else if (disableSni === '0' || disableSni === 'false') {
            proxy['disable-sni'] = false;
        }

        const fastOpen = params.get('fast_open') || params.get('fast-open');
        if (fastOpen === '1' || fastOpen === 'true') {
            proxy['fast-open'] = true;
        } else if (fastOpen === '0' || fastOpen === 'false') {
            proxy['fast-open'] = false;
        }

        // [重要] dialer-proxy 链式代理
        if (params.get('dp')) {
            proxy['dialer-proxy'] = params.get('dp');
        }

        proxy.udp = true;

        return proxy;
    } catch (e) {
        console.error('解析 TUIC URL 失败:', e);
        return null;
    }
}

/**
 * 将 WireGuard URL 转换为 Clash 代理对象
 * @param {string} url - WireGuard URL
 * @returns {Object|null} Clash 代理对象
 */
function parseWireguardUrl(url) {
    try {
        // wireguard://privatekey@server:port?params#name
        const body = url.substring('wireguard://'.length);

        const atIndex = body.indexOf('@');
        if (atIndex === -1) return null;

        let privateKey = body.substring(0, atIndex);
        try {
            privateKey = decodeURIComponent(privateKey);
        } catch {}

        let serverPart = body.substring(atIndex + 1);
        const queryIndex = serverPart.indexOf('?');
        const hashIndex = serverPart.indexOf('#');

        if (queryIndex !== -1) {
            serverPart = serverPart.substring(0, queryIndex);
        } else if (hashIndex !== -1) {
            serverPart = serverPart.substring(0, hashIndex);
        }

        const { server, port } = parseHostPort(serverPart);
        const params = parseQueryParams(url);
        const name = extractName(url);

        const proxy = {
            name: name || `WireGuard-${server}`,
            type: 'wireguard',
            server,
            port,
            'private-key': privateKey,
            'remote-dns-resolve': true,
            udp: true,
        };

        // 公钥
        const publicKey = params.get('publickey') || params.get('public-key');
        if (publicKey) {
            proxy['public-key'] = publicKey;
        }

        // 本地地址。保留 WireGuard 的 CIDR 和多地址形状，避免转换往返时丢失
        // 隧道前缀；同时提供 ipv6 兼容字段给需要独立 IPv6 字段的渲染器。
        const address = params.get('address');
        if (address) {
            const addresses = address
                .split(',')
                .map((a) => a.trim())
                .filter(Boolean);

            const ipv6 = addresses.find((a) => a.includes(':'));

            if (addresses.length > 0) proxy.ip = addresses;
            if (ipv6) proxy.ipv6 = ipv6;
        }

        // Allowed IPs
        const allowedIPs = params.get('allowedips') || params.get('allowed-ips');
        if (allowedIPs) {
            proxy['allowed-ips'] = allowedIPs.split(',').map((a) => a.trim());
        }

        // Reserved (Cloudflare WARP)
        const reserved = params.get('reserved');
        if (reserved) {
            const reservedArr = reserved.split(',').map((n) => parseInt(n.trim()));
            if (reservedArr.every((n) => !isNaN(n))) {
                proxy.reserved = reservedArr;
            }
        }

        // MTU
        const mtu = params.get('mtu');
        if (mtu) {
            proxy.mtu = parseInt(mtu);
        }

        // DNS
        const dns = params.get('dns');
        if (dns) {
            proxy.dns = dns.split(',').map((d) => d.trim());
        }

        // Keepalive
        const keepalive = params.get('keepalive');
        if (keepalive) {
            proxy['persistent-keepalive'] = parseInt(keepalive);
        }

        // Preshared Key
        const presharedKey = params.get('presharedkey') || params.get('preshared-key');
        if (presharedKey) {
            proxy['preshared-key'] = presharedKey;
        }

        return proxy;
    } catch (e) {
        console.error('解析 WireGuard URL 失败:', e);
        return null;
    }
}

/**
 * 将 Snell URL 转换为 Clash 代理对象
 * @param {string} url - Snell URL
 * @returns {Object|null} Clash 代理对象
 */
function parseSnellUrl(url) {
    try {
        const body = url.substring('snell://'.length);
        let psk = '';
        let serverPart = '';
        const atIndex = body.indexOf('@');
        if (atIndex !== -1) {
            psk = body.substring(0, atIndex);
            try {
                psk = decodeURIComponent(psk);
            } catch {}
            serverPart = body.substring(atIndex + 1);
        } else {
            serverPart = body;
        }

        const queryIndex = serverPart.indexOf('?');
        const hashIndex = serverPart.indexOf('#');
        let hostPortStr = serverPart;
        if (queryIndex !== -1) {
            hostPortStr = serverPart.substring(0, queryIndex);
        } else if (hashIndex !== -1) {
            hostPortStr = serverPart.substring(0, hashIndex);
        }

        const { server, port } = parseHostPort(hostPortStr);
        const params = parseQueryParams(url);
        const name = extractName(url);

        if (!psk) psk = params.get('psk') || params.get('password') || '';

        const proxy = { name: name || `Snell-${server}`, type: 'snell', server, port, psk };
        const version = params.get('version');
        if (version) proxy.version = parseInt(version);
        const reuse = params.get('reuse');
        if (reuse !== null) proxy.reuse = reuse === 'true';
        const tfo = params.get('tfo');
        if (tfo !== null) proxy.tfo = tfo === 'true';
        const obfs = params.get('obfs');
        const obfsHost = params.get('obfs-host');
        if (obfs || obfsHost) {
            proxy['obfs-opts'] = {};
            if (obfs) proxy['obfs-opts'].mode = obfs;
            if (obfsHost) proxy['obfs-opts'].host = obfsHost;
        }
        if (params.get('udp-relay') === 'true') proxy.udp = true;
        if (params.get('ecn') === 'true' || params.get('ecn') === '1') proxy.ecn = true;
        return proxy;
    } catch (e) {
        console.error('解析 Snell URL 失败:', e);
        return null;
    }
}

/**
 * 将 AnyTLS URL 转换为 Clash 代理对象
 * @param {string} url - AnyTLS URL
 * @returns {Object|null} Clash 代理对象
 */
function parseAnytlsUrl(url) {
    try {
        const body = url.substring(9);
        let password = '';
        let serverPart = '';
        const atIndex = body.indexOf('@');
        if (atIndex !== -1) {
            password = body.substring(0, atIndex);
            try {
                password = decodeURIComponent(password);
            } catch {}
            serverPart = body.substring(atIndex + 1);
        } else {
            serverPart = body;
        }

        const queryIndex = serverPart.indexOf('?');
        const hashIndex = serverPart.indexOf('#');
        let hostPortStr = serverPart;
        if (queryIndex !== -1) {
            hostPortStr = serverPart.substring(0, queryIndex);
        } else if (hashIndex !== -1) {
            hostPortStr = serverPart.substring(0, hashIndex);
        }

        const { server, port } = parseHostPort(hostPortStr);
        const safePort = isNaN(port) ? 443 : port;
        const params = parseQueryParams(url);
        const name = extractName(url);

        const proxy = {
            name: name || `AnyTLS-${server}`,
            type: 'anytls',
            server,
            port: safePort,
            password,
        };

        const sni = params.get('sni') || params.get('peer');
        if (sni) {
            proxy.servername = sni;
            proxy.sni = sni;
        }

        if (params.get('alpn')) proxy.alpn = params.get('alpn').split(',');
        if (params.get('insecure') === '1' || params.get('allowInsecure') === '1')
            proxy['skip-cert-verify'] = true;
        const pinnedPeerCertSha256 =
            params.get('pinnedPeerCertSha256') ||
            params.get('pinned-peer-cert-sha256') ||
            params.get('peer-cert-sha256') ||
            params.get('certSha256');
        if (pinnedPeerCertSha256) proxy.pinnedPeerCertSha256 = pinnedPeerCertSha256;

        proxy.udp = true;
        return proxy;
    } catch (e) {
        console.error('解析 AnyTLS URL 失败:', e);
        return null;
    }
}

/**
 * 将 HTTPS URL 转换为 Clash 代理对象
 * @param {string} url - HTTPS URL
 * @returns {Object|null} Clash 代理对象
 */
function parseHttpsUrl(url, isTls = true) {
    try {
        // https://username:password@server:port?params#name
        const body = url.substring(isTls ? 8 : 7);
        const atIndex = body.indexOf('@');
        let userInfo = '';
        let serverPart = body;
        if (atIndex !== -1) {
            userInfo = body.substring(0, atIndex);
            serverPart = body.substring(atIndex + 1);
        }

        const queryIndex = serverPart.indexOf('?');
        const hashIndex = serverPart.indexOf('#');
        if (queryIndex !== -1) {
            serverPart = serverPart.substring(0, queryIndex);
        } else if (hashIndex !== -1) {
            serverPart = serverPart.substring(0, hashIndex);
        }

        const { server, port } = parseHostPort(serverPart);
        const params = parseQueryParams(url);
        const name = extractName(url);

        let username = '';
        let password = '';
        const colonIndex = userInfo.indexOf(':');
        if (colonIndex !== -1) {
            username = decodeURIComponent(userInfo.substring(0, colonIndex));
            password = decodeURIComponent(userInfo.substring(colonIndex + 1));
        } else {
            username = decodeURIComponent(userInfo);
        }

        const proxy = {
            name: name || `HTTPS-${server}`,
            type: 'http',
            server,
            port,
            username,
            password,
        };
        if (isTls) proxy.tls = true;

        if (params.get('sni')) {
            proxy.servername = params.get('sni');
            proxy.sni = params.get('sni');
        } else if (params.get('peer')) {
            proxy.servername = params.get('peer');
            proxy.sni = params.get('peer');
        }

        if (params.get('allowInsecure') === '1' || params.get('insecure') === '1') {
            proxy['skip-cert-verify'] = true;
        }

        proxy.udp = false;
        return proxy;
    } catch (e) {
        console.error('解析 HTTPS URL 失败:', e);
        return null;
    }
}

/**
 * 将 SOCKS5 URL 转换为 Clash 代理对象
 * @param {string} url - SOCKS5 URL
 * @returns {Object|null} Clash 代理对象
 */
function parseSocks5Url(url) {
    try {
        // socks5://username:password@server:port?tls=1#name
        // 233boy 用的是 socks://（8 字符），socks5:// 是 9 字符，按 :// 位置截取才能两种都对。
        const schemeEnd = url.indexOf('://');
        const body = url.substring(schemeEnd + 3);
        const atIndex = body.indexOf('@');
        if (atIndex === -1) return null;

        let userInfo = body.substring(0, atIndex);
        let serverPart = body.substring(atIndex + 1);

        const queryIndex = serverPart.indexOf('?');
        const hashIndex = serverPart.indexOf('#');
        if (queryIndex !== -1) {
            serverPart = serverPart.substring(0, queryIndex);
        } else if (hashIndex !== -1) {
            serverPart = serverPart.substring(0, hashIndex);
        }

        const { server, port } = parseHostPort(serverPart);
        const params = parseQueryParams(url);
        const name = extractName(url);

        // 233boy 的 Socks 链接把 user:pass 整体做了 base64（socks://<base64(user:pass)>@...），
        // 这种 userInfo 里没有明文冒号，先 base64 解码再拆分；解不开或解完没有冒号就按原样处理。
        if (userInfo && userInfo.indexOf(':') === -1) {
            const decoded = base64Decode(userInfo);
            if (decoded && decoded !== userInfo && decoded.indexOf(':') !== -1) {
                userInfo = decoded;
            }
        }

        let username = '';
        let password = '';
        const colonIndex = userInfo.indexOf(':');
        if (colonIndex !== -1) {
            username = decodeURIComponent(userInfo.substring(0, colonIndex));
            password = decodeURIComponent(userInfo.substring(colonIndex + 1));
        } else {
            username = decodeURIComponent(userInfo);
        }

        const useTls =
            params.get('tls') === '1' ||
            params.get('tls') === 'true' ||
            params.get('secure') === '1';
        const proxy = {
            name: name || `SOCKS5-${server}`,
            type: useTls ? 'socks5-tls' : 'socks5',
            server,
            port,
            username,
            password,
            udp: false,
        };

        if (params.get('sni')) {
            proxy.servername = params.get('sni');
            proxy.sni = params.get('sni');
        } else if (params.get('peer')) {
            proxy.servername = params.get('peer');
            proxy.sni = params.get('peer');
        }

        if (params.get('allowInsecure') === '1' || params.get('insecure') === '1') {
            proxy['skip-cert-verify'] = true;
        }

        return proxy;
    } catch (e) {
        console.error('解析 SOCKS5 URL 失败:', e);
        return null;
    }
}

/**
 * 将 SSR URL 转换为 Clash 代理对象
 * @param {string} url - SSR URL
 * @returns {Object|null} Clash 代理对象
 */
function parseSsrUrl(url) {
    try {
        const b64 = url.substring(6);
        const decoded = base64Decode(b64);

        // server:port:protocol:method:obfs:password_base64/?params
        const mainParts = decoded.split(':');
        if (mainParts.length < 6) return null;

        const server = mainParts[0];
        const port = parseInt(mainParts[1]);
        const protocol = mainParts[2];
        const cipher = mainParts[3];
        const obfs = mainParts[4];

        const passwordPart = mainParts[5];
        const passwordEndIndex = passwordPart.indexOf('/');
        const passwordBase64 =
            passwordEndIndex !== -1 ? passwordPart.substring(0, passwordEndIndex) : passwordPart;
        const password = base64Decode(passwordBase64);

        const proxy = {
            name: `SSR-${server}`,
            type: 'ssr',
            server,
            port,
            protocol,
            cipher,
            obfs,
            password,
            udp: true,
        };

        if (passwordEndIndex !== -1) {
            const paramsStr = passwordPart.substring(passwordEndIndex + 2); // skip /?
            const params = new URLSearchParams(paramsStr);

            if (params.get('obfsparam'))
                proxy['obfs-param'] = base64Decode(params.get('obfsparam'));
            if (params.get('protoparam'))
                proxy['protocol-param'] = base64Decode(params.get('protoparam'));
            if (params.get('remarks')) proxy.name = base64Decode(params.get('remarks'));
            if (params.get('group')) proxy.group = base64Decode(params.get('group'));
            if (params.get('udpport')) proxy.udpport = params.get('udpport');
        }

        return proxy;
    } catch (e) {
        console.error('解析 SSR URL 失败:', e);
        return null;
    }
}

/**
 * 将 SSD URL 转换为 Clash 代理对象
 * @param {string} url - SSD URL
 * @returns {Object|null} Clash 代理对象
 */
function parseSsdUrl(url) {
    try {
        const b64 = url.substring(6);
        const decoded = base64Decode(b64);
        const config = JSON.parse(decoded);

        // SSD 通常包含一个数组。这里为了简化，返回第一个有效的。
        // 实际上 SSD 应该被展开，但 builtin 流程目前是 1-to-1 映射。
        // 我们取第一个作为示范。
        if (!config.servers || !config.servers.length) return null;

        const s = config.servers[0];
        const proxy = {
            name: s.remarks || `SSD-${s.server}`,
            type: 'ss',
            server: s.server,
            port: s.port,
            cipher: config.encryption || s.encryption || 'aes-256-gcm',
            password: config.password || s.password,
            plugin: s.plugin,
            'plugin-opts': s.plugin_options ? { host: s.plugin_options } : undefined,
        };

        return proxy;
    } catch (e) {
        console.error('解析 SSD URL 失败:', e);
        return null;
    }
}

/**
 * 将节点 URL 转换为 Clash 代理对象
 * @param {string} url - 节点 URL
 * @returns {Object|null} Clash 代理对象
 */
export function urlToClashProxy(url) {
    if (!url || typeof url !== 'string') return null;

    if (/^mierus:\/\//i.test(url)) {
        try {
            const body = url.slice(url.indexOf('//') + 2);
            const hashIndex = body.indexOf('#');
            const beforeHash = hashIndex < 0 ? body : body.slice(0, hashIndex);
            const queryIndex = beforeHash.indexOf('?');
            const authority = queryIndex < 0 ? beforeHash : beforeHash.slice(0, queryIndex);
            const query = new URLSearchParams(
                queryIndex < 0 ? '' : beforeHash.slice(queryIndex + 1)
            );
            let server;
            let port;
            if (authority.startsWith('[')) {
                const end = authority.indexOf(']');
                server = authority.slice(1, end);
                port = Number(authority.slice(end + 2));
            } else {
                const split = authority.lastIndexOf(':');
                server = authority.slice(0, split);
                port = Number(authority.slice(split + 1));
            }
            const proxy = {
                name: extractName(url) || `Mieru-${server}`,
                type: 'mieru',
                server,
                port,
            };
            for (const key of ['username', 'password', 'transport', 'handshake-mode', 'profile'])
                if (query.has(key)) proxy[key] = query.get(key);
            for (const key of ['udp', 'multiplexing'])
                if (query.has(key)) proxy[key] = query.get(key) === 'true';
            if (query.has('mtu')) proxy.mtu = Number(query.get('mtu'));
            return proxy;
        } catch {
            return null;
        }
    }

    const lowerUrl = url.toLowerCase();

    if (lowerUrl.startsWith('vless://')) {
        return parseVlessUrl(url);
    } else if (lowerUrl.startsWith('trojan://')) {
        return parseTrojanUrl(url);
    } else if (lowerUrl.startsWith('vmess://')) {
        return parseVmessUrl(url);
    } else if (lowerUrl.startsWith('ssr://')) {
        return parseSsrUrl(url);
    } else if (lowerUrl.startsWith('ssd://')) {
        return parseSsdUrl(url);
    } else if (lowerUrl.startsWith('ss://')) {
        return parseSsUrl(url);
    } else if (lowerUrl.startsWith('hysteria2://') || lowerUrl.startsWith('hy2://')) {
        return parseHysteria2Url(url);
    } else if (lowerUrl.startsWith('tuic://')) {
        return parseTuicUrl(url);
    } else if (lowerUrl.startsWith('snell://')) {
        return parseSnellUrl(url);
    } else if (lowerUrl.startsWith('wireguard://')) {
        return parseWireguardUrl(url);
    } else if (lowerUrl.startsWith('anytls://')) {
        return parseAnytlsUrl(url);
    } else if (lowerUrl.startsWith('https://')) {
        return parseHttpsUrl(url);
    } else if (lowerUrl.startsWith('http://')) {
        return parseHttpsUrl(url, false);
    } else if (lowerUrl.startsWith('socks5://') || lowerUrl.startsWith('socks://')) {
        // 233boy 生成的 Socks 链接用的是 socks://（不带 5），也要认。
        return parseSocks5Url(url);
    }

    // 不支持的协议
    return null;
}

/**
 * 批量将节点 URL 转换为 Clash 代理列表
 * @param {string[]} urls - 节点 URL 数组
 * @param {Object} options - 参数增强选项 (tfo, udp, scv 等)
 * @returns {Object[]} Clash 代理对象数组
 */
export function urlsToClashProxies(urls, options = {}) {
    if (!Array.isArray(urls)) return [];

    return urls
        .map((url) => {
            const proxy = urlToClashProxy(url);
            if (!proxy) return null;

            // [URL 参数覆盖] 补全对 TFO/UDP/SCV 的映射
            if (options.enableTfo !== undefined) proxy.tfo = options.enableTfo;

            if (options.enableUdp !== undefined) {
                const type = (proxy.type || '').toLowerCase();
                const isNativeUdp = ['hysteria2', 'hy2', 'tuic', 'hysteria', 'wireguard'].includes(
                    type
                );

                if (options.enableUdp) {
                    proxy.udp = true;
                } else if (!isNativeUdp) {
                    proxy.udp = false;
                } else {
                    proxy.udp = true; // 原生 UDP 协议即便开关关闭也保持开启
                }
            }

            if (options.skipCertVerify) proxy['skip-cert-verify'] = true;

            if (options.supportX25519mlkem768 !== undefined && proxy['reality-opts']) {
                if (options.supportX25519mlkem768) {
                    proxy['reality-opts']['support-x25519mlkem768'] = true;
                } else {
                    delete proxy['reality-opts']['support-x25519mlkem768'];
                }
            }

            // [智能增强] 注入元数据
            proxy.metadata = extractNodeMetadata(proxy.name);

            // [自动补全] 仅在名称中完全没有国旗/地球 Emoji 时才尝试补全，避免重复添加或干扰用户重命名
            const HAS_EMOJI_REGEX = /([\u{1F1E6}-\u{1F1FF}]{2}|[\u{1F30D}-\u{1F30F}])/u;
            if (
                options.addFlagEmoji !== false &&
                proxy.metadata.flag &&
                !HAS_EMOJI_REGEX.test(proxy.name)
            ) {
                proxy.name = `${proxy.metadata.flag} ${proxy.name}`;
            }

            return proxy;
        })
        .filter(
            (proxy) => proxy !== null && (isVirtualInfoProxy(proxy) || !isLocalProxyEndpoint(proxy))
        );
}

/**
 * 将 WireGuard 节点的本地地址收敛为 Clash/Mihomo 的字段形状。
 *
 * parseWireguardUrl 用数组保存 address 的多地址与 CIDR（供 sing-box 的 local_address
 * 和 clash-to-url 往返使用），但 Clash/Mihomo 的 ip / ipv6 是字符串字段，输出配置前
 * 需各取一个地址，否则内核校验报：
 * `proxy N: 'ip' expected type 'string', got unconvertible type '[]interface {}'`
 * @param {Object} proxy - Clash 代理对象
 * @returns {Object} ip / ipv6 为字符串的代理对象；无需处理时原样返回
 */
export function normalizeWireGuardLocalAddresses(proxy) {
    if (!proxy || typeof proxy !== 'object') return proxy;
    if (String(proxy.type || '').toLowerCase() !== 'wireguard') return proxy;
    if (!Array.isArray(proxy.ip) && !Array.isArray(proxy.ipv6)) return proxy;

    const collect = (value) =>
        (Array.isArray(value) ? value : value ? [value] : [])
            .filter((item) => typeof item === 'string' || typeof item === 'number')
            .map((item) => String(item).trim())
            // 不带前缀时内核按 /32、/128 处理；纯地址形式在各 Clash 系客户端兼容性最好
            .map((item) => item.replace(/\/\d+$/, ''))
            .filter(Boolean);
    const addresses = [...collect(proxy.ip), ...collect(proxy.ipv6)];

    const normalized = { ...proxy };
    const ipv4 = addresses.find((item) => !item.includes(':'));
    const ipv6 = addresses.find((item) => item.includes(':'));
    if (ipv4) {
        normalized.ip = ipv4;
    } else {
        delete normalized.ip;
    }
    if (ipv6) {
        normalized.ipv6 = ipv6;
    } else {
        delete normalized.ipv6;
    }
    return normalized;
}

/**
 * 生成完整的 Clash 配置
 * @param {string[]} urls - 节点 URL 数组
 * @param {Object} options - 配置选项
 * @returns {string} Clash YAML 配置
 */
export function generateClashConfig(urls, options = {}) {
    const proxies = urlsToClashProxies(urls, options);

    if (proxies.length === 0) {
        return '';
    }

    // 构建 YAML（简化版，不使用 js-yaml 以减少依赖）
    let yaml = 'proxies:\n';

    for (const proxy of proxies) {
        // [元数据清理] 移除内部元数据字段，避免污染 YAML
        const { metadata, ...rest } = proxy;
        yaml += `  - ${JSON.stringify(rest)}\n`;
    }

    return yaml;
}
