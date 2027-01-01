/**
 * WebDAV backup / restore handler for MiSub.
 *
 * Design notes:
 * - Backup is domain-level, not KV/D1 whole-store mirroring.
 * - Restore only touches known MiSub business keys/collections.
 * - WebDAV credentials and runtime secrets are never written into backup payloads.
 */

import {
    StorageFactory,
    SettingsCache,
    STORAGE_TYPES,
    ensureD1Schema,
} from '../storage-adapter.js';
import { KV_KEY_SUBS, KV_KEY_PROFILES, KV_KEY_SETTINGS } from './config.js';
import { KV_KEY_RULE_TEMPLATES } from './rule-template-handler.js';
import {
    createJsonResponse,
    createErrorResponse,
    JSON_BODY_LIMITS,
    readJsonWithLimit,
} from './utils.js';

export const BACKUP_TYPE = 'misub-backup';
export const BACKUP_VERSION = 1;
export const BACKUP_SCOPES = {
    DATA_ONLY: 'dataOnly',
    DATA_AND_SETTINGS: 'dataAndSettings',
};

const RESTORE_SNAPSHOT_KEY = 'misub_restore_snapshot_latest';
const BACKUP_FILENAME_PREFIX = 'misub-backup-';
const BACKUP_TIMEZONE_OFFSET_MS = 8 * 60 * 60 * 1000;
const DEFAULT_WEBDAV_CONFIG = {
    enabled: false,
    endpoint: '',
    username: '',
    password: '',
    remotePath: '/MiSub',
    filenameTemplate: 'misub-backup-{datetime}.json',
    backupScope: BACKUP_SCOPES.DATA_ONLY,
    autoBackup: false,
    interval: 'daily',
    retentionCount: 7,
    lastCheckedAt: null,
    lastBackupAt: null,
    lastBackupStatus: null,
    lastBackupMessage: '',
    lastBackupFile: '',
};

function cloneJson(value) {
    return value == null ? value : JSON.parse(JSON.stringify(value));
}

function normalizeScope(scope) {
    return scope === BACKUP_SCOPES.DATA_AND_SETTINGS
        ? BACKUP_SCOPES.DATA_AND_SETTINGS
        : BACKUP_SCOPES.DATA_ONLY;
}

function normalizeWebdavConfig(settings = {}) {
    return { ...DEFAULT_WEBDAV_CONFIG, ...(settings.webdavBackup || {}) };
}

function sanitizeRuntimeSecrets(settings = {}) {
    const sanitized = cloneJson(settings) || {};
    delete sanitized.webdavBackup;
    delete sanitized.adminPassword;
    delete sanitized.ADMIN_PASSWORD;
    delete sanitized.password;
    delete sanitized.cookieSecret;
    delete sanitized.COOKIE_SECRET;
    delete sanitized.sessionSecret;
    delete sanitized.lastBackupAt;
    delete sanitized.lastBackupStatus;
    delete sanitized.lastBackupMessage;
    delete sanitized.lastBackupFile;
    return sanitized;
}

export function sanitizeSettingsForBackup(settings = {}) {
    return sanitizeRuntimeSecrets(settings);
}

export function sanitizeSettingsForRestore(settings = {}) {
    return sanitizeRuntimeSecrets(settings);
}

async function getStorage(env) {
    const storageType = await StorageFactory.getStorageType(env);
    return {
        storageType,
        storageAdapter: StorageFactory.createAdapter(env, storageType),
    };
}

