// FILE: src/composables/useManualNodes.js
import { ref, computed, watch } from 'vue';
import { storeToRefs } from 'pinia';
import { useDataStore } from '../stores/useDataStore.js';
import { useSettingsStore } from '../stores/settings.js';
import { useToastStore } from '../stores/toast.js'; // Restored
import { extractNodeName, extractHostAndPort } from '../lib/utils.js';
import { pingNode } from '../utils/ping.js';
import { filterManualNodes, isManualNodeEntry } from './manual-nodes/filters.js';
import { readRawPreference, writeRawPreference } from '../utils/local-preference.js';
import { buildDedupPlan as buildDedupPlanCore } from './manual-nodes/dedup.js';
import { buildAutoSortedSubscriptions } from './manual-nodes/sorting.js';
import {
    collectManualNodeGroups,
    buildGroupedManualNodes,
    normalizeManualNodeGroupName,
} from './manual-nodes/groups.js';
import { t } from '../i18n/index.js';

export function useManualNodes(markDirty) {
    const { showToast } = useToastStore();
    const dataStore = useDataStore();
    const settingsStore = useSettingsStore();
    const { subscriptions: allSubscriptions } = storeToRefs(dataStore);

    // Manual Nodes are items in subscriptions that are NOT http/https
    // We filter from the shared store state
    // [FIX] 添加更严格的验证,确保只识别有效的手工节点
    const manualNodes = computed(() => {
        return (allSubscriptions.value || []).filter(isManualNodeEntry);
    });

    const manualNodesCurrentPage = ref(1);
    // 走共享助手：站点存储被禁用时裸读会抛 SecurityError，导致整个组合式函数起不来
    const manualNodesPerPage = ref(parseInt(readRawPreference('manualNodesPPS'), 10) || 24);
    const searchTerm = ref('');

    watch(manualNodesPerPage, (newVal) => {
        writeRawPreference('manualNodesPPS', newVal);
        manualNodesCurrentPage.value = 1;
    });

    const activeGroupFilter = ref(null); // null = all, or group name string

    const filteredManualNodes = computed(() => {
        return filterManualNodes(manualNodes.value, searchTerm.value, activeGroupFilter.value);
    });

    const manualNodesTotalPages = computed(() => {
        if (manualNodesPerPage.value === -1) return 1; // All
        return Math.ceil(filteredManualNodes.value.length / manualNodesPerPage.value);
    });

    const paginatedManualNodes = computed(() => {
        if (manualNodesPerPage.value === -1) return filteredManualNodes.value;
        const start = (manualNodesCurrentPage.value - 1) * manualNodesPerPage.value;
        const end = start + manualNodesPerPage.value;
        return filteredManualNodes.value.slice(start, end);
    });

    const enabledManualNodes = computed(() => manualNodes.value.filter((n) => n.enabled));

    function changeManualNodesPage(page) {
        let p = parseInt(page);
        if (isNaN(p)) p = 1;
        if (p < 1) p = 1;
        if (p > manualNodesTotalPages.value) p = manualNodesTotalPages.value;
        manualNodesCurrentPage.value = p;
    }

    function setGroupFilter(group) {
        activeGroupFilter.value = group;
        manualNodesCurrentPage.value = 1; // Reset to page 1
    }

    function batchUpdateGroup(nodeIds, groupName) {
        if (!nodeIds || nodeIds.length === 0) return;
        const normalizedGroupName = normalizeManualNodeGroupName(groupName);
        const idsSet = new Set(nodeIds);
        const updates = manualNodes.value
            .filter((n) => idsSet.has(n.id))
            .map((n) => {
                // Only update if changed after normalization
                if (normalizeManualNodeGroupName(n.group) === normalizedGroupName) return null;
                return { id: n.id, updates: { ...n, group: normalizedGroupName } };
            })
            .filter((u) => u);

        if (updates.length > 0) {
            updates.forEach(({ id, updates }) => {
                dataStore.updateSubscription(id, updates);
            });
            markDirty();
            showToast(
                t('manualNodes.movedToGroup', {
                    count: updates.length,
                    group: normalizedGroupName || t('manualNodes.defaultGroup'),
                }),
                'success'
            );
        }
    }

    function batchDeleteNodes(nodeIds) {
        if (!nodeIds || nodeIds.length === 0) return;
        // Confirmation moved to UI layer

        nodeIds.forEach((id) => {
            dataStore.removeSubscription(id);
        });
        // 清理组合订阅中对这些节点的引用
        dataStore.removeManualNodeFromProfiles(nodeIds);

        // Adjust pagination if needed
        if (paginatedManualNodes.value.length === 0 && manualNodesCurrentPage.value > 1) {
            manualNodesCurrentPage.value--;
        }

        markDirty();
        showToast(t('manualNodes.deletedCount', { count: nodeIds.length }), 'success');
    }

    function addNode(node) {
        const normalizedNode = {
            ...node,
            isManualNode: true,
            group: normalizeManualNodeGroupName(node.group),
        };
        if (!normalizedNode.name) {
            normalizedNode.name = extractNodeName(normalizedNode.url);
        }
        // Add to shared store
        dataStore.addSubscription(normalizedNode);
        manualNodesCurrentPage.value = 1;
        markDirty();
    }

    function updateNode(updatedNode) {
        const normalizedNode = {
            ...updatedNode,
            group: normalizeManualNodeGroupName(updatedNode.group),
        };
        // Update in shared store
        dataStore.updateSubscription(normalizedNode.id, normalizedNode);
        markDirty();
    }

    function deleteNode(nodeId) {
        dataStore.removeSubscription(nodeId);
        // 清理组合订阅中对该节点的引用
        dataStore.removeManualNodeFromProfiles(nodeId);
        if (paginatedManualNodes.value.length === 0 && manualNodesCurrentPage.value > 1) {
            manualNodesCurrentPage.value--;
        }
        markDirty();
    }

    function deleteAllNodes() {
        // Only remove proper manual nodes (not subscriptions)
        const idsToRemove = manualNodes.value.map((n) => n.id);

        // 如果没有节点，提示并返回
        if (idsToRemove.length === 0) {
            showToast(t('manualNodes.noNodesToDelete'), 'info');
            return;
        }

        idsToRemove.forEach((id) => dataStore.removeSubscription(id));
        // 清理组合订阅中对这些节点的引用
        dataStore.removeManualNodeFromProfiles(idsToRemove);

        manualNodesCurrentPage.value = 1;
        markDirty();
        showToast(t('manualNodes.clearedCount', { count: idsToRemove.length }), 'success');
    }

    function addNodesFromBulk(nodes, groupName = '') {
        const normalizedGroupName = normalizeManualNodeGroupName(groupName);
        // Reverse insert so they appear in correct order when unshifted
        for (let i = nodes.length - 1; i >= 0; i--) {
            const node = { ...nodes[i] };
            node.group = normalizeManualNodeGroupName(normalizedGroupName || node.group);
            dataStore.addSubscription(node);
        }
        markDirty();
    }

    const buildDedupPlan = () => buildDedupPlanCore(manualNodes.value);

    function applyDedupPlan(plan) {
        if (!plan || !plan.removeNodes || plan.removeNodes.length === 0) {
            showToast(t('manualNodes.noDuplicates'), 'info');
            return;
        }

        plan.removeNodes.forEach((node) => dataStore.removeSubscription(node.id));
        showToast(
            t('manualNodes.removedDuplicates', { count: plan.removeNodes.length }),
            'success'
        );
        markDirty();
        manualNodesCurrentPage.value = 1;
    }

    function deduplicateNodes() {
        const plan = buildDedupPlan();
        applyDedupPlan(plan);
    }

    function autoSortNodes() {
        // Sort logic requires replacing the list.
        // Since manual nodes are part of a larger list (subscriptions), we need to extract them, sort them,
        // and then potentially re-insert them or just update their order relative to themselves?
        // The store's 'subscriptions' array is mixed.
        // If we want to sort ONLY manual nodes but keep subscriptions in place...
        // It's complex because we don't track indices separately easily.
        // Approach: Extract all Manual Nodes, Sort them, Extract all Subscriptions (keep order),
        // Then Combine: [Subscriptions..., SortedManualNodes...]
        // This effectively moves all manual nodes to the bottom. This is acceptable/expected behavior.

        const mergedList = buildAutoSortedSubscriptions(
            allSubscriptions.value || [],
            manualNodes.value
        );

        // Update store with new order: Manual Nodes first, then Subscriptions
        dataStore.overwriteSubscriptions(mergedList);

        manualNodesCurrentPage.value = 1;
        markDirty();
    }

    /**
     * 按延迟排序：延迟低的在前。
     * - 只排序已测出延迟（status === 'ok'）的节点
     * - 未测出延迟/失败的节点排在最后（保持原有相对顺序）
     * - 与地区排序不同，这里只对节点重排，订阅源位置不受影响
     * @returns {boolean} 是否成功排序（无延迟数据时返回 false）
     */
    function sortNodesByLatency() {
        const results = pingResults.value || {};
        const hasAnyLatency = Object.values(results).some(
            (item) => item && item.status === 'ok' && Number.isFinite(item.latency)
        );
        if (!hasAnyLatency) return false;

        const nodes = [...manualNodes.value];
        const latencyOf = (node) => {
            const r = results[node.id];
            return r && r.status === 'ok' && Number.isFinite(r.latency) ? r.latency : Infinity;
        };

        nodes.sort((a, b) => {
            const la = latencyOf(a);
            const lb = latencyOf(b);
            if (la !== lb) return la - lb;
            // 延迟相同（或都未测出）时保持名称稳定排序
            return (a.name || '').localeCompare(b.name || '', 'zh-CN');
        });

        const otherItems = (allSubscriptions.value || []).filter(
            (item) => !nodes.some((n) => n.id === item.id)
        );
        dataStore.overwriteSubscriptions([...nodes, ...otherItems]);

        manualNodesCurrentPage.value = 1;
        markDirty();
        return true;
    }

    watch(searchTerm, (newValue, oldValue) => {
        if (newValue !== oldValue) {
            manualNodesCurrentPage.value = 1;
        }
    });

    function reorderManualNodes(newOrder) {
        const currentManualNodes = manualNodes.value;
        const reorderedVisibleNodes = [...(newOrder || [])];
        const newOrderIds = new Set(reorderedVisibleNodes.map((node) => node.id));
        const orderedManualNodes =
            newOrderIds.size > 0 && newOrderIds.size < currentManualNodes.length
                ? currentManualNodes.map((node) => {
                      if (!newOrderIds.has(node.id)) return node;
                      return reorderedVisibleNodes.shift();
                  })
                : reorderedVisibleNodes;

        // 1. Get all Subscriptions (to preserve them)
        const currentSubscriptions = (allSubscriptions.value || []).filter(
            (item) => item.url && /^https?:\/\//.test(item.url)
        );

        // 2. Combine Existing Subscriptions + New Ordered Manual Nodes
        // Logic: Manual Nodes at top, Subscriptions at bottom
        const mergedList = [...orderedManualNodes, ...currentSubscriptions];

        // 3. Update Store
        dataStore.overwriteSubscriptions(mergedList);

        // 4. Mark Dirty
        markDirty();
    }

    const manualNodeGroups = computed(() => {
        const customOrder = settingsStore.config.manualNodeGroupOrder || [];
        return collectManualNodeGroups(manualNodes.value, customOrder);
    });

    const groupedManualNodes = computed(() => {
        return buildGroupedManualNodes(filteredManualNodes.value, manualNodeGroups.value);
    });

    function renameGroup(oldName, newName) {
        const normalizedOldName = normalizeManualNodeGroupName(oldName);
        const normalizedNewName = normalizeManualNodeGroupName(newName);
        if (!normalizedOldName || !normalizedNewName || normalizedOldName === normalizedNewName)
            return;

        const nodesInGroup = manualNodes.value.filter(
            (n) => normalizeManualNodeGroupName(n.group) === normalizedOldName
        );
        nodesInGroup.forEach((node) => {
            dataStore.updateSubscription(node.id, { ...node, group: normalizedNewName });
        });

        // 同步更新自定义分组顺序
        const customOrder = settingsStore.config.manualNodeGroupOrder || [];
        const index = customOrder.indexOf(normalizedOldName);
        if (index !== -1) {
            const newOrder = [...customOrder];
            newOrder[index] = normalizedNewName;
            settingsStore.updateConfig({ manualNodeGroupOrder: newOrder });
        }

        markDirty();
    }

    function deleteGroup(groupName) {
        const normalizedGroupName = normalizeManualNodeGroupName(groupName);
        if (!normalizedGroupName) return;
        // Ungroup nodes (move to default)
        const nodesInGroup = manualNodes.value.filter(
            (n) => normalizeManualNodeGroupName(n.group) === normalizedGroupName
        );
        nodesInGroup.forEach((node) => {
            // Creating a copy logic is safe here as updateSubscription handles it
            const { group, ...rest } = node;
            dataStore.updateSubscription(node.id, { ...rest, group: '' }); // Set to empty string or remove property
        });

        // 从自定义分组顺序中移除
        const customOrder = settingsStore.config.manualNodeGroupOrder || [];
        const newOrder = customOrder.filter((g) => g !== normalizedGroupName);
        if (newOrder.length !== customOrder.length) {
            settingsStore.updateConfig({ manualNodeGroupOrder: newOrder });
        }

        markDirty();
    }

    function reorderGroups(newOrder) {
        // 保存用户自定义的分组顺序
        settingsStore.updateConfig({ manualNodeGroupOrder: newOrder });
        markDirty();
    }

    // --- 连通性测试 (Ping) ---
    const pingResults = ref({}); // { [nodeId]: { status: 'ok'|'error'|'timeout', latency: 120 } }
    const pingingNodes = ref(new Set());

    async function pingNodeId(nodeId) {
        if (pingingNodes.value.has(nodeId)) return;
        const node = manualNodes.value.find((n) => n.id === nodeId);
        if (!node) return;

        const { host, port } = extractHostAndPort(node.url);
        if (!host || !port) {
            pingResults.value[nodeId] = {
                status: 'error',
                latency: -1,
                message: t('manualNodes.parseAddressFailed'),
            };
            return;
        }

        pingingNodes.value.add(nodeId);
        pingResults.value = { ...pingResults.value, [nodeId]: { status: 'loading', latency: 0 } };

        try {
            // 由于 fetch ping 主要看 tcp 连通性，给个 3000ms 兜底即可
            const result = await pingNode(host, port, 3000);
            pingResults.value = { ...pingResults.value, [nodeId]: result };
        } catch (e) {
            pingResults.value = {
                ...pingResults.value,
                [nodeId]: { status: 'error', latency: -1 },
            };
        } finally {
            pingingNodes.value.delete(nodeId);
        }
    }

    // 批量并发测试所有开启的手动节点
    async function pingAllNodes() {
        const nodesToTest = enabledManualNodes.value.map((n) => n.id);
        if (nodesToTest.length === 0) return;

        showToast(t('manualNodes.pingStarted', { count: nodesToTest.length }), 'info');

        // 控制并发数 (比如最大 10 并发)
        const CONCURRENCY = 10;
        let currentIndex = 0;

        const workers = Array(Math.min(CONCURRENCY, nodesToTest.length))
            .fill(null)
            .map(async () => {
                while (currentIndex < nodesToTest.length) {
                    const idx = currentIndex++;
                    const nodeId = nodesToTest[idx];
                    await pingNodeId(nodeId);
                }
            });

        await Promise.allSettled(workers);
        showToast(t('manualNodes.pingCompleted', { count: nodesToTest.length }), 'success');
    }

    return {
        manualNodes, // Returns computed filtered list
        manualNodeGroups,
        groupedManualNodes,
        manualNodesCurrentPage,
        manualNodesTotalPages,
        paginatedManualNodes,
        enabledManualNodesCount: computed(() => enabledManualNodes.value.length),
        searchTerm,
        activeGroupFilter, // New
        changeManualNodesPage,
        addNode,
        updateNode,
        deleteNode,
        deleteAllNodes,
        addNodesFromBulk,
        autoSortNodes,
        sortNodesByLatency,
        deduplicateNodes,
        buildDedupPlan,
        applyDedupPlan,
        reorderManualNodes, // Added
        renameGroup,
        deleteGroup,
        reorderGroups, // New: 调整分组顺序
        setGroupFilter, // New
        batchUpdateGroup, // New
        batchDeleteNodes, // New
        manualNodesPerPage, // Added
        pingResults,
        pingingNodes,
        pingNodeId,
        pingAllNodes,
    };
}
