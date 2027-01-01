import { createApp, h, ref } from 'vue';
import MoreActionsMenu from '../../../src/components/shared/MoreActionsMenu.vue';
import NodeActions from '../../../src/components/nodes/ManualNodePanel/NodeActions.vue';
import { createI18n } from '../../../src/i18n/index.js';
import '../../../src/assets/main.css';

const locale = new URLSearchParams(location.search).get('locale') || 'zh-CN';
createApp({
    setup() {
        const search = ref('');
        const group = ref('group-a');
        return () =>
            h('main', { class: 'p-4' }, [
                h(NodeActions, {
                    manualNodesCount: 12,
                    filteredNodesCount: search.value ? 0 : 12,
                    searchTerm: search.value,
                    activeGroupFilter: group.value,
                    manualNodeGroups: ['group-a', 'LongUnbrokenName'.repeat(12)],
                    'onUpdate:searchTerm': (value) => (search.value = value),
                    'onSet-group-filter': (value) => (group.value = value),
                }),
                h('output', { 'data-testid': 'active-group' }, group.value || 'all'),
                h(
                    'div',
                    { style: 'position:fixed;bottom:16px;right:16px;display:flex;gap:8px' },
                    [false, true].map((teleport) =>
                        h('div', { 'data-fixture': teleport ? 'teleport' : 'inline' }, [
                            h(
                                MoreActionsMenu,
                                {
                                    teleportToBody: teleport,
                                    label: `${teleport ? 'Teleported' : 'Inline'} actions`,
                                    menuWidthClass: 'w-56',
                                },
                                {
                                    menu: () => [
                                        h(
                                            'button',
                                            { style: 'display:block;height:44px;width:100%' },
                                            'First'
                                        ),
                                        h('button', { disabled: true }, 'Disabled'),
                                        ...Array.from({ length: 14 }, (_, i) =>
                                            h(
                                                'button',
                                                { style: 'display:block;height:44px;width:100%' },
                                                `Action ${i}`
                                            )
                                        ),
                                        h(
                                            'button',
                                            { style: 'display:block;height:44px;width:100%' },
                                            'Last'
                                        ),
                                    ],
                                }
                            ),
                        ])
                    )
                ),
            ]);
    },
})
    .use(createI18n({ initialLocale: locale }))
    .mount('#app');