// Read the backing store directly. General adapter getters may turn failures into
// null/[] and collection caches may predate another request's committed writes.
async function readBackupValue(storageAdapter, key) {
    let value;
    if (storageAdapter.kv) {
        const raw = await storageAdapter.kv.get(key);
        value = raw == null ? null : JSON.parse(raw);
    } else if (storageAdapter.db) {
        await ensureD1Schema(storageAdapter.db);
        if (key === KV_KEY_SUBS || key === KV_KEY_PROFILES) {
            const table = key === KV_KEY_SUBS ? 'subscriptions' : 'profiles';
            const rows = await storageAdapter.db.prepare(`SELECT data FROM ${table}`).all();
            const items = new Map();
            for (const row of rows.results) {
                const parsed = JSON.parse(row.data);
                for (const item of Array.isArray(parsed) ? parsed : [parsed]) {
                    validateRestoreCollection([item], table);
                    items.set(item.id, item);
                }
            }
            return [...items.values()].sort((a, b) => (a.sortIndex || 0) - (b.sortIndex || 0));
        }
        const row = await storageAdapter.db
            .prepare('SELECT value FROM settings WHERE key = ?')
            .bind(key === KV_KEY_SETTINGS ? 'main' : key)
            .first();
        value = row ? JSON.parse(row.value) : null;
    } else if (key === KV_KEY_SETTINGS && storageAdapter.readSettingsStrictly) {
        value = await storageAdapter.readSettingsStrictly();
    } else if (key !== KV_KEY_SETTINGS && storageAdapter.readCollectionStrictly) {
        value = await storageAdapter.readCollectionStrictly(key);
    } else {
        value = await storageAdapter.get(key);
    }
    if (key === KV_KEY_SETTINGS) {
        if (value != null && (typeof value !== 'object' || Array.isArray(value))) {
            throw new Error('设置数据无效');
        }
        return value;
    }
    validateRestoreCollection(value ?? [], '业务集合');
    return value ?? [];
}

async function readBusinessData(storageAdapter) {
    const [subscriptions, profiles, ruleTemplates] = await Promise.all([
        readBackupValue(storageAdapter, KV_KEY_SUBS),
        readBackupValue(storageAdapter, KV_KEY_PROFILES),
        readBackupValue(storageAdapter, KV_KEY_RULE_TEMPLATES),
    ]);
    return { subscriptions, profiles, ruleTemplates };
}

export async function buildBackupPayload(env, options = {}) {
    const { storageAdapter, storageType } = await getStorage(env);
    let settings = {};
    let scope;
    let businessData;
    try {
        if (!options.scope || options.scope === BACKUP_SCOPES.DATA_AND_SETTINGS) {
            settings = (await readBackupValue(storageAdapter, KV_KEY_SETTINGS)) || {};
        }
        scope = normalizeScope(options.scope || normalizeWebdavConfig(settings).backupScope);
        businessData = await readBusinessData(storageAdapter);
    } catch {
        throw new Error('读取备份数据失败，请检查存储后重试');
    }

    const payload = {
        version: BACKUP_VERSION,
        app: 'MiSub',
        type: BACKUP_TYPE,
        scope,
        exportedAt: new Date().toISOString(),
        source: {
            storageType,
            trigger: options.trigger || 'manual',
        },
        data: {
            subscriptions: cloneJson(businessData.subscriptions),
            profiles: cloneJson(businessData.profiles),
            ruleTemplates: cloneJson(businessData.ruleTemplates),
            settings: null,
        },
    };

    if (scope === BACKUP_SCOPES.DATA_AND_SETTINGS) {
        payload.data.settings = sanitizeSettingsForBackup(settings);
    }

    return payload;
}

export function normalizeBackupPayload(raw) {
    if (!raw || typeof raw !== 'object') {
        throw new Error('无效的备份文件格式');
    }

    // New unified format.
    if (raw.type === BACKUP_TYPE && raw.data && typeof raw.data === 'object') {
        for (const key of ['subscriptions', 'profiles', 'ruleTemplates']) {
            if (
                (key !== 'ruleTemplates' || Object.hasOwn(raw.data, key)) &&
                !Array.isArray(raw.data[key])
            ) {
                throw new Error(`备份缺少有效的 ${key} 数据`);
            }
        }
        return {
            ...raw,
            scope: normalizeScope(raw.scope),
            data: {
                subscriptions: raw.data.subscriptions,
                profiles: raw.data.profiles,
                ruleTemplates: Array.isArray(raw.data.ruleTemplates) ? raw.data.ruleTemplates : [],
                settings:
                    raw.data.settings && typeof raw.data.settings === 'object'
                        ? raw.data.settings
                        : null,
            },
        };
    }

    // Legacy local export format: { subscriptions, manualNodes, profiles }.
    if (Array.isArray(raw.subscriptions)) {
        return {
            version: BACKUP_VERSION,
            app: 'MiSub',
            type: BACKUP_TYPE,
            scope: BACKUP_SCOPES.DATA_ONLY,
            exportedAt: raw.exportedAt || new Date().toISOString(),
            source: { storageType: 'legacy-local', trigger: 'import' },
            data: {
                subscriptions: [
                    ...raw.subscriptions,
                    ...(Array.isArray(raw.manualNodes) ? raw.manualNodes : []),
                ],
                profiles: Array.isArray(raw.profiles) ? raw.profiles : [],
                ruleTemplates: Array.isArray(raw.ruleTemplates) ? raw.ruleTemplates : [],
                settings: null,
            },
        };
    }

    throw new Error('无效的备份文件格式');
}

