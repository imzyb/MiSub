<script setup>
    import { ref, computed } from 'vue';
    import { useI18n } from '@/i18n/index.js';
    import { useBackdropDismiss } from '@/composables/useBackdropDismiss.js';
    import { useModalFocus } from '@/composables/useModalFocus.js';

    const props = defineProps({
        show: Boolean,
        confirmKeyword: String,
        size: {
            type: String,
            default: 'sm',
        },
        confirmDisabled: {
            type: Boolean,
            default: false,
        },
        confirmButtonTitle: {
            type: String,
            default: '',
        },
        closeOnConfirm: {
            type: Boolean,
            default: true,
        },
        confirmText: {
            type: String,
            default: '',
        },
        cancelText: {
            type: String,
            default: '',
        },
        confirmVariant: {
            type: String,
            default: 'primary',
            validator: (value) => ['primary', 'danger'].includes(value),
        },
        // 允许上层弹窗（如确认框）覆盖层级，避免被后打开的 Modal 盖住
        zIndex: {
            type: String,
            default: '',
        },
    });

    const emit = defineEmits(['update:show', 'confirm']);
    const { t } = useI18n();
    const zIndexStyle = computed(() => props.zIndex || 'var(--z-modal)');
    const confirmLabel = computed(() => props.confirmText || t('actions.confirm'));
    const cancelLabel = computed(() => props.cancelText || t('actions.cancel'));
    const confirmTitle = computed(() => props.confirmButtonTitle || t('actions.confirm'));

    const confirmInput = ref('');
    const modalPanelRef = ref(null);
    const titleId = `modal-title-${Math.random().toString(36).slice(2, 10)}`;

    useModalFocus({
        show: () => props.show,
        getPanel: () => modalPanelRef.value,
        onEscape: () => emit('update:show', false),
    });

    const handleConfirm = async () => {
        await emit('confirm');
        if (props.closeOnConfirm) {
            emit('update:show', false);
        }
    };

    const { handleBackdropPointerDown, handleBackdropClick } = useBackdropDismiss(() =>
        emit('update:show', false)
    );
</script>

<template>
    <Teleport to="body">
        <Transition name="modal-fade">
            <div
                v-if="show"
                class="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
                :style="{ zIndex: zIndexStyle }"
                @pointerdown.capture="handleBackdropPointerDown"
                @click="handleBackdropClick"
                role="dialog"
                aria-modal="true"
                :aria-labelledby="titleId"
            >
                <Transition name="modal-inner">
                    <div
                        v-if="show"
                        ref="modalPanelRef"
                        tabindex="-1"
                        class="bg-white/90 dark:bg-gray-900/90 backdrop-blur-xl misub-radius-lg shadow-2xl w-full text-left ring-1 ring-black/5 dark:ring-white/10 flex flex-col max-h-[85vh] lg:max-h-[90vh] border border-white/20 dark:border-white/5 focus-visible:outline-none"
                        :class="{
                            'max-w-sm': size === 'sm',
                            'max-w-md': size === 'md',
                            'max-w-lg': size === 'lg',
                            'max-w-xl': size === 'xl',
                            'max-w-2xl': size === '2xl',
                            'max-w-4xl': size === '4xl',
                            'max-w-5xl': size === '5xl',
                            'max-w-6xl': size === '6xl',
                            'max-w-7xl': size === '7xl',
                        }"
                        @click.stop
                    >
                        <div
                            :id="titleId"
                            class="flex shrink-0 items-start gap-3 px-4 pt-5 pb-3 sm:px-6 sm:pt-6 sm:pb-4"
                        >
                            <div class="min-w-0 grow">
                                <slot name="title">
                                    <h3 class="text-lg font-bold text-gray-900 dark:text-white">
                                        {{ t('common.confirmAction') }}
                                    </h3>
                                </slot>
                            </div>
                            <button
                                type="button"
                                data-modal-close
                                class="touch-target shrink-0 rounded-lg p-2 text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40 dark:text-gray-400 dark:hover:bg-white/10 dark:hover:text-gray-200"
                                :aria-label="t('common.close')"
                                @click="emit('update:show', false)"
                            >
                                <svg
                                    class="h-5 w-5"
                                    fill="none"
                                    viewBox="0 0 24 24"
                                    stroke="currentColor"
                                    stroke-width="2"
                                    aria-hidden="true"
                                >
                                    <path
                                        stroke-linecap="round"
                                        stroke-linejoin="round"
                                        d="M6 18L18 6M6 6l12 12"
                                    />
                                </svg>
                            </button>
                        </div>

                        <div
                            class="min-h-0 grow overflow-y-auto overscroll-contain px-4 pb-5 sm:px-6 sm:pb-6"
                        >
                            <slot name="body">
                                <p class="text-sm text-gray-500 dark:text-gray-400">
                                    {{ t('common.confirmContinue') }}
                                </p>
                            </slot>
                        </div>

                        <div
                            class="flex shrink-0 flex-col-reverse gap-2 border-t border-gray-200 px-4 py-4 dark:border-gray-700 sm:flex-row sm:justify-end sm:gap-3 sm:px-6 sm:py-5"
                        >
                            <slot name="footer">
                                <button
                                    @click="emit('update:show', false)"
                                    class="px-4 py-2 bg-gray-200 hover:bg-gray-300 dark:bg-gray-700 dark:hover:bg-gray-600 text-gray-800 dark:text-gray-200 font-semibold text-sm misub-radius-lg transition-colors"
                                >
                                    {{ cancelLabel }}
                                </button>
                                <button
                                    @click="handleConfirm"
                                    :disabled="
                                        confirmDisabled ||
                                        (confirmKeyword && confirmInput !== confirmKeyword)
                                    "
                                    :title="confirmDisabled ? confirmTitle : t('actions.confirm')"
                                    class="px-4 py-2 text-white font-semibold text-sm misub-radius-lg transition-colors disabled:bg-gray-400 dark:disabled:bg-gray-600 disabled:opacity-70 disabled:cursor-not-allowed"
                                    :class="
                                        confirmVariant === 'danger'
                                            ? 'bg-red-600 hover:bg-red-700'
                                            : 'bg-indigo-600 hover:bg-indigo-700'
                                    "
                                >
                                    {{ confirmLabel }}
                                </button>
                            </slot>
                        </div>
                    </div>
                </Transition>
            </div>
        </Transition>
    </Teleport>
</template>

<style scoped>
    .modal-fade-enter-active,
    .modal-fade-leave-active {
        transition: opacity 0.2s ease;
    }

    .modal-fade-enter-from,
    .modal-fade-leave-to {
        opacity: 0;
    }

    .modal-inner-enter-active,
    .modal-inner-leave-active {
        transition: all 0.3s ease-out;
    }

    .modal-inner-enter-active,
    .modal-inner-leave-active {
        transition: all 0.25s ease;
    }

    .modal-inner-enter-from,
    .modal-inner-leave-to {
        opacity: 0;
        transform: translateY(50px);
    }

    @media (min-width: 768px) {
        .modal-inner-enter-from,
        .modal-inner-leave-to {
            opacity: 0;
            transform: scale(0.95);
        }
    }
</style>
