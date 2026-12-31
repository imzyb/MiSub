<script setup>
    import { ref, watch, computed, nextTick } from 'vue';
    import Modal from '../forms/Modal.vue';
    import ProfileForm from './ProfileModal/ProfileForm.vue';
    import SubscriptionSelector from './ProfileModal/SubscriptionSelector.vue';
    import SubProfileSelector from './ProfileModal/SubProfileSelector.vue';
    import NodeSelector from './ProfileModal/NodeSelector.vue';
    import { useManualNodes } from '../../composables/useManualNodes.js';
    import { useDataStore } from '../../stores/useDataStore.js';
    import { useSettingsStore } from '../../stores/settings.js';
    import { useI18n } from '@/i18n/index.js';
    import { DEFAULT_GROUP_KEY } from '@/composables/manual-nodes/groups.js';

    const { t } = useI18n();
    const dataStore = useDataStore();
    const settingsStore = useSettingsStore();
    const { manualNodeGroups } = useManualNodes(dataStore.markDirty);

    const props = defineProps({
        show: Boolean,
        profile: Object,
        isNew: Boolean,
        allSubscriptions: Array,
        allManualNodes: Array,
    });

    const emit = defineEmits(['update:show', 'save']);

    const localProfile = ref({});
    const subscriptionSearchTerm = ref('');
    const subProfileSearchTerm = ref('');
    const nodeSearchTerm = ref('');
    const activeResourceTab = ref('subscriptions');
    const activeManualNodeGroupFilter = ref(null);
    const showAdvanced = ref(false);
    const validationErrors = ref({});
    const profileFormRef = ref(null);
    const resourceTabs = [
        { id: 'subscriptions', label: 'profileModal.tabSubscriptions', icon: '📡' },
        { id: 'subProfiles', label: 'profileModal.tabSubProfiles', icon: '🧩' },
        { id: 'manualNodes', label: 'profileModal.tabManualNodes', icon: '📌' },
        { id: 'all', label: 'profileModal.tabAll', icon: '⚡' },
    ];
    const uiText = computed(() => ({
        prefixTitle: t('profileModal.nodeNameVisibility'),
        manualPrefixLabel: t('profileModal.manualPrefixText'),
        manualPrefixToggle: t('profileModal.manualNodeDisplay'),
        subscriptionPrefixToggle: t('profileModal.subscriptionPrefix'),
        enable: t('profiles.optionEnabled'),
        disable: t('profiles.optionDisabled'),
    }));
    const prefixToggleOptions = [
        { label: t('profiles.globalDefault'), value: null },
        { label: t('profiles.optionEnabled'), value: true },
        { label: t('profiles.optionDisabled'), value: false },
    ];

    const groupPrefixToggleOptions = [
        { label: t('profiles.globalDefault'), value: null },
        { label: t('profiles.optionEnabled'), value: true },
        { label: t('profiles.optionDisabled'), value: false },
    ];

    // 国家/地区代码到旗帜和中文名称的映射
    const countryCodeMap = {
        hk: ['🇭🇰', '香港'],
        tw: ['🇨🇳', '台湾', '臺灣'],
        sg: ['🇸🇬', '新加坡', '狮城'],
        jp: ['🇯🇵', '日本'],
        us: ['🇺🇸', '美国', '美國'],
        kr: ['🇰🇷', '韩国', '韓國'],
        gb: ['🇬🇧', '英国', '英國'],
        de: ['🇩🇪', '德国', '德國'],
        fr: ['🇫🇷', '法国', '法國'],
        ca: ['🇨🇦', '加拿大'],
        au: ['🇦🇺', '澳大利亚', '澳洲', '澳大利亞'],
        cn: ['🇨🇳', '中国', '大陸', '内地'],
        my: ['🇲🇾', '马来西亚', '馬來西亞'],
        th: ['🇹🇭', '泰国', '泰國'],
        vn: ['🇻🇳', '越南'],
        ph: ['🇵🇭', '菲律宾', '菲律賓'],
        id: ['🇮🇩', '印度尼西亚', '印尼'],
        in: ['🇮🇳', '印度'],
        pk: ['🇵🇰', '巴基斯坦'],
        bd: ['🇧🇩', '孟加拉国', '孟加拉國'],
        ae: ['🇦🇪', '阿联酋', '阿聯酋'],
        sa: ['🇸🇦', '沙特阿拉伯'],
        tr: ['🇹🇷', '土耳其'],
        ru: ['🇷🇺', '俄罗斯', '俄羅斯'],
        br: ['🇧🇷', '巴西'],
        mx: ['🇲🇽', '墨西哥'],
        ar: ['🇦🇷', '阿根廷'],
        cl: ['🇨🇱', '智利'],
        za: ['🇿🇦', '南非'],
        eg: ['🇪🇬', '埃及'],
        ng: ['🇳🇬', '尼日利亚', '尼日利亞'],
        ke: ['🇰🇪', '肯尼亚', '肯尼亞'],
        il: ['🇮🇱', '以色列'],
        ir: ['🇮🇷', '伊朗'],
        iq: ['🇮🇶', '伊拉克'],
        ua: ['🇺🇦', '乌克兰', '烏克蘭'],
        pl: ['🇵🇱', '波兰', '波蘭'],
        cz: ['🇨🇿', '捷克'],
        hu: ['🇭🇺', '匈牙利'],
        ro: ['🇷🇴', '罗马尼亚', '羅馬尼亞'],
        gr: ['🇬🇷', '希腊', '希臘'],
        pt: ['🇵🇹', '葡萄牙'],
        es: ['🇪🇸', '西班牙'],
        it: ['🇮🇹', '意大利'],
        nl: ['🇳🇱', '荷兰', '荷蘭'],
        be: ['🇧🇪', '比利时', '比利時'],
        se: ['🇸🇪', '瑞典'],
        no: ['🇳🇴', '挪威'],
        dk: ['🇩🇰', '丹麦', '丹麥'],
        fi: ['🇫🇮', '芬兰', '芬蘭'],
        ch: ['🇨🇭', '瑞士'],
        at: ['🇦🇹', '奥地利', '奧地利'],
        ie: ['🇮🇪', '爱尔兰', '愛爾蘭'],
        nz: ['🇳🇿', '新西兰', '紐西蘭'],
    };

    const selectableSubscriptions = computed(() => {
        return (props.allSubscriptions || []).filter(
            (sub) => sub.enabled && sub.url && /^https?:\/\//.test(sub.url)
        );
    });

    const filteredSubscriptions = computed(() => {
        const validSubs = selectableSubscriptions.value;

        if (!subscriptionSearchTerm.value) {
            return validSubs;
        }
        const lowerCaseSearchTerm = subscriptionSearchTerm.value.toLowerCase();
        const alternativeTerms = countryCodeMap[lowerCaseSearchTerm] || [];

        return validSubs.filter((sub) => {
            const subNameLower = sub.name ? sub.name.toLowerCase() : '';

            if (subNameLower.includes(lowerCaseSearchTerm)) {
                return true;
            }

            for (const altTerm of alternativeTerms) {
                if (subNameLower.includes(altTerm.toLowerCase())) {
                    return true;
                }
            }
            return false;
        });
    });

    const selectableSubProfiles = computed(() => {
        const currentId = localProfile.value?.id || props.profile?.id;
        return (dataStore.profiles || []).filter((p) => {
            if (!p) return false;
            if (currentId && (p.id === currentId || p.customId === currentId)) {
                return false;
            }
            return p.enabled !== false;
        });
    });

    const filteredSubProfiles = computed(() => {
        const list = selectableSubProfiles.value;
        if (!subProfileSearchTerm.value) {
            return list;
        }
        const lowerCaseSearchTerm = subProfileSearchTerm.value.toLowerCase();
        const alternativeTerms = countryCodeMap[lowerCaseSearchTerm] || [];

        return list.filter((p) => {
            const pNameLower = p.name ? p.name.toLowerCase() : '';
            const pDescLower = p.description ? p.description.toLowerCase() : '';
            const pIdLower = p.customId ? p.customId.toLowerCase() : '';

            if (
                pNameLower.includes(lowerCaseSearchTerm) ||
                pDescLower.includes(lowerCaseSearchTerm) ||
                pIdLower.includes(lowerCaseSearchTerm)
            ) {
                return true;
            }

            for (const altTerm of alternativeTerms) {
                if (pNameLower.includes(altTerm.toLowerCase())) {
                    return true;
                }
            }
            return false;
        });
    });

    const filteredManualNodes = computed(() => {
        let nodes = props.allManualNodes;

        if (activeManualNodeGroupFilter.value) {
            if (activeManualNodeGroupFilter.value === DEFAULT_GROUP_KEY) {
                nodes = nodes.filter((n) => !n.group);
            } else {
                nodes = nodes.filter((n) => n.group === activeManualNodeGroupFilter.value);
            }
        }

        if (!nodeSearchTerm.value) {
            return nodes;
        }
        const lowerCaseSearchTerm = nodeSearchTerm.value.toLowerCase();
        const alternativeTerms = countryCodeMap[lowerCaseSearchTerm] || [];

        return nodes.filter((node) => {
            const nodeNameLower = node.name ? node.name.toLowerCase() : '';

            if (nodeNameLower.includes(lowerCaseSearchTerm)) {
                return true;
            }

            for (const altTerm of alternativeTerms) {
                if (nodeNameLower.includes(altTerm.toLowerCase())) {
                    return true;
                }
            }
            return false;
        });
    });

    watch(
        () => props.profile,
        (newProfile) => {
            if (newProfile) {
                const profileCopy = JSON.parse(JSON.stringify(newProfile));
                // Format date for input[type=date]
                if (profileCopy.expiresAt) {
                    try {
                        // Date-only values already represent a local calendar day.
                        // ISO timestamps must be converted back to local fields.
                        if (!/^\d{4}-\d{2}-\d{2}$/.test(profileCopy.expiresAt)) {
                            const date = new Date(profileCopy.expiresAt);
                            if (Number.isNaN(date.getTime())) {
                                throw new RangeError('Invalid expiration date');
                            }
                            profileCopy.expiresAt = [
                                String(date.getFullYear()).padStart(4, '0'),
                                String(date.getMonth() + 1).padStart(2, '0'),
                                String(date.getDate()).padStart(2, '0'),
                            ].join('-');
                        }
                    } catch (e) {
                        console.error('Error parsing expiresAt date:', e);
                        profileCopy.expiresAt = '';
                    }
                }
                if (!profileCopy.prefixSettings || typeof profileCopy.prefixSettings !== 'object') {
                    profileCopy.prefixSettings = {};
                }
                profileCopy.prefixSettings.enableManualNodes =
                    profileCopy.prefixSettings.enableManualNodes ?? null;
                profileCopy.prefixSettings.enableSubscriptions =
                    profileCopy.prefixSettings.enableSubscriptions ?? null;
                profileCopy.prefixSettings.manualNodePrefix =
                    profileCopy.prefixSettings.manualNodePrefix ?? '';
                profileCopy.prefixSettings.prependGroupName =
                    profileCopy.prefixSettings.prependGroupName ?? null;

                if (
                    Object.prototype.hasOwnProperty.call(
                        profileCopy.prefixSettings,
                        'enableNodeEmoji'
                    )
                ) {
                    delete profileCopy.prefixSettings.enableNodeEmoji;
                }

                // 确保 subconverter 对象存在
                if (!profileCopy.subconverter || typeof profileCopy.subconverter !== 'object') {
                    profileSub: profileCopy.subconverter = {
                        engineMode: '',
                        backend: '',
                        options: {
                            udp: null,
                            emoji: null,
                            scv: null,
                            sort: null,
                            tfo: null,
                            list: null,
                        },
                    };
                } else {
                    // 补充缺失的 options 字段，支持 null (即跟随全局)
                    profileCopy.subconverter.options = profileCopy.subconverter.options || {};
                    const fields = ['udp', 'emoji', 'scv', 'sort', 'tfo', 'list'];
                    fields.forEach((f) => {
                        if (profileCopy.subconverter.options[f] === undefined) {
                            profileCopy.subconverter.options[f] = null;
                        }
                    });
                }

                // 确保 operators 数组存在
                profileCopy.operators = Array.isArray(profileCopy.operators)
                    ? profileCopy.operators
                    : [];

                // 确保 subProfiles 数组存在
                profileCopy.subProfiles = Array.isArray(profileCopy.subProfiles)
                    ? profileCopy.subProfiles
                    : [];

                localProfile.value = profileCopy;
            } else {
                localProfile.value = {
                    name: '',
                    enabled: true,
                    subscriptions: [],
                    subProfiles: [],
                    manualNodes: [],
                    customId: '',
                    expiresAt: '',
                    isPublic: true,
                    description: '',
                    prefixSettings: {
                        enableManualNodes: null,
                        enableSubscriptions: null,
                        manualNodePrefix: '',
                        prependGroupName: null,
                    },
                    operators: [],
                };
            }
        },
        { deep: true, immediate: true }
    );

    watch(
        () => localProfile.value?.name,
        (name) => {
            if (String(name || '').trim()) validationErrors.value.name = undefined;
        }
    );

    watch(
        () => props.show,
        (show) => {
            if (show) validationErrors.value = {};
        }
    );

    const handleConfirm = () => {
        validationErrors.value = {};
        if (!String(localProfile.value?.name || '').trim()) {
            validationErrors.value.name = t('profiles.nameRequired');
            nextTick(() => profileFormRef.value?.focusNameInput());
            return;
        }
        const profileToSave = JSON.parse(JSON.stringify(localProfile.value));
        if (profileToSave.expiresAt) {
            try {
                const [year, month, day] = profileToSave.expiresAt.split('-').map(Number);
                const date = new Date(year, month - 1, day, 23, 59, 59, 999);
                profileToSave.expiresAt = date.toISOString();
            } catch (e) {
                console.error('Error processing expiresAt date:', e);
                // Decide how to handle error: save as is, or clear it
                profileToSave.expiresAt = '';
            }
        }
        // 顺序已由用户通过拖拽确定，无需额外排序
        emit('save', profileToSave);
    };

    const toggleSelection = (listName, id) => {
        const list = localProfile.value[listName];
        const index = list.indexOf(id);
        if (index > -1) {
            list.splice(index, 1);
        } else {
            list.push(id);
        }
    };

    const handleSelectAll = (listName, sourceArray) => {
        const currentSelection = new Set(localProfile.value[listName]);
        sourceArray.forEach((item) => currentSelection.add(item.id));
        localProfile.value[listName] = Array.from(currentSelection);
    };

    const handleDeselectAll = (listName, sourceArray) => {
        const sourceIds = sourceArray.map((item) => item.id);
        localProfile.value[listName] = localProfile.value[listName].filter(
            (id) => !sourceIds.includes(id)
        );
    };

    // 处理拖拽排序后的 ID 顺序更新
    const updateSelectedIds = (listName, newIds) => {
        localProfile.value[listName] = newIds;
    };

    const handleResourceTabKeydown = (event, currentId) => {
        const currentIndex = resourceTabs.findIndex((tab) => tab.id === currentId);
        if (currentIndex < 0) return;

        let nextIndex;
        if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
            nextIndex = (currentIndex + 1) % resourceTabs.length;
        } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
            nextIndex = (currentIndex - 1 + resourceTabs.length) % resourceTabs.length;
        } else if (event.key === 'Home') {
            nextIndex = 0;
        } else if (event.key === 'End') {
            nextIndex = resourceTabs.length - 1;
        } else {
            return;
        }

        event.preventDefault();
        activeResourceTab.value = resourceTabs[nextIndex].id;
        nextTick(() => {
            document.getElementById(`profile-resource-tab-${resourceTabs[nextIndex].id}`)?.focus();
        });
    };
