// 独立合成数据。URI 与期望分别声明，禁止调用生产转换器生成期望。
// 全部连接地址使用 RFC 5737 保留地址。口令仅用于离线回归。
const uuid = '7d9e42a1-3b56-4c78-9a01-23456789abcd';
const clashBase = { server: '192.0.2.1', port: 443 };
const singboxBase = { server: '192.0.2.1', server_port: 443 };
const tls = { enabled: true, server_name: 'example.com' };
const wsClash = {
    network: 'ws',
    'ws-opts': { path: '/compat?ed=2048', headers: { Host: 'example.com' } },
};
const wsSingbox = {
    transport: { type: 'ws', path: '/compat?ed=2048', headers: { Host: 'example.com' } },
};
const grpcClash = { network: 'grpc', 'grpc-opts': { 'grpc-service-name': 'compat-service' } };
const grpcSingbox = { transport: { type: 'grpc', service_name: 'compat-service' } };
const vmessUri = (ps, net, extra = {}) =>
    `vmess://${Buffer.from(
        JSON.stringify({
            v: '2',
            ps,
            add: '192.0.2.1',
            port: '443',
            id: uuid,
            aid: '0',
            scy: 'aes-128-gcm',
            net,
            tls: 'tls',
            sni: 'example.com',
            ...extra,
        })
    ).toString('base64')}`;
const ssUser = Buffer.from('chacha20-ietf-poly1305:synthetic-ss:pass').toString('base64url');

