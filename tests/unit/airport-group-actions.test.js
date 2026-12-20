import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ref } from 'vue';
import { useAirportGroupActions } from '../../src/composables/useAirportGroupActions.js';
import { useToastStore } from '../../src/stores/toast.js';

const read = (file) => readFileSync(path.resolve(process.cwd(), file), 'utf8');

const GROUP_EVENTS = [
    '@rename-group=',
    '@assign-airport-group=',
    '@split-airport-group=',
    '@reset-group=',
];

// 机场分组动作只接到了分组页：经典布局里按钮点了没有任何反应。
describe('机场分组动作在两种布局里都接线', () => {
    it.each([
        ['经典布局', 'src/components/features/Dashboard/Dashboard.vue'],
        ['分组页', 'src/views/SubscriptionGroupsView.vue'],
    ])('%s 的订阅面板绑定了全部分组事件', (_, file) => {
        const source = read(file);
        const panelTag = source.match(/<SubscriptionPanel(?:"[^"]*"|'[^']*'|[^>"'])*>/);

        expect(panelTag).not.toBeNull();
        for (const event of GROUP_EVENTS) {
            expect(panelTag[0]).toContain(event);
        }
    });

    it.each([
        'src/components/features/Dashboard/Dashboard.vue',
        'src/views/SubscriptionGroupsView.vue',
    ])('%s 复用同一份分组动作实现', (file) => {
        expect(read(file)).toContain('useAirportGroupActions(');
    });
});

describe('useAirportGroupActions', () => {
    let subscriptions;
    let updateSubscription;
    let showToast;
    let actions;

    beforeEach(() => {
        setActivePinia(createPinia());
        showToast = vi.spyOn(useToastStore(), 'showToast');
        subscriptions = ref([
            {
                id: 'a',
                name: 'A',
                url: 'https://a.example/sub',
                airportIdentity: { groupId: 'g1', name: 'Old' },
            },
            {
                id: 'b',
                name: 'B',
                url: 'https://b.example/sub',
                airportIdentity: { groupId: 'g1', name: 'Old' },
            },
            { id: 'c', name: 'C', url: 'https://c.example/sub' },
        ]);
        updateSubscription = vi.fn((next) => {
            const index = subscriptions.value.findIndex((item) => item.id === next.id);
            if (index !== -1) subscriptions.value[index] = next;
        });
        actions = useAirportGroupActions({ subscriptions, updateSubscription });
    });

    it('确认组名只改机场身份，不改订阅自身名称', () => {
        actions.renameGroup(['a', 'c'], 'NewName', 'requested-group');

        expect(subscriptions.value.map((item) => item.airportIdentity)).toEqual([
            { groupId: 'g1', name: 'NewName' },
            { groupId: 'g1', name: 'Old' },
            { groupId: 'g1', name: 'NewName' },
        ]);
        // 组内已有的 groupId 优先于调用方传入的，避免确认一次名字就拆散分组
        expect(subscriptions.value.map((item) => item.name)).toEqual(['A', 'B', 'C']);
        expect(showToast).toHaveBeenCalledTimes(1);
        expect(showToast.mock.calls[0][1]).toBe('success');
        expect(showToast.mock.calls[0][0]).toContain('NewName');
        expect(showToast.mock.calls[0][0]).toContain('2');
    });

    it('名称为空或没有可识别的订阅时不做任何事', () => {
        actions.renameGroup(['a'], '   ', 'requested-group');
        actions.renameGroup(['missing'], 'NewName', 'requested-group');

        expect(updateSubscription).not.toHaveBeenCalled();
        expect(showToast).not.toHaveBeenCalled();
    });

    it('组内没有 groupId 时才使用调用方传入的 groupId', () => {
        actions.renameGroup(['c'], 'NewName', 'requested-group');

        expect(subscriptions.value[2].airportIdentity).toEqual({
            groupId: 'requested-group',
            name: 'NewName',
        });
    });

    it('setGroupIdentity 写入指定的机场身份，身份不完整时忽略', () => {
        actions.setGroupIdentity(['a', 'missing'], { groupId: 'g2', name: 'Assigned' });
        actions.setGroupIdentity(['b'], { groupId: 'g3', name: 'Split' });
        actions.setGroupIdentity(['c'], { groupId: '', name: 'No id' });
        actions.setGroupIdentity(['c'], { groupId: 'g4', name: '' });

        expect(subscriptions.value[0].airportIdentity).toEqual({ groupId: 'g2', name: 'Assigned' });
        expect(subscriptions.value[1].airportIdentity).toEqual({ groupId: 'g3', name: 'Split' });
        expect(subscriptions.value[2].airportIdentity).toBeUndefined();
    });

    it('resetIdentity 恢复自动分组并提示订阅名称未变', () => {
        actions.resetIdentity(['a', 'b', 'missing']);

        expect(subscriptions.value.map((item) => item.airportIdentity)).toEqual([
            null,
            null,
            undefined,
        ]);
        expect(subscriptions.value.map((item) => item.name)).toEqual(['A', 'B', 'C']);
        expect(showToast).toHaveBeenCalledTimes(1);
        expect(showToast.mock.calls[0][1]).toBe('success');
    });
});
