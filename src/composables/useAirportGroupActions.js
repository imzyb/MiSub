import { useToastStore } from '../stores/toast.js';
import { t } from '../i18n/index.js';
import { createAirportGroupId } from '../utils/airport-identity.js';

const normalize = (value) => String(value || '').trim();

/**
 * 订阅面板上的机场分组动作。经典布局与分组页共用同一份实现，
 * 避免只给其中一个布局接线后，另一个布局的按钮点了没反应。
 */
export function useAirportGroupActions({ subscriptions, updateSubscription }) {
    const { showToast } = useToastStore();

    const findSubscription = (id) => subscriptions.value.find((sub) => sub.id === id);

    const applyIdentity = (ids, identity) => {
        (Array.isArray(ids) ? ids : []).forEach((id) => {
            const target = findSubscription(id);
            if (target) updateSubscription({ ...target, airportIdentity: identity });
        });
    };

    // 将当前显示组确认为一个机场身份，并统一显示组名；订阅源自身名称保持不变。
    const renameGroup = (ids, baseName, requestedGroupId) => {
        const name = normalize(baseName);
        if (!name || !Array.isArray(ids) || ids.length === 0) return;
        // 优先沿用组内已有的 groupId，确认一次名字不应把原本折叠在一起的订阅拆散
        const groupId =
            ids.map((id) => findSubscription(id)?.airportIdentity?.groupId).find(Boolean) ||
            requestedGroupId ||
            createAirportGroupId();
        let updated = 0;
        ids.forEach((id) => {
            const target = findSubscription(id);
            if (!target) return;
            const identity = { groupId, name };
            if (
                target.airportIdentity?.groupId === groupId &&
                target.airportIdentity?.name === name
            )
                return;
            updateSubscription({ ...target, airportIdentity: identity });
            updated++;
        });
        if (updated) {
            showToast(t('subscriptions.groupRenamed', { name, count: updated }), 'success');
        }
    };

    // 「手动归组」与「拆分分组」的载荷相同，都是 (订阅 id 列表, 机场身份)；
    // 拆分时面板已为每个订阅生成独立 groupId，这里无需区分。
    const setGroupIdentity = (ids, identity) => {
        const groupId = normalize(identity?.groupId);
        const name = normalize(identity?.name);
        if (!groupId || !name || !Array.isArray(ids)) return;
        applyIdentity(ids, { groupId, name });
    };

    // 恢复按机场域名自动分组；订阅名称不受影响。
    const resetIdentity = (ids) => {
        applyIdentity(ids, null);
        showToast(t('subscriptions.airportIdentityReset'), 'success');
    };

    return { renameGroup, setGroupIdentity, resetIdentity };
}
