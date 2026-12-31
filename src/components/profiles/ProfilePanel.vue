<script setup>
    import { computed } from 'vue';
    import ProfileCard from './ProfileCard.vue';
    import MoreActionsMenu from '@/components/shared/MoreActionsMenu.vue';
    import PanelPagination from '@/components/shared/PanelPagination.vue';
    import EmptyState from '@/components/ui/EmptyState.vue';
    import { useI18n } from '../../i18n/index.js';

    const { t } = useI18n();

    const props = defineProps({
        profiles: Array,
        paginatedProfiles: {
            type: Array,
            default: () => [],
        },
        currentPage: Number,
        totalPages: Number,
        isSorting: {
            type: Boolean,
            default: false,
        },
        compact: {
            type: Boolean,
            default: false,
        },
        searchable: { type: Boolean, default: false },
        searchQuery: { type: String, default: '' },
        filteredCount: { type: Number, default: undefined },
    });

    const emit = defineEmits([
        'add',
        'edit',
        'delete',
        'deleteAll',
        'toggle',
        'openCopy',
        'preview',
        'reorder',
        'changePage',
        'viewLogs',
        'qrcode',
        'toggle-sort',
        'updateSearch',
    ]);

    const searchModel = computed({
        get: () => props.searchQuery,
        set: (value) => emit('updateSearch', value),
    });

    const visibleCount = computed(() => props.filteredCount ?? props.profiles.length);

    const displayProfiles = computed(() => {
        if (props.isSorting) {
            return props.profiles || [];
        }

        if (props.paginatedProfiles && props.paginatedProfiles.length > 0) {
            return props.paginatedProfiles;
        }

        if (props.totalPages !== undefined) {
            return props.paginatedProfiles || [];
        }
        return props.profiles || [];
    });

    const handleEdit = (profileId) => emit('edit', profileId);
    const handleDelete = (profileId) => emit('delete', profileId);
    const handleToggle = (event) => emit('toggle', event);
    const handleOpenCopy = (profileId) => emit('openCopy', profileId);
    const handlePreview = (profileId) => emit('preview', profileId);
    const handleAdd = () => emit('add');
    const handleChangePage = (page) => emit('changePage', page);
    const handleDeleteAll = () => emit('deleteAll');
    const handleToggleSort = () => emit('toggle-sort');

    const handleQRCode = (profileId) => emit('qrcode', profileId);

    // 始终基于真实 profile id 排序，避免分页视图把页内索引用到全量列表上。
    const handleMoveUp = (profileId) => {
        const index = props.profiles.findIndex(
            (profile) => profile.id === profileId || profile.customId === profileId
        );
        if (index > 0) {
            emit('reorder', profileId, 'up');
        }
    };

    const handleMoveDown = (profileId) => {
        const index = props.profiles.findIndex(
            (profile) => profile.id === profileId || profile.customId === profileId
        );
        if (index !== -1 && index < props.profiles.length - 1) {
            emit('reorder', profileId, 'down');
        }
    };
</script>