</script>

<template>
    <Modal
        :show="show"
        @update:show="emit('update:show', $event)"
        @confirm="handleConfirm"
        :close-on-confirm="false"
        size="6xl"
    >
        <template #title>
            <div class="flex items-center gap-3">
                <div class="p-2 misub-radius-lg bg-indigo-500/10">
                    <!-- Folder Icon for Profile -->
                    <svg
                        xmlns="http://www.w3.org/2000/svg"
                        class="h-6 w-6 text-indigo-500"
                        fill="none"
                        viewBox="0 0 24 24"
                        stroke="currentColor"
                        stroke-width="2"
                    >
                        <path
                            stroke-linecap="round"
                            stroke-linejoin="round"
                            d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z"
                        />
                    </svg>
                </div>
                <div>
                    <h3 class="text-lg font-bold text-gray-800 dark:text-white">
                        {{ isNew ? t('profiles.addTitle') : t('profiles.editTitle') }}
                    </h3>
                    <p class="mt-0.5 text-sm text-gray-500 dark:text-gray-400">
                        {{ t('profiles.modalDescription') }}
                    </p>
                </div>
            </div>
        </template>
        <template #body>
            <div
                v-if="localProfile"
                class="profile-modal-content space-y-5 sm:space-y-6"
                :class="{ 'profile-resources-all': activeResourceTab === 'all' }"
            >
                <ProfileForm
                    ref="profileFormRef"
                    :local-profile="localProfile"
                    :show-advanced="showAdvanced"
                    :ui-text="uiText"
                    :prefix-toggle-options="prefixToggleOptions"
                    :group-prefix-toggle-options="groupPrefixToggleOptions"
                    :global-settings="dataStore.settings"
                    :validation-errors="validationErrors"
                    @toggle-advanced="showAdvanced = !showAdvanced"
                />

                <!-- 资源类型 Tab 切换栏 -->
                <div
                    class="resource-section rounded-xl border border-gray-200 bg-gray-50/70 p-2 dark:border-gray-700/80 dark:bg-gray-800/30"
                >
                    <nav
                        class="flex snap-x touch-pan-x gap-1 overflow-x-auto"
                        role="tablist"
                        :aria-label="t('profileModal.selectNodes')"
                    >
                        <button
                            v-for="tab in resourceTabs"
                            :id="`profile-resource-tab-${tab.id}`"
                            :key="tab.id"
                            type="button"
                            role="tab"
                            :aria-selected="activeResourceTab === tab.id"
                            :aria-controls="`profile-resource-panel-${tab.id}`"
                            :tabindex="activeResourceTab === tab.id ? 0 : -1"
                            @click="activeResourceTab = tab.id"
                            @keydown="handleResourceTabKeydown($event, tab.id)"
                            :class="[
                                activeResourceTab === tab.id
                                    ? 'bg-white text-indigo-700 shadow-sm ring-1 ring-indigo-100 dark:bg-gray-700/80 dark:text-indigo-300 dark:ring-indigo-400/20'
                                    : 'text-gray-500 hover:bg-white/70 hover:text-gray-700 dark:text-gray-400 dark:hover:bg-gray-700/50 dark:hover:text-gray-200',
                                'min-h-10 min-w-max snap-start whitespace-nowrap rounded-lg px-3 py-2 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/60',
                            ]"
                        >
                            <span>{{ tab.icon }} {{ t(tab.label) }}</span>
                            <span
                                v-if="tab.id !== 'all' && localProfile[tab.id]?.length"
                                class="ml-1.5 rounded-full bg-indigo-100 px-1.5 py-0.5 text-xs font-bold text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300"
                            >
                                {{ localProfile[tab.id].length }}
                            </span>
                        </button>
                    </nav>
                </div>

                <div
                    id="profile-resource-panel-all"
                    role="tabpanel"
                    aria-labelledby="profile-resource-tab-all"
                    tabindex="0"
                    :class="
                        activeResourceTab === 'all'
                            ? 'grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6'
                            : 'space-y-6'
                    "
                >
                    <div
                        id="profile-resource-panel-subscriptions"
                        role="tabpanel"
                        aria-labelledby="profile-resource-tab-subscriptions"
                        tabindex="0"
                        v-show="
                            activeResourceTab === 'subscriptions' || activeResourceTab === 'all'
                        "
                    >
                        <SubscriptionSelector
                            :subscriptions="selectableSubscriptions"
                            :filtered-subscriptions="filteredSubscriptions"
                            :search-term="subscriptionSearchTerm"
                            :selected-ids="localProfile.subscriptions || []"
                            @update:search-term="subscriptionSearchTerm = $event"
                            @update:selected-ids="updateSelectedIds('subscriptions', $event)"
                            @toggle-selection="toggleSelection('subscriptions', $event)"
                            @select-all="handleSelectAll('subscriptions', filteredSubscriptions)"
                            @deselect-all="
                                handleDeselectAll('subscriptions', filteredSubscriptions)
                            "
                        />
                    </div>

                    <div
                        id="profile-resource-panel-subProfiles"
                        role="tabpanel"
                        aria-labelledby="profile-resource-tab-subProfiles"
                        tabindex="0"
                        v-show="activeResourceTab === 'subProfiles' || activeResourceTab === 'all'"
                    >
                        <SubProfileSelector
                            :profiles="selectableSubProfiles"
                            :filtered-profiles="filteredSubProfiles"
                            :search-term="subProfileSearchTerm"
                            :selected-ids="localProfile.subProfiles || []"
                            :target-profile-id="localProfile.id || props.profile?.id || ''"
                            :all-profiles="dataStore.profiles || []"
                            @update:search-term="subProfileSearchTerm = $event"
                            @update:selected-ids="updateSelectedIds('subProfiles', $event)"
                            @toggle-selection="toggleSelection('subProfiles', $event)"
                            @select-all="handleSelectAll('subProfiles', $event)"
                            @deselect-all="handleDeselectAll('subProfiles', filteredSubProfiles)"
                        />
                    </div>

                    <div
                        id="profile-resource-panel-manualNodes"
                        role="tabpanel"
                        aria-labelledby="profile-resource-tab-manualNodes"
                        tabindex="0"
                        v-show="activeResourceTab === 'manualNodes' || activeResourceTab === 'all'"
                    >
                        <NodeSelector
                            :nodes="allManualNodes"
                            :filtered-nodes="filteredManualNodes"
                            :search-term="nodeSearchTerm"
                            :active-group-filter="activeManualNodeGroupFilter"
                            :groups="manualNodeGroups"
                            :selected-ids="localProfile.manualNodes || []"
                            @update:search-term="nodeSearchTerm = $event"
                            @update:group-filter="activeManualNodeGroupFilter = $event"
                            @update:selected-ids="updateSelectedIds('manualNodes', $event)"
                            @toggle-selection="toggleSelection('manualNodes', $event)"
                            @select-all="handleSelectAll('manualNodes', filteredManualNodes)"
                            @deselect-all="handleDeselectAll('manualNodes', filteredManualNodes)"
                        />
                    </div>
                </div>
            </div>
        </template>
    </Modal>
</template>

<style scoped>
    .profile-modal-content:not(.profile-resources-all) :deep(.profile-selector-spacer) {
        display: none;
    }
    .profile-modal-content :deep(input[type='checkbox']) {
        accent-color: var(--color-indigo-600, #4f46e5);
    }
</style>