function validateRestoreCollection(items, type) {
    if (!Array.isArray(items)) throw new Error(`备份缺少有效的 ${type} 数据`);
    const seen = new Set();
    for (const item of items) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) {
            throw new Error(`${type} 包含非法数据项`);
        }
        if (typeof item.id !== 'string' || !item.id.trim()) {
            throw new Error(`${type} 数据项缺少有效 id`);
        }
        if (seen.has(item.id)) throw new Error(`${type} 存在重复 id`);
        seen.add(item.id);
    }
}

function validateRestorePayload(payload) {
    validateRestoreCollection(payload.data.subscriptions, 'subscriptions');
    validateRestoreCollection(payload.data.profiles, 'profiles');
    validateRestoreCollection(payload.data.ruleTemplates, 'ruleTemplates');
}

async function createPreRestoreSnapshot(env, storageAdapter, scope) {
    const snapshot = await buildBackupPayload(env, {
        scope:
            scope === BACKUP_SCOPES.DATA_AND_SETTINGS
                ? BACKUP_SCOPES.DATA_AND_SETTINGS
                : BACKUP_SCOPES.DATA_ONLY,
        trigger: 'pre-restore',
    });
    await putBackupValue(storageAdapter, RESTORE_SNAPSHOT_KEY, snapshot);
    return snapshot;
}

async function restoreD1(storageAdapter, payload, settings) {
    if (typeof storageAdapter.invalidateCollectionCaches !== 'function') {
        throw new Error('D1 collection cache invalidation is required');
    }
    const db = storageAdapter.db;
    await ensureD1Schema(db);
    const statements = [];
    for (const table of ['subscriptions', 'profiles']) {
        statements.push(db.prepare(`DELETE FROM ${table}`));
        for (const item of payload.data[table]) {
            statements.push(
                db
                    .prepare(`INSERT INTO ${table} (id, data) VALUES (?, ?)`)
                    .bind(item.id, JSON.stringify(item))
            );
        }
    }
    const settingsEntries = [[KV_KEY_RULE_TEMPLATES, payload.data.ruleTemplates]];
    if (settings) settingsEntries.push(['main', settings]);
    for (const [key, value] of settingsEntries) {
        statements.push(
            db
                .prepare(
                    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP'
                )
                .bind(key, JSON.stringify(value))
        );
    }
    const results = await db.batch(statements);
    if (results.some((result) => result.success === false)) throw new Error('D1 batch failed');
    storageAdapter.invalidateCollectionCaches();
}

async function putBackupValue(storageAdapter, key, value) {
    if ((await storageAdapter.put(key, value)) === false) throw new Error('Storage write failed');
}

