<script setup>
    import Switch from '../../ui/Switch.vue';
    import { computed, ref, watch } from 'vue';
    import { useI18n } from '../../../i18n/index.js';

    const UA_PRESETS = [
        '',
        'MiSub',
        'clash-verge/v2.4.3',
        'clash.meta',
        'v2rayN/7.23',
        'Shadowrocket/1.9.0',
        'Happ/2.0.0',
        'INCY/1.0.0',
        'Mozilla/5.0',
    ];
    const CUSTOM_UA_OPTION = '__custom__';

    const { t } = useI18n();

    // 单订阅的「禁用自动刷新」只在节点持久化开启后才有意义：
    // 持久化关闭时没有 D1 快照，自动刷新本身就不存在。
    const persistenceEnabled = computed(() => props.persistenceEnabled === true);
    const autoRefreshDisabledReason = computed(() =>
        persistenceEnabled.value ? '' : t('settings.autoUpdateRequiresPersistence')
    );

    const props = defineProps({
        editingSubscription: {
            type: Object,
            required: true,
        },
        persistenceEnabled: {
            type: Boolean,
            default: false,
        },
    });

    const customUaMode = ref(false);

    watch(
        () => props.editingSubscription?.customUserAgent,
        (ua) => {
            if (ua && !UA_PRESETS.includes(ua)) {
                customUaMode.value = true;
            }
        },
        { immediate: true }
    );

    const selectedUaPreset = computed({
        get: () => {
            const ua = props.editingSubscription?.customUserAgent || '';
            if (customUaMode.value && !UA_PRESETS.includes(ua)) {
                return CUSTOM_UA_OPTION;
            }
            if (customUaMode.value && ua === '') {
                return CUSTOM_UA_OPTION;
            }
            return UA_PRESETS.includes(ua) ? ua : CUSTOM_UA_OPTION;
        },
        set: (value) => {
            if (!props.editingSubscription) return;
            if (value === CUSTOM_UA_OPTION) {
                customUaMode.value = true;
                return;
            }
            customUaMode.value = false;
            props.editingSubscription.customUserAgent = value;
        },
    });

    const showCustomUaInput = computed(
        () => customUaMode.value || Boolean(props.editingSubscription?.customUserAgent)
    );

    // 开关文案是「禁用自动更新」：勾选 = autoUpdate false。
    // 存量订阅没有该字段，缺省视为启用自动更新，所以开关默认关闭。
    const autoUpdateDisabled = computed({
        get: () => props.editingSubscription?.autoUpdate === false,
        set: (value) => {
            if (!props.editingSubscription) return;
            props.editingSubscription.autoUpdate = value !== true;
        },
    });
</script>

