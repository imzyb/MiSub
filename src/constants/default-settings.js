/**
 * Default settings constants.
 * @author MiSub Team
 */

import { DEFAULT_SUBCONVERTER_BACKEND } from './subconverter-backends.js';

export const DEFAULT_SETTINGS = {
    FileName: 'MiSub',
    mytoken: 'auto',
    profileToken: 'profiles',
    publicDomain: '',
    defaultLocale: 'zh-CN',
    transformConfigMode: 'builtin',
    transformConfig: '',
    ruleLevel: 'std',
    builtinSkipCertVerify: false,
    builtinEnableUdp: true,
    builtinLoonSkipCertVerify: false,
    enableAccessLog: false,
    accessLogPersistenceMode: 'light',
    mergeExpireStrategy: 'max',
    NotifyThresholdDays: 3,
    NotifyThresholdPercent: 90,
    enableTrafficNode: false,
    enableFlagEmoji: true,
    enablePublicPage: true,
    storageType: 'kv',
    // D1 节点持久化：开启后订阅组只从 D1 快照读节点，不再实时拉取机场。
    // 只有 storageType === 'd1' 且绑定了 MISUB_DB 时才允许开启。
    enableNodePersistence: false,
    autoUpdateInterval: 0, // 分钟，0 表示不自动刷新（仍从 D1 读取）
    defaultPrefixSettings: {
        enableManualNodes: true,
        enableSubscriptions: true,
        manualNodePrefix: '\u624b\u52a8\u8282\u70b9',
        subscriptionPrefix: '',
        prependGroupName: false,
    },
    manualNodeGroupOrder: [], // 用户自定义的分组顺序
    // 首页「待处理事项」里被用户主动忽略的条目 id。
    // 存在设置里是为了跨设备同步（原先只存 localStorage，换设备就丢）。
    // 条目的 id 都是固定字符串（见 src/utils/dashboard-health.js），跨设备可比对。
    dismissedHealthItems: [],
    defaultNodeTransform: {
        enabled: false,
        filter: {
            include: { enabled: false, rules: [] },
            exclude: { enabled: false, rules: [] },
            protocols: { enabled: false, values: [] },
            regions: { enabled: false, values: [] },
            script: { enabled: false, expression: '' },
            useless: { enabled: false },
        },
        rename: {
            regex: { enabled: false, rules: [] },
            script: { enabled: false, expression: '' },
            template: {
                enabled: false,
                template: '{emoji}{region}-{protocol}-{index}',
                indexStart: 1,
                indexPad: 2,
                indexScope: 'regionProtocol',
                regionAlias: {},
                protocolAlias: { hysteria2: 'hy2' },
            },
        },
        dedup: {
            enabled: false,
            mode: 'serverPort',
            includeProtocol: false,
            prefer: { protocolOrder: ['vless', 'trojan', 'vmess', 'hysteria2', 'ss', 'ssr'] },
        },
        sort: {
            enabled: false,
            nameIgnoreEmoji: true,
            keys: [
                {
                    key: 'region',
                    order: 'asc',
                    customOrder: [
                        '\u9999\u6e2f',
                        '\u53f0\u6e7e',
                        '\u65e5\u672c',
                        '\u65b0\u52a0\u5761',
                        '\u7f8e\u56fd',
                        '\u97e9\u56fd',
                        '\u82f1\u56fd',
                        '\u5fb7\u56fd',
                        '\u6cd5\u56fd',
                        '\u52a0\u62ff\u5927',
                    ],
                },
                {
                    key: 'protocol',
                    order: 'asc',
                    customOrder: ['vless', 'trojan', 'vmess', 'hysteria2', 'ss', 'ssr'],
                },
                { key: 'name', order: 'asc' },
            ],
        },
    },
    nodeTransformPresets: [],
    regionOverrides: [],
    // 公告设置
    announcement: {
        enabled: true, // 是否启用公告
        title: '2.5 版本更新说明', // 公告标题
        content:
            '为降低 Cloudflare D1 / KV 免费额度超限的风险，本版本已进行一系列优化：<br><br>• 移除 VPS 探针功能<br>• 内置订阅转换能力，不再依赖第三方转换服务<br>• 优化数据结构与读写逻辑<br>• 降低高频请求场景下的存储与缓存压力<br><br>本次更新主要聚焦于项目的长期稳定运行与免费额度控制。', // 公告内容（支持富文本/Markdown）
        type: 'info', // 类型: 'info' | 'warning' | 'success'
        dismissible: true, // 是否可关闭
        updatedAt: '2026-04-13T00:00:00.000Z', // 更新时间
    },
    // 留言板设置
    guestbook: {
        enabled: false,
        allowAnonymous: true,
    },
    webdavBackup: {
        enabled: false,
        endpoint: '',
        username: '',
        password: '',
        remotePath: '/MiSub',
        filenameTemplate: 'misub-backup-{datetime}.json',
        backupScope: 'dataOnly',
        autoBackup: false,
        interval: 'daily',
        retentionCount: 7,
        lastCheckedAt: null,
        lastBackupAt: null,
        lastBackupStatus: null,
        lastBackupMessage: '',
        lastBackupFile: '',
    },
    externalApi: {
        enabled: false,
        tokens: [
            {
                name: 'default',
                token: '',
            },
        ],
    },
    // 订阅转换设置
    subconverter: {
        engineMode: 'builtin',
        defaultBackend: DEFAULT_SUBCONVERTER_BACKEND,
        defaultOptions: {
            udp: true,
            emoji: true,
            scv: true,
            tfo: false,
            sort: false,
            list: false,
        },
    },
    // 自定义公开页
    customDnsOverride: '',
    customPage: {
        enabled: false,
        type: 'html',
        content: '',
        css: '',
        iframeUrl: '',
        iframeHeight: '100vh',
        iframeFullWidth: true,
        iframeAllowFullscreen: true,
        iframeFillViewport: false,
        iframePaddingY: '0px',
        iframeRadius: '0px',
        iframeShadow: false,
        useDefaultLayout: true,
        allowExternalStylesheets: false,
        allowScripts: false,
        hideBranding: false,
        hideHeader: false,
        hideFooter: false,
    },
};

export const DEFAULT_NODE_FORM = {
    name: '',
    url: '',
    enabled: true,
    fetchProxy: '',
};

export const DEFAULT_PROFILE_FORM = {
    name: '',
    customId: '',
    transformConfigMode: 'global',
    transformConfig: '',
    ruleLevel: '', // 为空表示跟随全局配置
    subscriptions: [],
    manualNodes: [],
    enabled: true,
    prefixSettings: {
        enableManualNodes: true,
        enableSubscriptions: true,
        manualNodePrefix: '\u624b\u52a8\u8282\u70b9',
        subscriptionPrefix: '',
        prependGroupName: null,
    },
    subconverter: {
        engineMode: '',
        backend: '',
        options: {
            udp: null,
            emoji: null,
            scv: null,
            sort: null,
            tfo: null,
            list: null,
        },
    },
    nodeTransform: null,
    nodeTransformPresetId: '',
};
