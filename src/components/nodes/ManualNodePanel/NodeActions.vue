<script setup>
    import { computed } from 'vue';
    import MoreActionsMenu from '@/components/shared/MoreActionsMenu.vue';
    import { useI18n } from '@/i18n/index.js';
    import { DEFAULT_GROUP_KEY } from '@/composables/manual-nodes/groups.js';

    const { t } = useI18n();

    const props = defineProps({
        manualNodesCount: { type: Number, default: 0 },
        filteredNodesCount: { type: Number, default: 0 },
        searchTerm: { type: String, default: '' },
        activeGroupFilter: { type: String, default: null },
        manualNodeGroups: { type: Array, default: () => [] },
        viewMode: { type: String, default: 'card' },
        isSorting: { type: Boolean, default: false },
        isSelectionMode: { type: Boolean, default: false },
    });

    const emit = defineEmits([
        'update:searchTerm',
        'update:viewMode',
        'set-group-filter',
        'add',
        'import',
        'auto-sort',
        'deduplicate',
        'toggle-sort',
        'delete-all',
        'toggle-selection-mode',
        'ping-all',
        'sort-by-latency',
        'manage-groups',
    ]);

    const searchModel = computed({
        get: () => props.searchTerm,
        set: (val) => emit('update:searchTerm', val),
    });

    const clearSearch = () => emit('update:searchTerm', '');
    const showAllNodes = () => {
        emit('update:searchTerm', '');
        emit('set-group-filter', null);
    };
</script>