<template>
    <!-- User-Agent -->
    <div>
        <label for="sub-edit-ua" class="block text-sm font-medium text-gray-700 dark:text-gray-300">
            {{ t('subscriptions.uaLabel') }}
            <span class="text-xs text-gray-500 ml-2">{{ t('subscriptions.optionalDefault') }}</span>
        </label>
        <select
            id="sub-edit-ua"
            v-model="selectedUaPreset"
            class="mt-1 block w-full px-3 py-2 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600 misub-radius-md dark:text-white"
        >
            <option value="">{{ t('subscriptions.defaultUa') }}</option>
            <option value="MiSub">MiSub</option>
            <option value="clash-verge/v2.4.3">Clash Verge</option>
            <option value="clash.meta">Clash Meta</option>
            <option value="v2rayN/7.23">v2rayN</option>
            <option value="Shadowrocket/1.9.0">Shadowrocket</option>
            <option value="Happ/2.0.0">Happ</option>
            <option value="INCY/1.0.0">INCY</option>
            <option value="Mozilla/5.0">Mozilla</option>
            <option value="__custom__">{{ t('subscriptions.customUaOption') }}</option>
        </select>
        <input
            v-if="showCustomUaInput"
            id="sub-edit-ua-custom"
            v-model.trim="editingSubscription.customUserAgent"
            type="text"
            :placeholder="t('subscriptions.customUaPlaceholder')"
            class="mt-2 block w-full px-3 py-2 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600 misub-radius-md dark:text-white font-mono text-sm"
        />
        <p v-if="showCustomUaInput" class="text-xs text-gray-500 dark:text-gray-400 mt-1">
            {{ t('subscriptions.customUaHint') }}
        </p>
        <p
            v-if="editingSubscription.customUserAgent"
            class="text-xs text-gray-500 dark:text-gray-400 mt-1"
        >
            {{ t('subscriptions.currentUa', { ua: editingSubscription.customUserAgent }) }}
        </p>
    </div>

    <!-- 官网 -->
    <div>
        <label
            for="sub-edit-website"
            class="block text-sm font-medium text-gray-700 dark:text-gray-300"
        >
            {{ t('subscriptions.websiteLabel') }}
            <span class="text-xs text-gray-500 ml-2">{{ t('subscriptions.websiteOptional') }}</span>
        </label>
        <input
            id="sub-edit-website"
            v-model="editingSubscription.website"
            type="url"
            inputmode="url"
            placeholder="https://example.com"
            class="mt-1 block w-full px-3 py-2 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600 misub-radius-md dark:text-white font-mono text-sm"
        />
        <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">
            {{ t('subscriptions.websiteHint') }}
        </p>
    </div>

    <!-- 备注 -->
    <div>
        <label class="block text-sm font-medium text-gray-700 dark:text-gray-300">{{
            t('subscriptions.notesLabel')
        }}</label>
        <textarea
            v-model="editingSubscription.notes"
            :placeholder="t('subscriptions.notesPlaceholder')"
            rows="2"
            class="mt-1 block w-full px-3 py-2 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600 misub-radius-md dark:text-white"
        ></textarea>
    </div>

    <!-- 开关选项 -->
    <div class="space-y-3 pt-2 border-t border-gray-100 dark:border-gray-700">
        <div class="flex items-center justify-between gap-4">
            <div>
                <span class="text-sm font-medium text-gray-700 dark:text-gray-200">{{
                    t('subscriptions.nodeCacheTitle')
                }}</span>
                <p class="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                    {{ t('subscriptions.nodeCacheDesc') }}
                </p>
            </div>
            <Switch v-model="editingSubscription.enableNodeCache" />
        </div>

        <div class="flex items-center justify-between gap-4">
            <div>
                <span class="text-sm font-medium text-gray-700 dark:text-gray-200">{{
                    t('subscriptions.plusAsSpaceTitle')
                }}</span>
                <p class="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                    {{ t('subscriptions.plusAsSpaceDesc') }}
                </p>
            </div>
            <Switch v-model="editingSubscription.plusAsSpace" />
        </div>

        <div class="flex items-center justify-between gap-4">
            <div>
                <span class="text-sm font-medium text-gray-700 dark:text-gray-200">{{
                    t('subscriptions.excludeTrafficTitle')
                }}</span>
                <p class="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                    {{ t('subscriptions.excludeTrafficDesc') }}
                </p>
            </div>
            <Switch v-model="editingSubscription.excludeTraffic" />
        </div>

        <div class="flex items-center justify-between gap-4">
            <div>
                <span class="text-sm font-medium text-gray-700 dark:text-gray-200">
                    {{ t('subscriptions.autoUpdateTitle') }}
                </span>
                <p class="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                    {{ t('subscriptions.autoUpdateDesc') }}
                </p>
                <p
                    v-if="autoRefreshDisabledReason"
                    class="mt-1 text-xs text-amber-600 dark:text-amber-400"
                >
                    {{ autoRefreshDisabledReason }}
                </p>
            </div>
            <Switch v-model="autoUpdateDisabled" :disabled="!persistenceEnabled" />
        </div>
    </div>
</template>