export async function restoreBackupPayload(env, rawPayload, options = {}) {
    const payload = normalizeBackupPayload(rawPayload);
    const scope = normalizeScope(options.scope || payload.scope);
    if (
        scope === BACKUP_SCOPES.DATA_AND_SETTINGS &&
        (!payload.data.settings ||
            typeof payload.data.settings !== 'object' ||
            Array.isArray(payload.data.settings))
    ) {
        throw new Error('数据+设置备份缺少有效的设置数据');
    }
    validateRestorePayload(payload);
    let storageAdapter;
    try {
        ({ storageAdapter } = await getStorage(env));
    } catch {
        const error = new Error('恢复准备失败，无法连接存储');
        error.snapshotCreated = false;
        throw error;
    }
    let snapshotCreated = false;
    let finalSettings;
    try {
        if (scope === BACKUP_SCOPES.DATA_AND_SETTINGS) {
            const currentSettings = await readBackupValue(storageAdapter, KV_KEY_SETTINGS);
            finalSettings = {
                ...sanitizeSettingsForRestore(payload.data.settings),
                webdavBackup: currentSettings?.webdavBackup,
            };
        }
        if (options.createSnapshot !== false) {
            await createPreRestoreSnapshot(env, storageAdapter, scope);
            snapshotCreated = true;
        }
    } catch {
        const error = new Error('恢复准备失败，尚未写入恢复数据，未确认本次恢复前快照已保存');
        error.snapshotCreated = false;
        throw error;
    }

    try {
        if (storageAdapter.type === STORAGE_TYPES.D1) {
            await restoreD1(storageAdapter, payload, finalSettings);
        } else {
            await putBackupValue(storageAdapter, KV_KEY_SUBS, payload.data.subscriptions);
            await putBackupValue(storageAdapter, KV_KEY_PROFILES, payload.data.profiles);
            await putBackupValue(storageAdapter, KV_KEY_RULE_TEMPLATES, payload.data.ruleTemplates);
            if (finalSettings) await putBackupValue(storageAdapter, KV_KEY_SETTINGS, finalSettings);
        }
    } catch {
        const error = new Error(
            `恢复写入失败，${snapshotCreated ? '已保留恢复前快照' : '未创建本次恢复前快照'}，请检查当前数据，未自动回写数据以避免覆盖并发更新`
        );
        error.snapshotCreated = snapshotCreated;
        throw error;
    } finally {
        // A KV settings write may have committed before its acknowledgement failed.
        if (finalSettings) SettingsCache.clear();
    }

    return {
        success: true,
        message: '备份已恢复',
        snapshotCreated,
        scope,
        restored: {
            subscriptions: payload.data.subscriptions.length,
            profiles: payload.data.profiles.length,
            ruleTemplates: payload.data.ruleTemplates.length,
            settings: scope === BACKUP_SCOPES.DATA_AND_SETTINGS && !!payload.data.settings,
        },
    };
}

function joinWebdavPath(base, path) {
    const trimmedBase = String(base || '').replace(/\/+$/, '');
    const parts = String(path || '')
        .split('/')
        .filter(Boolean)
        .map((part) => encodeURIComponent(part));
    return [trimmedBase, ...parts].join('/');
}

function decodeWebdavPathSegment(segment) {
    try {
        return decodeURIComponent(segment);
    } catch {
        return segment;
    }
}

function normalizeWebdavHref(endpoint, href) {
    const endpointUrl = new URL(endpoint);
    const hrefUrl = new URL(String(href || '').replace(/&amp;/gi, '&'), `${endpointUrl.origin}/`);

    // A PROPFIND response can contain absolute URLs. Never turn a URL from a
    // different origin into a path that will later be fetched with credentials.
    if (hrefUrl.origin !== endpointUrl.origin) return null;

    const endpointPath = endpointUrl.pathname.replace(/\/+$/, '');
    const hrefPath = hrefUrl.pathname;
    if (hrefPath !== endpointPath && !hrefPath.startsWith(`${endpointPath}/`)) return null;

    const relativePath = hrefPath.slice(endpointPath.length);
    const decodedParts = relativePath.split('/').filter(Boolean).map(decodeWebdavPathSegment);
    return decodedParts.length ? `/${decodedParts.join('/')}` : '/';
}

function toBasicAuth(username, password) {
    const raw = `${username || ''}:${password || ''}`;
    if (typeof btoa === 'function') {
        return btoa(unescape(encodeURIComponent(raw)));
    }
    return Buffer.from(raw, 'utf8').toString('base64');
}

function assertSafeWebdavConfig(config) {
    if (!config.endpoint || !/^https:\/\//i.test(config.endpoint)) {
        throw new Error('WebDAV 地址必须使用 https://');
    }
    if (!config.username || !config.password) {
        throw new Error('请填写 WebDAV 用户名和密码');
    }
}

async function webdavFetch(config, path, init = {}) {
    assertSafeWebdavConfig(config);
    const headers = new Headers(init.headers || {});
    headers.set('Authorization', `Basic ${toBasicAuth(config.username, config.password)}`);
    const url = joinWebdavPath(config.endpoint, path);
    return fetch(url, { ...init, headers });
}

async function ensureRemoteDirectory(config) {
    const parts = String(config.remotePath || '/MiSub')
        .split('/')
        .filter(Boolean);
    let current = '';
    for (const part of parts) {
        current += `/${part}`;
        const response = await webdavFetch(config, current, { method: 'MKCOL' });
        if (![200, 201, 204, 405].includes(response.status)) {
            throw new Error(`创建 WebDAV 目录失败: HTTP ${response.status}`);
        }
    }
}

