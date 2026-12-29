/**
 * Telegram Bot Webhook 处理模块 v2
 * 用于接收和处理用户通过 Telegram 推送的节点
 *
 * 支持的命令：
 * /start - 欢迎信息
 * /help - 帮助信息
 * /menu - 快捷菜单
 * /list - 节点列表（带分页）
 * /stats - 统计信息
 * /search - 搜索节点
 * /delete - 删除节点
 * /enable - 启用节点
 * /disable - 禁用节点
 * /rename - 重命名节点
 * /sub - 获取订阅链接
 * /info - 节点详情
 * /copy - 复制节点链接
 * /sort - 节点排序
 * /dup - 去重检测
 * /bind - 绑定订阅组
 * /unbind - 解除绑定
 */

import { StorageFactory } from '../../storage-adapter.js';
import { clearAllNodeCaches } from '../../services/node-cache-service.js';
import { createJsonResponse, escapeHtml, JSON_BODY_LIMITS, readJsonWithLimit } from '../utils.js';
import { KV_KEY_SUBS, KV_KEY_PROFILES, KV_KEY_SETTINGS } from '../config.js';
import { extractValidNodes } from '../utils/node-parser.js';
import { assertPublicNetworkUrl } from '../security-utils.js';

// /import 抓取订阅链接的超时（毫秒）
const IMPORT_FETCH_TIMEOUT_MS = 15000;

function getConfiguredPublicBaseUrl(settings) {
    const configured = String(settings?.custom_domain || settings?.publicDomain || '').trim();
    if (!configured) return '';

    try {
        const url = new URL(
            /^[a-z][a-z\d+.-]*:\/\//i.test(configured) ? configured : `https://${configured}`
        );
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return '';
        return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
    } catch {
        return '';
    }
}

// ==================== 存储与配置 ====================

/**
 * 获取存储适配器实例
 */
async function getStorageAdapter(env) {
    const storageType = await StorageFactory.getStorageType(env);
    return StorageFactory.createAdapter(env, storageType);
}

function createRequestCache() {
    return {
        storageAdapter: null,
        settings: undefined,
        subscriptions: undefined,
        profiles: undefined,
        telegramPushConfig: undefined,
    };
}

/**
 * 用给定列表整体替换订阅集合。
 * D1 行级存储下 putAllSubscriptions 只逐条 upsert：先从列表里删掉条目再整包写回时，
 * 被移除的行不会被删除，机器人回复删除成功而数据仍在。
 */
function persistAllSubscriptions(storageAdapter, items) {
    return typeof storageAdapter.replaceAllSubscriptions === 'function'
        ? storageAdapter.replaceAllSubscriptions(items)
        : storageAdapter.putAllSubscriptions(items);
}

/**
 * 追加新条目。
 * - D1 是行级存储：逐条 upsert 即可，不替换整张表，也就不会与网页端同时写入时互相覆盖。
 *   直接写整个数组会落进 legacy 'main' 行，之后网页端删除订阅时不会清理它，已删除的订阅会「复活」。
 * - 其余存储（KV）是整包存储：读一次、写一次。不能逐条写入——
 *   每条都会重写整个集合，而 KV 同一个键每秒只能写一次。
 */
async function appendSubscriptions(storageAdapter, addedItems, getNextList) {
    if (storageAdapter.type === 'd1' && typeof storageAdapter.putSubscription === 'function') {
        for (const item of addedItems) {
            await storageAdapter.putSubscription(item);
        }
        return;
    }
    await storageAdapter.putAllSubscriptions(await getNextList());
}

/**
 * 严格读取集合：读失败时抛错，而不是返回空集合。
 * 机器人会按读到的列表整包替换集合（订阅在 D1 下、订阅组在 KV 下都是整体覆盖）：
 * 把「读失败得到的空集合」当成现状写回去，其余条目会被全部删除。
 * 适配器不支持严格读取时退回普通读取，保持原有行为。
 */
async function readCollectionOrThrow(storageAdapter, key, fallbackRead) {
    if (typeof storageAdapter.readCollectionStrictly !== 'function') {
        return fallbackRead();
    }
    try {
        return await storageAdapter.readCollectionStrictly(key);
    } catch (readError) {
        console.error(`[Telegram Push] 读取 ${key} 失败:`, readError?.message || readError);
        throw new Error('存储暂时不可用，为避免覆盖现有数据已取消本次操作，请稍后重试');
    }
}

const readAllSubscriptions = (storageAdapter) =>
    readCollectionOrThrow(storageAdapter, KV_KEY_SUBS, () => storageAdapter.getAllSubscriptions());

const readAllProfiles = (storageAdapter) =>
    readCollectionOrThrow(storageAdapter, KV_KEY_PROFILES, () => storageAdapter.getAllProfiles());

async function getCachedStorageAdapter(env, cache) {
    if (!cache.storageAdapter) {
        cache.storageAdapter = await getStorageAdapter(env);
    }
    return cache.storageAdapter;
}

async function getCachedSettings(env, cache) {
    if (cache.settings !== undefined) return cache.settings;
    const storageAdapter = await getCachedStorageAdapter(env, cache);
    // 读失败时抛错而不是当成空设置：随后「读出来改一个字段再整包写回」的命令
    // 会把令牌、存储类型等其余设置全部清掉。
    cache.settings =
        typeof storageAdapter.readSettingsStrictly === 'function'
            ? (await storageAdapter.readSettingsStrictly()) || {}
            : (await storageAdapter.get(KV_KEY_SETTINGS)) || {};
    return cache.settings;
}

async function getCachedSubscriptions(env, cache) {
    if (cache.subscriptions !== undefined) return cache.subscriptions;
    const storageAdapter = await getCachedStorageAdapter(env, cache);
    cache.subscriptions = await readAllSubscriptions(storageAdapter);
    return cache.subscriptions;
}

async function getCachedProfiles(env, cache) {
    if (cache.profiles !== undefined) return cache.profiles;
    const storageAdapter = await getCachedStorageAdapter(env, cache);
    cache.profiles = await readAllProfiles(storageAdapter);
    return cache.profiles;
}

async function persistCachedSubscriptions(env, cache) {
    if (cache.subscriptions === undefined) return;
    const storageAdapter = await getCachedStorageAdapter(env, cache);
    await persistAllSubscriptions(storageAdapter, cache.subscriptions);
}

async function persistCachedProfiles(env, cache) {
    if (cache.profiles === undefined) return;
    const storageAdapter = await getCachedStorageAdapter(env, cache);
    await storageAdapter.putAllProfiles(cache.profiles);
}

async function persistCachedSettings(env, cache) {
    if (cache.settings === undefined) return;
    const storageAdapter = await getCachedStorageAdapter(env, cache);
    await storageAdapter.put(KV_KEY_SETTINGS, cache.settings);
}

/**
 * 获取 Telegram Bot 推送配置
 */
async function getTelegramPushConfig(env, cache = null) {
    let settings;
    if (cache) {
        settings = await getCachedSettings(env, cache);
    } else {
        const storageAdapter = await getStorageAdapter(env);
        settings = (await storageAdapter.get(KV_KEY_SETTINGS)) || {};
    }
    const config = settings.telegram_push_config || {};
    const allowedUserIds = Array.isArray(config.allowed_user_ids)
        ? config.allowed_user_ids
        : env.TELEGRAM_PUSH_ALLOWED_USERS?.split(',') || [];

    return {
        enabled: config.enabled ?? true,
        bot_token: config.bot_token || env.TELEGRAM_PUSH_BOT_TOKEN,
        webhook_secret: config.webhook_secret || env.TELEGRAM_PUSH_WEBHOOK_SECRET,
        allowed_user_ids: allowedUserIds.map((id) => id?.toString().trim()).filter(Boolean),
        allow_all_users: config.allow_all_users === true,
        rate_limit: config.rate_limit || {
            max_per_minute: 1000,
            max_per_day: 10000,
        },
        default_profile_id: config.default_profile_id || '',
        auto_bind: config.auto_bind ?? true,
        user_bindings:
            config.user_bindings && typeof config.user_bindings === 'object'
                ? config.user_bindings
                : {},
    };
}

// ==================== 工具函数 ====================

/**
 * 生成随机ID
 */
function generateId() {
    return Date.now().toString(36) + Math.random().toString(36).substring(2);
}

/**
 * 从节点URL提取名称
 */
function extractNodeName(url) {
    try {
        const hashIndex = url.indexOf('#');
        if (hashIndex !== -1) {
            const encoded = url.substring(hashIndex + 1);
            try {
                return decodeURIComponent(encoded);
            } catch {
                return encoded;
            }
        }
        const protocol = url.split('://')[0].toUpperCase();
        return `${protocol} 节点`;
    } catch {
        return '未命名节点';
    }
}

/**
 * 提取节点链接（支持多种协议）
 */
function extractNodeUrls(text) {
    const protocols = [
        'ss://',
        'ssr://',
        'vmess://',
        'vless://',
        'trojan://',
        'hysteria://',
        'hysteria2://',
        'hy2://',
        'tuic://',
        'snell://',
        'anytls://',
        'wireguard://',
        'socks5://',
        'socks5-tls://',
    ];
    const urls = [];
    const lines = text.split('\n');

    for (const line of lines) {
        const trimmed = line.trim();
        const lowerTrimmed = trimmed.toLowerCase();
        for (const protocol of protocols) {
            if (lowerTrimmed.startsWith(protocol)) {
                urls.push(trimmed);
                break;
            }
        }
    }

    return urls;
}

/**
 * 从文本中提取订阅链接（http/https）。
 *
 * 与 extractNodeUrls 的区别：节点协议要求整行就是链接，而订阅链接常被
 * 粘贴成「名称: https://...」或一行多个，因此这里用宽松匹配，再按 URL 去重。
 *
 * @param {string} text
 * @returns {string[]} 去重后的订阅链接
 */
