<script setup>
    import { onMounted, onUnmounted, ref, nextTick } from 'vue';
    import { t } from '../../i18n/index.js';

    const props = defineProps({
        label: { type: String, default: '' },
        teleportToBody: {
            type: Boolean,
            default: false,
        },
        menuWidthClass: {
            type: String,
            default: 'w-36',
        },
    });

    const isOpen = ref(false);
    const triggerRef = ref(null);
    const menuRef = ref(null);
    const menuId = `more-actions-menu-${Math.random().toString(36).slice(2, 10)}`;

    const FOCUSABLE = ['button:not([disabled])', 'a[href]', '[tabindex]:not([tabindex="-1"])'].join(
        ', '
    );

    const fixedMenuPosition = ref({});

    function updateMenuPosition() {
        if (!isOpen.value || !triggerRef.value || !menuRef.value) return;
        const rect = triggerRef.value.getBoundingClientRect();
        const gap = 8;
        const below = Math.max(0, window.innerHeight - rect.bottom - gap * 2);
        const above = Math.max(0, rect.top - gap * 2);
        const opensUp = menuRef.value.scrollHeight > below && above > below;
        const available = opensUp ? above : below;
        const isInsideModal = Boolean(
            triggerRef.value.closest('[role="dialog"][aria-modal="true"]')
        );
        fixedMenuPosition.value = {
            ...(props.teleportToBody
                ? {
                      position: 'fixed',
                      right: `${Math.max(gap, window.innerWidth - rect.right)}px`,
                      top: opensUp ? 'auto' : `${rect.bottom + gap}px`,
                      bottom: opensUp ? `${window.innerHeight - rect.top + gap}px` : 'auto',
                  }
                : {
                      top: opensUp ? 'auto' : '100%',
                      bottom: opensUp ? '100%' : 'auto',
                      marginTop: opensUp ? '0' : `${gap}px`,
                      marginBottom: opensUp ? `${gap}px` : '0',
                  }),
            maxHeight: `${available}px`,
            maxWidth: 'calc(100vw - 16px)',
            overflowY: 'auto',
            zIndex: isInsideModal ? 'var(--z-modal-popover)' : 'var(--z-popover)',
        };
    }

    function getFocusableItems() {
        return menuRef.value
            ? Array.from(menuRef.value.querySelectorAll(FOCUSABLE)).filter(
                  (item) =>
                      !item.matches(':disabled, [aria-disabled="true"]') &&
                      !item.closest('[hidden], [inert]')
              )
            : [];
    }

    async function openMenu(last = false) {
        isOpen.value = true;
        await nextTick();
        updateMenuPosition();
        const items = getFocusableItems();
        (last ? items.at(-1) : items[0])?.focus();
    }

    function toggleMenu() {
        if (isOpen.value) {
            closeMenu({ restoreFocus: true });
        } else {
            openMenu();
        }
    }

    function closeMenu(options = {}) {
        const { restoreFocus = false } = options;
        isOpen.value = false;
        if (restoreFocus) {
            triggerRef.value?.querySelector('button')?.focus();
        }
    }

    function handleClickOutside(event) {
        const isClickInTrigger = triggerRef.value && triggerRef.value.contains(event.target);
        const isClickInMenu = menuRef.value && menuRef.value.contains(event.target);

        if (!isClickInTrigger && !isClickInMenu) {
            closeMenu();
        }
    }

    function handleTriggerKeydown(event) {
        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            toggleMenu();
            return;
        }

        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            openMenu(event.key === 'ArrowUp');
        }
    }

    function handleMenuKeydown(event) {
        if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            closeMenu({ restoreFocus: true });
            return;
        }
        if (event.key === 'Tab') {
            closeMenu({ restoreFocus: props.teleportToBody });
            return;
        }
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const items = getFocusableItems();
        if (!items.length) return;
        const current = items.indexOf(document.activeElement);
        const index =
            event.key === 'Home'
                ? 0
                : event.key === 'End'
                  ? items.length - 1
                  : (current + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        items[index]?.focus();
    }

    onMounted(() => {
        document.addEventListener('click', handleClickOutside);
        window.addEventListener('resize', updateMenuPosition);
        window.addEventListener('scroll', updateMenuPosition, true);
    });

    onUnmounted(() => {
        document.removeEventListener('click', handleClickOutside);
        window.removeEventListener('resize', updateMenuPosition);
        window.removeEventListener('scroll', updateMenuPosition, true);
    });
</script>

<template>
    <div ref="triggerRef" class="relative shrink-0">
        <button
            type="button"
            @click="toggleMenu"
            @keydown="handleTriggerKeydown"
            :aria-expanded="isOpen"
            aria-haspopup="menu"
            :aria-label="label || t('actions.bulkActions')"
            :aria-controls="menuId"
            class="min-h-11 min-w-11 p-2.5 misub-radius-md hover:bg-gray-200 dark:hover:bg-gray-700 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
        >
            <svg
                xmlns="http://www.w3.org/2000/svg"
                class="h-5 w-5 text-gray-600 dark:text-gray-300"
                viewBox="0 0 20 20"
                fill="currentColor"
            >
                <path
                    d="M6 10a2 2 0 11-4 0 2 2 0 014 0zM12 10a2 2 0 11-4 0 2 2 0 014 0zM16 12a2 2 0 100-4 2 2 0 000 4z"
                />
            </svg>
        </button>

        <Transition name="slide-fade-sm">
            <div
                v-if="!teleportToBody && isOpen"
                ref="menuRef"
                :id="menuId"
                :style="fixedMenuPosition"
                role="menu"
                @keydown="handleMenuKeydown"
                :class="[
                    'absolute right-0 mt-2 bg-white/80 dark:bg-gray-800/80 backdrop-blur-sm misub-radius-lg shadow-lg dark:shadow-2xl z-50 ring-1 ring-black/5',
                    menuWidthClass,
                ]"
            >
                <slot name="menu" :close="closeMenu" />
            </div>
        </Transition>

        <Teleport v-if="teleportToBody" to="body">
            <Transition name="slide-fade-sm">
                <div
                    v-if="isOpen"
                    ref="menuRef"
                    :id="menuId"
                    role="menu"
                    :class="[
                        'fixed bg-white/80 dark:bg-gray-800/80 backdrop-blur-sm misub-radius-lg shadow-lg dark:shadow-2xl ring-1 ring-black/5',
                        menuWidthClass,
                    ]"
                    :style="fixedMenuPosition"
                    @click.stop
                    @keydown="handleMenuKeydown"
                >
                    <slot name="menu" :close="closeMenu" />
                </div>
            </Transition>
        </Teleport>
    </div>
</template>

<style scoped>
    .slide-fade-sm-enter-active,
    .slide-fade-sm-leave-active {
        transition: all 0.2s ease-out;
    }

    .slide-fade-sm-enter-from,
    .slide-fade-sm-leave-to {
        transform: translateY(-10px);
        opacity: 0;
    }
</style>
