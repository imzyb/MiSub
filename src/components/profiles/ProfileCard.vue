<script setup>
    import { computed } from 'vue';
    import { useI18n } from '../../i18n/index.js';
    import Switch from '../ui/Switch.vue';

    const { t } = useI18n();

    const props = defineProps({
        profile: {
            type: Object,
            required: true,
        },
        isSorting: {
            type: Boolean,
            default: false,
        },
        compact: {
            type: Boolean,
            default: false,
        },
    });

    const emit = defineEmits([
        'delete',
        'change',
        'edit',
        'open-copy',
        'preview',
        'move-up',
        'move-down',
        'view-logs',
        'qrcode',
    ]);

    const subscriptionCount = computed(() =>
        Array.isArray(props.profile?.subscriptions) ? props.profile.subscriptions.length : 0
    );
    const subProfileCount = computed(() =>
        Array.isArray(props.profile?.subProfiles) ? props.profile.subProfiles.length : 0
    );
    const manualNodeCount = computed(() =>
        Array.isArray(props.profile?.manualNodes) ? props.profile.manualNodes.length : 0
    );
    const isEnabled = computed(() => props.profile?.enabled !== false);
    const isPublic = computed(() => props.profile?.isPublic === true);
</script>

<template>
    <div
        class="profile-card flex h-full min-w-0 flex-col rounded-xl border border-gray-200/80 bg-white shadow-sm transition-colors duration-200 hover:border-primary-200 dark:border-white/10 dark:bg-gray-900/70 dark:hover:border-primary-500/30"
        :class="compact ? 'gap-3 p-4' : 'gap-4 p-4 sm:p-5'"
    >
        <div class="min-w-0 space-y-2">
            <h3
                class="line-clamp-2 break-words text-lg font-semibold leading-6 text-gray-900 [overflow-wrap:anywhere] dark:text-white"
                :title="profile.name"
            >
                {{ profile.name }}
            </h3>
            <div class="flex min-h-5 flex-wrap items-center gap-2">
                <span class="text-[11px] font-medium text-gray-500 dark:text-gray-400">
                    {{ t('profiles.badge') }}
                </span>
                <span
                    v-if="!isEnabled"
                    class="rounded-md bg-gray-100 px-2 py-0.5 text-[11px] font-medium text-gray-600 dark:bg-white/10 dark:text-gray-300"
                >
                    {{ t('profiles.disabled') }}
                </span>
                <span
                    v-else-if="isPublic"
                    class="rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300"
                >
                    {{ t('profiles.public') }}
                </span>
            </div>
            <p
                class="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm leading-5 text-gray-600 dark:text-gray-400"
            >
                <span>
                    {{
                        t('profiles.counts', {
                            subscriptions: subscriptionCount,
                            nodes: manualNodeCount,
                        })
                    }}
                </span>
                <span
                    v-if="subProfileCount > 0"
                    class="inline-flex items-center gap-1 rounded-md bg-indigo-50 px-1.5 py-0.5 text-xs font-medium text-indigo-700 dark:bg-indigo-950/40 dark:text-indigo-300"
                >
                    <span aria-hidden="true">🧩</span>
                    {{ t('profileModal.subProfilesCountBadge', { count: subProfileCount }) }}
                </span>
            </p>
        </div>

        <div
            class="grid rounded-lg border border-gray-100 bg-gray-50/70 px-3 dark:border-white/10 dark:bg-white/[0.03]"
            :class="compact ? 'py-0.5' : 'py-1'"
        >
            <div
                class="flex min-h-11 items-center justify-between gap-3 text-sm text-gray-600 dark:text-gray-300"
            >
                <span class="min-w-0 break-words">{{ t('profiles.enabledStatus') }}</span>
                <Switch
                    class="profile-switch shrink-0"
                    :model-value="isEnabled"
                    @update:model-value="(val) => $emit('change', { ...profile, enabled: val })"
                    :label="t('profiles.enable')"
                />
            </div>
            <div
                class="flex min-h-11 items-center justify-between gap-3 text-sm text-gray-600 dark:text-gray-300"
            >
                <span class="min-w-0 break-words">{{ t('profiles.publicAccess') }}</span>
                <Switch
                    class="profile-switch shrink-0"
                    :model-value="isPublic"
                    @update:model-value="(val) => $emit('change', { ...profile, isPublic: val })"
                    :label="t('profiles.publicSwitch')"
                />
            </div>
            <div
                class="flex min-h-11 items-center justify-between gap-2 border-t border-gray-200/60 text-xs text-gray-500 dark:border-white/10 dark:text-gray-400"
            >
                <span class="min-w-0 break-words tabular-nums">
                    {{ t('profiles.downloadCount', { count: profile.downloadCount || 0 }) }}
                </span>
                <button
                    type="button"
                    @click.stop="emit('view-logs')"
                    class="inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-md px-2 text-xs font-medium text-gray-600 transition-colors hover:bg-white hover:text-gray-900 dark:text-gray-300 dark:hover:bg-white/10 dark:hover:text-white"
                    :title="t('actions.viewLogs')"
                >
                    <svg
                        class="h-3.5 w-3.5 shrink-0"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="2"
                        aria-hidden="true"
                    >
                        <path
                            stroke-linecap="round"
                            stroke-linejoin="round"
                            d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
                        />
                    </svg>
                    {{ t('actions.viewLog') }}
                </button>
            </div>
        </div>

        <div class="mt-auto min-w-0 space-y-2 border-t border-gray-100 pt-3 dark:border-white/10">
            <div class="flex min-w-0 items-center gap-2">
                <button
                    type="button"
                    @click="emit('open-copy')"
                    class="inline-flex min-h-11 min-w-0 flex-1 items-center justify-center gap-2 rounded-lg bg-primary-600 px-3 py-2.5 text-sm font-medium text-white transition-colors hover:bg-primary-700 dark:bg-primary-500 dark:hover:bg-primary-600"
                >
                    <svg
                        class="h-4 w-4 shrink-0"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="2"
                        aria-hidden="true"
                    >
                        <path
                            stroke-linecap="round"
                            stroke-linejoin="round"
                            d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z"
                        />
                    </svg>
                    <span class="min-w-0 break-words text-center">{{
                        t('profiles.copySubscription')
                    }}</span>
                </button>
                <div
                    v-if="isSorting"
                    class="flex shrink-0 items-center gap-1 rounded-lg border border-gray-200 dark:border-white/10"
                >
                    <button
                        type="button"
                        @click="emit('move-up')"
                        class="profile-icon-button rounded-lg text-gray-500 hover:bg-gray-100 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-white/10 dark:hover:text-white"
                        :title="t('actions.moveUp')"
                        :aria-label="t('actions.moveUp')"
                    >
                        <svg
                            class="h-4 w-4"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="2"
                            aria-hidden="true"
                        >
                            <path
                                stroke-linecap="round"
                                stroke-linejoin="round"
                                d="M5 15l7-7 7 7"
                            />
                        </svg>
                    </button>
                    <button
                        type="button"
                        @click="emit('move-down')"
                        class="profile-icon-button rounded-lg text-gray-500 hover:bg-gray-100 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-white/10 dark:hover:text-white"
                        :title="t('actions.moveDown')"
                        :aria-label="t('actions.moveDown')"
                    >
                        <svg
                            class="h-4 w-4"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="2"
                            aria-hidden="true"
                        >
                            <path
                                stroke-linecap="round"
                                stroke-linejoin="round"
                                d="M19 9l-7 7-7-7"
                            />
                        </svg>
                    </button>
                </div>
            </div>
            <div class="flex items-center justify-between gap-2">
                <div class="flex items-center gap-1">
                    <button
                        type="button"
                        @click.stop="emit('preview')"
                        class="profile-icon-button rounded-lg text-gray-500 hover:bg-primary-50 hover:text-primary-600 dark:text-gray-400 dark:hover:bg-white/10 dark:hover:text-primary-300"
                        :title="t('actions.previewNodes')"
                        :aria-label="t('actions.previewNodes')"
                    >
                        <svg
                            class="h-4 w-4"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="2"
                            aria-hidden="true"
                        >
                            <path
                                stroke-linecap="round"
                                stroke-linejoin="round"
                                d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"
                            />
                            <path
                                stroke-linecap="round"
                                stroke-linejoin="round"
                                d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"
                            />
                        </svg>
                    </button>
                    <button
                        type="button"
                        @click.stop="emit('qrcode')"
                        class="profile-icon-button rounded-lg text-gray-500 hover:bg-primary-50 hover:text-primary-600 dark:text-gray-400 dark:hover:bg-white/10 dark:hover:text-primary-300"
                        :title="t('actions.showQrCode')"
                        :aria-label="t('actions.showQrCode')"
                    >
                        <svg
                            class="h-4 w-4"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="1.5"
                            aria-hidden="true"
                        >
                            <path
                                stroke-linecap="round"
                                stroke-linejoin="round"
                                d="M3.75 4.875c0-.621.504-1.125 1.125-1.125h4.5c.621 0 1.125.504 1.125 1.125v4.5c0 .621-.504 1.125-1.125 1.125h-4.5A1.125 1.125 0 0 1 3.75 9.375v-4.5ZM3.75 14.625c0-.621.504-1.125 1.125-1.125h4.5c.621 0 1.125.504 1.125 1.125v4.5c0 .621-.504 1.125-1.125 1.125h-4.5a1.125 1.125 0 0 1-1.125-1.125v-4.5ZM13.5 4.875c0-.621.504-1.125 1.125-1.125h4.5c.621 0 1.125.504 1.125 1.125v4.5c0 .621-.504 1.125-1.125 1.125h-4.5A1.125 1.125 0 0 1 13.5 9.375v-4.5Z"
                            />
                            <path
                                stroke-linecap="round"
                                stroke-linejoin="round"
                                d="M6.75 6.75h.75v.75h-.75v-.75ZM6.75 16.5h.75v.75h-.75v-.75ZM16.5 6.75h.75v.75h-.75v-.75ZM13.5 13.5h.75v.75h-.75v-.75ZM13.5 19.5h.75v.75h-.75v-.75ZM19.5 13.5h.75v.75h-.75v-.75ZM19.5 19.5h.75v.75h-.75v-.75ZM16.5 16.5h.75v.75h-.75v-.75Z"
                            />
                        </svg>
                    </button>
                    <button
                        type="button"
                        @click.stop="emit('edit')"
                        class="profile-icon-button rounded-lg text-gray-500 hover:bg-primary-50 hover:text-primary-600 dark:text-gray-400 dark:hover:bg-white/10 dark:hover:text-primary-300"
                        :title="t('actions.edit')"
                        :aria-label="t('actions.edit')"
                    >
                        <svg
                            class="h-4 w-4"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="2"
                            aria-hidden="true"
                        >
                            <path
                                stroke-linecap="round"
                                stroke-linejoin="round"
                                d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.536L16.732 3.732z"
                            />
                        </svg>
                    </button>
                </div>
                <button
                    type="button"
                    @click.stop="emit('delete')"
                    class="profile-icon-button rounded-lg text-gray-400 hover:bg-red-50 hover:text-red-600 dark:text-gray-500 dark:hover:bg-red-500/10 dark:hover:text-red-400"
                    :title="t('actions.delete')"
                    :aria-label="t('actions.delete')"
                >
                    <svg
                        class="h-4 w-4"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="2"
                        aria-hidden="true"
                    >
                        <path
                            stroke-linecap="round"
                            stroke-linejoin="round"
                            d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
                        />
                    </svg>
                </button>
            </div>
        </div>
    </div>
</template>

<style scoped>
    .profile-icon-button {
        display: inline-flex;
        flex-shrink: 0;
        align-items: center;
        justify-content: center;
        width: 44px;
        height: 44px;
        transition:
            color 150ms,
            background-color 150ms;
    }

    .profile-card button:focus-visible,
    .profile-switch:focus-within {
        outline: 2px solid var(--color-primary-500, #6366f1);
        outline-offset: 2px;
    }

    /* Keep the shared switch's thumb anchored while expanding its touch area. */
    .profile-switch {
        min-height: 44px;
        border-radius: 6px;
    }

    .profile-switch :deep(> div) {
        position: relative;
    }

    /* The row supplies visible context. Keep the existing input name available. */
    .profile-switch :deep(> span) {
        position: absolute;
        width: 1px;
        height: 1px;
        padding: 0;
        margin: -1px;
        overflow: hidden;
        clip: rect(0, 0, 0, 0);
        white-space: nowrap;
        border: 0;
    }
</style>