// 字段均为可 JSON 序列化的普通对象，供后续内核校验复用。
// singboxExpected 保留应有的参数，生产代码的丢参会使测试失败。
export const protocolFixtures = [
    {
        id: 'vless-tcp-tls',
        uri: `vless://${uuid}@192.0.2.1:443?encryption=none&security=tls&type=tcp&sni=example.com&allowInsecure=0#vless-tcp-tls`,
        clashExpected: {
            ...clashBase,
            type: 'vless',
            uuid,
            encryption: 'none',
            tls: true,
            servername: 'example.com',
        },
        singboxExpected: { ...singboxBase, type: 'vless', uuid, tls },
    },
    {
        id: 'vless-ws-tls',
        uri: `vless://${uuid}@192.0.2.1:443?encryption=none&security=tls&type=ws&sni=example.com&host=example.com&path=%2Fcompat%3Fed%3D2048&allowInsecure=1#vless-ws-tls`,
        clashExpected: {
            ...clashBase,
            type: 'vless',
            uuid,
            encryption: 'none',
            tls: true,
            servername: 'example.com',
            'skip-cert-verify': true,
            ...wsClash,
        },
        singboxExpected: {
            ...singboxBase,
            type: 'vless',
            uuid,
            tls: { ...tls, insecure: true },
            ...wsSingbox,
        },
    },
    {
        id: 'vless-grpc-tls',
        uri: `vless://${uuid}@192.0.2.1:443?encryption=none&security=tls&type=grpc&sni=example.com&serviceName=compat-service&alpn=h2#vless-grpc-tls`,
        clashExpected: {
            ...clashBase,
            type: 'vless',
            uuid,
            encryption: 'none',
            tls: true,
            servername: 'example.com',
            alpn: ['h2'],
            ...grpcClash,
        },
        singboxExpected: {
            ...singboxBase,
            type: 'vless',
            uuid,
            tls: { ...tls, alpn: ['h2'] },
            ...grpcSingbox,
        },
    },
    {
        id: 'vmess-tcp-tls',
        uri: vmessUri('vmess-tcp-tls', 'tcp'),
        clashExpected: {
            ...clashBase,
            type: 'vmess',
            uuid,
            alterId: 0,
            cipher: 'aes-128-gcm',
            tls: true,
            servername: 'example.com',
        },
        singboxExpected: {
            ...singboxBase,
            type: 'vmess',
            uuid,
            alter_id: 0,
            security: 'aes-128-gcm',
            tls,
        },
    },
    {
        id: 'vmess-ws-tls',
        uri: vmessUri('vmess-ws-tls', 'ws', {
            host: 'example.com',
            path: '/compat?ed=2048',
            alpn: 'h2,http/1.1',
        }),
        clashExpected: {
            ...clashBase,
            type: 'vmess',
            uuid,
            alterId: 0,
            cipher: 'aes-128-gcm',
            tls: true,
            servername: 'example.com',
            alpn: ['h2', 'http/1.1'],
            ...wsClash,
        },
        singboxExpected: {
            ...singboxBase,
            type: 'vmess',
            uuid,
            alter_id: 0,
            security: 'aes-128-gcm',
            tls: { ...tls, alpn: ['h2', 'http/1.1'] },
            ...wsSingbox,
        },
    },
    {
        id: 'vmess-grpc-tls',
        uri: vmessUri('vmess-grpc-tls', 'grpc', { path: 'compat-service' }),
        clashExpected: {
            ...clashBase,
            type: 'vmess',
            uuid,
            alterId: 0,
            cipher: 'aes-128-gcm',
            tls: true,
            servername: 'example.com',
            ...grpcClash,
        },
        singboxExpected: {
            ...singboxBase,
            type: 'vmess',
            uuid,
            alter_id: 0,
            security: 'aes-128-gcm',
            tls,
            ...grpcSingbox,
        },
    },
    {
        id: 'trojan-tcp-tls',
        uri: 'trojan://synthetic%40pass%3Aword@192.0.2.1:443?type=tcp&sni=example.com&allowInsecure=0#trojan-tcp-tls',
        clashExpected: {
            ...clashBase,
            type: 'trojan',
            password: 'synthetic@pass:word',
            servername: 'example.com',
        },
        singboxExpected: { ...singboxBase, type: 'trojan', password: 'synthetic@pass:word', tls },
    },
    {
        id: 'trojan-ws-tls',
        uri: 'trojan://synthetic%40pass%3Aword@192.0.2.1:443?type=ws&sni=example.com&host=example.com&path=%2Fcompat%3Fed%3D2048&allowInsecure=1#trojan-ws-tls',
        clashExpected: {
            ...clashBase,
            type: 'trojan',
            password: 'synthetic@pass:word',
            servername: 'example.com',
            'skip-cert-verify': true,
            ...wsClash,
        },
        singboxExpected: {
            ...singboxBase,
            type: 'trojan',
            password: 'synthetic@pass:word',
            tls: { ...tls, insecure: true },
            ...wsSingbox,
        },
    },
    {
        id: 'trojan-grpc-tls',
        uri: 'trojan://synthetic%40pass%3Aword@192.0.2.1:443?type=grpc&sni=example.com&serviceName=compat-service#trojan-grpc-tls',
        clashExpected: {
            ...clashBase,
            type: 'trojan',
            password: 'synthetic@pass:word',
            servername: 'example.com',
            ...grpcClash,
        },
        singboxExpected: {
            ...singboxBase,
            type: 'trojan',
            password: 'synthetic@pass:word',
            tls,
            ...grpcSingbox,
        },
    },
    {
        id: 'ss-aead',
        uri: `ss://${ssUser}@192.0.2.1:443#ss-aead`,
        clashExpected: {
            ...clashBase,
            type: 'ss',
            cipher: 'chacha20-ietf-poly1305',
            password: 'synthetic-ss:pass',
        },
        singboxExpected: {
            ...singboxBase,
            type: 'shadowsocks',
            method: 'chacha20-ietf-poly1305',
            password: 'synthetic-ss:pass',
        },
    },
    {
        id: 'ss-ws-plugin-tls',
        uri: `ss://${ssUser}@192.0.2.1:443?plugin=v2ray-plugin%3Bmode%3Dwebsocket%3Bhost%3Dexample.com%3Bpath%3D%2Fcompat%3Btls#ss-ws-plugin-tls`,
        clashExpected: {
            ...clashBase,
            type: 'ss',
            cipher: 'chacha20-ietf-poly1305',
            password: 'synthetic-ss:pass',
            plugin: 'v2ray-plugin',
            // 既有 Clash 解析行为，插件 TLS 同时镜像到顶层。
            tls: true,
            sni: 'example.com',
            servername: 'example.com',
            'plugin-opts': { mode: 'websocket', host: 'example.com', path: '/compat', tls: true },
        },
        singboxExpected: {
            ...singboxBase,
            type: 'shadowsocks',
            method: 'chacha20-ietf-poly1305',
            password: 'synthetic-ss:pass',
            plugin: 'v2ray-plugin',
            plugin_opts: 'mode=websocket;host=example.com;path=/compat;tls',
        },
    },
    {
        id: 'hy2-salamander',
        uri: 'hy2://synthetic%3Ahy2@192.0.2.1:443?sni=example.com&insecure=1&obfs=salamander&obfs-password=synthetic-obfs#hy2-salamander',
        clashExpected: {
            ...clashBase,
            type: 'hysteria2',
            password: 'synthetic:hy2',
            sni: 'example.com',
            'skip-cert-verify': true,
            obfs: 'salamander',
            'obfs-password': 'synthetic-obfs',
        },
        singboxExpected: {
            ...singboxBase,
            type: 'hysteria2',
            password: 'synthetic:hy2',
            tls: { ...tls, insecure: true },
            obfs: { type: 'salamander', password: 'synthetic-obfs' },
        },
    },
    {
        id: 'tuic-v5',
        uri: `tuic://${uuid}:synthetic%40pass%3Aword@192.0.2.1:443?sni=example.com&alpn=h3&allow_insecure=1&congestion_control=bbr&udp_relay_mode=native&zero_rtt_handshake=1&heartbeat=10s#tuic-v5`,
        clashExpected: {
            ...clashBase,
            type: 'tuic',
            uuid,
            password: 'synthetic@pass:word',
            sni: 'example.com',
            alpn: ['h3'],
            'skip-cert-verify': true,
            'congestion-controller': 'bbr',
            'udp-relay-mode': 'native',
            'zero-rtt-handshake': true,
            heartbeat: '10s',
        },
        singboxExpected: {
            ...singboxBase,
            type: 'tuic',
            uuid,
            password: 'synthetic@pass:word',
            tls: { ...tls, alpn: ['h3'], insecure: true },
            congestion_control: 'bbr',
            zero_rtt_handshake: true,
            heartbeat: '10s',
        },
    },
];

// 目标能力差异单独声明，不混入共同支持协议的成功期望。
export const unsupportedFixtures = [
    {
        id: 'snell-v4',
        uri: 'snell://synthetic-psk@192.0.2.1:443?version=4#snell-v4',
        clashExpected: { ...clashBase, type: 'snell', psk: 'synthetic-psk', version: 4 },
        singboxExpected: null,
        reason: 'sing-box 没有 Snell 出站类型，应过滤节点及其分组引用',
    },
];
