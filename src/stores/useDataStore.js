import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { useToastStore } from './toast';
import { useSettingsStore } from './settings';
import { useEditorStore } from './editor';
import { createStorageCache } from '../utils/cache-helper.js';
import { DEFAULT_SETTINGS } from '../constants/default-settings.js';
import { TIMING } from '../constants/timing.js';
import { api } from '../lib/http.js';
import { t } from '../i18n/index.js';

const isDev = import.meta.env.DEV;

// Initialize Cache
const dataCache = createStorageCache('misub_data_cache', TIMING.CACHE_TTL_MS);

export const useDataStore = defineStore('data', () => {
    const { showToast } = useToastStore();
    const settingsStore = useSettingsStore();
    const editorStore = useEditorStore();

    // --- State ---
    const subscriptions = ref([]);
    const profiles = ref([]);
    const ruleTemplates = ref([]);
    const settings = computed(() => settingsStore.config);

    // Store Status
    const isLoading = ref(false);
    const saveState = ref('idle');
    const lastUpdated = ref(null);
    const hasDataLoaded = computed(() => !!lastUpdated.value);

    // Derived Dirty State (from Editor)
    const isDirty = computed(() => editorStore.isDirty);

    // --- Getters ---
    const activeSubscriptions = computed(() => subscriptions.value.filter((sub) => sub.enabled));
    const activeProfiles = computed(() => profiles.value.filter((profile) => profile.enabled));

    // --- Internal: Snapshot for rollback/diffing ---
    let lastSavedData = {
        subscriptions: [],
        profiles: [],
        ruleTemplates: [],
    };

    function clone(value) {
        if (value === undefined) return undefined;
        return JSON.parse(JSON.stringify(value));
    }

    function isEqual(left, right) {
        if (Object.is(left, right)) return true;
        if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false;
        if (Array.isArray(left) !== Array.isArray(right)) return false;
        const leftKeys = Object.keys(left);
        const rightKeys = Object.keys(right);
        if (leftKeys.length !== rightKeys.length) return false;
        return leftKeys.every((key) => Object.hasOwn(right, key) && isEqual(left[key], right[key]));
    }

    function mergeInFlight(base, current, server) {
        if (isEqual(current, base)) return clone(server);
        if (Array.isArray(base) && Array.isArray(current) && Array.isArray(server)) {
            const records =
                base.every((item) => item && item.id != null) &&
                current.every((item) => item && item.id != null) &&
                server.every((item) => item && item.id != null);
            if (records) {
                const baseById = new Map(base.map((item) => [item.id, item]));
                const currentById = new Map(current.map((item) => [item.id, item]));
                const serverById = new Map(server.map((item) => [item.id, item]));
                const merged = current
                    .filter((item) => {
                        const original = baseById.get(item.id);
                        return !original || serverById.has(item.id) || !isEqual(item, original);
                    })
                    .map((item) => {
                        const original = baseById.get(item.id);
                        const saved = serverById.get(item.id);
                        if (!original || !saved) return clone(item);
                        return mergeInFlight(original, item, saved);
                    });
                for (const saved of server) {
                    if (!baseById.has(saved.id) && !currentById.has(saved.id))
                        merged.push(clone(saved));
                }
                return merged;
            }
        }
        if (
            base &&
            current &&
            server &&
            typeof base === 'object' &&
            typeof current === 'object' &&
            typeof server === 'object' &&
            !Array.isArray(base) &&
            !Array.isArray(current) &&
            !Array.isArray(server)
        ) {
            const result = {};
            const keys = new Set([
                ...Object.keys(base),
                ...Object.keys(current),
                ...Object.keys(server),
            ]);
            keys.forEach((key) => {
                const inBase = Object.hasOwn(base, key);
                const inCurrent = Object.hasOwn(current, key);
                const inServer = Object.hasOwn(server, key);
                if (!inCurrent) {
                    if (inServer && !inBase) result[key] = clone(server[key]);
                    return;
                }
                if (!inBase || !inServer) {
                    if (
                        inBase &&
                        !inServer &&
                        key !== 'isUpdating' &&
                        isEqual(current[key], base[key])
                    )
                        return;
                    result[key] = inCurrent ? clone(current[key]) : clone(server[key]);
                    return;
                }
                result[key] = mergeInFlight(base[key], current[key], server[key]);
            });
            return result;
        }
        return clone(current);
    }

    function withoutTransientRefreshState(data) {
        return {
            subscriptions: data.subscriptions.map(
                ({ isUpdating, nodeCacheUpdatedAt, nodeCacheCount, ...sub }) => sub
            ),
            profiles: data.profiles,
            ruleTemplates: data.ruleTemplates,
        };
    }

    function currentData() {
        return {
            subscriptions: subscriptions.value,
            profiles: profiles.value,
            ruleTemplates: ruleTemplates.value,
        };
    }

    function syncDirty() {
        if (
            isEqual(
                withoutTransientRefreshState(currentData()),
                withoutTransientRefreshState(lastSavedData)
            )
        )
            clearDirty();
        else markDirty();
    }

    // --- Actions ---

    // Data Hydration (avoid re-fetching if passed from outside)
    function hydrateFromData(data) {
        if (!data) return false;

        try {
            for (const key of ['misubs', 'profiles', 'ruleTemplates']) {
                if (data[key] != null && !Array.isArray(data[key])) {
                    throw new Error(`Invalid data field: ${key}`);
                }
            }
            const cleanSubs = (data.misubs || []).map((sub) => ({ ...sub, isUpdating: false }));
            subscriptions.value = cleanSubs;
            profiles.value = data.profiles || [];
            ruleTemplates.value = data.ruleTemplates || [];
            // capabilities 由服务端计算（是否绑定 D1、当前主存储），
            // 只读，随 config 一起下发，供设置页判断持久化开关是否可用。
            settingsStore.setConfig({
                ...DEFAULT_SETTINGS,
                ...data.config,
                capabilities: data.capabilities || data.config?.capabilities || {},
            });

            updateSnapshot();
            lastUpdated.value = new Date();
            dataCache.set(data);
            return true;
        } catch (error) {
            console.error('hydrateFromData failed:', error);
            return false;
        }
    }

    let fetchDataPromise = null;
    let saveDataBaseline = null;
    let activeDataRequests = 0;
    let dataSaveVersion = 0;
    let templateSaveVersion = 0;
    let templateSaveRequestId = 0;
    let appliedTemplateSaveRequestId = 0;
    const activeTemplateSaves = new Map();
    let fetchDataDiscardChangesRequested = false;

    async function fetchData(options = false) {
        const { forceRefresh: requestedForceRefresh, discardChanges } =
            typeof options === 'boolean'
                ? { forceRefresh: options, discardChanges: false }
                : {
                      forceRefresh: options?.forceRefresh === true,
                      discardChanges: options?.discardChanges === true,
                  };
        const forceRefresh = requestedForceRefresh || discardChanges;

        if (fetchDataPromise) {
            if (discardChanges) fetchDataDiscardChangesRequested = true;
            return fetchDataPromise;
        }

        fetchDataDiscardChangesRequested = discardChanges;

        // Effective Cache Check
        if (hasDataLoaded.value && !forceRefresh) return true;

        if (!forceRefresh) {
            const cachedData = dataCache.get();
            if (cachedData) {
                hydrateFromData(cachedData);
                return true;
            }
        }

        fetchDataPromise = (async () => {
            activeDataRequests++;
            isLoading.value = true;
            const refreshBaseline = clone(lastSavedData);
            const dataVersion = dataSaveVersion;
            const templateVersion = templateSaveVersion;
            try {
                let data = await api.get('/api/data');

                if (data.error) {
                    throw new Error(data.error);
                }

                // 请求期间成功保存的分区优先，迟到的 GET 不回退已确认的写入。
                const baseline = clone(refreshBaseline);
                if (dataVersion !== dataSaveVersion) {
                    data = {
                        ...data,
                        misubs: clone(lastSavedData.subscriptions),
                        profiles: clone(lastSavedData.profiles),
                    };
                    baseline.subscriptions = clone(lastSavedData.subscriptions);
                    baseline.profiles = clone(lastSavedData.profiles);
                }
                if (templateVersion !== templateSaveVersion) {
                    data = { ...data, ruleTemplates: clone(lastSavedData.ruleTemplates) };
                    baseline.ruleTemplates = clone(lastSavedData.ruleTemplates);
                }
                if (fetchDataDiscardChangesRequested) {
                    if (!hydrateFromData(data)) throw new Error('Invalid data response');
                    pruneInvalidReferences();
                    updateSnapshot();
                    clearDirty();
                    return true;
                }

                const localData = currentData();
                if (!hydrateFromData(data)) throw new Error('Invalid data response');
                const refreshedData = currentData();
                const mergedData = mergeInFlight(baseline, localData, refreshedData);
                if (saveDataBaseline) {
                    // 刷新带来的服务端变化不属于保存期间的本地编辑。
                    saveDataBaseline = mergeInFlight(baseline, saveDataBaseline, refreshedData);
                }
                for (const pending of activeTemplateSaves.values()) {
                    pending.storeBaseline = mergeInFlight(
                        baseline.ruleTemplates,
                        pending.storeBaseline,
                        refreshedData.ruleTemplates
                    );
                }
                subscriptions.value = mergedData.subscriptions;
                profiles.value = mergedData.profiles;
                ruleTemplates.value = mergedData.ruleTemplates;
                pruneInvalidReferences(); // 数据拉取后执行自愈
                syncDirty();
                return true;
            } catch (error) {
                console.error('Failed to fetch data:', error);
                showToast(t('store.fetchDataFailed', { message: error.message }), 'error');
                // 不向调用方抛出：所有调用点都没有 try/catch，rejection 会冒泡成
                // 全局 unhandledrejection，被 main.js 处理器再提示一次，
                // 用户会看到两个「操作失败」弹窗。
                return false;
            } finally {
                isLoading.value = --activeDataRequests > 0;
                fetchDataPromise = null;
                fetchDataDiscardChangesRequested = false;
            }
        })();
        return fetchDataPromise;
    }

    async function saveData() {
        if (isLoading.value) {
            showToast(t('store.tooFrequent'), 'warning');
            return false;
        }

        activeDataRequests++;
        isLoading.value = true;
        saveState.value = 'saving';

        // 快照必须对应自愈后实际提交的数据。
        pruneInvalidReferences();
        const saveBaseline = clone({
            subscriptions: subscriptions.value,
            profiles: profiles.value,
            ruleTemplates: ruleTemplates.value,
        });
        saveDataBaseline = saveBaseline;

        try {
            const sanitizedSubs = subscriptions.value.map((sub) => {
                const { isUpdating, nodeCacheUpdatedAt, nodeCacheCount, ...rest } = sub;
                return rest;
            });

            const payload = {
                misubs: sanitizedSubs,
                profiles: profiles.value.map((profile) => {
                    const normalizedProfile = { ...profile };
                    normalizedProfile.ruleLevel =
                        normalizedProfile.ruleLevel || normalizedProfile.clashRuleLevel || '';
                    delete normalizedProfile.clashRuleLevel;
                    return normalizedProfile;
                }),
            };
            const result = await api.post('/api/misubs', payload);

            if (!result.success) {
                throw new Error(result.message || t('store.saveFailed'));
            }

            const savedData = {
                subscriptions: result.data?.misubs || saveBaseline.subscriptions,
                profiles: result.data?.profiles || saveBaseline.profiles,
                ruleTemplates: clone(lastSavedData.ruleTemplates),
            };
            const currentData = {
                subscriptions: subscriptions.value,
                profiles: profiles.value,
                ruleTemplates: ruleTemplates.value,
            };
            const mergedData = mergeInFlight(saveDataBaseline, currentData, savedData);
            subscriptions.value = mergedData.subscriptions;
            profiles.value = mergedData.profiles;
            // /api/misubs 不保存规则模板，保留其独立草稿和保存结果。
            lastSavedData = clone(savedData);
            dataSaveVersion++;

            showToast(t('store.dataSaved'), 'success');
            lastUpdated.value = new Date();
            syncDirty();
            saveState.value = 'success';

            // Auto reset idle state
            setTimeout(() => {
                if (saveState.value === 'success') {
                    saveState.value = 'idle';
                }
            }, 2000);

            // Update cache with the most recent merged data
            dataCache.set({
                misubs: savedData.subscriptions.map((s) => {
                    const { isUpdating, ...rest } = s;
                    return rest;
                }),
                profiles: savedData.profiles,
                ruleTemplates: savedData.ruleTemplates,
                config: settingsStore.config,
            });

            return true;
        } catch (error) {
            console.error('[Store] Failed to save data:', error);
            showToast(t('store.saveDataFailed', { message: error.message }), 'error');
            saveState.value = 'idle';
            // 同 fetchData：提示一次即可，不再向上抛出避免二次弹窗
            return false;
        } finally {
            isLoading.value = --activeDataRequests > 0;
            saveDataBaseline = null;
        }
    }

    /**
     * 保存设置（服务端会做 { ...oldSettings, ...newSettings } 合并，
     * 所以可以只传变化的那几个字段）。
     * @param {Object} newSettings
     * @param {{ silent?: boolean, preferencesOnly?: boolean }} [options]
     *        - silent=true 时不弹任何提示，由调用方给出更贴切的文案
     *          （例如「忽略待处理项」不该弹「设置已更新」）。
     *        - preferencesOnly=true 表示这次只改界面偏好：服务端会跳过
     *          「清空节点缓存」和「发 TG 设置更新通知」这两个副作用。
     *          仅当本次载荷确实不影响节点处理时才可传 true。
     *          （请求头名字与 functions/modules/api-handler.js 里的读取一一对应）
     * @returns {Promise<boolean>} 成功时为 true；失败时**抛出**（沿用既有约定，
     *          调用方自行 catch，静默模式下尤其需要）
     */
    async function saveSettings(newSettings, options = {}) {
        const { silent = false, preferencesOnly = false } = options;
        editorStore.setLoading(true);
        try {
            const result = await api.post(
                '/api/settings',
                newSettings,
                preferencesOnly ? { headers: { 'X-MiSub-Save-Scope': 'preferences' } } : {}
            );

            if (!result.success) {
                throw new Error(result.message || t('store.saveSettingsFailed'));
            }

            settingsStore.updateConfig(newSettings);
            syncCachedConfig(settingsStore.config);
            if (!silent) showToast(t('store.settingsUpdated'), 'success');
            return true;
        } catch (error) {
            console.error('Failed to save settings:', error);
            if (!silent) {
                showToast(
                    t('store.saveSettingsFailedWithMessage', { message: error.message }),
                    'error'
                );
            }
            throw error;
        } finally {
            editorStore.setLoading(false);
        }
    }

    async function fetchRuleTemplates() {
        const result = await api.get('/api/rule_templates');
        ruleTemplates.value = Array.isArray(result?.data) ? result.data : [];
        lastSavedData.ruleTemplates = JSON.parse(JSON.stringify(ruleTemplates.value));
        return ruleTemplates.value;
    }

    async function saveRuleTemplates(items = ruleTemplates.value) {
        editorStore.setLoading(true);
        const saveBaseline = clone(items);
        const requestId = ++templateSaveRequestId;
        const pending = { storeBaseline: clone(ruleTemplates.value) };
        activeTemplateSaves.set(requestId, pending);
        try {
            const result = await api.post('/api/rule_templates', { templates: saveBaseline });
            if (!result.success) {
                throw new Error(result.message || t('store.saveRuleTemplatesFailed'));
            }
            if (requestId < appliedTemplateSaveRequestId) return ruleTemplates.value;
            const savedTemplates = Array.isArray(result.data) ? result.data : [];
            const currentTemplates = clone(ruleTemplates.value);
            ruleTemplates.value = mergeInFlight(
                pending.storeBaseline,
                currentTemplates,
                savedTemplates
            );
            // 其他未完成保存的基线也接收服务端变化，避免误认为用户编辑。
            for (const other of activeTemplateSaves.values()) {
                if (other === pending) continue;
                other.storeBaseline = mergeInFlight(
                    pending.storeBaseline,
                    other.storeBaseline,
                    savedTemplates
                );
            }
            appliedTemplateSaveRequestId = requestId;
            lastSavedData.ruleTemplates = clone(savedTemplates);
            templateSaveVersion++;
            syncDirty();
            dataCache.set({
                misubs: lastSavedData.subscriptions.map(({ isUpdating, ...sub }) => sub),
                profiles: clone(lastSavedData.profiles),
                ruleTemplates: clone(savedTemplates),
                config: settingsStore.config,
            });
            showToast(t('store.ruleTemplatesSaved'), 'success');
            return ruleTemplates.value;
        } catch (error) {
            console.error('Failed to save rule templates:', error);
            showToast(
                t('store.saveRuleTemplatesFailedWithMessage', { message: error.message }),
                'error'
            );
            throw error;
        } finally {
            activeTemplateSaves.delete(requestId);
            editorStore.setLoading(activeTemplateSaves.size > 0);
        }
    }

    // --- Helpers ---

    function updateSnapshot() {
        lastSavedData = {
            subscriptions: JSON.parse(JSON.stringify(subscriptions.value)),
            profiles: JSON.parse(JSON.stringify(profiles.value)),
            ruleTemplates: JSON.parse(JSON.stringify(ruleTemplates.value)),
        };
    }

    function clearCachedData() {
        dataCache.clear();
    }

    function syncCachedConfig(nextConfig) {
        const cachedData = dataCache.get();
        if (!cachedData) return;

        dataCache.set({
            ...cachedData,
            config: {
                ...(cachedData.config || {}),
                ...(nextConfig || {}),
            },
        });
    }

    // --- Proxy Actions (Mutators) ---
    function addSubscription(subscription) {
        subscriptions.value.unshift(subscription);
        markDirty();
    }

    function overwriteSubscriptions(items) {
        subscriptions.value = items;
    }

    function removeSubscription(id) {
        const index = subscriptions.value.findIndex((s) => s.id === id);
        if (index !== -1) {
            subscriptions.value.splice(index, 1);
        }
    }

    function updateSubscription(id, updates) {
        const index = subscriptions.value.findIndex((s) => s.id === id);
        if (index !== -1) {
            subscriptions.value[index] = { ...subscriptions.value[index], ...updates };
            markDirty();
        }
    }

    function addProfile(profile) {
        profiles.value.unshift(profile);
    }

    function overwriteProfiles(items) {
        profiles.value = items;
    }

    function removeProfile(id) {
        const index = profiles.value.findIndex((p) => p.id === id || p.customId === id);
        if (index !== -1) {
            const removed = profiles.value.splice(index, 1)[0];
            removeProfileFromProfiles([removed.id, removed.customId].filter(Boolean));
        }
    }

    function removeProfileFromProfiles(profileIds) {
        const idsToRemove = Array.isArray(profileIds) ? new Set(profileIds) : new Set([profileIds]);
        if (idsToRemove.size === 0) return;

        let modified = false;
        profiles.value.forEach((profile) => {
            if (Array.isArray(profile.subProfiles) && profile.subProfiles.length > 0) {
                const originalLength = profile.subProfiles.length;
                profile.subProfiles = profile.subProfiles.filter((id) => !idsToRemove.has(id));
                if (profile.subProfiles.length !== originalLength) {
                    modified = true;
                }
            }
        });

        if (modified) {
            profiles.value = [...profiles.value];
        }
    }

    function removeManualNodeFromProfiles(nodeIds) {
        const idsToRemove = Array.isArray(nodeIds) ? new Set(nodeIds) : new Set([nodeIds]);
        if (idsToRemove.size === 0) return;

        let modified = false;
        profiles.value.forEach((profile) => {
            if (Array.isArray(profile.manualNodes) && profile.manualNodes.length > 0) {
                const originalLength = profile.manualNodes.length;
                profile.manualNodes = profile.manualNodes.filter((id) => !idsToRemove.has(id));
                if (profile.manualNodes.length !== originalLength) {
                    modified = true;
                }
            }
        });

        if (modified) {
            profiles.value = [...profiles.value]; // 强制触发响应式更新
            if (isDev) {
                console.debug('[DataStore] Cleaned up manual node references from profiles');
            }
        }
    }

    function removeSubscriptionFromProfiles(subIds) {
        const idsToRemove = Array.isArray(subIds) ? new Set(subIds) : new Set([subIds]);
        if (idsToRemove.size === 0) return;

        let modified = false;
        profiles.value.forEach((profile) => {
            if (Array.isArray(profile.subscriptions) && profile.subscriptions.length > 0) {
                const originalLength = profile.subscriptions.length;
                profile.subscriptions = profile.subscriptions.filter((id) => !idsToRemove.has(id));
                if (profile.subscriptions.length !== originalLength) {
                    modified = true;
                }
            }
        });

        if (modified) {
            profiles.value = [...profiles.value]; // 强制触发响应式更新
            if (isDev) {
                console.debug('[DataStore] Cleaned up subscription references from profiles');
            }
        }
    }

    /**
     * 数据自愈：清理订阅组中不存在的节点/订阅引用
     * 同时处理可能存在的重复 ID
     */
    function pruneInvalidReferences() {
        if (!profiles.value || profiles.value.length === 0) return;

        // 收集所有当前存在的订阅和手动节点 ID
        const validIds = new Set(subscriptions.value.map((item) => item.id));

        let modified = false;
        profiles.value.forEach((profile) => {
            // 1. 处理手动节点引用
            if (Array.isArray(profile.manualNodes) && profile.manualNodes.length > 0) {
                const originalLength = profile.manualNodes.length;
                const seenIds = new Set();
                profile.manualNodes = profile.manualNodes.filter((id) => {
                    // ID 必须存在且未被重复记录
                    if (validIds.has(id) && !seenIds.has(id)) {
                        seenIds.add(id);
                        return true;
                    }
                    return false;
                });
                if (profile.manualNodes.length !== originalLength) {
                    modified = true;
                }
            }

            // 2. 处理机场订阅引用
            if (Array.isArray(profile.subscriptions) && profile.subscriptions.length > 0) {
                const originalLength = profile.subscriptions.length;
                const seenIds = new Set();
                profile.subscriptions = profile.subscriptions.filter((id) => {
                    if (validIds.has(id) && !seenIds.has(id)) {
                        seenIds.add(id);
                        return true;
                    }
                    return false;
                });
                if (profile.subscriptions.length !== originalLength) {
                    modified = true;
                }
            }
        });

        if (modified) {
            profiles.value = [...profiles.value]; // 强制触发响应式
            if (isDev) {
                console.info('[DataStore] Cleaned up stale IDs or duplicates in profiles');
            }
        }
    }

    // --- Dirty State Proxies ---
    function markDirty() {
        if (saveState.value === 'success') {
            saveState.value = 'idle';
        }
        editorStore.markDirty();
    }

    function clearDirty() {
        editorStore.clearDirty();
    }

    return {
        // State
        subscriptions,
        profiles,
        ruleTemplates,
        settings,
        isLoading,
        saveState,
        lastUpdated,
        hasDataLoaded,
        isDirty,

        // Getters
        activeSubscriptions,
        activeProfiles,

        // Actions
        fetchData,
        saveData,
        saveSettings,
        fetchRuleTemplates,
        saveRuleTemplates,
        hydrateFromData,
        clearCachedData,

        // Helpers
        addSubscription,
        overwriteSubscriptions,
        removeSubscription,
        updateSubscription,
        addProfile,
        overwriteProfiles,
        removeProfile,
        removeProfileFromProfiles,
        removeManualNodeFromProfiles,
        removeSubscriptionFromProfiles,
        markDirty,
        clearDirty,
    };
});
