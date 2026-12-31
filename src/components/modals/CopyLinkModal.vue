<script setup>
    import { useI18n } from '../../i18n/index.js';
    import { getProfileShareIdentifier } from '../../utils/profile-link.js';
    import { copyTextToClipboard } from '../../utils/clipboard.js';

    const { t } = useI18n();
    import { computed } from 'vue';
    import Modal from '../forms/Modal.vue';
    import { useToastStore } from '@/stores/toast';

    const props = defineProps({
        show: Boolean,
        profile: Object,
        token: String,
    });

    const emit = defineEmits(['update:show']);
    const { showToast } = useToastStore();

    const close = () => {
        emit('update:show', false);
    };

    const identifier = computed(() => {
        if (!props.profile) return '';
        return getProfileShareIdentifier(props.profile);
    });

    const baseUrl = computed(() => {
        if (!props.token || props.token === 'auto' || !props.token.trim()) return '';
        return `${window.location.origin}/${props.token}/${identifier.value}`;
    });

    const clients = computed(() => [
        {
            name: t('copyLink.autoDetect'),
            type: 'default',
            icon: 'M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1',
            format: '',
        },
        {
            name: 'Clash',
            type: 'clash',
            icon: 'M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1',
            format: '?clash',
        },
        {
            name: t('copyLink.singboxNew'),
            type: 'singbox-new',
            icon: 'M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4',
            format: '?singbox',
        },
        {
            name: t('copyLink.singboxLegacy'),
            type: 'singbox-legacy',
            icon: 'M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4',
            format: '?singbox&sbver=legacy',
        },
        { name: 'Surge', type: 'surge', icon: 'M13 10V3L4 14h7v7l9-11h-7z', format: '?surge' },
        { name: 'Loon', type: 'loon', icon: 'M12 19l9 2-9-18-9 18 9-2zm0 0v-8', format: '?loon' },
        {
            name: 'V2Ray / Base64',
            type: 'base64',
            icon: 'M10 20l4-16m4 4l4 4-4 4M6 16l-4-4 4-4',
            format: '?base64',
        },
        {
            name: 'Quantumult X',
            type: 'quanx',
            icon: 'M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z',
            format: '?quanx',
        },
    ]);

    const copyToClipboard = async (format) => {
        if (!baseUrl.value) {
            showToast(t('copyLink.tokenMissing'), 'error');
            return;
        }

        const link = `${baseUrl.value}${format}`;

        const ok = await copyTextToClipboard(link);
        if (ok) {
            showToast(t('copyLink.copied'), 'success');
            close();
        } else {
            showToast(t('copyLink.copyFailed'), 'error');
        }
    };
</script>

<template>
    <Modal :show="show" size="4xl" @update:show="close">
        <template #title>
            <h3 class="text-xl font-bold text-gray-900 dark:text-white">
                {{ t('copyLink.title') }}
            </h3>
        </template>

        <template #body>
            <div class="mt-2" v-if="!baseUrl">
                <p
                    role="alert"
                    class="text-red-500 text-sm bg-red-50 dark:bg-red-900/20 p-3 rounded-lg border border-red-200 dark:border-red-800"
                >
                    {{ t('copyLink.tokenMissingHint') }}
                </p>
            </div>
            <div v-else class="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <p class="col-span-full text-sm text-gray-500 dark:text-gray-400">
                    {{ t('copyLink.formatHint') }}
                </p>
                <p
                    class="col-span-full text-xs leading-relaxed text-gray-500 dark:text-gray-400 mb-1"
                >
                    {{ t('copyLink.singboxVersionHint') }}
                </p>

                <button
                    type="button"
                    v-for="client in clients"
                    :key="client.type"
                    :class="[
                        'client-copy-row',
                        'group cursor-pointer flex min-w-0 w-full items-center justify-between gap-3 p-3 text-left',
                        'border border-gray-200 dark:border-gray-700 rounded-xl',
                        'hover:bg-primary-50 dark:hover:bg-primary-900/20',
                        'hover:border-primary-300 dark:hover:border-primary-700',
                        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500',
                        'transition-all duration-200',
                    ]"
                    @click="copyToClipboard(client.format)"
                    @keydown.enter.prevent="copyToClipboard(client.format)"
                    @keydown.space.prevent="copyToClipboard(client.format)"
                >
                    <div class="flex min-w-0 items-center gap-3">
                        <div
                            class="w-10 h-10 rounded-lg bg-gray-100 dark:bg-gray-800 flex items-center justify-center text-gray-500 dark:text-gray-400 group-hover:bg-white dark:group-hover:bg-gray-900 group-hover:text-primary-600 dark:group-hover:text-primary-400 transition-colors"
                        >
                            <svg
                                xmlns="http://www.w3.org/2000/svg"
                                class="h-5 w-5"
                                fill="none"
                                viewBox="0 0 24 24"
                                stroke="currentColor"
                                stroke-width="2"
                            >
                                <path
                                    stroke-linecap="round"
                                    stroke-linejoin="round"
                                    :d="client.icon"
                                />
                            </svg>
                        </div>
                        <div class="min-w-0">
                            <p class="break-words font-medium text-gray-900 dark:text-gray-100">
                                {{ client.name }}
                            </p>
                        </div>
                    </div>

                    <span
                        class="shrink-0 px-3 py-1 text-sm font-medium text-primary-600 dark:text-primary-400 bg-primary-100 dark:bg-primary-900/30 rounded-lg"
                    >
                        {{ t('actions.copy') }}
                    </span>
                </button>
            </div>
        </template>
        <template #footer>
            <div data-copy-link-footer class="flex w-full justify-end">
                <button
                    type="button"
                    class="px-4 py-2 bg-gray-200 hover:bg-gray-300 dark:bg-gray-700 dark:hover:bg-gray-600 text-gray-800 dark:text-gray-200 font-semibold text-sm misub-radius-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                    @click="close"
                >
                    {{ t('actions.cancel') }}
                </button>
            </div>
        </template>
    </Modal>
</template>