<template>
    <div>
        <div class="list-item-animation mb-4" style="--delay-index: 0">
            <div
                class="rounded-xl border border-gray-100/80 bg-white/85 shadow-sm dark:border-white/10 dark:bg-gray-900/70"
                :class="compact ? 'p-3' : 'p-4'"
            >
                <div class="flex flex-wrap items-center justify-between gap-3 sm:gap-4">
                    <div class="flex items-center gap-3 shrink-0">
                        <h2 class="text-xl font-bold text-gray-900 dark:text-white">
                            {{ t('profiles.title') }}
                        </h2>
                        <span
                            class="rounded-full bg-gray-100 px-2.5 py-0.5 text-sm font-semibold text-gray-700 dark:bg-white/10 dark:text-gray-200"
                            >{{ profiles.length }}</span
                        >
                    </div>
                    <div class="flex items-center gap-2 sm:w-auto justify-end sm:justify-start">
                        <button
                            @click="handleAdd"
                            class="shrink-0 rounded-lg bg-primary-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-primary-700"
                        >
                            {{ t('actions.add') }}
                        </button>
                        <MoreActionsMenu :teleport-to-body="true" menu-width-class="w-36">
                            <template #menu="{ close }">
                                <button
                                    @click="
                                        handleToggleSort();
                                        close();
                                    "
                                    class="w-full text-left px-4 py-2 text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700"
                                >
                                    {{
                                        isSorting
                                            ? t('actions.finishSort')
                                            : t('actions.manualSort')
                                    }}
                                </button>
                                <div
                                    class="border-t border-gray-200 dark:border-gray-700 my-1"
                                ></div>
                                <button
                                    @click="
                                        handleDeleteAll();
                                        close();
                                    "
                                    class="w-full text-left px-4 py-2 text-sm text-red-600 hover:bg-red-500/10"
                                >
                                    {{ t('actions.clearAll') }}
                                </button>
                            </template>
                        </MoreActionsMenu>
                    </div>
                </div>
                <div v-if="searchable" class="relative mt-4">
                    <svg
                        class="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500 dark:text-gray-400"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="2"
                        aria-hidden="true"
                    >
                        <circle cx="11" cy="11" r="7" />
                        <path d="m20 20-3.5-3.5" />
                    </svg>
                    <input
                        v-model="searchModel"
                        data-testid="profile-search"
                        type="search"
                        :placeholder="t('profiles.listSearchPlaceholder')"
                        :aria-label="t('profiles.searchPlaceholder')"
                        :disabled="isSorting"
                        class="w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-10 pr-20 text-sm text-gray-900 outline-none transition focus:border-primary-500 focus-visible:ring-2 focus-visible:ring-primary-500/20 disabled:cursor-not-allowed disabled:opacity-60 dark:border-white/10 dark:bg-white/5 dark:text-white dark:placeholder:text-gray-500"
                    />
                    <span
                        v-if="searchQuery"
                        class="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-gray-500 dark:text-gray-400"
                    >
                        {{ visibleCount }}/{{ profiles.length }}
                    </span>
                </div>
            </div>
        </div>
        <div v-if="profiles.length > 0">
            <div
                v-if="isSorting"
                class="mb-4 rounded-xl border border-indigo-200/70 bg-indigo-50/80 px-4 py-3 text-sm text-indigo-700 dark:border-indigo-500/30 dark:bg-indigo-500/10 dark:text-indigo-300"
            >
                {{ t('profiles.sortingHint') }}
            </div>
            <div
                class="grid gap-4"
                :class="
                    compact
                        ? 'grid-cols-1'
                        : displayProfiles.length > 1
                          ? 'grid-cols-1 md:grid-cols-2'
                          : 'grid-cols-1'
                "
            >
                <div
                    v-for="(profile, index) in displayProfiles"
                    :key="profile.id"
                    class="list-item-animation min-w-0 h-full"
                    :style="{ '--delay-index': index + 1 }"
                >
                    <ProfileCard
                        :profile="profile"
                        :is-sorting="isSorting"
                        :compact="compact"
                        @edit="handleEdit(profile.id)"
                        @delete="handleDelete(profile.id)"
                        @change="handleToggle($event)"
                        @preview="handlePreview(profile.id)"
                        @qrcode="handleQRCode(profile.id)"
                        @move-up="handleMoveUp(profile.id)"
                        @move-down="handleMoveDown(profile.id)"
                        @view-logs="emit('viewLogs', profile.id)"
                        @open-copy="handleOpenCopy(profile.id)"
                    />
                </div>
            </div>
            <div
                v-if="!isSorting && displayProfiles.length === 0"
                class="rounded-xl border border-dashed border-gray-300 bg-white/60 px-6 py-12 text-center dark:border-gray-700 dark:bg-gray-900/50"
            >
                <p class="text-sm font-medium text-gray-700 dark:text-gray-200">
                    {{ t('profiles.noSearchResults') }}
                </p>
                <button
                    type="button"
                    class="mt-3 text-sm font-medium text-primary-600 hover:text-primary-700 dark:text-primary-400"
                    @click="searchModel = ''"
                >
                    {{ t('actions.clearSearch') }}
                </button>
            </div>
            <PanelPagination
                v-if="
                    !isSorting &&
                    totalPages > 1 &&
                    paginatedProfiles &&
                    paginatedProfiles.length > 0
                "
                variant="panel"
                :current-page="currentPage"
                :total-pages="totalPages"
                :total-items="visibleCount"
                :show-total-items="true"
                @change-page="handleChangePage"
            />
        </div>
        <div
            v-else
            class="rounded-xl border border-dashed border-gray-300 bg-white/60 py-6 dark:border-gray-700 dark:bg-gray-900/50"
        >
            <EmptyState
                :title="t('profiles.empty')"
                :description="t('profiles.emptyDesc')"
                icon="folder"
                :total-count="0"
            />
        </div>
    </div>
</template>
