<script setup>
    import { computed } from 'vue';
    import { useUIStore } from '../../stores/ui.js';
    import { useSessionStore } from '../../stores/session.js';
    import BrandLogo from './BrandLogo.vue';
    import NavActionGroup from './NavActionGroup.vue';
    import { useI18n } from '../../i18n/index.js';

    const uiStore = useUIStore();
    const sessionStore = useSessionStore();
    const { t } = useI18n();

    const shouldHideLoginButton = computed(() => {
        if (sessionStore.sessionState === 'loading') {
            return true;
        }

        const rawPath = sessionStore.publicConfig?.customLoginPath;
        if (!rawPath || typeof rawPath !== 'string') {
            return false;
        }

        const normalizedPath = rawPath.trim().replace(/^\/+/, '');
        if (!normalizedPath || normalizedPath === 'login') {
            return false;
        }

        return true;
    });

    const props = defineProps({
        isLoggedIn: Boolean,
        hideBranding: {
            type: Boolean,
            default: false,
        },
    });

    const emit = defineEmits(['logout']);
</script>

<template>
    <header
        class="app-nav-bar ios-fixed-header bg-gradient-to-b from-white/95 via-white/90 to-white/95 dark:from-slate-950/95 dark:via-slate-950/90 dark:to-slate-950/95 backdrop-blur-xl sticky top-0 z-50 border-b border-gray-200/30 dark:border-white/5 supports-[backdrop-filter]:bg-white/80 supports-[backdrop-filter]:dark:bg-slate-950/80 transition-all duration-300"
    >
        <div class="ios-status-overlay"></div>

        <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div class="safe-top-inset">
                <div
                    class="flex flex-wrap justify-between items-center gap-x-1 gap-y-2 min-h-16 py-2 md:min-h-[76px]"
                >
                    <BrandLogo
                        v-if="!hideBranding"
                        class="max-sm:[&_.nav-brand-text]:hidden"
                        :aria-label="t('app.home')"
                        :to="isLoggedIn ? '/dashboard' : '/'"
                        text-size-class="text-lg"
                        :icon-size="32"
                    />
                    <router-link
                        v-else
                        :to="isLoggedIn ? '/dashboard' : '/'"
                        class="text-sm font-semibold tracking-[0.24em] uppercase text-gray-500 dark:text-gray-400"
                        >{{ t('app.home') }}</router-link
                    >

                    <NavActionGroup
                        :is-logged-in="isLoggedIn"
                        :show-explore="false"
                        :show-settings="true"
                        :show-login-button="!shouldHideLoginButton"
                        :hide-external-repo="hideBranding"
                        :with-focus-ring="true"
                        rounded-class="misub-radius-md"
                        @open-settings="uiStore.show()"
                        @toggle-layout="uiStore.toggleLayout()"
                        @logout="emit('logout')"
                    />
                </div>
            </div>
        </div>
    </header>
</template>
