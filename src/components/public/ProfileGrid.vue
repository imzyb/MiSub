<script setup>
    import { computed, ref } from 'vue';
    import ProfileCard from './ProfileCard.vue';
    import HeroProfileCard from './HeroProfileCard.vue';
    import { useI18n } from '../../i18n/index.js';

    const props = defineProps({
        profiles: { type: Array, default: () => [] },
        isQrExpanded: { type: Function, required: true },
        profileToken: { type: String, default: 'profiles' },
    });
    const emit = defineEmits([
        'quick-import',
        'toggle-qr',
        'preview',
        'copy-link',
        'download-qr',
        'register-canvas',
    ]);
    const { t } = useI18n();
    const searchQuery = ref('');
    const filteredProfiles = computed(() => {
        const query = searchQuery.value.trim().toLocaleLowerCase();
        if (!query) return props.profiles;
        return props.profiles.filter((profile) =>
            [profile.name, profile.description]
                .filter(Boolean)
                .some((value) => String(value).toLocaleLowerCase().includes(query))
        );
    });
    const isSingleProfile = computed(() => filteredProfiles.value.length === 1);
    const isTwoProfiles = computed(() => filteredProfiles.value.length === 2);
    const gridClass = computed(() => {
        if (isSingleProfile.value) return 'grid grid-cols-1 gap-8 w-full';
        if (isTwoProfiles.value) return 'grid grid-cols-1 md:grid-cols-2 gap-8 w-full';
        return 'grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8 w-full';
    });
</script>

<template>
    <div v-if="profiles.length > 1" class="mb-6 flex justify-end">
        <label class="sr-only" for="public-profile-search">{{ t('common.search') }}</label>
        <input
            id="public-profile-search"
            v-model="searchQuery"
            type="search"
            :placeholder="t('common.search')"
            class="w-full max-w-sm rounded-xl border border-gray-200 bg-white/80 px-4 py-3 text-sm text-gray-900 outline-none transition focus:border-primary-500 focus:ring-2 focus:ring-primary-500/30 dark:border-white/10 dark:bg-white/5 dark:text-white"
        />
    </div>

    <div
        v-if="filteredProfiles.length === 0"
        role="status"
        class="py-12 text-center text-gray-500 dark:text-gray-400"
    >
        {{ t('publicProfiles.empty') }}
    </div>

    <div v-else-if="isSingleProfile">
        <div class="block md:hidden max-w-md mx-auto">
            <ProfileCard
                :profile="filteredProfiles[0]"
                :is-qr-expanded="isQrExpanded(filteredProfiles[0].id)"
                @quick-import="emit('quick-import', filteredProfiles[0])"
                @toggle-qr="emit('toggle-qr', filteredProfiles[0])"
                @preview="emit('preview', filteredProfiles[0])"
                @copy-link="emit('copy-link', filteredProfiles[0])"
                @download-qr="emit('download-qr', filteredProfiles[0])"
                @register-canvas="(id, el) => emit('register-canvas', id, el)"
            />
        </div>
        <div class="hidden md:block w-full">
            <HeroProfileCard
                :profile="filteredProfiles[0]"
                :is-qr-expanded="isQrExpanded(filteredProfiles[0].id)"
                @quick-import="emit('quick-import', filteredProfiles[0])"
                @toggle-qr="emit('toggle-qr', filteredProfiles[0])"
                @preview="emit('preview', filteredProfiles[0])"
                @copy-link="emit('copy-link', filteredProfiles[0])"
                @download-qr="emit('download-qr', filteredProfiles[0])"
                @register-canvas="(id, el) => emit('register-canvas', id, el)"
            />
        </div>
    </div>

    <div v-else :class="gridClass">
        <ProfileCard
            v-for="profile in filteredProfiles"
            :key="profile.id"
            :profile="profile"
            :is-qr-expanded="isQrExpanded(profile.id)"
            @quick-import="emit('quick-import', profile)"
            @toggle-qr="emit('toggle-qr', profile)"
            @preview="emit('preview', profile)"
            @copy-link="emit('copy-link', profile)"
            @download-qr="emit('download-qr', profile)"
            @register-canvas="(id, el) => emit('register-canvas', id, el)"
        />
    </div>
</template>