export function formatBackupFilename(
    template = DEFAULT_WEBDAV_CONFIG.filenameTemplate,
    now = new Date()
) {
    // Keep backup names stable at UTC+8 regardless of the Worker/runtime
    // timezone (Cloudflare Workers normally exposes UTC).
    const utcPlus8 = new Date(now.getTime() + BACKUP_TIMEZONE_OFFSET_MS);
    const datetime = utcPlus8.toISOString().slice(0, 19).replace(/[:T]/g, '-');
    const date = utcPlus8.toISOString().slice(0, 10);
    const safeTemplate = template || DEFAULT_WEBDAV_CONFIG.filenameTemplate;
    return safeTemplate.replace(/\{datetime\}/g, datetime).replace(/\{date\}/g, date);
}

async function updateBackupStatus(env, patch) {
    const { storageAdapter } = await getStorage(env);
    const settings = (await storageAdapter.get(KV_KEY_SETTINGS)) || {};
    const webdavBackup = { ...normalizeWebdavConfig(settings), ...patch };
    await storageAdapter.put(KV_KEY_SETTINGS, { ...settings, webdavBackup });
    SettingsCache.clear();
    return webdavBackup;
}

export async function performWebdavBackup(env, options = {}) {
    const { storageAdapter } = await getStorage(env);
    const settings = (await storageAdapter.get(KV_KEY_SETTINGS)) || {};
    const config = normalizeWebdavConfig(settings);
    assertSafeWebdavConfig(config);

    const payload = await buildBackupPayload(env, {
        scope: options.scope || config.backupScope,
        trigger: options.trigger || 'manual',
    });
    const filename = formatBackupFilename(config.filenameTemplate);
    const remotePath = `${String(config.remotePath || '/MiSub').replace(/\/+$/, '')}/${filename}`;
    const body = JSON.stringify(payload, null, 2);

    try {
        await ensureRemoteDirectory(config);
        const response = await webdavFetch(config, remotePath, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json; charset=utf-8' },
            body,
        });
        if (!response.ok && response.status !== 201 && response.status !== 204) {
            throw new Error(`WebDAV 上传失败: HTTP ${response.status}`);
        }

        await updateBackupStatus(env, {
            lastBackupAt: payload.exportedAt,
            lastBackupStatus: 'success',
            lastBackupMessage: '备份成功',
            lastBackupFile: remotePath,
        });

        return {
            success: true,
            message: '备份成功',
            file: remotePath,
            size: body.length,
            scope: payload.scope,
            timestamp: payload.exportedAt,
        };
    } catch (error) {
        await updateBackupStatus(env, {
            lastBackupAt: new Date().toISOString(),
            lastBackupStatus: 'failed',
            lastBackupMessage: error.message || '备份失败',
        });
        throw error;
    }
}

export async function handleWebdavBackupStatus(env) {
    const { storageAdapter } = await getStorage(env);
    const settings = (await storageAdapter.get(KV_KEY_SETTINGS)) || {};
    const config = normalizeWebdavConfig(settings);
    const { password, ...safeConfig } = config;
    return createJsonResponse({ success: true, data: safeConfig });
}

export async function handleWebdavBackupTest(request, env) {
    if (request.method !== 'POST') return createErrorResponse('Method Not Allowed', 405);
    try {
        const { storageAdapter } = await getStorage(env);
        const settings = (await storageAdapter.get(KV_KEY_SETTINGS)) || {};
        const body = await readJsonWithLimit(request, JSON_BODY_LIMITS.large).catch((e) => {
            if (e?.status === 413) throw e;
            return {};
        });
        const config = {
            ...normalizeWebdavConfig(settings),
            ...(body?.webdavBackup || body || {}),
        };
        assertSafeWebdavConfig(config);
        await ensureRemoteDirectory(config);
        return createJsonResponse({ success: true, message: 'WebDAV 连接测试成功' });
    } catch (error) {
        return createJsonResponse(
            { success: false, message: error.message || 'WebDAV 连接测试失败' },
            error.status || 400
        );
    }
}

export async function handleManualWebdavBackup(request, env) {
    if (request.method !== 'POST') return createErrorResponse('Method Not Allowed', 405);
    try {
        const body = await readJsonWithLimit(request, JSON_BODY_LIMITS.large).catch((e) => {
            if (e?.status === 413) throw e;
            return {};
        });
        const result = await performWebdavBackup(env, { scope: body.scope, trigger: 'manual' });
        return createJsonResponse(result);
    } catch (error) {
        return createJsonResponse(
            { success: false, message: error.message || '备份失败' },
            error.status || 500
        );
    }
}