<template>
    <div
        class="mb-4 min-w-0 rounded-xl border border-gray-100/80 bg-white/85 p-4 shadow-sm dark:border-white/10 dark:bg-gray-900/70"
    >
        <div
            data-testid="manual-node-toolbar-primary"
            class="flex min-w-0 flex-wrap items-center gap-3"
        >
            <h2 class="text-xl font-bold text-gray-900 dark:text-white">
                {{ t('manualNodes.title') }}
            </h2>
            <span
                class="rounded-full bg-gray-100 px-2.5 py-0.5 text-sm font-semibold text-gray-700 dark:bg-white/10 dark:text-gray-200"
                >{{ manualNodesCount }}</span
            >
            <span
                v-if="searchTerm"
                data-testid="manual-node-search-result"
                class="min-w-0 max-w-full truncate rounded-full bg-blue-100 px-2.5 py-0.5 text-sm font-semibold text-blue-700 dark:bg-blue-500/20 dark:text-blue-300"
            >
                {{ t('manualNodes.searchResult', { filtered: filteredNodesCount }) }}
            </span>
            <div
                data-testid="manual-node-toolbar-actions"
                class="ml-auto flex w-full min-w-0 flex-wrap items-center justify-end gap-2 sm:w-auto"
            >
                <button
                    @click="emit('ping-all')"
                    class="min-h-11 shrink-0 rounded-lg bg-green-500/10 px-4 py-2 text-sm font-medium text-green-700 transition-colors hover:bg-green-500/20 dark:text-green-400"
                >
                    {{ t('actions.pingAll') }}
                </button>
                <button
                    @click="emit('add')"
                    class="min-h-11 shrink-0 rounded-lg bg-primary-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-primary-700"
                >
                    {{ t('actions.add') }}
                </button>
                <button
                    v-if="isSorting"
                    @click="emit('toggle-sort')"
                    class="min-h-11 shrink-0 rounded-lg bg-indigo-100 px-4 py-2 text-sm font-medium text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300"
                >
                    {{ t('actions.finishSort') }}
                </button>
                <button
                    v-if="isSelectionMode"
                    @click="emit('toggle-selection-mode')"
                    class="min-h-11 shrink-0 rounded-lg bg-indigo-100 px-4 py-2 text-sm font-medium text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300"
                >
                    {{ t('actions.exitBatch') }}
                </button>
                <MoreActionsMenu menu-width-class="w-36">
                    <template #menu="{ close }">
                        <button
                            v-if="!isSelectionMode"
                            @click="
                                emit('toggle-selection-mode');
                                close();
                            "
                            class="min-h-11 w-full px-4 py-2 text-left text-sm font-medium text-gray-700 hover:bg-gray-100 dark:text-gray-200 dark:hover:bg-gray-700"
                        >
                            {{ t('actions.bulkActions') }}
                        </button>
                        <div
                            v-if="!isSelectionMode"
                            class="my-1 border-t border-gray-100 dark:border-gray-700/50"
                        ></div>
                        <button
                            @click="
                                emit('import');
                                close();
                            "
                            class="min-h-11 w-full px-4 py-2 text-left text-sm text-gray-700 hover:bg-gray-100 dark:text-gray-200 dark:hover:bg-gray-700"
                        >
                            {{ t('actions.importSubscription') }}
                        </button>
                        <button
                            @click="
                                emit('manage-groups');
                                close();
                            "
                            class="min-h-11 w-full px-4 py-2 text-left text-sm text-gray-700 hover:bg-gray-100 dark:text-gray-200 dark:hover:bg-gray-700"
                        >
                            {{ t('actions.manageGroups') }}
                        </button>
                        <button
                            @click="
                                emit('auto-sort');
                                close();
                            "
                            class="min-h-11 w-full px-4 py-2 text-left text-sm text-gray-700 hover:bg-gray-100 dark:text-gray-200 dark:hover:bg-gray-700"
                        >
                            {{ t('actions.autoSort') }}
                        </button>
                        <button
                            @click="
                                emit('sort-by-latency');
                                close();
                            "
                            class="min-h-11 w-full px-4 py-2 text-left text-sm text-gray-700 hover:bg-gray-100 dark:text-gray-200 dark:hover:bg-gray-700"
                        >
                            {{ t('actions.sortByLatency') }}
                        </button>
                        <button
                            @click="
                                emit('deduplicate');
                                close();
                            "
                            class="min-h-11 w-full px-4 py-2 text-left text-sm text-gray-700 hover:bg-gray-100 dark:text-gray-200 dark:hover:bg-gray-700"
                        >
                            {{ t('actions.deduplicate') }}
                        </button>
                        <button
                            v-if="!isSorting"
                            @click="
                                emit('toggle-sort');
                                close();
                            "
                            class="min-h-11 w-full px-4 py-2 text-left text-sm text-gray-700 hover:bg-gray-100 dark:text-gray-200 dark:hover:bg-gray-700"
                        >
                            {{ t('actions.manualSort') }}
                        </button>
                        <div class="my-1 border-t border-gray-200 dark:border-gray-700"></div>
                        <button
                            @click="
                                emit('delete-all');
                                close();
                            "
                            class="min-h-11 w-full px-4 py-2 text-left text-sm text-red-500 hover:bg-red-500/10"
                        >
                            {{ t('actions.clearAll') }}
                        </button>
                    </template>
                </MoreActionsMenu>
            </div>
        </div>

        <div
            data-testid="manual-node-toolbar-controls"
            class="mt-4 flex min-w-0 flex-wrap items-center gap-2 border-t border-gray-100/80 pt-4 dark:border-white/10"
        >
            <div
                data-testid="manual-node-search"
                class="relative min-w-0 max-w-full grow basis-full sm:basis-auto lg:min-w-[240px]"
            >
                <input
                    type="text"
                    v-model="searchModel"
                    :placeholder="t('manualNodes.searchPlaceholder')"
                    class="min-h-11 w-full min-w-0 max-w-full rounded-lg border border-gray-200 bg-white py-2 pl-9 pr-12 text-sm shadow-xs focus:border-indigo-500 focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-indigo-500 dark:border-white/10 dark:bg-white/5"
                    :aria-label="t('manualNodes.searchLabel')"
                />
                <button
                    v-if="searchTerm"
                    type="button"
                    data-testid="manual-node-clear-search"
                    class="absolute right-1 top-1/2 flex min-h-11 min-w-11 -translate-y-1/2 items-center justify-center rounded-md text-gray-500 hover:bg-gray-100 hover:text-gray-800 dark:text-gray-400 dark:hover:bg-white/10 dark:hover:text-white"
                    :aria-label="t('manualNodes.clearSearch')"
                    @click="clearSearch"
                >
                    ×
                </button>
                <svg
                    class="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500 dark:text-gray-400"
                    xmlns="http://www.w3.org/2000/svg"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                >
                    <path
                        stroke-linecap="round"
                        stroke-linejoin="round"
                        stroke-width="2"
                        d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
                    />
                </svg>
            </div>
            <button
                v-if="searchTerm && filteredNodesCount === 0"
                type="button"
                data-testid="manual-node-show-all"
                class="min-h-11 shrink-0 rounded-lg border border-indigo-200 px-3 py-2 text-sm font-medium text-indigo-700 hover:bg-indigo-50 dark:border-indigo-700/50 dark:text-indigo-300 dark:hover:bg-indigo-900/30"
                @click="showAllNodes"
            >
                {{ t('manualNodes.showAllResults') }}
            </button>
            <div
                class="flex shrink-0 items-center misub-radius-md bg-gray-200 p-0.5 dark:bg-gray-700"
            >
                <button
                    @click="emit('update:viewMode', 'card')"
                    class="view-mode-toggle min-h-11 min-w-11 misub-radius-sm p-1.5 transition-colors flex items-center justify-center touch-target"
                    :class="
                        viewMode === 'card'
                            ? 'bg-white text-indigo-600 dark:bg-gray-900'
                            : 'text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-white'
                    "
                    :aria-label="t('common.cardView')"
                    :aria-pressed="viewMode === 'card'"
                >
                    <svg
                        xmlns="http://www.w3.org/2000/svg"
                        class="h-5 w-5"
                        viewBox="0 0 20 20"
                        fill="currentColor"
                    >
                        <path
                            d="M5 3a2 2 0 00-2 2v2a2 2 0 002 2h2a2 2 0 002-2V5a2 2 0 00-2-2H5zM5 11a2 2 0 00-2 2v2a2 2 0 002 2h2a2 2 0 002-2v-2a2 2 0 00-2-2H5zM11 5a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2V5zM11 13a2 2 0 012-2h2a2 2 0 01-2 2v2a2 2 0 01-2-2v-2z"
                        />
                    </svg>
                </button>
                <button
                    @click="emit('update:viewMode', 'list')"
                    class="view-mode-toggle min-h-11 min-w-11 misub-radius-sm p-1.5 transition-colors flex items-center justify-center touch-target"
                    :class="
                        viewMode === 'list'
                            ? 'bg-white text-indigo-600 dark:bg-gray-900'
                            : 'text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-white'
                    "
                    :aria-label="t('common.listView')"
                    :aria-pressed="viewMode === 'list'"
                >
                    <svg
                        xmlns="http://www.w3.org/2000/svg"
                        class="h-5 w-5"
                        viewBox="0 0 20 20"
                        fill="currentColor"
                    >
                        <path
                            fill-rule="evenodd"
                            d="M3 4a1 1 0 011-1h12a1 1 0 110 2H4a1 1 0 01-1-1zm0 4a1 1 0 011-1h12a1 1 0 110 2H4a1 1 0 01-1-1zm0 4a1 1 0 011-1h12a1 1 0 110 2H4a1 1 0 01-1-1zm0 4a1 1 0 011-1h12a1 1 0 110 2H4a1 1 0 01-1-1z"
                            clip-rule="evenodd"
                        />
                    </svg>
                </button>
            </div>
            <div
                data-testid="manual-node-groups"
                class="flex w-full min-w-0 items-center gap-2 overflow-x-auto py-1 no-scrollbar"
            >
                <button
                    @click="emit('set-group-filter', null)"
                    class="min-h-11 shrink-0 whitespace-nowrap border px-3 py-1 text-xs font-medium misub-radius-md transition-all"
                    :class="
                        !activeGroupFilter
                            ? 'border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-700/50 dark:bg-indigo-900/30 dark:text-indigo-300'
                            : 'border-gray-200 bg-white text-gray-600 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-400'
                    "
                >
                    {{ t('manualNodes.allGroups') }}
                </button>
                <button
                    @click="emit('set-group-filter', DEFAULT_GROUP_KEY)"
                    class="min-h-11 shrink-0 whitespace-nowrap border px-3 py-1 text-xs font-medium misub-radius-md transition-all"
                    :class="
                        activeGroupFilter === DEFAULT_GROUP_KEY
                            ? 'border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-700/50 dark:bg-indigo-900/30 dark:text-indigo-300'
                            : 'border-gray-200 bg-white text-gray-600 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-400'
                    "
                >
                    {{ t('manualNodes.ungrouped') }}
                </button>
                <button
                    v-for="group in manualNodeGroups"
                    :key="group"
                    @click="emit('set-group-filter', activeGroupFilter === group ? null : group)"
                    class="min-h-11 shrink-0 whitespace-nowrap border px-3 py-1 text-xs font-medium misub-radius-md transition-all"
                    :class="
                        activeGroupFilter === group
                            ? 'border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-700/50 dark:bg-indigo-900/30 dark:text-indigo-300'
                            : 'border-gray-200 bg-white text-gray-600 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-400'
                    "
                >
                    {{ group }}
                </button>
            </div>
        </div>
    </div>
</template>