function extractSubscriptionUrls(text) {
    const matches = String(text || '').match(/https?:\/\/[^\s<>"'，。、；：！？）】]+/gi) || [];
    const seen = new Set();
    const urls = [];
    for (const raw of matches) {
        // 去掉尾部常见的标点残留
        const url = raw.replace(/[.,;:!?]+$/, '');
        if (!url || seen.has(url)) continue;
        try {
            new URL(url);
        } catch {
            continue;
        }
        seen.add(url);
        urls.push(url);
    }
    return urls;
}

/** Telegram 单文件下载大小上限（字节），防止大文件拖垮 Worker */
const TG_MAX_FILE_BYTES = 5 * 1024 * 1024;

/**
 * 下载 Telegram 消息中的文件/文档内容。
 *
 * 流程：getFile 拿 file_path → 从 file 接口拉取正文。
 * 复用配置里的 bot token，与 webhook 同一来源。
 *
 * @param {Object} message Telegram message 对象
 * @param {Object} config  机器人配置（需含 bot_token）
 * @returns {Promise<{text: string, fileName: string}>}
 */
async function downloadTelegramFile(message, config) {
    const doc =
        message?.document || (message?.photo ? message.photo[message.photo.length - 1] : null);
    if (!doc) return { text: '', fileName: '' };

    // 体积限制
    const size = Number(doc.file_size || 0);
    if (size > TG_MAX_FILE_BYTES) {
        throw new Error(`文件过大（${(size / 1024 / 1024).toFixed(1)}MB），上限 5MB`);
    }

    const token = config.bot_token;
    if (!token) throw new Error('未配置 Bot Token');

    // 1. getFile
    const fileRes = await fetch(
        `https://api.telegram.org/bot${token}/getFile?file_id=${encodeURIComponent(doc.file_id)}`
    );
    const fileData = await fileRes.json();
    if (!fileData?.ok || !fileData.result?.file_path) {
        throw new Error('获取文件路径失败（文件可能已过期）');
    }

    // 2. 下载正文
    const contentRes = await fetch(
        `https://api.telegram.org/file/bot${token}/${fileData.result.file_path}`
    );
    if (!contentRes.ok) {
        throw new Error(`下载文件失败（HTTP ${contentRes.status}）`);
    }

    const text = await contentRes.text();
    return {
        text,
        fileName: doc.file_name || fileData.result.file_path.split('/').pop() || 'file',
    };
}

/**
 * 处理 Telegram 文件消息：下载文件 → 提取节点/订阅链接 → 导入。
 *
 * 复用 handleNodeInput 的处理链路：把文件内容当作「用户发送的文本」交给它，
 * 因此订阅链接、节点链接、Clash YAML、sing-box JSON 等全部格式都自动支持。
 *
 * @param {number} chatId
 * @param {Object} message  Telegram message（含 document/photo）
 * @param {number} userId
 * @param {Object} config
 * @param {Object} env
 * @param {Object|null} requestCache
 */
async function handleFileInput(chatId, message, userId, config, env, requestCache = null) {
    try {
        await sendTelegramMessage(chatId, '📥 正在读取文件…', env);

        const { text, fileName } = await downloadTelegramFile(message, config);
        if (!text || !text.trim()) {
            await sendTelegramMessage(chatId, '❌ 文件内容为空', env);
            return createJsonResponse({ ok: true });
        }

        // 优先按「解析出节点」处理；若文件里是订阅链接，则由 handleNodeInput 识别
        const nodes = extractValidNodes(text);
        if (nodes.length > 0) {
            // extractValidNodes 返回节点链接字符串数组
            const nodeLines = nodes
                .map((n) => (typeof n === 'string' ? n : n?.url))
                .filter(Boolean)
                .join('\n');
            await sendTelegramMessage(
                chatId,
                `📄 解析文件 <b>${fileName}</b>，识别到 <b>${nodes.length}</b> 个节点，正在导入…`,
                env
            );
            return await handleNodeInput(chatId, nodeLines, userId, env, requestCache, {
                source: 'file',
                fileName,
            });
        }

        // 没有节点：可能是订阅链接列表
        const subs = extractSubscriptionUrls(text);
        if (subs.length > 0) {
            await sendTelegramMessage(
                chatId,
                `📄 解析文件 <b>${fileName}</b>，识别到 <b>${subs.length}</b> 个订阅链接，正在导入…`,
                env
            );
            return await handleNodeInput(chatId, subs.join('\n'), userId, env, requestCache, {
                source: 'file',
                fileName,
            });
        }

        await sendTelegramMessage(
            chatId,
            `❌ 未能从文件 <b>${fileName}</b> 中识别到节点或订阅链接\n\n` +
                '支持的格式：\n' +
                '1. 节点链接文本（每行一个）\n' +
                '2. Base64 订阅内容\n' +
                '3. Clash / Mihomo YAML\n' +
                '4. sing-box JSON',
            env
        );
        return createJsonResponse({ ok: true });
    } catch (error) {
        console.error('[Telegram Push] File handling error:', error);
        await sendTelegramMessage(chatId, `❌ 处理文件失败：${error.message}`, env);
        return createJsonResponse({ ok: true });
    }
}

/**
 * 生成 TG 导入的分组名。
 *
 * 让同一批（同一条消息 / 同一个文件）导入的节点归入同一分组，
 * 便于在网页端按组批量管理和加入订阅组。
 *
 * @param {Object} options
 * @param {string} [options.source] 来源标识：file / text
 * @param {string} [options.fileName] 文件名（file 来源时使用）
 * @param {Date}   [options.now] 时间（便于测试注入）
 * @returns {string} 形如「TG-文件 nodes 2026-09-15」或「TG-导入 2026-09-15 18:30」
 */
function buildImportGroupName({ source = 'text', fileName = '', now = new Date() } = {}) {
    const pad = (n) => String(n).padStart(2, '0');
    const dateStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

    if (source === 'file' && fileName) {
        // 去掉扩展名，作为分组标识
        const base = String(fileName)
            .replace(/\.[a-z0-9]+$/i, '')
            .trim();
        if (base) return `TG-${base}-${dateStr}`;
    }

    const timeStr = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
    return `TG-导入-${dateStr} ${timeStr}`;
}

/**
 * 节点分组选择面板：列出所有分组及数量，点击进入该分组列表。
 *
 * 与网站「手动节点 → 分组筛选」对应。用户节点较多时（如 200+），
 * 先选分组再看列表比直接翻页友好得多。
 */
async function handleGroupSelect(
    chatId,
    userId,
    env,
    messageId = null,
    type = 'node',
    requestCache = null
) {
    const cache = requestCache || createRequestCache();
    const allNodes = await getUserNodes(userId, env);
    const nodes =
        type === 'sub'
            ? allNodes.filter((n) => /^https?:\/\//i.test(n.url || ''))
            : allNodes.filter((n) => !/^https?:\/\//i.test(n.url || ''));

    // 统计分组
    const groupCounts = new Map();
    let ungrouped = 0;
    nodes.forEach((n) => {
        const g = (n.group || '').trim();
        if (g) groupCounts.set(g, (groupCounts.get(g) || 0) + 1);
        else ungrouped++;
    });

    const title = type === 'sub' ? '\uD83D\uDCE1 选择订阅分组' : '\uD83D\uDE80 选择节点分组';
    let text = `<b>${title}</b>\n\n共 ${nodes.length} 项`;
    if (groupCounts.size > 0) {
        text += `，${groupCounts.size} 个分组`;
    }

    // 构建分组按钮（每行 2 个）
    const buttons = [];
    const entries = Array.from(groupCounts.entries()).sort((a, b) => b[1] - a[1]);
    for (let i = 0; i < entries.length; i += 2) {
        const row = [];
        for (let j = i; j < Math.min(i + 2, entries.length); j++) {
            const [name, count] = entries[j];
            // callback_data 有 64 字节限制，长组名需要截断
            const short = name.length > 20 ? `${name.slice(0, 18)}…` : name;
            row.push({
                text: `${short} (${count})`,
                callback_data: `grp_${type}_${encodeGroupCallback(name)}`,
            });
        }
        buttons.push(row);
    }

    // 全部 / 未分组
    const tail = [{ text: `全部 (${nodes.length})`, callback_data: `grp_${type}___all__` }];
    if (ungrouped > 0) {
        tail.push({ text: `未分组 (${ungrouped})`, callback_data: `grp_${type}___none__` });
    }
    buttons.push(tail);

    buttons.push([{ text: '\uD83D\uDD19 返回菜单', callback_data: 'cmd_menu' }]);

    const keyboard = { inline_keyboard: buttons };

    if (messageId) {
        await editTelegramMessage(chatId, messageId, text, env, {
            reply_markup: keyboard,
            requestCache,
        });
    } else {
        await sendTelegramMessage(chatId, text, env, { reply_markup: keyboard, requestCache });
    }
}

/**
 * 分组管理面板：列出所有分组，支持重命名、删除、批量改组。
 *
 * 对应网站的「批量分组」功能。
 */
async function handleGroupManage(
    chatId,
    userId,
    env,
    messageId = null,
    type = 'node',
    requestCache = null
) {
    const cache = requestCache || createRequestCache();
    const allNodes = await getUserNodes(userId, env);
    const nodes =
        type === 'sub'
            ? allNodes.filter((n) => /^https?:\/\//i.test(n.url || ''))
            : allNodes.filter((n) => !/^https?:\/\//i.test(n.url || ''));

    const groupCounts = new Map();
    let ungrouped = 0;
    nodes.forEach((n) => {
        const g = (n.group || '').trim();
        if (g) groupCounts.set(g, (groupCounts.get(g) || 0) + 1);
        else ungrouped++;
    });

    let text =
        '\uD83D\uDCC1 <b>分组管理</b>\n\n' +
        `共 ${nodes.length} 项，${groupCounts.size} 个分组` +
        (ungrouped > 0 ? `，${ungrouped} 项未分组` : '') +
        '\n\n点击分组可重命名或删除：';

    const buttons = [];
    Array.from(groupCounts.entries())
        .sort((a, b) => b[1] - a[1])
        .forEach(([name, count]) => {
            const short = name.length > 16 ? `${name.slice(0, 14)}…` : name;
            buttons.push([
                {
                    text: `📁 ${short} (${count})`,
                    callback_data: `gmgr_${type}_${encodeGroupCallback(name)}`,
                },
            ]);
        });

    buttons.push([{ text: '🔙 返回菜单', callback_data: 'cmd_menu' }]);

    const keyboard = { inline_keyboard: buttons };

    if (messageId) {
        await editTelegramMessage(chatId, messageId, text, env, {
            reply_markup: keyboard,
            requestCache,
        });
    } else {
        await sendTelegramMessage(chatId, text, env, { reply_markup: keyboard, requestCache });
    }
}

/**
 * 单个分组的操作面板（重命名 / 删除 / 查看）。
 */
async function handleGroupActions(
    chatId,
    userId,
    env,
    messageId,
    type,
    groupName,
    requestCache = null
) {
    const cache = requestCache || createRequestCache();
    const allNodes = await getUserNodes(userId, env);
    const nodes =
        type === 'sub'
            ? allNodes.filter((n) => /^https?:\/\//i.test(n.url || ''))
            : allNodes.filter((n) => !/^https?:\/\//i.test(n.url || ''));
    const count = nodes.filter((n) => (n.group || '').trim() === groupName).length;

    const text =
        `\uD83D\uDCC1 <b>${escapeHtml(groupName)}</b>\n\n` +
        `包含 ${count} 项\n\n` +
        '选择要执行的操作：';

    const encoded = encodeGroupCallback(groupName);
    const keyboard = {
        inline_keyboard: [
            [
                { text: '✏️ 重命名', callback_data: `gmrn_${type}_${encoded}` },
                { text: '📋 查看列表', callback_data: `grp_${type}_${encoded}` },
            ],
            [
                { text: '🗑 删除分组', callback_data: `gmrm_${type}_${encoded}` },
                { text: '🚫 清空该组', callback_data: `gmcl_${type}_${encoded}` },
            ],
            [{ text: '🔙 返回', callback_data: `gmls_${type}` }],
        ],
    };

    if (messageId) {
        await editTelegramMessage(chatId, messageId, text, env, {
            reply_markup: keyboard,
            requestCache,
        });
    } else {
        await sendTelegramMessage(chatId, text, env, { reply_markup: keyboard, requestCache });
    }
}

/**
 * 执行分组操作。
 * @param {string} op rename | clear | delete
 */
async function applyGroupOperation(
    chatId,
    userId,
    env,
    type,
    groupName,
    op = 'rename',
    newName = null,
    requestCache = null
) {
    const cache = requestCache || createRequestCache();
    const storageAdapter = await getCachedStorageAdapter(env, cache);
    const allSubscriptions = await getCachedSubscriptions(env, cache);

    let changed = 0;
    allSubscriptions.forEach((sub) => {
        if ((sub.group || '').trim() !== groupName) return;
        // 订阅源与节点都按 type 筛选
        const isSub = /^https?:\/\//i.test(sub.url || '');
        if (type === 'sub' ? !isSub : isSub) return;

        if (op === 'rename') sub.group = newName;
        else if (op === 'clear') sub.group = ''; // 清空该组 = 成员变为未分组
        changed++;
    });

    if (op === 'delete') {
        // 删除分组：把成员移除（这里语义同「删除该组内所有项」）
        const remaining = allSubscriptions.filter((sub) => {
            const isSub = /^https?:\/\//i.test(sub.url || '');
            const sameType = type === 'sub' ? isSub : !isSub;
            const sameGroup = (sub.group || '').trim() === groupName;
            if (sameType && sameGroup) {
                changed++;
                return false;
            }
            return true;
        });
        await persistAllSubscriptions(storageAdapter, remaining);
    } else {
        if (changed === 0) return 0;
        await persistAllSubscriptions(storageAdapter, allSubscriptions);
    }

    // 清理节点缓存，避免前端读到旧数据
    if (type === 'node') await clearAllNodeCaches(storageAdapter);

    return changed;
}

/**
 * 解析目标参数（支持序号、ID、all）
 * @returns {Object} { type: 'index'|'id'|'all'|'range', values: [] }
 */
function parseTargetArgs(args) {
    if (!args || args.length === 0) {
        return { type: 'none', values: [] };
    }

    const arg = args.join(' ').trim().toLowerCase();

    if (arg === 'all' || arg === '全部') {
        return { type: 'all', values: [] };
    }

    // 支持逗号分隔的多个值
    const parts = arg.split(/[,，\s]+/).filter((p) => p);
    const indices = [];
    const ids = [];

    for (const part of parts) {
        const num = parseInt(part);
        if (!isNaN(num) && num > 0) {
            indices.push(num - 1); // 转为0-indexed
        } else {
            ids.push(part);
        }
    }

    if (indices.length > 0 && ids.length === 0) {
        return { type: 'index', values: indices };
    } else if (ids.length > 0 && indices.length === 0) {
        return { type: 'id', values: ids };
    } else if (indices.length > 0 && ids.length > 0) {
        return { type: 'mixed', indices, ids };
    }

    return { type: 'none', values: [] };
}

// ==================== Telegram API ====================

/**
 * 组装发往 Telegram API 的请求体。
 * options 里除了 Telegram 字段，还带着调用方的 requestCache（完整设置与订阅数据），
 * 不能整体展开进 body —— 否则这些数据会随每条消息被 POST 给 Telegram。
 */
function buildTelegramApiBody(base, text, options = {}) {
    const body = { ...base, text, parse_mode: 'HTML' };
    if (options.reply_markup) body.reply_markup = options.reply_markup;
    return body;
}

/**
 * 发送 Telegram 消息
 */
async function sendTelegramMessage(chatId, text, env, options = {}) {
    try {
        const config = await getTelegramPushConfig(env, options.requestCache || null);
        if (!config.bot_token) {
            console.error('[Telegram Push] Bot token not configured');
            return;
        }

        const body = buildTelegramApiBody({ chat_id: chatId }, text, options);

        const response = await fetch(
            `https://api.telegram.org/bot${config.bot_token}/sendMessage`,
            {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
            }
        );

        if (!response.ok) {
            console.error('[Telegram Push] Failed to send message:', await response.clone().text());
        }

        return response;
    } catch (error) {
        console.error('[Telegram Push] Error sending message:', error);
    }
}

/**
 * 编辑 Telegram 消息
 */
async function editTelegramMessage(chatId, messageId, text, env, options = {}) {
    try {
        const config = await getTelegramPushConfig(env, options.requestCache || null);
        if (!config.bot_token) return;

        const body = buildTelegramApiBody(
            { chat_id: chatId, message_id: messageId },
            text,
            options
        );

        await fetch(`https://api.telegram.org/bot${config.bot_token}/editMessageText`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        });
    } catch (error) {
        console.error('[Telegram Push] Error editing message:', error);
    }
}

/**
 * 回答 Callback Query
 */
async function answerCallbackQuery(callbackQueryId, text, env, showAlert = false) {
    try {
        const config = await getTelegramPushConfig(env);
        if (!config.bot_token) return;

        await fetch(`https://api.telegram.org/bot${config.bot_token}/answerCallbackQuery`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                callback_query_id: callbackQueryId,
                text: text,
                show_alert: showAlert,
            }),
        });
    } catch (error) {
        console.error('[Telegram Push] Error answering callback:', error);
    }
}

// ==================== 验证函数 ====================

/**
 * 验证 Telegram Webhook 请求
 */
function verifyTelegramRequest(request, config) {
    const secretToken = request.headers.get('X-Telegram-Bot-Api-Secret-Token');
    return secretToken === config.webhook_secret;
}

function getUserBindingKey(userId) {
    return userId?.toString().trim();
}

function getUserBoundProfileId(config, userId) {
    const bindingKey = getUserBindingKey(userId);
    const bindings = config?.user_bindings || {};

    if (bindingKey && Object.prototype.hasOwnProperty.call(bindings, bindingKey)) {
        return bindings[bindingKey] || '';
    }

    if (config?.auto_bind && config?.default_profile_id) {
        return config.default_profile_id;
    }

    return '';
}

function setUserBoundProfileId(config, userId, profileId) {
    const bindingKey = getUserBindingKey(userId);
    const bindings =
        config.user_bindings && typeof config.user_bindings === 'object'
            ? { ...config.user_bindings }
            : {};

    if (bindingKey) {
        bindings[bindingKey] = profileId || '';
    }

    config.user_bindings = bindings;
}

/**
 * 检查用户权限
 */
function checkUserPermission(userId, config) {
    if (!config.enabled) {
        return { allowed: false, reason: 'Bot 已被管理员禁用' };
    }

    if (config.allow_all_users) {
        return { allowed: true };
    }

    if (!config.allowed_user_ids || config.allowed_user_ids.length === 0) {
        return {
            allowed: false,
            reason: '未配置白名单，请先在设置中添加允许用户或显式开启公开访问',
        };
    }

    const userIdStr = userId.toString();
    if (!config.allowed_user_ids.some((id) => id.toString().trim() === userIdStr)) {
        return { allowed: false, reason: '无权限使用此 Bot，请联系管理员添加白名单' };
    }

    return { allowed: true };
}

/**
 * 检查频率限制
 */
async function checkRateLimit(userId, env, config) {
    const minuteKey = `tg_push_rate:${userId}:min`;
    const dayKey = `tg_push_rate:${userId}:day`;

    const kv = env?.MISUB_KV || null;
    if (!kv) return { allowed: true }; // 无 KV 时不限流

    const minuteCount = parseInt((await kv.get(minuteKey)) || '0');
    const dayCount = parseInt((await kv.get(dayKey)) || '0');

    if (minuteCount >= config.rate_limit.max_per_minute) {
        return {
            allowed: false,
            reason: `操作过快，请1分钟后再试（${config.rate_limit.max_per_minute}/分钟）`,
        };
    }

    if (dayCount >= config.rate_limit.max_per_day) {
        return { allowed: false, reason: `今日配额已用完（${config.rate_limit.max_per_day}/天）` };
    }

    await kv.put(minuteKey, (minuteCount + 1).toString(), { expirationTtl: 60 });
    await kv.put(dayKey, (dayCount + 1).toString(), { expirationTtl: 86400 });

    return { allowed: true };
}

// ==================== 获取用户节点 ====================

// callback_data 上限 64 字节：URL 编码的组名每个汉字占 9 字节，截断后按钮就对不上分组。
// 回调里只带组名的短哈希（两路 32 位 FNV-1a 拼成 64 位），处理时用当前组名重算还原。
function hashGroupName(name) {
    let high = 0x5bd1e995;
    let low = 0x811c9dc5;
    for (let index = 0; index < name.length; index += 1) {
        const code = name.charCodeAt(index);
        high = Math.imul(high ^ code, 0x01000193);
        low = Math.imul(low ^ code, 0x01000193);
    }
    return ((BigInt(high >>> 0) << 32n) | BigInt(low >>> 0)).toString(36);
}

function encodeGroupCallback(name) {
    return `h${hashGroupName(String(name ?? ''))}`;
}

/** 当前用户在指定类型下的全部分组名 */
async function listGroupNames(userId, env, type) {
    const allNodes = await getUserNodes(userId, env);
    const nodes =
        type === 'sub'
            ? allNodes.filter((n) => /^https?:\/\//i.test(n.url || ''))
            : allNodes.filter((n) => !/^https?:\/\//i.test(n.url || ''));
    return Array.from(new Set(nodes.map((n) => (n.group || '').trim()).filter(Boolean)));
}

/**
 * 把分组按钮回调里的负载还原成分组名。
 * 分组已被重命名 / 删除时返回 null：旧消息里的按钮不能作用到别的分组上。
 */
async function resolveGroupCallback(raw, userId, env, type) {
    if (raw === '__all__' || raw === '__none__') return raw;
    const groupNames = await listGroupNames(userId, env, type);
    const byHash = groupNames.filter((name) => encodeGroupCallback(name) === raw);
    if (byHash.length === 1) return byHash[0];

    // 兼容升级前发出的按钮：回调里是 URL 编码的组名
    let decoded = raw;
    try {
        decoded = decodeURIComponent(raw);
    } catch {
        /* 保持原样 */
    }
    return groupNames.includes(decoded) ? decoded : null;
}

async function showGroupMissing(callbackQuery, env) {
    await answerCallbackQuery(callbackQuery.id, '分组不存在或已被重命名', env, true);
    return createJsonResponse({ ok: true });
}

/**
 * 获取用户通过 Telegram 添加的节点
 */
async function getUserNodes(userId, env) {
    const storageAdapter = await getStorageAdapter(env);
    const allSubscriptions = await readAllSubscriptions(storageAdapter);

    // 检查用户是否在白名单中
    const config = await getTelegramPushConfig(env);
    const permission = checkUserPermission(userId, config);

    // 如果用户有权限（白名单用户），则显示所有节点（包括 Web 端添加的）
    if (permission.allowed) {
        return allSubscriptions;
    }

    // 否则仅返回该用户通过 Telegram 添加的节点（兜底逻辑）
    return allSubscriptions.filter(
        (sub) => sub.source === 'telegram' && sub.telegram_user_id === userId
    );
}

/**
 * 获取所有节点和用户节点的索引映射
 */
async function getNodesWithMapping(userId, env) {
    const storageAdapter = await getStorageAdapter(env);
    const allSubscriptions = await readAllSubscriptions(storageAdapter);

    const config = await getTelegramPushConfig(env);
    const permission = checkUserPermission(userId, config);

    const userNodes = [];
    const indexMapping = []; // userIndex -> allIndex

    allSubscriptions.forEach((sub, allIndex) => {
        if (permission.allowed || (sub.source === 'telegram' && sub.telegram_user_id === userId)) {
            indexMapping.push(allIndex);
            userNodes.push(sub);
        }
    });

    return { allSubscriptions, userNodes, indexMapping, storageAdapter };
}

// ==================== 命令处理器 ====================

/**
 * 处理 /start 命令
 */
async function handleStartCommand(chatId, env) {
    const message =
        '👋 <b>欢迎使用 MiSub Telegram Bot！</b>\n\n' +
        '通过这个 Bot，你可以：\n' +
        '• 📤 快速添加代理节点\n' +
        '• 📋 管理你的节点列表\n' +
        '• 🔗 获取订阅链接\n\n' +
        '直接发送节点链接即可添加，支持批量添加。\n\n' +
        '发送 /help 查看完整命令列表\n' +
        '发送 /menu 打开快捷菜单';

    await sendTelegramMessage(chatId, message, env);
}

/**
 * 处理 /help 命令
 */
async function handleHelpCommand(chatId, env) {
    const message =
        '📖 <b>MiSub Bot 命令帮助</b>\n\n' +
        '<b>📤 添加节点</b>\n' +
        '直接发送节点链接（支持批量）\n\n' +
        '<b>📋 查看</b>\n' +
        '/list - 选择节点列表 / 机场列表\n' +
        '/stats - 统计信息\n' +
        '/info [序号] - 节点详情\n' +
        '/search [词] - 搜索节点\n\n' +
        '<b>✏️ 编辑</b>\n' +
        '/enable [序号] - 启用\n' +
        '/disable [序号] - 禁用\n' +
        '/rename [序号] [名] - 重命名\n' +
        '/delete [序号] - 删除\n\n' +
        '<b>🔧 工具</b>\n' +
        '/groups [node|sub] - 分组管理\n' +
        '/grename [旧组] [新组] - 重命名分组\n' +
        '/bind - 绑定订阅组\n' +
        '/sort [类型] - 排序\n' +
        '/dup - 去重\n' +
        '/copy [序号] - 复制链接\n' +
        '/menu - 快捷菜单\n\n' +
        '💡 序号支持：1 | 1,3,5 | all';

    await sendTelegramMessage(chatId, message, env);
}

/**
 * 处理 /menu 命令 - 快捷菜单
 */
async function handleMenuCommand(chatId, env, messageId = null, requestCache = null) {
    const keyboard = {
        inline_keyboard: [
            [
                { text: '\uD83D\uDE80 节点列表', callback_data: 'cmd_list_node' }, // 🚀
                { text: '\uD83D\uDCE1 机场列表', callback_data: 'cmd_list_sub' }, // 📡
                { text: '\uD83D\uDCCA 统计', callback_data: 'cmd_stats' }, // 📊
            ],
            [
                { text: '\uD83D\uDCC1 分组管理', callback_data: 'gmls_node' }, // 📁
                { text: '\uD83D\uDD17 绑定', callback_data: 'cmd_bind' }, // 🔗
                { text: '\uD83D\uDD0D 搜索', callback_data: 'prompt_search' }, // 🔍
            ],
            [{ text: '\u2753 帮助', callback_data: 'cmd_help' }], // ❓
            [
                { text: '\u2705 全启用', callback_data: 'cmd_enable_all' }, // ✅
                { text: '\u26D4 全禁用', callback_data: 'cmd_disable_all' }, // ⛔
            ],
            [
                { text: '\uD83D\uDDD1\uFE0F 清空', callback_data: 'confirm_delete_all' }, // 🗑️
            ],
        ],
    };

    if (messageId) {
        await editTelegramMessage(chatId, messageId, '📱 <b>快捷菜单</b>', env, {
            requestCache,
            reply_markup: keyboard,
        });
    } else {
        await sendTelegramMessage(chatId, '📱 <b>快捷菜单</b>', env, {
            requestCache,
            reply_markup: keyboard,
        });
    }
}

/**
 * 处理 /list 命令 - 节点列表（带分页和操作按钮）
 */
async function handleListCommand(
    chatId,
    userId,
    env,
    page = 0,
    type = 'all',
    messageId = null,
    requestCache = null,
    groupFilter = null
) {
    try {
        const cache = requestCache || createRequestCache();
        const allNodes = await getUserNodes(userId, env);
        const profiles = await getCachedProfiles(env, cache);
        const settings = await getCachedSettings(env, cache);
        const config = settings.telegram_push_config || {};

        // 过滤节点
        let userNodes = allNodes;
        let title = '列表';
        if (type === 'node') {
            userNodes = allNodes.filter((n) => !/^https?:\/\//i.test(n.url || ''));
            title = '\uD83D\uDE80 节点列表'; // 🚀
        } else if (type === 'sub') {
            userNodes = allNodes.filter((n) => /^https?:\/\//i.test(n.url || ''));
            title = '\uD83D\uDCE1 机场列表'; // 📡
        }

        // 按类型过滤后、按分组过滤前的列表：回调端（node_action_*）就是按它解析序号的
        const typeList = userNodes;

        // 按分组过滤（null = 不过滤，'__none__' = 仅未分组）
        if (groupFilter === '__none__') {
            userNodes = userNodes.filter((n) => !(n.group || '').trim());
            title += ' · 未分组';
        } else if (groupFilter) {
            userNodes = userNodes.filter((n) => (n.group || '').trim() === groupFilter);
            title += ` · ${groupFilter}`;
        }

        // 回调端不知道分组过滤：分组视图里的序号必须是节点在 typeList 中的位置，
        // 否则按钮（以及后续带着同一序号的删除、启停）会作用到别的节点上。
        const actionIndexFor = (node, index) => {
            if (!groupFilter) return index;
            const found = node?.id
                ? typeList.findIndex((item) => item.id === node.id)
                : typeList.indexOf(node);
            return found === -1 ? index : found;
        };

        // 获取当前绑定的订阅组
        const boundProfileId = getUserBoundProfileId(config, userId);
        const boundProfile = boundProfileId ? profiles.find((p) => p.id === boundProfileId) : null;
        const boundNodeIds = new Set(boundProfile?.manualNodes || []);

        if (userNodes.length === 0) {
            let emptyMsg = `\uD83D\uDCCB <b>暂无${type === 'sub' ? '机场订阅' : type === 'node' ? '节点' : '资源'}</b>\n\n`; // 📋
            if (type === 'sub') emptyMsg += '发送包含 http/https 的链接即可添加机场订阅';
            else emptyMsg += '直接发送 ss/vless 等链接即可添加节点';

            if (messageId) {
                // Add back button even for empty list
                const keyboard = {
                    inline_keyboard: [[{ text: '🔙 返回菜单', callback_data: 'cmd_menu' }]],
                };
                await editTelegramMessage(chatId, messageId, emptyMsg, env, {
                    reply_markup: keyboard,
                });
            } else {
                await sendTelegramMessage(chatId, emptyMsg, env);
            }
            return;
        }

        const pageSize = 6; // 减少每页数量以容纳更多信息
        const totalPages = Math.ceil(userNodes.length / pageSize);
        const currentPage = Math.min(Math.max(0, page), totalPages - 1);
        const startIdx = currentPage * pageSize;
        const endIdx = Math.min(startIdx + pageSize, userNodes.length);

        let message = `\uD83D\uDCCB <b>${title}</b> (${userNodes.length} 个)\n`; // 📋
        message += `第 ${currentPage + 1}/${totalPages} 页`;
        if (boundProfile) {
            message += ` | 绑定: ${escapeHtml(boundProfile.name)}`;
        }
        message += '\n\n';

        for (let i = startIdx; i < endIdx; i++) {
            const node = userNodes[i];
            const actionIndex = actionIndexFor(node, i);
            const nodeUrl = node.url || '';
            const isSub = /^https?:\/\//i.test(nodeUrl);

            let protocol = '未知';
            if (isSub) {
                protocol = '订阅';
            } else if (nodeUrl.includes('://')) {
                try {
                    protocol = nodeUrl.split('://')[0].toUpperCase();
                } catch (e) {
                    protocol = 'UNKNOWN';
                }
            }

            const status = node.enabled ? '\u2705' : '\u26D4'; // ✅ ⛔
            const inProfile = boundNodeIds.has(node.id) ? '\uD83D\uDD17' : ''; // 🔗
            const typeIcon = isSub ? '\uD83D\uDCE1 ' : '\uD83D\uDE80 '; // 📡 🚀

            message += `<b>${actionIndex + 1}.</b> ${status}${inProfile} ${typeIcon}${escapeHtml(node.name || '未命名')} <code>${protocol}</code>\n`;
        }

        message += '\n点击序号查看详情和操作';

        // 构建按钮：当前页节点的快捷按钮
        const nodeButtons = [];
        for (let i = startIdx; i < endIdx; i++) {
            const isSubList = type === 'sub';
            // 如果是混合列表('all'), 检测URL; 如果是明确是 'sub', 则就是sub.
            // 但 handleListCommand 的 type 参数已经区分了 'node', 'sub', 'all'.
            // 这里我们尽量明确:
            const actionPrefix =
                type === 'sub' || (type === 'all' && /^https?:\/\//i.test(userNodes[i].url || ''))
                    ? 'node_action_sub_'
                    : 'node_action_node_';
            const actionIndex = actionIndexFor(userNodes[i], i);

            nodeButtons.push({
                text: `${actionIndex + 1}`,
                callback_data: `${actionPrefix}${actionIndex}`,
            });
        }

        // 分页按钮
        const navButtons = [];
        const typePrefix = type !== 'all' ? `${type}_` : '';

        if (currentPage > 0) {
            navButtons.push({
                text: '\u2B05\uFE0F',
                callback_data: `list_page_${typePrefix}${currentPage - 1}`,
            }); // ⬅️
        }

        // Add Back button in the middle or separate row?
        // Let's put pagination < > on one row, and Back on another or same?
        // Standard: <  Page  >
        // Row 2: Back

        navButtons.push({ text: `${currentPage + 1}/${totalPages}`, callback_data: 'noop' });

        if (currentPage < totalPages - 1) {
            navButtons.push({
                text: '\u27A1\uFE0F',
                callback_data: `list_page_${typePrefix}${currentPage + 1}`,
            }); // ➡️
        }

        const backButtonRow = [
            { text: '🔙 返回分组', callback_data: `cmd_list_${type === 'sub' ? 'sub' : 'node'}` },
            { text: '🏠 菜单', callback_data: 'cmd_menu' },
        ];

        const keyboard = {
            inline_keyboard: [nodeButtons, navButtons, backButtonRow],
        };

        if (messageId) {
            await editTelegramMessage(chatId, messageId, message, env, { reply_markup: keyboard });
        } else {
            await sendTelegramMessage(chatId, message, env, { reply_markup: keyboard });
        }
    } catch (error) {
        console.error('[Telegram Push] List command failed:', error);
        await sendTelegramMessage(chatId, `\u274C 获取列表失败: ${error.message}`, env); // ❌
    }
}

async function handleListTypeSelector(chatId, env, messageId = null, requestCache = null) {
    const message =
        '📋 <b>请选择列表类型</b>\n\n' +
        '🚀 节点列表：手动添加的代理节点\n' +
        '📡 机场列表：HTTP/HTTPS 机场订阅源\n\n' +
        '节点和机场订阅分开管理，避免序号混淆。';
    const keyboard = {
        inline_keyboard: [
            [
                { text: '🚀 节点列表', callback_data: 'cmd_list_node' },
                { text: '📡 机场列表', callback_data: 'cmd_list_sub' },
            ],
            [{ text: '🔙 返回菜单', callback_data: 'cmd_menu' }],
        ],
    };

    if (messageId) {
        await editTelegramMessage(chatId, messageId, message, env, {
            requestCache,
            reply_markup: keyboard,
        });
    } else {
        await sendTelegramMessage(chatId, message, env, { requestCache, reply_markup: keyboard });
    }
}

/**
 * 处理 /stats 命令
 */
async function handleStatsCommand(chatId, userId, env, requestCache = null) {
    try {
        const userNodes = await getUserNodes(userId, env);

        let subCount = 0;
        let nodeCount = 0;
        let enabledCount = 0;
        const protocolCounts = {};

        userNodes.forEach((node) => {
            const isSub = /^https?:\/\//i.test(node.url);

            if (isSub) {
                subCount++;
            } else {
                nodeCount++;
                const protocol = node.url.split('://')[0].toUpperCase();
                protocolCounts[protocol] = (protocolCounts[protocol] || 0) + 1;
            }

            if (node.enabled) enabledCount++;
        });

        const disabledCount = userNodes.length - enabledCount;

        let message = `\uD83D\uDCCA <b>统计信息</b>\n\n`; // 📊
        message += `资源总数: <b>${userNodes.length}</b>\n`;
        message += `├─ 订阅源: <b>${subCount}</b>\n`;
        message += `└─ 手动节点: <b>${nodeCount}</b>\n\n`;

        message += `状态:\n`;
        message += `\u2705 已启用: <b>${enabledCount}</b>\n`; // ✅
        message += `\u26D4 已禁用: <b>${disabledCount}</b>\n\n`; // ⛔

        if (Object.keys(protocolCounts).length > 0) {
            message += `<b>节点协议分布：</b>\n`;
            Object.entries(protocolCounts)
                .sort((a, b) => b[1] - a[1])
                .forEach(([protocol, count]) => {
                    message += `• ${protocol}: ${count}\n`;
                });
        }

        await sendTelegramMessage(chatId, message, env, { requestCache });
    } catch (error) {
        console.error('[Telegram Push] Stats command failed:', error);
        await sendTelegramMessage(chatId, `\u274C 获取统计失败: ${error.message}`, env, {
            requestCache,
        }); // ❌
    }
}

/**
 * 处理 /delete 命令
 */
async function handleDeleteCommand(chatId, userId, args, env) {
    try {
        const target = parseTargetArgs(args);

        if (target.type === 'none') {
            await sendTelegramMessage(
                chatId,
                '❌ <b>请指定要删除的节点</b>\n\n' +
                    '用法：\n' +
                    '/delete 1 - 删除第1个\n' +
                    '/delete 1,3,5 - 删除多个\n' +
                    '/delete all - 删除全部',
                env
            );
            return;
        }

        const { allSubscriptions, userNodes, indexMapping, storageAdapter } =
            await getNodesWithMapping(userId, env);

        if (userNodes.length === 0) {
            await sendTelegramMessage(chatId, '📋 暂无可删除的节点', env);
            return;
        }

        let indicesToDelete = [];

        if (target.type === 'all') {
            indicesToDelete = indexMapping;
        } else if (target.type === 'index') {
            for (const idx of target.values) {
                if (idx >= 0 && idx < userNodes.length) {
                    indicesToDelete.push(indexMapping[idx]);
                }
            }
        } else if (target.type === 'id') {
            for (const id of target.values) {
                const foundIdx = allSubscriptions.findIndex((s) => s.id === id);
                if (foundIdx !== -1 && indexMapping.includes(foundIdx)) {
                    indicesToDelete.push(foundIdx);
                }
            }
        }

        if (indicesToDelete.length === 0) {
            await sendTelegramMessage(chatId, '❌ 未找到指定的节点', env);
            return;
        }

        // 收集要删除的 ID
        const deletedIds = [];
        for (const idx of indicesToDelete) {
            if (allSubscriptions[idx]) {
                deletedIds.push(allSubscriptions[idx].id);
            }
        }

        // 删除节点（从后往前删除以保持索引正确）
        indicesToDelete.sort((a, b) => b - a);
        const deletedNames = [];
        for (const idx of indicesToDelete) {
            deletedNames.push(allSubscriptions[idx].name);
            allSubscriptions.splice(idx, 1);
        }

        await persistAllSubscriptions(storageAdapter, allSubscriptions);

        // 3. 清理订阅组中的引用
        try {
            const profiles = await readAllProfiles(storageAdapter);
            if (profiles.length > 0) {
                let profilesUpdated = false;
                const idsToRemove = new Set(deletedIds);

                profiles.forEach((profile) => {
                    // 清理 manualNodes
                    if (Array.isArray(profile.manualNodes)) {
                        const prevLen = profile.manualNodes.length;
                        profile.manualNodes = profile.manualNodes.filter(
                            (id) => !idsToRemove.has(id)
                        );
                        if (profile.manualNodes.length !== prevLen) profilesUpdated = true;
                    }
                    // 清理 subscriptions
                    if (Array.isArray(profile.subscriptions)) {
                        const prevLen = profile.subscriptions.length;
                        profile.subscriptions = profile.subscriptions.filter(
                            (id) => !idsToRemove.has(id)
                        );
                        if (profile.subscriptions.length !== prevLen) profilesUpdated = true;
                    }
                });

                if (profilesUpdated) {
                    await storageAdapter.putAllProfiles(profiles);
                    console.info(
                        `[Telegram Push] Cleaned up ${deletedIds.length} node references from profiles`
                    );
                }
            }
        } catch (cleanupError) {
            console.error('[Telegram Push] Cleanup profiles error:', cleanupError);
        }

        let message = `✅ <b>已删除 ${deletedNames.length} 个节点</b>\n\n`;
        if (deletedNames.length <= 5) {
            deletedNames.reverse().forEach((name) => {
                message += `• ${name}\n`;
            });
        }

        await sendTelegramMessage(chatId, message, env);
        console.info(`[Telegram Push] User ${userId} deleted ${deletedNames.length} nodes`);
    } catch (error) {
        console.error('[Telegram Push] Delete command failed:', error);
        await sendTelegramMessage(chatId, `❌ 删除失败: ${error.message}`, env);
    }
}

/**
 * 处理 /enable 命令
 */
async function handleEnableCommand(chatId, userId, args, env) {
    await handleToggleCommand(chatId, userId, args, env, true);
}

/**
 * 处理 /disable 命令
 */
async function handleDisableCommand(chatId, userId, args, env) {
    await handleToggleCommand(chatId, userId, args, env, false);
}

/**
 * 切换节点启用状态
 */
async function handleToggleCommand(chatId, userId, args, env, enable) {
    try {
        const target = parseTargetArgs(args);
        const action = enable ? '启用' : '禁用';
        const icon = enable ? '✅' : '⛔';

        if (target.type === 'none') {
            await sendTelegramMessage(
                chatId,
                `❌ <b>请指定要${action}的节点</b>\n\n` +
                    `用法：\n` +
                    `/${enable ? 'enable' : 'disable'} 1 - ${action}第1个\n` +
                    `/${enable ? 'enable' : 'disable'} 1,3,5 - ${action}多个\n` +
                    `/${enable ? 'enable' : 'disable'} all - ${action}全部`,
                env
            );
            return;
        }

        const { allSubscriptions, userNodes, indexMapping, storageAdapter } =
            await getNodesWithMapping(userId, env);

        if (userNodes.length === 0) {
            await sendTelegramMessage(chatId, `📋 暂无可${action}的节点`, env);
            return;
        }

        let indicesToToggle = [];

        if (target.type === 'all') {
            indicesToToggle = [...indexMapping];
        } else if (target.type === 'index') {
            for (const idx of target.values) {
                if (idx >= 0 && idx < userNodes.length) {
                    indicesToToggle.push(indexMapping[idx]);
                }
            }
        }

        if (indicesToToggle.length === 0) {
            await sendTelegramMessage(chatId, '❌ 未找到指定的节点', env);
            return;
        }

        const toggledNames = [];
        for (const idx of indicesToToggle) {
            allSubscriptions[idx].enabled = enable;
            toggledNames.push(allSubscriptions[idx].name);
        }

        await persistAllSubscriptions(storageAdapter, allSubscriptions);

        let message = `${icon} <b>已${action} ${toggledNames.length} 个节点</b>\n\n`;
        if (toggledNames.length <= 5) {
            toggledNames.forEach((name) => {
                message += `• ${name}\n`;
            });
        }

        await sendTelegramMessage(chatId, message, env);
    } catch (error) {
        console.error(`[Telegram Push] Toggle command failed:`, error);
        await sendTelegramMessage(
            chatId,
            `❌ ${enable ? '启用' : '禁用'}失败: ${error.message}`,
            env
        );
    }
}

/**
 * 处理 /search 命令
 */
async function handleSearchCommand(chatId, userId, args, env) {
    try {
        const keyword = args.join(' ').trim();

        if (!keyword) {
            await sendTelegramMessage(
                chatId,
                '🔍 <b>搜索节点</b>\n\n' +
                    '用法：/search <关键词>\n\n' +
                    '示例：\n' +
                    '/search 香港\n' +
                    '/search vmess\n' +
                    '/search HK',
                env
            );
            return;
        }

        const userNodes = await getUserNodes(userId, env);
        const lowerKeyword = keyword.toLowerCase();

        const results = userNodes.filter((node, idx) => {
            const protocol = node.url.split('://')[0].toLowerCase();
            return (
                node.name.toLowerCase().includes(lowerKeyword) || protocol.includes(lowerKeyword)
            );
        });

        if (results.length === 0) {
            await sendTelegramMessage(chatId, `🔍 未找到包含 "<b>${keyword}</b>" 的节点`, env);
            return;
        }

        let message = `🔍 <b>搜索结果</b>：${results.length} 个\n\n`;

        results.slice(0, 10).forEach((node, i) => {
            const protocol = node.url.split('://')[0].toUpperCase();
            const status = node.enabled ? '✅' : '⛔';
            const originalIdx = userNodes.indexOf(node) + 1;
            message += `<b>${originalIdx}.</b> ${status} ${node.name} (${protocol})\n`;
        });

        if (results.length > 10) {
            message += `\n... 还有 ${results.length - 10} 个结果`;
        }

        await sendTelegramMessage(chatId, message, env);
    } catch (error) {
        console.error('[Telegram Push] Search command failed:', error);
        await sendTelegramMessage(chatId, `❌ 搜索失败: ${error.message}`, env);
    }
}

/**
 * 处理 /sub 命令 - 获取订阅链接
 */
async function handleSubCommand(chatId, args, env, request, requestCache = null) {
    try {
        const cache = requestCache || createRequestCache();
        const profiles = await getCachedProfiles(env, cache);
        const settings = await getCachedSettings(env, cache);

        // 获取公开的订阅组
        const publicProfiles = profiles.filter((p) => p.isPublic);

        if (publicProfiles.length === 0) {
            await sendTelegramMessage(
                chatId,
                '🔗 <b>暂无公开订阅组</b>\n\n' + '请在 Web 界面创建订阅组并设为公开',
                env
            );
            return;
        }

        // 获取基础 URL - 优先使用设置中的域名
        let baseUrl = getConfiguredPublicBaseUrl(settings);
        if (!baseUrl && request?.url) {
            try {
                const url = new URL(request.url);
                baseUrl = `${url.protocol}//${url.host}`;
            } catch (e) {
                baseUrl = '';
            }
        }

        if (args.length > 0) {
            // 查找指定订阅组
            const targetName = args.join(' ').trim().toLowerCase();
            const profile = publicProfiles.find(
                (p) =>
                    p.name.toLowerCase().includes(targetName) || p.id.toLowerCase() === targetName
            );

            if (!profile) {
                await sendTelegramMessage(
                    chatId,
                    `❌ 未找到名为 "<b>${escapeHtml(args.join(' '))}</b>" 的订阅组`,
                    env
                );
                return;
            }

            let message = `🔗 <b>${profile.name}</b>\n\n`;
            if (baseUrl) {
                message += `订阅链接：\n<code>${baseUrl}/sub/${profile.id}</code>\n\n`;
                message += `点击链接可复制`;
            } else {
                message += `订阅组 ID：<code>${profile.id}</code>\n\n`;
                message += `💡 请在设置中配置公开域名以获取完整链接`;
            }

            await sendTelegramMessage(chatId, message, env);
        } else {
            // 列出所有公开订阅组
            let message = `🔗 <b>订阅组列表</b>\n\n`;

            publicProfiles.forEach((profile, i) => {
                message += `<b>${i + 1}. ${profile.name}</b>\n`;
                if (baseUrl) {
                    message += `<code>${baseUrl}/sub/${profile.id}</code>\n\n`;
                } else {
                    message += `ID: <code>${profile.id}</code>\n\n`;
                }
            });

            if (!baseUrl) {
                message += `💡 请在设置中配置公开域名`;
            } else {
                message += `💡 使用 /sub <名称> 获取指定订阅`;
            }

            await sendTelegramMessage(chatId, message, env);
        }
    } catch (error) {
        console.error('[Telegram Push] Sub command failed:', error);
        await sendTelegramMessage(chatId, `❌ 获取订阅失败: ${escapeHtml(error.message)}`, env);
    }
}

/**
 * 处理订阅获取 - 简化版（用于快捷菜单，不需要 request）
 */
async function handleSubCommandSimple(chatId, env, requestCache = null) {
    try {
        const cache = requestCache || createRequestCache();
        const profiles = await getCachedProfiles(env, cache);
        const settings = await getCachedSettings(env, cache);

        // 获取公开的订阅组
        const publicProfiles = profiles.filter((p) => p.isPublic);

        if (publicProfiles.length === 0) {
            await sendTelegramMessage(
                chatId,
                '🔗 <b>暂无公开订阅组</b>\n\n' + '请在 Web 界面创建订阅组并设为公开',
                env
            );
            return;
        }

        // 尝试从设置中获取域名
        const customDomain = getConfiguredPublicBaseUrl(settings);

        let message = '🔗 <b>订阅组列表</b>\n\n';

        publicProfiles.forEach((profile, i) => {
            message += `<b>${i + 1}. ${profile.name}</b>\n`;
            message += `ID: <code>${profile.id}</code>\n`;
            if (customDomain) {
                message += `链接: <code>${customDomain}/sub/${profile.id}</code>\n`;
            }
            message += '\n';
        });

        if (!customDomain) {
            message += '💡 请使用 /sub 命令获取完整链接';
        }

        await sendTelegramMessage(chatId, message, env);
    } catch (error) {
        console.error('[Telegram Push] Sub command simple failed:', error);
        await sendTelegramMessage(chatId, `❌ 获取订阅失败: ${escapeHtml(error.message)}`, env);
    }
}

/**
 * 处理 /rename 命令
 */
async function handleRenameCommand(chatId, userId, args, env) {
    try {
        if (args.length < 2) {
            await sendTelegramMessage(
                chatId,
                '✏️ <b>重命名节点</b>\n\n' +
                    '用法：/rename [序号] [新名称]\n\n' +
                    '示例：/rename 1 香港节点01',
                env
            );
            return;
        }

        const idx = parseInt(args[0]) - 1;
        const newName = args.slice(1).join(' ').trim();

        if (isNaN(idx) || idx < 0) {
            await sendTelegramMessage(chatId, '❌ 请输入有效的序号', env);
            return;
        }

        if (!newName) {
            await sendTelegramMessage(chatId, '❌ 请输入新名称', env);
            return;
        }

        const { allSubscriptions, userNodes, indexMapping, storageAdapter } =
            await getNodesWithMapping(userId, env);

        if (idx >= userNodes.length) {
            await sendTelegramMessage(
                chatId,
                `❌ 序号超出范围（共 ${userNodes.length} 个节点）`,
                env
            );
            return;
        }

        const allIdx = indexMapping[idx];
        const oldName = allSubscriptions[allIdx].name;
        allSubscriptions[allIdx].name = newName;

        await persistAllSubscriptions(storageAdapter, allSubscriptions);

        await sendTelegramMessage(
            chatId,
            `✅ <b>重命名成功</b>\n\n` + `原名称：${oldName}\n` + `新名称：${newName}`,
            env
        );
    } catch (error) {
        console.error('[Telegram Push] Rename command failed:', error);
        await sendTelegramMessage(chatId, `❌ 重命名失败: ${escapeHtml(error.message)}`, env);
    }
}

/**
 * 处理 /info 命令 - 节点详情
 */
async function handleInfoCommand(chatId, userId, args, env) {
    try {
        if (args.length === 0) {
            await sendTelegramMessage(
                chatId,
                '📄 <b>查看节点详情</b>\n\n' + '用法：/info <序号>\n' + '示例：/info 1',
                env
            );
            return;
        }

        const idx = parseInt(args[0]) - 1;
        if (isNaN(idx) || idx < 0) {
            await sendTelegramMessage(chatId, '❌ 请输入有效的序号', env);
            return;
        }

        const userNodes = await getUserNodes(userId, env);

        if (idx >= userNodes.length) {
            await sendTelegramMessage(
                chatId,
                `❌ 序号超出范围（共 ${userNodes.length} 个节点）`,
                env
            );
            return;
        }

        const node = userNodes[idx];
        const protocol = node.url.split('://')[0].toUpperCase();
        const status = node.enabled ? '✅ 启用' : '⛔ 禁用';
        const createdAt = node.created_at
            ? new Date(node.created_at).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })
            : '未知';

        // 脱敏显示服务器地址
        let serverInfo = '未解析';
        try {
            const urlPart = node.url.split('://')[1]?.split('#')[0];
            if (urlPart) {
                // 简单脱敏
                serverInfo =
                    urlPart.length > 20
                        ? urlPart.substring(0, 10) + '...' + urlPart.slice(-8)
                        : urlPart;
            }
        } catch {}

        let message = `📄 <b>节点详情 #${idx + 1}</b>\n\n`;
        message += `<b>名称：</b>${node.name}\n`;
        message += `<b>协议：</b>${protocol}\n`;
        message += `<b>状态：</b>${status}\n`;
        message += `<b>ID：</b><code>${node.id}</code>\n`;
        message += `<b>添加：</b>${createdAt}\n`;

        // 操作按钮
        const keyboard = {
            inline_keyboard: [
                [
                    { text: '📋 复制链接', callback_data: `copy_node_${idx}` },
                    {
                        text: node.enabled ? '⛔ 禁用' : '✅ 启用',
                        callback_data: `toggle_node_${idx}`,
                    },
                ],
                [
                    { text: '✏️ 重命名', callback_data: `prompt_rename_${idx}` },
                    { text: '🗑️ 删除', callback_data: `confirm_delete_${idx}` },
                ],
            ],
        };

        await sendTelegramMessage(chatId, message, env, { reply_markup: keyboard });
    } catch (error) {
        console.error('[Telegram Push] Info command failed:', error);
        await sendTelegramMessage(chatId, `❌ 获取详情失败: ${escapeHtml(error.message)}`, env);
    }
}

/**
 * 处理 /copy 命令 - 复制节点链接
 */
async function handleCopyCommand(chatId, userId, args, env) {
    try {
        const target = parseTargetArgs(args);

        if (target.type === 'none') {
            await sendTelegramMessage(
                chatId,
                '📋 <b>复制节点链接</b>\n\n' +
                    '用法：/copy <序号>\n' +
                    '示例：/copy 1\n' +
                    '示例：/copy 1,2,3',
                env
            );
            return;
        }

        const userNodes = await getUserNodes(userId, env);

        if (userNodes.length === 0) {
            await sendTelegramMessage(chatId, '📋 暂无节点', env);
            return;
        }

        let indicesToCopy = [];

        if (target.type === 'all') {
            indicesToCopy = userNodes.map((_, i) => i);
        } else if (target.type === 'index') {
            indicesToCopy = target.values.filter((idx) => idx >= 0 && idx < userNodes.length);
        }

        if (indicesToCopy.length === 0) {
            await sendTelegramMessage(chatId, '❌ 未找到指定的节点', env);
            return;
        }

        // 生成链接文本
        const links = indicesToCopy.map((idx) => userNodes[idx].url).join('\n');

        if (indicesToCopy.length === 1) {
            const node = userNodes[indicesToCopy[0]];
            await sendTelegramMessage(
                chatId,
                `📋 <b>${node.name}</b>\n\n<code>${node.url}</code>\n\n点击上方链接可复制`,
                env
            );
        } else {
            await sendTelegramMessage(
                chatId,
                `📋 <b>已复制 ${indicesToCopy.length} 个节点链接</b>\n\n<code>${links}</code>`,
                env
            );
        }
    } catch (error) {
        console.error('[Telegram Push] Copy command failed:', error);
        await sendTelegramMessage(chatId, `❌ 复制失败: ${escapeHtml(error.message)}`, env);
    }
}

/**
 * 处理 /export 命令 - 导出节点
 */
async function handleExportCommand(chatId, userId, args, env) {
    try {
        const userNodes = await getUserNodes(userId, env);

        if (userNodes.length === 0) {
            await sendTelegramMessage(chatId, '📦 暂无可导出的节点', env);
            return;
        }

        const format = args[0]?.toLowerCase() || 'base64';

        let content = '';
        let formatName = '';

        switch (format) {
            case 'url':
            case 'raw':
                // 原始链接格式
                content = userNodes.map((n) => n.url).join('\n');
                formatName = '原始链接';
                break;

            case 'base64':
            default:
                // Base64 格式
                const urls = userNodes.map((n) => n.url).join('\n');
                content = btoa(unescape(encodeURIComponent(urls)));
                formatName = 'Base64';
                break;
        }

        let message = `📦 <b>导出成功</b>\n\n`;
        message += `格式：${formatName}\n`;
        message += `节点：${userNodes.length} 个\n\n`;

        if (content.length > 3000) {
            // 内容太长，分块发送
            message += `内容较长，请分段复制：`;
            await sendTelegramMessage(chatId, message, env);

            // 分块发送
            const chunkSize = 3000;
            for (let i = 0; i < content.length; i += chunkSize) {
                const chunk = content.substring(i, i + chunkSize);
                await sendTelegramMessage(chatId, `<code>${chunk}</code>`, env);
            }
        } else {
            message += `<code>${content}</code>`;
            await sendTelegramMessage(chatId, message, env);
        }

        await sendTelegramMessage(
            chatId,
            '💡 <b>导出格式</b>\n' + '/export - Base64（默认）\n' + '/export url - 原始链接',
            env
        );
    } catch (error) {
        console.error('[Telegram Push] Export command failed:', error);
        await sendTelegramMessage(chatId, `❌ 导出失败: ${escapeHtml(error.message)}`, env);
    }
}

/**
 * 处理 /import 命令 - 导入节点
 */
async function handleImportCommand(chatId, userId, args, env) {
    try {
        if (args.length === 0) {
            await sendTelegramMessage(
                chatId,
                '📥 <b>导入节点</b>\n\n' +
                    '用法：/import <Base64 或订阅链接>\n\n' +
                    '支持：\n' +
                    '• Base64 编码的节点\n' +
                    '• 订阅链接（http/https）\n\n' +
                    '示例：\n' +
                    '/import c3M6Ly9...\n' +
                    '/import https://example.com/sub',
                env
            );
            return;
        }

        const input = args.join(' ').trim();
        let nodeUrls = [];

        // 判断是订阅链接还是 Base64
        if (input.startsWith('http://') || input.startsWith('https://')) {
            // 获取订阅内容
            await sendTelegramMessage(chatId, '⏳ 正在获取订阅内容...', env);

            try {
                // 与订阅链路同一道公网校验：拒绝本地 / 内网 / 元数据地址
                const requestUrl = assertPublicNetworkUrl(input).toString();
                const response = await fetch(requestUrl, {
                    method: 'GET',
                    headers: {
                        'User-Agent': 'v2rayN/7.23',
                        Accept: '*/*',
                    },
                    signal: AbortSignal.timeout(IMPORT_FETCH_TIMEOUT_MS),
                });

                if (!response.ok) {
                    throw new Error(`HTTP ${response.status}`);
                }

                const content = await response.text();

                // 尝试 Base64 解码
                try {
                    const decoded = decodeURIComponent(escape(atob(content.trim())));
                    nodeUrls = extractNodeUrls(decoded);
                } catch {
                    // 直接尝试提取
                    nodeUrls = extractNodeUrls(content);
                }
            } catch (fetchError) {
                await sendTelegramMessage(chatId, `❌ 获取订阅失败: ${fetchError.message}`, env);
                return;
            }
        } else {
            // 尝试 Base64 解码
            try {
                const decoded = decodeURIComponent(escape(atob(input)));
                nodeUrls = extractNodeUrls(decoded);
            } catch {
                // 直接尝试提取
                nodeUrls = extractNodeUrls(input);
            }
        }

        if (nodeUrls.length === 0) {
            await sendTelegramMessage(chatId, '❌ 未识别到有效的节点链接', env);
            return;
        }

        // 添加节点
        const storageAdapter = await getStorageAdapter(env);

        const addedNodes = nodeUrls.map((url) => ({
            id: generateId(),
            name: extractNodeName(url),
            url: url,
            enabled: true,
            source: 'telegram',
            telegram_user_id: userId,
            created_at: new Date().toISOString(),
        }));

        await appendSubscriptions(storageAdapter, addedNodes, async () => [
            ...(await readAllSubscriptions(storageAdapter)),
            ...addedNodes,
        ]);

        await sendTelegramMessage(
            chatId,
            `✅ <b>导入成功</b>\n\n成功导入 ${addedNodes.length} 个节点\n\n发送 /list 查看列表`,
            env
        );

        console.info(`[Telegram Push] User ${userId} imported ${addedNodes.length} nodes`);
    } catch (error) {
        console.error('[Telegram Push] Import command failed:', error);
        await sendTelegramMessage(chatId, `❌ 导入失败: ${escapeHtml(error.message)}`, env);
    }
}

/**
 * 处理 /sort 命令 - 节点排序
 */
async function handleSortCommand(chatId, userId, args, env) {
    try {
        const sortType = args[0]?.toLowerCase() || '';

        if (!sortType || !['name', 'protocol', 'time', 'status'].includes(sortType)) {
            await sendTelegramMessage(
                chatId,
                '🔄 <b>节点排序</b>\n\n' +
                    '用法：/sort <类型>\n\n' +
                    '类型：\n' +
                    '• name - 按名称排序\n' +
                    '• protocol - 按协议排序\n' +
                    '• time - 按时间排序\n' +
                    '• status - 按状态排序',
                env
            );
            return;
        }

        const { allSubscriptions, userNodes, indexMapping, storageAdapter } =
            await getNodesWithMapping(userId, env);

        if (userNodes.length === 0) {
            await sendTelegramMessage(chatId, '📋 暂无可排序的节点', env);
            return;
        }

        // 创建排序映射
        const sortedIndices = [...Array(userNodes.length).keys()];

        switch (sortType) {
            case 'name':
                sortedIndices.sort((a, b) =>
                    userNodes[a].name.localeCompare(userNodes[b].name, 'zh-CN')
                );
                break;
            case 'protocol':
                sortedIndices.sort((a, b) => {
                    const pa = userNodes[a].url.split('://')[0];
                    const pb = userNodes[b].url.split('://')[0];
                    return pa.localeCompare(pb);
                });
                break;
            case 'time':
                sortedIndices.sort((a, b) => {
                    const ta = new Date(userNodes[a].created_at || 0).getTime();
                    const tb = new Date(userNodes[b].created_at || 0).getTime();
                    return tb - ta; // 新的在前
                });
                break;
            case 'status':
                sortedIndices.sort((a, b) => {
                    return (userNodes[b].enabled ? 1 : 0) - (userNodes[a].enabled ? 1 : 0);
                });
                break;
        }

        // 重新排列节点
        const sortedNodes = sortedIndices.map((i) => userNodes[i]);

        // 从 allSubscriptions 中移除用户节点
        const indicesToRemove = [...indexMapping].sort((a, b) => b - a);
        for (const idx of indicesToRemove) {
            allSubscriptions.splice(idx, 1);
        }

        // 将排序后的节点添加回去
        allSubscriptions.unshift(...sortedNodes);

        await persistAllSubscriptions(storageAdapter, allSubscriptions);

        const sortNames = { name: '名称', protocol: '协议', time: '时间', status: '状态' };
        await sendTelegramMessage(
            chatId,
            `✅ <b>排序完成</b>\n\n已按${sortNames[sortType]}排序 ${userNodes.length} 个节点`,
            env
        );
    } catch (error) {
        console.error('[Telegram Push] Sort command failed:', error);
        await sendTelegramMessage(chatId, `❌ 排序失败: ${escapeHtml(error.message)}`, env);
    }
}

/**
 * 处理 /dup 命令 - 去重检测
 */
async function handleDupCommand(chatId, userId, args, env) {
    try {
        const action = args[0]?.toLowerCase() || '';

        const { allSubscriptions, userNodes, indexMapping, storageAdapter } =
            await getNodesWithMapping(userId, env);

        if (userNodes.length === 0) {
            await sendTelegramMessage(chatId, '📋 暂无节点', env);
            return;
        }

        // 检测重复（基于 URL）
        const urlMap = new Map();
        const duplicates = [];

        userNodes.forEach((node, idx) => {
            const url = node.url;
            if (urlMap.has(url)) {
                duplicates.push({ idx, node, originalIdx: urlMap.get(url) });
            } else {
                urlMap.set(url, idx);
            }
        });

        if (duplicates.length === 0) {
            await sendTelegramMessage(
                chatId,
                '✅ <b>未发现重复节点</b>\n\n所有节点链接都是唯一的',
                env
            );
            return;
        }

        if (action === 'clean' || action === 'remove') {
            // 自动清理重复
            const indicesToDelete = duplicates
                .map((d) => indexMapping[d.idx])
                .sort((a, b) => b - a);

            for (const idx of indicesToDelete) {
                allSubscriptions.splice(idx, 1);
            }

            await persistAllSubscriptions(storageAdapter, allSubscriptions);

            await sendTelegramMessage(
                chatId,
                `✅ <b>去重完成</b>\n\n已删除 ${duplicates.length} 个重复节点`,
                env
            );
        } else {
            // 显示重复信息
            let message = `🔍 <b>发现 ${duplicates.length} 个重复节点</b>\n\n`;

            duplicates.slice(0, 5).forEach(({ idx, node, originalIdx }) => {
                message += `• #${idx + 1} 与 #${originalIdx + 1} 重复\n`;
                message += `  ${node.name}\n`;
            });

            if (duplicates.length > 5) {
                message += `\n... 还有 ${duplicates.length - 5} 个重复`;
            }

            message += '\n\n发送 /dup clean 自动清理重复';

            const keyboard = {
                inline_keyboard: [[{ text: '🗑️ 清理重复节点', callback_data: 'cmd_dup_clean' }]],
            };

            await sendTelegramMessage(chatId, message, env, { reply_markup: keyboard });
        }
    } catch (error) {
        console.error('[Telegram Push] Dup command failed:', error);
        await sendTelegramMessage(chatId, `❌ 去重检测失败: ${escapeHtml(error.message)}`, env);
    }
}

/**
 * 处理 /bind 命令 - 绑定默认订阅组
 */
async function handleBindCommand(chatId, userId, args, env, requestCache = null) {
    try {
        const cache = requestCache || createRequestCache();
        const profiles = await getCachedProfiles(env, cache);
        const settings = await getCachedSettings(env, cache);
        const config = settings.telegram_push_config || {};

        // 没有参数时列出订阅组
        if (args.length === 0) {
            if (profiles.length === 0) {
                await sendTelegramMessage(chatId, '📋 暂无订阅组\n\n请在 Web 界面创建', env, {
                    requestCache,
                });
                return;
            }

            let message = '🔗 <b>绑定订阅组</b>\n\n';
            message += '当前绑定: ';

            const currentProfileId = getUserBoundProfileId(config, userId);
            if (currentProfileId) {
                const current = profiles.find((p) => p.id === currentProfileId);
                message += current ? `<b>${current.name}</b>` : '(已失效)';
            } else {
                message += '无';
            }

            message += '\n\n可用订阅组:\n';
            profiles.forEach((p, i) => {
                const isCurrent = p.id === currentProfileId;
                message += `${isCurrent ? '✅' : ''} ${i + 1}. ${p.name}\n`;
            });
            message += '\n用法: /bind [序号]';

            // 生成快捷按钮
            const buttons = profiles.slice(0, 6).map((p, i) => ({
                text: `${i + 1}. ${p.name.substring(0, 8)}`,
                callback_data: `bind_profile_${p.id}`,
            }));

            const keyboard = {
                inline_keyboard: [
                    buttons.slice(0, 3),
                    buttons.slice(3, 6),
                    [{ text: '❌ 解除绑定', callback_data: 'unbind_profile' }],
                ].filter((row) => row.length > 0),
            };

            await sendTelegramMessage(chatId, message, env, {
                reply_markup: keyboard,
                requestCache,
            });
            return;
        }

        // 绑定指定订阅组
        const idx = parseInt(args[0]) - 1;
        if (isNaN(idx) || idx < 0 || idx >= profiles.length) {
            await sendTelegramMessage(chatId, '❌ 无效的序号', env, { requestCache });
            return;
        }

        const targetProfile = profiles[idx];

        // 更新配置
        setUserBoundProfileId(config, userId, targetProfile.id);
        config.auto_bind = true;
        settings.telegram_push_config = config;
        cache.settings = settings;
        await persistCachedSettings(env, cache);

        await sendTelegramMessage(
            chatId,
            `✅ <b>绑定成功</b>\n\n` +
                `已绑定到: <b>${targetProfile.name}</b>\n\n` +
                `之后添加的节点将自动关联到此订阅组`,
            env,
            { requestCache }
        );
    } catch (error) {
        console.error('[Telegram Push] Bind command failed:', error);
        await sendTelegramMessage(chatId, `❌ 绑定失败: ${escapeHtml(error.message)}`, env, {
            requestCache,
        });
    }
}

/**
 * 处理 /unbind 命令 - 解除绑定
 */
async function handleUnbindCommand(chatId, userId, env, requestCache = null) {
    try {
        const cache = requestCache || createRequestCache();
        const settings = await getCachedSettings(env, cache);
        const config = settings.telegram_push_config || {};

        if (!getUserBoundProfileId(config, userId)) {
            await sendTelegramMessage(chatId, '馃搵 褰撳墠鏈粦瀹氫换浣曡闃呯粍', env);
            return;
        }

        setUserBoundProfileId(config, userId, '');
        settings.telegram_push_config = config;
        cache.settings = settings;
        await persistCachedSettings(env, cache);

        await sendTelegramMessage(
            chatId,
            '✅ <b>解除绑定成功</b>\n\n' + '之后添加的节点将不再自动关联订阅组',
            env
        );
    } catch (error) {
        console.error('[Telegram Push] Unbind command failed:', error);
        await sendTelegramMessage(chatId, `❌ 解除绑定失败: ${escapeHtml(error.message)}`, env);
    }
}

/**
 * 处理节点输入（核心逻辑）
 */
async function handleNodeInput(chatId, text, userId, env, requestCache = null, options = {}) {
    // 同一批导入的节点共用一个分组名（文件导入用文件名，文本导入用时间）
    const importGroupName = options.groupName || buildImportGroupName(options);
    try {
        const cache = requestCache || createRequestCache();
        const config = await getTelegramPushConfig(env, cache);

        // 检查频率限制
        const rateLimitCheck = await checkRateLimit(userId, env, config);
        if (!rateLimitCheck.allowed) {
            await sendTelegramMessage(chatId, `❌ ${rateLimitCheck.reason}`, env);
            return createJsonResponse({ ok: true });
        }

        // 1. 尝试提取节点链接 (SS, VLESS 等)
        let nodeUrls = extractNodeUrls(text);
        let importType = 'node'; // node | subscription

        // 2. 提取订阅链接（支持一条消息里多行/多个订阅链接）
        const subscriptionUrls = extractSubscriptionUrls(text).filter(
            (url) => !nodeUrls.includes(url)
        );

        if (nodeUrls.length > 0 && subscriptionUrls.length > 0) {
            // 节点与订阅混发：订阅链接优先按订阅导入，节点单独导入
            importType = 'mixed';
        } else if (nodeUrls.length === 0 && subscriptionUrls.length > 0) {
            importType = 'subscription';
        }

        if (nodeUrls.length === 0 && subscriptionUrls.length === 0) {
            await sendTelegramMessage(
                chatId,
                '❌ <b>未识别到有效的链接</b>\n\n' +
                    '支持的内容：\n' +
                    '1. 节点链接 (SS, VMess, VLESS, Hysteria, etc.)\n' +
                    '2. 订阅链接 (HTTP/HTTPS) — <b>可一条消息发多个，每行一个</b>\n\n' +
                    '发送 /help 查看使用帮助',
                env
            );
            return createJsonResponse({ ok: true });
        }

        const storageAdapter = await getCachedStorageAdapter(env, cache);
        const allSubscriptions = await getCachedSubscriptions(env, cache);

        // 3. 批量处理与去重
        // 订阅链接与节点链接一并处理：订阅（http/https）存为订阅源，节点存为手动节点，
        // 前端通过 URL 协议区分。这样「一条消息发多个订阅链接」可一次全部导入。
        const allUrls =
            importType === 'subscription'
                ? [...subscriptionUrls]
                : [...subscriptionUrls, ...nodeUrls];
        const addedNodes = [];
        const ignoredUrls = [];

        for (const url of allUrls) {
            // 去重检测
            const exists = allSubscriptions.some((sub) => sub.url === url);
            if (exists) {
                ignoredUrls.push(url);
                continue;
            }

            const isSubscription = /^https?:\/\//i.test(url);
            const defaultName = isSubscription
                ? `订阅源 ${new URL(url).hostname}`
                : extractNodeName(url);

            const node = {
                id: generateId(),
                name: defaultName,
                url: url,
                enabled: true,
                source: 'telegram',
                // 同一批导入的节点归入同一分组，便于在网页端按组管理/加入订阅组
                group: importGroupName,
                telegram_user_id: userId,
                created_at: new Date().toISOString(),
            };

            // 注意：MiSub 中订阅源也通过 KV_KEY_SUBS 存储
            // 前端通过 URL 格式区分是“手动节点”还是“订阅源”
            // 订阅源 -> type: subscription or implied by http protocol

            allSubscriptions.unshift(node);
            addedNodes.push(node);
        }

        if (addedNodes.length === 0) {
            await sendTelegramMessage(
                chatId,
                `⚠️ <b>未添加任何节点</b>\n\n` +
                    `检测到 ${ignoredUrls.length} 个重复链接，已自动忽略。`,
                env
            );
            return createJsonResponse({ ok: true });
        }

        await appendSubscriptions(storageAdapter, addedNodes, async () => allSubscriptions);

        // [Verification] Read-Your-Writes Check
        try {
            const verifySubs = await readAllSubscriptions(storageAdapter);
            const isVerified = addedNodes.every((added) =>
                verifySubs.some((s) => s.id === added.id)
            );
            if (!isVerified) {
                console.warn('[Telegram Push] KV Verification failed');
                throw new Error('KV Write Verification Failed. Please try again.');
            }
        } catch (verifyError) {
            console.error('[Telegram Push] KV Verification error:', verifyError);
            if (verifyError.message.includes('Verification Failed')) throw verifyError;
        }

        // 4. 自动关联到订阅组 (分类处理)
        let boundProfileName = '';
        const boundProfileId = getUserBoundProfileId(config, userId);
        if (boundProfileId) {
            const profiles = await readAllProfiles(storageAdapter);
            const targetProfile = profiles.find((p) => p.id === boundProfileId);

            if (targetProfile) {
                // 分类 ID
                const subIds = addedNodes
                    .filter((n) => /^https?:\/\//i.test(n.url))
                    .map((n) => n.id);
                const nodeIds = addedNodes
                    .filter((n) => !/^https?:\/\//i.test(n.url))
                    .map((n) => n.id);

                let updated = false;

                if (nodeIds.length > 0) {
                    targetProfile.manualNodes = targetProfile.manualNodes || [];
                    targetProfile.manualNodes.push(...nodeIds);
                    updated = true;
                }

                if (subIds.length > 0) {
                    targetProfile.subscriptions = targetProfile.subscriptions || [];
                    targetProfile.subscriptions.push(...subIds);
                    updated = true;
                }

                if (updated) {
                    await storageAdapter.putAllProfiles(profiles);
                    boundProfileName = targetProfile.name;
                }
            }
        }

        // 5. 清除节点缓存，确保 Bot 新增/关联的节点能立即出现在实际订阅输出中
        try {
            const cacheResult = await clearAllNodeCaches(storageAdapter);
            console.info(
                `[Telegram Push] Cleared ${cacheResult?.cleared ?? 0} node caches after node import`
            );
        } catch (cacheError) {
            console.warn(
                '[Telegram Push] Failed to clear node caches after node import:',
                cacheError?.message || cacheError
            );
        }

        // 6. 发送反馈消息
        let message;
        const totalIgnored = ignoredUrls.length;
        const ignoreMsg = totalIgnored > 0 ? `\n⚠️ 已跳过 ${totalIgnored} 个重复链接` : '';

        if (addedNodes.length === 1) {
            const node = addedNodes[0];
            const isSub = /^https?:\/\//i.test(node.url);
            const typeLabel = isSub ? '📡 订阅源' : '🚀 节点';

            message =
                `✅ <b>${typeLabel}添加成功！</b>\n\n` +
                `📋 信息：\n` +
                `• 名称: ${escapeHtml(node.name)}\n` +
                // 对于订阅源显示域名，对于节点显示协议
                `• 类型: ${isSub ? new URL(node.url).hostname : node.url.split('://')[0].toUpperCase()}`;

            if (boundProfileName) {
                message += `\n• 已关联: ${escapeHtml(boundProfileName)}`;
            }
            message += ignoreMsg;
            message += `\n\n💡 发送 /list 查看列表`;
        } else {
            message = `✅ <b>成功添加 ${addedNodes.length} 个项目</b>${ignoreMsg}\n\n`;
            addedNodes.slice(0, 5).forEach((node, index) => {
                const isSub = /^https?:\/\//i.test(node.url);
                const label = isSub ? '[订阅]' : `[${node.url.split('://')[0].toUpperCase()}]`;
                message += `${index + 1}. ${escapeHtml(node.name)} ${label}\n`;
            });
            if (addedNodes.length > 5) {
                message += `... 等 ${addedNodes.length} 个\n`;
            }
            if (boundProfileName) {
                message += `\n🔗 已关联到: ${escapeHtml(boundProfileName)}`;
            }
            message += `\n📋 发送 /list 查看完整列表`;
        }

        await sendTelegramMessage(chatId, message, env);
        console.info(
            `[Telegram Push] User ${userId} added ${addedNodes.length} items (Ignored ${totalIgnored})`
        );

        return createJsonResponse({ ok: true });
    } catch (error) {
        console.error('[Telegram Push] Node addition failed:', error);
        await sendTelegramMessage(
            chatId,
            `❌ <b>添加失败</b>\n\n错误: ${escapeHtml(error.message)}`,
            env
        );
        return createJsonResponse({ ok: true });
    }
}

// ==================== 命令路由 ====================

/**
 * 处理命令
 */
async function handleCommand(chatId, text, userId, env, request, requestCache = null) {
    const parts = text.split(/\s+/);
    const command = parts[0].toLowerCase().split('@')[0]; // 移除 @botname
    const args = parts.slice(1);

    switch (command) {
        case '/start':
            await handleStartCommand(chatId, env);
            break;

        case '/help':
            await handleHelpCommand(chatId, env);
            break;

        case '/menu':
            await handleMenuCommand(chatId, env, null, requestCache);
            break;

        case '/list':
            if (args[0]?.toLowerCase() === 'node' || args[0] === '节点') {
                await handleListCommand(chatId, userId, env, 0, 'node', null, requestCache);
            } else if (
                ['sub', 'airport', 'subscription', '订阅', '机场'].includes(args[0]?.toLowerCase())
            ) {
                await handleListCommand(chatId, userId, env, 0, 'sub', null, requestCache);
            } else {
                await handleListTypeSelector(chatId, env, null, requestCache);
            }
            break;

        case '/stats':
            await handleStatsCommand(chatId, userId, env, requestCache);
            break;

        case '/delete':
        case '/del':
        case '/rm':
            await handleDeleteCommand(chatId, userId, args, env);
            break;

        case '/enable':
        case '/on':
            await handleEnableCommand(chatId, userId, args, env);
            break;

        case '/disable':
        case '/off':
            await handleDisableCommand(chatId, userId, args, env);
            break;

        case '/search':
        case '/find':
            await handleSearchCommand(chatId, userId, args, env);
            break;

        case '/sub':
        case '/subscription':
            await handleSubCommand(chatId, args, env, request, requestCache);
            break;

        case '/rename':
            await handleRenameCommand(chatId, userId, args, env);
            break;

        case '/info':
        case '/detail':
            await handleInfoCommand(chatId, userId, args, env);
            break;

        case '/copy':
        case '/cp':
            await handleCopyCommand(chatId, userId, args, env);
            break;

        case '/export':
        case '/backup':
            await handleExportCommand(chatId, userId, args, env);
            break;

        case '/import':
            await handleImportCommand(chatId, userId, args, env);
            break;

        case '/sort':
            await handleSortCommand(chatId, userId, args, env);
            break;

        case '/dup':
        case '/dedup':
            await handleDupCommand(chatId, userId, args, env);
            break;

        case '/groups':
        case '/group':
            // /groups [node|sub] 打开分组管理面板
            await handleGroupManage(
                chatId,
                userId,
                env,
                null,
                args[0] === 'sub' ? 'sub' : 'node',
                requestCache
            );
            break;

        case '/grename': {
            // /grename <旧组名> <新组名>
            const oldName = args[0];
            const newName = args.slice(1).join(' ').trim();
            if (!oldName || !newName) {
                await sendTelegramMessage(
                    chatId,
                    '✏️ <b>重命名分组</b>\n\n用法：/grename 旧组名 新组名\n\n例：/grename 导入 01 香港节点',
                    env
                );
                break;
            }
            const n = await applyGroupOperation(
                chatId,
                userId,
                env,
                'node',
                oldName,
                'rename',
                newName,
                requestCache
            );
            await sendTelegramMessage(
                chatId,
                n > 0
                    ? `✅ 已将 <b>${escapeHtml(oldName)}</b> 重命名为 <b>${escapeHtml(newName)}</b>（${n} 项）`
                    : `⚠️ 未找到分组 <b>${escapeHtml(oldName)}</b>`,
                env
            );
            break;
        }

        case '/bind':
            await handleBindCommand(chatId, userId, args, env, requestCache);
            break;

        case '/unbind':
            await handleUnbindCommand(chatId, userId, env, requestCache);
            break;

        default:
            await sendTelegramMessage(
                chatId,
                '❌ 未知命令\n\n发送 /help 查看可用命令\n发送 /menu 打开快捷菜单',
                env
            );
    }

    return createJsonResponse({ ok: true });
}

// ==================== Callback Query 处理 ====================

/**
 * 处理 Callback Query（按钮回调）
 */
async function handleCallbackQuery(callbackQuery, env, request, requestCache = null) {
    const chatId = callbackQuery.message.chat.id;
    const messageId = callbackQuery.message.message_id;
    const userId = callbackQuery.from.id;
    const data = callbackQuery.data;

    try {
        // 分组管理：gmgr_<type>_<name> 打开某组操作面板
        if (data.startsWith('gmgr_')) {
            const rest = data.slice(5);
            const sep = rest.indexOf('_');
            const type = rest.slice(0, sep);
            const name = await resolveGroupCallback(rest.slice(sep + 1), userId, env, type);
            if (!name) return showGroupMissing(callbackQuery, env);
            await answerCallbackQuery(callbackQuery.id, '', env);
            await handleGroupActions(chatId, userId, env, messageId, type, name, requestCache);
            return createJsonResponse({ ok: true });
        }

        // 返回分组管理列表：gmls_<type>
        if (data.startsWith('gmls_')) {
            const type = data.slice(5);
            await answerCallbackQuery(callbackQuery.id, '', env);
            await handleGroupManage(chatId, userId, env, messageId, type, requestCache);
            return createJsonResponse({ ok: true });
        }

        // 重命名分组：gmrn_<type>_<name> -> 提示用命令完成
        if (data.startsWith('gmrn_')) {
            const rest = data.slice(5);
            const sep = rest.indexOf('_');
            const type = rest.slice(0, sep);
            const name = await resolveGroupCallback(rest.slice(sep + 1), userId, env, type);
            if (!name) return showGroupMissing(callbackQuery, env);
            await answerCallbackQuery(callbackQuery.id, '', env);
            await editTelegramMessage(
                chatId,
                messageId,
                `✏️ <b>重命名分组</b>\n\n` +
                    `当前名称：<code>${escapeHtml(name)}</code>\n\n` +
                    `请发送命令完成重命名：\n` +
                    `<code>/grename ${escapeHtml(name)} 新名称</code>`,
                env,
                {
                    reply_markup: {
                        inline_keyboard: [
                            [
                                {
                                    text: '🔙 返回',
                                    callback_data: `gmgr_${type}_${encodeGroupCallback(name)}`,
                                },
                            ],
                        ],
                    },
                    requestCache,
                }
            );
            return createJsonResponse({ ok: true });
        }

        // 清空分组：gmcl_<type>_<name>
        if (data.startsWith('gmcl_')) {
            const rest = data.slice(5);
            const sep = rest.indexOf('_');
            const type = rest.slice(0, sep);
            const name = await resolveGroupCallback(rest.slice(sep + 1), userId, env, type);
            if (!name) return showGroupMissing(callbackQuery, env);
            const n = await applyGroupOperation(
                chatId,
                userId,
                env,
                type,
                name,
                'clear',
                null,
                requestCache
            );
            await answerCallbackQuery(callbackQuery.id, `已清空 ${n} 项的分组`, env);
            await handleGroupManage(chatId, userId, env, messageId, type, requestCache);
            return createJsonResponse({ ok: true });
        }

        // 删除分组：gmrm_<type>_<name>
        if (data.startsWith('gmrm_')) {
            const rest = data.slice(5);
            const sep = rest.indexOf('_');
            const type = rest.slice(0, sep);
            const name = await resolveGroupCallback(rest.slice(sep + 1), userId, env, type);
            if (!name) return showGroupMissing(callbackQuery, env);
            const n = await applyGroupOperation(
                chatId,
                userId,
                env,
                type,
                name,
                'delete',
                null,
                requestCache
            );
            await answerCallbackQuery(callbackQuery.id, `已删除分组及 ${n} 项`, env);
            await handleGroupManage(chatId, userId, env, messageId, type, requestCache);
            return createJsonResponse({ ok: true });
        }

        // 分组选择：grp_<type>_<encodedGroupName>
        if (data.startsWith('grp_')) {
            const rest = data.slice(4);
            const sep = rest.indexOf('_');
            const type = rest.slice(0, sep);
            const raw = rest.slice(sep + 1);
            let groupFilter = null;
            if (raw === '__all__') groupFilter = null;
            else if (raw === '__none__') groupFilter = '__none__';
            else {
                groupFilter = await resolveGroupCallback(raw, userId, env, type);
                if (!groupFilter) return showGroupMissing(callbackQuery, env);
            }

            await answerCallbackQuery(callbackQuery.id, '', env);
            await handleListCommand(
                chatId,
                userId,
                env,
                0,
                type,
                messageId,
                requestCache,
                groupFilter
            );
            return createJsonResponse({ ok: true });
        }

        // 分页命令
        // 分页命令 (格式: list_page_type_page 或 list_page_page 兼容旧版)
        if (data.startsWith('list_page_')) {
            const parts = data.replace('list_page_', '').split('_');
            let type = 'all';
            let page = 0;

            if (parts.length === 2 && isNaN(parseInt(parts[0]))) {
                type = parts[0];
                page = parseInt(parts[1]);
            } else {
                page = parseInt(parts[0]);
            }

            await answerCallbackQuery(callbackQuery.id, '', env);
            await handleListCommand(chatId, userId, env, page, type, messageId, requestCache);
            return createJsonResponse({ ok: true });
        }

        // 快捷菜单命令
        switch (data) {
            case 'cmd_menu':
                await answerCallbackQuery(callbackQuery.id, '', env);
                await handleMenuCommand(chatId, env, messageId, requestCache);
                break;

            case 'cmd_list_node':
                await answerCallbackQuery(callbackQuery.id, '', env);
                await handleGroupSelect(chatId, userId, env, messageId, 'node', requestCache);
                break;

            case 'cmd_list_sub':
                await answerCallbackQuery(callbackQuery.id, '', env);
                await handleGroupSelect(chatId, userId, env, messageId, 'sub', requestCache);
                break;

            case 'cmd_stats':
                await answerCallbackQuery(callbackQuery.id, '', env);
                await handleStatsCommand(chatId, userId, env, requestCache);
                break;
            case 'cmd_sub':
                await answerCallbackQuery(callbackQuery.id, '', env);
                // 获取订阅 - 不需要 request，直接列出订阅组
                await handleSubCommandSimple(chatId, env, requestCache);
                break;

            case 'cmd_help':
                await answerCallbackQuery(callbackQuery.id, '', env);
                await handleHelpCommand(chatId, env);
                break;

            case 'cmd_export':
                await answerCallbackQuery(callbackQuery.id, '', env);
                await handleExportCommand(chatId, userId, [], env);
                break;

            case 'cmd_dup':
                await answerCallbackQuery(callbackQuery.id, '', env);
                await handleDupCommand(chatId, userId, [], env);
                break;

            case 'cmd_bind':
                await answerCallbackQuery(callbackQuery.id, '', env);
                await handleBindCommand(chatId, userId, [], env, requestCache);
                break;

            case 'prompt_import':
                await answerCallbackQuery(callbackQuery.id, '', env);
                await sendTelegramMessage(
                    chatId,
                    '📥 <b>导入节点</b>\n\n请发送：\n/import <订阅链接>\n或\n/import <Base64>',
                    env
                );
                break;

            case 'prompt_sort':
                await answerCallbackQuery(callbackQuery.id, '', env);
                await sendTelegramMessage(
                    chatId,
                    '🔄 <b>排序节点</b>\n\n/sort name - 按名称\n/sort protocol - 按协议\n/sort time - 按时间\n/sort status - 按状态',
                    env
                );
                break;

            case 'cmd_enable_all':
                await answerCallbackQuery(callbackQuery.id, '启用中...', env);
                await handleEnableCommand(chatId, userId, ['all'], env);
                break;

            case 'cmd_disable_all':
                await answerCallbackQuery(callbackQuery.id, '禁用中...', env);
                await handleDisableCommand(chatId, userId, ['all'], env);
                break;

            case 'confirm_delete_all':
                const confirmKeyboard = {
                    inline_keyboard: [
                        [
                            { text: '⚠️ 确认删除', callback_data: 'do_delete_all' },
                            { text: '❌ 取消', callback_data: 'cancel_action' },
                        ],
                    ],
                };
                await answerCallbackQuery(callbackQuery.id, '', env);
                await editTelegramMessage(chatId, messageId, '⚠️ <b>确认删除全部？</b>', env, {
                    reply_markup: confirmKeyboard,
                });
                break;

            case 'do_delete_all':
                await answerCallbackQuery(callbackQuery.id, '删除中...', env);
                await handleDeleteCommand(chatId, userId, ['all'], env);
                break;

            case 'cancel_action':
                await answerCallbackQuery(callbackQuery.id, '已取消', env);
                await editTelegramMessage(chatId, messageId, '❌ 已取消', env);
                break;

            case 'prompt_search':
                await answerCallbackQuery(callbackQuery.id, '', env);
                await sendTelegramMessage(
                    chatId,
                    '🔍 <b>搜索节点</b>\n\n请发送：/search <关键词>\n例：/search 香港',
                    env
                );
                break;

            case 'cmd_dup_clean':
                await answerCallbackQuery(callbackQuery.id, '清理中...', env);
                await handleDupCommand(chatId, userId, ['clean'], env);
                break;

            default:
                // 处理动态回调
                // 处理动态回调
                if (data.startsWith('node_action_')) {
                    // 节点/订阅 详情展示
                    // 格式: node_action_node_{idx} 或 node_action_sub_{idx}
                    // 兼容旧格式: node_action_{idx} (默认为node)

                    let type = 'node';
                    let idxStr = '';
                    if (data.startsWith('node_action_node_')) {
                        type = 'node';
                        idxStr = data.replace('node_action_node_', '');
                    } else if (data.startsWith('node_action_sub_')) {
                        type = 'sub';
                        idxStr = data.replace('node_action_sub_', '');
                    } else {
                        idxStr = data.replace('node_action_', '');
                    }

                    const idx = parseInt(idxStr);
                    const storageAdapter = await getStorageAdapter(env);

                    // 获取对应列表
                    // 获取对应列表
                    let fullList = await getUserNodes(userId, env);
                    let targetList = [];

                    if (type === 'sub') {
                        // Must match handleListCommand's filtering logic for 'sub'
                        targetList = fullList.filter((n) => /^https?:\/\//i.test(n.url || ''));
                    } else {
                        // Must match handleListCommand's filtering logic for 'node'
                        targetList = fullList.filter((n) => !/^https?:\/\//i.test(n.url || ''));
                    }

                    let actionIdx = idx;
                    if ((idx < 0 || idx >= targetList.length) && fullList[idx]) {
                        const fallbackItem = fullList[idx];
                        const fallbackIsSub = /^https?:\/\//i.test(fallbackItem.url || '');
                        if (
                            (type === 'sub' && fallbackIsSub) ||
                            (type === 'node' && !fallbackIsSub)
                        ) {
                            actionIdx = targetList.findIndex((item) =>
                                fallbackItem.id
                                    ? item.id === fallbackItem.id
                                    : item === fallbackItem || item.url === fallbackItem.url
                            );
                            targetList = fullList;
                        }
                    }

                    const profiles = await readAllProfiles(storageAdapter);
                    const settings = (await storageAdapter.get(KV_KEY_SETTINGS)) || {};
                    const config = settings.telegram_push_config || {};

                    if (idx < 0 || idx >= targetList.length) {
                        await answerCallbackQuery(callbackQuery.id, '对象不存在', env, true);
                        return createJsonResponse({ ok: true });
                    }

                    const node = targetList[idx];
                    const boundProfileId = getUserBoundProfileId(config, userId);
                    const boundProfile = boundProfileId
                        ? profiles.find((p) => p.id === boundProfileId)
                        : null;

                    // Note: Manual nodes use 'id', subscriptions might not have 'id' in the same way or logic might differ.
                    // Subscriptions usually have 'id' too.
                    let isInProfile = false;
                    if (boundProfile) {
                        if (type === 'sub') {
                            isInProfile = (boundProfile.subscriptions || []).includes(node.id);
                        } else {
                            isInProfile = (boundProfile.manualNodes || []).includes(node.id);
                        }
                    }

                    const protocol = (node.url || '').split('://')[0].toUpperCase();
                    const typeLabel = type === 'sub' ? '订阅' : '节点';

                    let message = `📋 <b>${typeLabel} #${idx + 1}</b>\n\n`;
                    message += `名称: ${escapeHtml(node.name || '未命名')}\n`;
                    message += `协议: ${protocol}\n`;
                    message += `状态: ${node.enabled ? '✅ 启用' : '⛔ 禁用'}\n`;

                    if (boundProfile) {
                        message += `订阅组: ${isInProfile ? '🔗 已关联' : '未关联'}\n`;
                    }

                    // 构建操作按钮
                    const buttons = [];

                    // 第一行：启用/禁用，复制
                    const toggleCmd =
                        type === 'sub' ? `toggle_sub_${actionIdx}` : `toggle_node_${actionIdx}`;
                    const copyCmd =
                        type === 'sub' ? `copy_sub_${actionIdx}` : `copy_node_${actionIdx}`;

                    buttons.push([
                        { text: node.enabled ? '⛔ 禁用' : '✅ 启用', callback_data: toggleCmd },
                        { text: '📋 复制', callback_data: copyCmd },
                    ]);

                    // 如果有绑定的订阅组，添加关联/取消关联按钮
                    if (boundProfile) {
                        const linkCmd =
                            type === 'sub' ? `link_sub_${actionIdx}` : `link_node_${actionIdx}`;
                        const unlinkCmd =
                            type === 'sub' ? `unlink_sub_${actionIdx}` : `unlink_node_${actionIdx}`;
                        buttons.push([
                            {
                                text: isInProfile ? '➖ 从订阅组移除' : '➕ 添加到订阅组',
                                callback_data: isInProfile ? unlinkCmd : linkCmd,
                            },
                        ]);
                    }

                    // 第二行：重命名，删除
                    const renameCmd =
                        type === 'sub'
                            ? `prompt_rename_sub_${actionIdx}`
                            : `prompt_rename_node_${actionIdx}`;
                    const deleteCmd =
                        type === 'sub'
                            ? `confirm_delete_sub_${actionIdx}`
                            : `confirm_delete_node_${actionIdx}`;

                    buttons.push([
                        { text: '✏️ 重命名', callback_data: renameCmd },
                        { text: '🗑️ 删除', callback_data: deleteCmd },
                    ]);

                    // 返回列表
                    const listCmd = type === 'sub' ? 'cmd_list_sub' : 'cmd_list_node';
                    buttons.push([{ text: '◀️ 返回列表', callback_data: listCmd }]);

                    await answerCallbackQuery(callbackQuery.id, '', env);
                    await editTelegramMessage(chatId, messageId, message, env, {
                        reply_markup: { inline_keyboard: buttons },
                    });
                } else if (data.startsWith('link_node_')) {
                    // 添加节点到订阅组
                    const idx = parseInt(data.replace('link_node_', ''));
                    const storageAdapter = await getStorageAdapter(env);

                    // MUST Use filtered list to match index
                    const allNodes = await getUserNodes(userId, env);
                    const userNodes = allNodes.filter((n) => !/^https?:\/\//i.test(n.url || ''));

                    const profiles = await readAllProfiles(storageAdapter);
                    const settings = (await storageAdapter.get(KV_KEY_SETTINGS)) || {};
                    const config = settings.telegram_push_config || {};

                    const boundProfileId = getUserBoundProfileId(config, userId);
                    if (idx >= 0 && idx < userNodes.length && boundProfileId) {
                        const node = userNodes[idx];
                        const profile = profiles.find((p) => p.id === boundProfileId);
                        if (profile) {
                            profile.manualNodes = profile.manualNodes || [];
                            if (!profile.manualNodes.includes(node.id)) {
                                profile.manualNodes.push(node.id);
                                await storageAdapter.putAllProfiles(profiles);
                            }
                            await answerCallbackQuery(
                                callbackQuery.id,
                                `已添加到 ${profile.name}`,
                                env
                            );
                            // 刷新操作面板
                            await editTelegramMessage(
                                chatId,
                                messageId,
                                `✅ 节点 #${idx + 1} 已添加到 <b>${profile.name}</b>`,
                                env
                            );
                        }
                    } else {
                        await answerCallbackQuery(callbackQuery.id, '操作失败', env, true);
                    }
                } else if (data.startsWith('unlink_node_')) {
                    // 从订阅组移除节点
                    const idx = parseInt(data.replace('unlink_node_', ''));
                    const storageAdapter = await getStorageAdapter(env);

                    // MUST Use filtered list to match index
                    const allNodes = await getUserNodes(userId, env);
                    const userNodes = allNodes.filter((n) => !/^https?:\/\//i.test(n.url || ''));

                    const profiles = await readAllProfiles(storageAdapter);
                    const settings = (await storageAdapter.get(KV_KEY_SETTINGS)) || {};
                    const config = settings.telegram_push_config || {};

                    const boundProfileId = getUserBoundProfileId(config, userId);
                    if (idx >= 0 && idx < userNodes.length && boundProfileId) {
                        const node = userNodes[idx];
                        const profile = profiles.find((p) => p.id === boundProfileId);
                        if (profile && profile.manualNodes) {
                            profile.manualNodes = profile.manualNodes.filter(
                                (id) => id !== node.id
                            );
                            await storageAdapter.putAllProfiles(profiles);
                            await answerCallbackQuery(
                                callbackQuery.id,
                                `已从 ${profile.name} 移除`,
                                env
                            );
                            await editTelegramMessage(
                                chatId,
                                messageId,
                                `✅ 节点 #${idx + 1} 已从 <b>${profile.name}</b> 移除`,
                                env
                            );
                        }
                    } else {
                        await answerCallbackQuery(callbackQuery.id, '操作失败', env, true);
                    }
                } else if (data.startsWith('link_sub_')) {
                    // 添加订阅到订阅组
                    const idx = parseInt(data.replace('link_sub_', ''));
                    const storageAdapter = await getStorageAdapter(env);

                    // MUST Use filtered list
                    const allNodes = await getUserNodes(userId, env);
                    const subs = allNodes.filter((n) => /^https?:\/\//i.test(n.url || ''));

                    const profiles = await readAllProfiles(storageAdapter);
                    const settings = (await storageAdapter.get(KV_KEY_SETTINGS)) || {};
                    const config = settings.telegram_push_config || {};

                    const boundProfileId = getUserBoundProfileId(config, userId);
                    if (idx >= 0 && idx < subs.length && boundProfileId) {
                        const sub = subs[idx];
                        const profile = profiles.find((p) => p.id === boundProfileId);
                        if (profile) {
                            profile.subscriptions = profile.subscriptions || [];
                            if (!profile.subscriptions.includes(sub.id)) {
                                profile.subscriptions.push(sub.id);
                                await storageAdapter.putAllProfiles(profiles);
                            }
                            await answerCallbackQuery(
                                callbackQuery.id,
                                `已添加到 ${profile.name}`,
                                env
                            );
                            await editTelegramMessage(
                                chatId,
                                messageId,
                                `✅ 订阅 #${idx + 1} 已添加到 <b>${profile.name}</b>`,
                                env
                            );
                        }
                    } else {
                        await answerCallbackQuery(callbackQuery.id, '操作失败', env, true);
                    }
                } else if (data.startsWith('unlink_sub_')) {
                    // 从订阅组移除订阅
                    const idx = parseInt(data.replace('unlink_sub_', ''));
                    const storageAdapter = await getStorageAdapter(env);

                    // MUST Use filtered list
                    const allNodes = await getUserNodes(userId, env);
                    const subs = allNodes.filter((n) => /^https?:\/\//i.test(n.url || ''));

                    const profiles = await readAllProfiles(storageAdapter);
                    const settings = (await storageAdapter.get(KV_KEY_SETTINGS)) || {};
                    const config = settings.telegram_push_config || {};

                    const boundProfileId = getUserBoundProfileId(config, userId);
                    if (idx >= 0 && idx < subs.length && boundProfileId) {
                        const sub = subs[idx];
                        const profile = profiles.find((p) => p.id === boundProfileId);
                        if (profile && profile.subscriptions) {
                            profile.subscriptions = profile.subscriptions.filter(
                                (id) => id !== sub.id
                            );
                            await storageAdapter.putAllProfiles(profiles);
                            await answerCallbackQuery(
                                callbackQuery.id,
                                `已从 ${profile.name} 移除`,
                                env
                            );
                            await editTelegramMessage(
                                chatId,
                                messageId,
                                `✅ 订阅 #${idx + 1} 已从 <b>${profile.name}</b> 移除`,
                                env
                            );
                        }
                    } else {
                        await answerCallbackQuery(callbackQuery.id, '操作失败', env, true);
                    }
                } else if (data.startsWith('copy_sub_')) {
                    const idx = parseInt(data.replace('copy_sub_', ''));
                    // MUST Use filtered list
                    const allNodes = await getUserNodes(userId, env);
                    const subs = allNodes.filter((n) => /^https?:\/\//i.test(n.url || ''));

                    if (idx >= 0 && idx < subs.length) {
                        const subUrl = subs[idx].url;
                        await answerCallbackQuery(callbackQuery.id, '已发送', env);
                        await sendTelegramMessage(
                            chatId,
                            `📋 <b>订阅链接</b>\n\n<code>${escapeHtml(subUrl)}</code>`,
                            env
                        );
                    } else {
                        await answerCallbackQuery(callbackQuery.id, '对象不存在', env, true);
                    }
                } else if (data.startsWith('copy_node_')) {
                    const idx = parseInt(data.replace('copy_node_', ''));
                    await answerCallbackQuery(callbackQuery.id, '', env);
                    await handleCopyCommand(chatId, userId, [(idx + 1).toString()], env);
                } else if (data.startsWith('toggle_node_') || data.startsWith('toggle_sub_')) {
                    const isSub = data.startsWith('toggle_sub_');
                    const idx = parseInt(data.replace(isSub ? 'toggle_sub_' : 'toggle_node_', ''));
                    const storageAdapter = await getStorageAdapter(env);

                    let fullList = await getUserNodes(userId, env);
                    let targetList = [];
                    if (isSub) {
                        targetList = fullList.filter((n) => /^https?:\/\//i.test(n.url || ''));
                    } else {
                        targetList = fullList.filter((n) => !/^https?:\/\//i.test(n.url || ''));
                    }

                    if (idx >= 0 && idx < targetList.length) {
                        const targetItem = targetList[idx];
                        const isEnabled = targetItem.enabled;

                        await answerCallbackQuery(
                            callbackQuery.id,
                            isEnabled ? '已禁用' : '已启用',
                            env
                        );

                        if (isSub) {
                            // Find original index in KV_KEY_SUBS to update
                            // Since targetList is filtered, we need to find the item in the original storage
                            const originalSubs = await readAllSubscriptions(storageAdapter);
                            // Match by ID if possible, or some unique property.
                            // Subscription objects usually have IDs.
                            const subToUpdate = originalSubs.find((s) => s.id === targetItem.id);

                            if (subToUpdate) {
                                subToUpdate.enabled = !isEnabled;
                                await persistAllSubscriptions(storageAdapter, originalSubs);
                                await handleListCommand(chatId, userId, env, 0, 'sub');
                            }
                        } else {
                            // Valid for manual nodes - use command which likely handles ID or index?
                            // handleDisableCommand takes index. Is it filtered index?
                            // Let's check handleDisableCommand.
                            // If handleDisableCommand expects ALL nodes index, we have a problem.
                            // But typically commands work on displayed lists?
                            // If user types /disable 1, what does it disable?
                            // If it disables filtered list item, we are good.
                            // If it disables global list item, we are misaligned.

                            // If handleDisableCommand uses `getUserNodes` without filtering, we need to map `idx` back to `allNodes` index.
                            const allNodes = await getUserNodes(userId, env);
                            const realIdx = allNodes.findIndex((n) => n.id === targetItem.id);

                            if (realIdx !== -1) {
                                if (isEnabled) {
                                    await handleDisableCommand(
                                        chatId,
                                        userId,
                                        [(realIdx + 1).toString()],
                                        env
                                    );
                                } else {
                                    await handleEnableCommand(
                                        chatId,
                                        userId,
                                        [(realIdx + 1).toString()],
                                        env
                                    );
                                }
                            }
                        }
                    } else {
                        await answerCallbackQuery(callbackQuery.id, '对象不存在', env, true);
                    }
                } else if (data.startsWith('confirm_delete_')) {
                    // Handles: confirm_delete_node_{idx}, confirm_delete_sub_{idx}, confirm_delete_{idx}
                    let type = 'node';
                    let idxStr = '';
                    if (data.startsWith('confirm_delete_sub_')) {
                        type = 'sub';
                        idxStr = data.replace('confirm_delete_sub_', '');
                    } else if (data.startsWith('confirm_delete_node_')) {
                        type = 'node';
                        idxStr = data.replace('confirm_delete_node_', '');
                    } else {
                        idxStr = data.replace('confirm_delete_', '');
                    }
                    const idx = parseInt(idxStr);

                    const confirmKeyboard = {
                        inline_keyboard: [
                            [
                                { text: '⚠️ 确认删除', callback_data: `do_delete_${type}_${idx}` },
                                { text: '❌ 取消', callback_data: 'cancel_action' },
                            ],
                        ],
                    };
                    await editTelegramMessage(
                        chatId,
                        messageId,
                        '⚠️ <b>确认删除此对象吗？</b>\n此操作无法撤销。',
                        env,
                        {
                            reply_markup: confirmKeyboard,
                        }
                    );
                } else if (data.startsWith('do_delete_')) {
                    // Handles: do_delete_node_{idx}, do_delete_sub_{idx}, do_delete_{idx}
                    let type = 'node';
                    let idxStr = '';
                    if (data.startsWith('do_delete_sub_')) {
                        type = 'sub';
                        idxStr = data.replace('do_delete_sub_', '');
                    } else if (data.startsWith('do_delete_node_')) {
                        type = 'node';
                        idxStr = data.replace('do_delete_node_', '');
                    } else {
                        idxStr = data.replace('do_delete_', '');
                    }
                    const idx = parseInt(idxStr);

                    // Need to map filtered index to real storage index/ID
                    const allNodes = await getUserNodes(userId, env);
                    let targetItem = null;

                    if (type === 'sub') {
                        const subs = allNodes.filter((n) => /^https?:\/\//i.test(n.url || ''));
                        if (idx >= 0 && idx < subs.length) targetItem = subs[idx];
                    } else {
                        const nodes = allNodes.filter((n) => !/^https?:\/\//i.test(n.url || ''));
                        if (idx >= 0 && idx < nodes.length) targetItem = nodes[idx];
                    }

                    if (targetItem) {
                        if (type === 'sub') {
                            // Create separate handleDeleteSub logic or direct DB manipulation safely
                            const storageAdapter = await getStorageAdapter(env);
                            const originalSubs = await readAllSubscriptions(storageAdapter);
                            const realIdx = originalSubs.findIndex((s) => s.id === targetItem.id);

                            if (realIdx !== -1) {
                                const deletedName = originalSubs[realIdx].name;
                                originalSubs.splice(realIdx, 1);
                                await persistAllSubscriptions(storageAdapter, originalSubs);
                                await answerCallbackQuery(callbackQuery.id, '已删除', env);
                                await sendTelegramMessage(
                                    chatId,
                                    `🗑️ 已删除订阅: <b>${escapeHtml(deletedName)}</b>`,
                                    env
                                );
                                await handleListCommand(chatId, userId, env, 0, 'sub');
                            } else {
                                await answerCallbackQuery(
                                    callbackQuery.id,
                                    '对象不存在或已删除',
                                    env,
                                    true
                                );
                            }
                        } else {
                            // For nodes, find real index in ALL nodes for command
                            const realIdx = allNodes.findIndex((n) => n.id === targetItem.id);
                            if (realIdx !== -1) {
                                await answerCallbackQuery(callbackQuery.id, '正在删除...', env);
                                await handleDeleteCommand(
                                    chatId,
                                    userId,
                                    [(realIdx + 1).toString()],
                                    env
                                );
                            }
                        }
                    } else {
                        await answerCallbackQuery(callbackQuery.id, '对象不存在', env, true);
                    }
                } else if (data.startsWith('prompt_rename_')) {
                    // Handles: prompt_rename_node_{idx}, prompt_rename_sub_{idx}, prompt_rename_{idx}
                    let type = 'node';
                    let idxStr = '';
                    if (data.startsWith('prompt_rename_sub_')) {
                        type = 'sub';
                        idxStr = data.replace('prompt_rename_sub_', '');
                    } else if (data.startsWith('prompt_rename_node_')) {
                        type = 'node';
                        idxStr = data.replace('prompt_rename_node_', '');
                    } else {
                        idxStr = data.replace('prompt_rename_', '');
                    }
                    const idx = parseInt(idxStr);

                    // Store state? Ideally use ForceReply.
                    // Simplified: Just tell user command
                    const cmdPrefix = type === 'sub' ? '/set_sub_name' : '/rename';
                    // Wait, do we have /set_sub_name? Probably not.
                    // If no command exists for renaming subs via bot, we might need to add one or just say "Not supported via bot yet".
                    // But for now, let's assume rename is only for nodes or implemented generically.
                    // Checking implementation: handleRenameCommand usually takes indices.

                    if (type === 'sub') {
                        await answerCallbackQuery(
                            callbackQuery.id,
                            '暂不支持在 Bot 中重命名订阅',
                            env,
                            true
                        );
                    } else {
                        await answerCallbackQuery(callbackQuery.id, '请发送新名称', env);
                        await sendTelegramMessage(
                            chatId,
                            `请回复以下格式重命名:\n<code>/rename ${idx + 1} 新名称</code>`,
                            env
                        );
                    }
                } else if (data.startsWith('bind_profile_')) {
                    // 绑定订阅组
                    const profileId = data.replace('bind_profile_', '');
                    const cache = requestCache || createRequestCache();
                    const profiles = await getCachedProfiles(env, cache);
                    const settings = await getCachedSettings(env, cache);
                    const config = settings.telegram_push_config || {};

                    const targetProfile = profiles.find((p) => p.id === profileId);
                    if (targetProfile) {
                        setUserBoundProfileId(config, userId, profileId);
                        config.auto_bind = true;
                        settings.telegram_push_config = config;
                        cache.settings = settings;
                        await persistCachedSettings(env, cache);

                        await answerCallbackQuery(
                            callbackQuery.id,
                            `已绑定: ${targetProfile.name}`,
                            env
                        );
                        await editTelegramMessage(
                            chatId,
                            messageId,
                            `✅ <b>绑定成功</b>\n\n已绑定到: <b>${targetProfile.name}</b>`,
                            env,
                            { requestCache }
                        );
                    } else {
                        await answerCallbackQuery(callbackQuery.id, '订阅组不存在', env, true);
                    }
                } else if (data === 'unbind_profile') {
                    // 解除绑定
                    const cache = requestCache || createRequestCache();
                    const settings = await getCachedSettings(env, cache);
                    const config = settings.telegram_push_config || {};

                    setUserBoundProfileId(config, userId, '');
                    settings.telegram_push_config = config;
                    cache.settings = settings;
                    await persistCachedSettings(env, cache);

                    await answerCallbackQuery(callbackQuery.id, '已解除绑定', env);
                    await editTelegramMessage(chatId, messageId, '✅ 已解除绑定', env, {
                        requestCache,
                    });
                } else {
                    await answerCallbackQuery(callbackQuery.id, '未知操作', env);
                }
        }
    } catch (error) {
        console.error('[Telegram Push] Callback query failed:', error);
        await answerCallbackQuery(callbackQuery.id, '操作失败', env, true);
    }

    return createJsonResponse({ ok: true });
}

// ==================== 主 Webhook 处理 ====================

/**
 * 主 Webhook 处理函数
 */
export async function handleTelegramWebhook(request, env) {
    try {
        const requestCache = createRequestCache();
        // 获取配置
        const config = await getTelegramPushConfig(env, requestCache);

        if (!config.enabled) {
            return createJsonResponse({ error: 'Bot disabled' }, 403);
        }

        // 验证请求来源
        if (!config.webhook_secret) {
            console.error('[Telegram Push] Missing webhook secret');
            return createJsonResponse({ error: 'Webhook secret required' }, 503);
        }

        if (!verifyTelegramRequest(request, config)) {
            console.error('[Telegram Push] Invalid webhook secret');
            return createJsonResponse({ error: 'Unauthorized' }, 401);
        }

        // 解析 Telegram Update
        const update = await readJsonWithLimit(request, JSON_BODY_LIMITS.small);

        // 处理 Callback Query（按钮回调）
        if (update.callback_query) {
            const userId = update.callback_query.from.id;
            const permissionCheck = checkUserPermission(userId, config);
            if (!permissionCheck.allowed) {
                await answerCallbackQuery(
                    update.callback_query.id,
                    permissionCheck.reason,
                    env,
                    true
                );
                return createJsonResponse({ ok: true });
            }
            return await handleCallbackQuery(update.callback_query, env, request, requestCache);
        }

        // 处理普通消息
        if (update.message) {
            const message = update.message;
            const userId = message.from.id;
            const chatId = message.chat.id;
            const text = message.text;

            // 检查用户权限（文件消息同样需要鉴权）
            const permissionCheck = checkUserPermission(userId, config);
            if (!permissionCheck.allowed) {
                await sendTelegramMessage(chatId, `❌ ${permissionCheck.reason}`, env);
                return createJsonResponse({ ok: true });
            }

            // 文件/文档消息：下载内容后走与文本相同的导入流程
            if (!text && (message.document || message.photo)) {
                return await handleFileInput(chatId, message, userId, config, env, requestCache);
            }

            if (!text) {
                return createJsonResponse({ ok: true });
            }

            // 处理命令或节点输入
            if (text.startsWith('/')) {
                return await handleCommand(chatId, text, userId, env, request, requestCache);
            } else {
                return await handleNodeInput(chatId, text, userId, env, requestCache);
            }
        }

        // 忽略其他类型的更新
        return createJsonResponse({ ok: true });
    } catch (error) {
        console.error('[Telegram Push] Webhook handler error:', error);
        return createJsonResponse(
            { error: error.status === 413 ? error.message : 'Internal server error' },
            error.status || 500
        );
    }
}