export async function handleBackupExport(request, env) {
    if (request.method !== 'POST') return createErrorResponse('Method Not Allowed', 405);
    try {
        const body = await readJsonWithLimit(request, JSON_BODY_LIMITS.large).catch((e) => {
            if (e?.status === 413) throw e;
            return {};
        });
        const payload = await buildBackupPayload(env, {
            scope: body.scope,
            trigger: 'local-export',
        });
        return createJsonResponse({ success: true, exportData: payload });
    } catch (error) {
        return createJsonResponse(
            { success: false, message: error.message || '导出失败' },
            error.status || 500
        );
    }
}

export async function handleBackupRestore(request, env) {
    if (request.method !== 'POST') return createErrorResponse('Method Not Allowed', 405);
    try {
        const body = await readJsonWithLimit(request, JSON_BODY_LIMITS.large);
        const payload = body?.payload || body?.backup || body;
        const result = await restoreBackupPayload(env, payload, { scope: body?.scope });
        return createJsonResponse(result);
    } catch (error) {
        return createJsonResponse(
            {
                success: false,
                message:
                    error.snapshotCreated !== undefined
                        ? error.message
                        : '恢复失败，请检查备份文件和存储配置',
                snapshotCreated: error.snapshotCreated ?? false,
            },
            error.status || 400
        );
    }
}

export async function listWebdavBackupFiles(env) {
    const { storageAdapter } = await getStorage(env);
    const settings = (await storageAdapter.get(KV_KEY_SETTINGS)) || {};
    const config = normalizeWebdavConfig(settings);
    const remoteDir = String(config.remotePath || '/MiSub').replace(/\/+$/, '');
    const response = await webdavFetch(config, remoteDir || '/', {
        method: 'PROPFIND',
        headers: { Depth: '1' },
    });
    if (!response.ok) throw new Error(`列出 WebDAV 备份失败: HTTP ${response.status}`);

    const xml = await response.text();
    const hrefs = Array.from(xml.matchAll(/<[^:>]*:?href[^>]*>([^<]+)<\/[^:>]*:?href>/gi))
        .map((match) => normalizeWebdavHref(config.endpoint, match[1]))
        .filter(Boolean);
    const files = hrefs
        .filter((href) => href.endsWith('.json') && href.includes(BACKUP_FILENAME_PREFIX))
        .map((href) => ({
            path: href,
            name: href.split('/').filter(Boolean).pop(),
        }))
        .sort((a, b) => String(b.name).localeCompare(String(a.name)));

    return files;
}

export async function handleWebdavBackupList(request, env) {
    if (request.method !== 'GET') return createErrorResponse('Method Not Allowed', 405);
    try {
        const files = await listWebdavBackupFiles(env);
        return createJsonResponse({ success: true, data: files });
    } catch (error) {
        return createJsonResponse(
            { success: false, message: error.message || '获取备份列表失败', data: [] },
            400
        );
    }
}

export async function fetchWebdavBackupFile(env, filePath) {
    const { storageAdapter } = await getStorage(env);
    const settings = (await storageAdapter.get(KV_KEY_SETTINGS)) || {};
    const config = normalizeWebdavConfig(settings);
    const response = await webdavFetch(config, filePath, { method: 'GET' });
    if (!response.ok) throw new Error(`读取 WebDAV 备份失败: HTTP ${response.status}`);
    return response.json();
}

export async function handleWebdavRestore(request, env) {
    if (request.method !== 'POST') return createErrorResponse('Method Not Allowed', 405);
    try {
        const body = await readJsonWithLimit(request, JSON_BODY_LIMITS.large);
        const payload =
            body.payload || (body.file ? await fetchWebdavBackupFile(env, body.file) : null);
        const result = await restoreBackupPayload(env, payload, { scope: body.scope });
        return createJsonResponse(result);
    } catch (error) {
        return createJsonResponse(
            {
                success: false,
                message:
                    error.snapshotCreated !== undefined
                        ? error.message
                        : '恢复失败，请检查备份文件和存储配置',
                snapshotCreated: error.snapshotCreated ?? false,
            },
            error.status || 400
        );
    }
}
