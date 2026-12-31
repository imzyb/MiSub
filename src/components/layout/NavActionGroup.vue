<script setup>
    import { computed } from 'vue';
    import { useRoute } from 'vue-router';
    import BaseIcon from '../ui/BaseIcon.vue';
    import ThemeToggle from '../features/ThemeToggle.vue';
    import LoginEntryButton from './LoginEntryButton.vue';
    import ExternalRepoButton from './ExternalRepoButton.vue';
    import LanguageSwitcher from './LanguageSwitcher.vue';
    import { NAV_ICONS } from '../../constants/navigation.js';
    import { useI18n } from '../../i18n/index.js';

    const props = defineProps({
        isLoggedIn: {
            type: Boolean,
            default: false,
        },
        showExplore: {
            type: Boolean,
            default: false,
        },
        showSettings: {
            type: Boolean,
            default: false,
        },
        showLoginButton: {
            type: Boolean,
            default: true,
        },
        roundedClass: {
            type: String,
            default: 'misub-radius-md',
        },
        withFocusRing: {
            type: Boolean,
            default: false,
        },
        showDivider: {
            type: Boolean,
            default: false,
        },
        hideExternalRepo: {
            type: Boolean,
            default: false,
        },
    });

    const emit = defineEmits(['openSettings', 'toggleLayout', 'logout']);
    const route = useRoute();
    const { t } = useI18n();
    const showPublicFeedback = computed(
        () => !props.isLoggedIn && (route.name === 'Home' || route.name === 'Explore')
    );
    const canShowExplore = computed(() => props.showExplore);
    const isExploreActive = computed(() => route.path === '/explore');
    const exploreBtnClass = computed(() => {
        const classes = buildBtnClass('neutral');
        if (isExploreActive.value) {
            classes.push(
                'bg-primary-50',
                'text-primary-600',
                'dark:bg-primary-900/20',
                'dark:text-primary-400',
                'ring-1',
                'ring-primary-400/40'
            );
        }
        return classes;
    });

    function handlePublicFeedback() {
        if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('open-guestbook'));
        }
    }

    function buildBtnClass(type) {
        const base = ['nav-action-btn', props.roundedClass];

        if (type === 'danger') {
            base.push('nav-action-btn-danger');
            if (props.withFocusRing) base.push('nav-action-focus-danger');
        } else {
            base.push('nav-action-btn-neutral');
            if (props.withFocusRing) base.push('nav-action-focus');
        }

        return base;
    }
</script>

<template>
    <div class="flex flex-wrap items-center justify-end gap-2 max-w-full ml-auto">
        <router-link
            v-if="canShowExplore"
            to="/explore"
            :class="exploreBtnClass"
            :title="t('nav.explore')"
            :aria-label="t('nav.explore')"
        >
            <BaseIcon :path="NAV_ICONS.explore" className="h-5 w-5" />
        </router-link>

        <button
            type="button"
            v-if="showPublicFeedback"
            @click="handlePublicFeedback"
            :class="buildBtnClass('neutral')"
            :title="t('nav.feedback')"
            :aria-label="t('nav.feedback')"
        >
            <BaseIcon :path="NAV_ICONS.feedback" className="h-5 w-5" />
        </button>

        <LanguageSwitcher />

        <ThemeToggle />

        <div v-if="showDivider" class="h-4 w-px bg-gray-200 dark:bg-white/10 mx-1"></div>

        <template v-if="isLoggedIn">
            <button
                type="button"
                v-if="showSettings"
                @click="emit('openSettings')"
                :class="buildBtnClass('neutral')"
                :title="t('nav.settings')"
                :aria-label="t('actions.openSettings')"
            >
                <BaseIcon :path="NAV_ICONS.settings" className="h-5 w-5" />
            </button>

            <button
                type="button"
                @click="emit('toggleLayout')"
                :class="buildBtnClass('neutral')"
                :title="t('actions.toggleLayout')"
                :aria-label="t('actions.toggleLayout')"
            >
                <BaseIcon :path="NAV_ICONS.layout" className="h-5 w-5" />
            </button>

            <button
                type="button"
                @click="emit('logout')"
                :class="buildBtnClass('danger')"
                :title="t('actions.logout')"
                :aria-label="t('actions.logout')"
            >
                <BaseIcon :path="NAV_ICONS.logout" className="h-5 w-5" />
            </button>
        </template>

        <template v-else>
            <ExternalRepoButton v-if="!hideExternalRepo" :class-name="buildBtnClass('neutral')" />

            <LoginEntryButton v-if="showLoginButton" />
        </template>
    </div>
</template>
