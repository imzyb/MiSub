import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';

const { apiGet, apiPost, showToast } = vi.hoisted(() => ({
    apiGet: vi.fn(),
    apiPost: vi.fn(),
    showToast: vi.fn(),
}));

vi.mock('../../src/lib/http.js', () => ({
    api: { get: apiGet, post: apiPost },
}));
vi.mock('../../src/stores/toast.js', () => ({
    useToastStore: () => ({ showToast }),
}));

function defineDeferred() {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

const initialData = {
    misubs: [{ id: 'sub', name: '原名称', url: 'https://sub.test' }],
    profiles: [],
    ruleTemplates: [{ id: 'tpl', name: '原模板', rules: ['DIRECT'] }],
    config: {},
};

async function createStore() {
    const { useDataStore } = await import('../../src/stores/useDataStore.js');
    const store = useDataStore();
    store.hydrateFromData(structuredClone(initialData));
    return store;
}

describe('保存、强制刷新与继续编辑的并发保护', () => {
    beforeEach(() => {
        setActivePinia(createPinia());
        apiGet.mockReset();
        apiPost.mockReset();
        showToast.mockReset();
        sessionStorage.clear();
    });

    it('saveData 期间 force fetchData 完成时保留本地继续编辑，并保持 dirty', async () => {
        const store = await createStore();
        const save = defineDeferred();
        const refresh = defineDeferred();
        apiPost.mockReturnValue(save.promise);
        apiGet.mockReturnValue(refresh.promise);

        const saving = store.saveData();
        store.updateSubscription('sub', { name: '保存期间的新名称' });
        const refreshing = store.fetchData(true);
        refresh.resolve({
            ...structuredClone(initialData),
            misubs: [{ id: 'sub', name: '刷新返回的旧名称', url: 'https://sub.test' }],
        });
        await refreshing;

        save.resolve({
            success: true,
            data: {
                misubs: [{ id: 'sub', name: '服务端已保存名称', url: 'https://sub.test' }],
                profiles: [],
            },
        });
        await saving;

        expect(store.subscriptions[0].name).toBe('保存期间的新名称');
        expect(store.isDirty).toBe(true);
    });

    it('规则模板保存期间继续编辑时保留本地编辑和 dirty 状态', async () => {
        const store = await createStore();
        const save = defineDeferred();
        apiPost.mockReturnValue(save.promise);
        store.markDirty();

        const saving = store.saveRuleTemplates();
        store.ruleTemplates[0].name = '保存期间的新模板名';
        save.resolve({
            success: true,
            data: [{ id: 'tpl', name: '服务端旧模板名', rules: ['DIRECT'] }],
        });

        await saving;

        expect(store.ruleTemplates[0].name).toBe('保存期间的新模板名');
        expect(store.isDirty).toBe(true);
    });

    it('规则模板保存失败时保留继续编辑内容和 dirty 状态', async () => {
        const store = await createStore();
        const save = defineDeferred();
        apiPost.mockReturnValue(save.promise);
        store.markDirty();

        const saving = store.saveRuleTemplates();
        store.ruleTemplates[0].name = '失败期间的新模板名';
        save.resolve({ success: false, message: '保存失败' });

        await expect(saving).rejects.toThrow('保存失败');
        expect(store.ruleTemplates[0].name).toBe('失败期间的新模板名');
        expect(store.isDirty).toBe(true);
    });

    it('刷新前已经 dirty 的增删和嵌套编辑与服务端字段合并，缓存保持服务端快照', async () => {
        const store = await createStore();
        store.subscriptions[0].options = { color: 'red' };
        store.updateSubscription('sub', { name: '刷新前编辑' });
        store.addSubscription({ id: 'local', name: '本地新增' });
        store.ruleTemplates = [];
        apiGet.mockResolvedValue({
            ...structuredClone(initialData),
            misubs: [{ ...initialData.misubs[0], nodeCount: 8 }, { id: 'remote' }],
        });

        await store.fetchData(true);

        expect(store.subscriptions).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    id: 'sub',
                    name: '刷新前编辑',
                    nodeCount: 8,
                    options: { color: 'red' },
                }),
                expect.objectContaining({ id: 'local' }),
                expect.objectContaining({ id: 'remote' }),
            ])
        );
        expect(store.ruleTemplates).toEqual([]);
        expect(store.isDirty).toBe(true);
        expect(JSON.parse(sessionStorage.getItem('misub_data_cache')).misubs[0].name).toBe(
            '原名称'
        );
    });

    it('显式放弃更改时用服务端数据替换本地编辑并清除 dirty', async () => {
        const store = await createStore();
        store.updateSubscription('sub', { name: '应当丢弃的名称' });
        store.ruleTemplates = [{ id: 'local-template', name: '应当丢弃的模板' }];
        store.markDirty();
        const remoteData = {
            ...structuredClone(initialData),
            misubs: [{ ...initialData.misubs[0], name: '服务端名称' }],
            profiles: [{ id: 'remote-profile', name: '服务端分组' }],
        };
        apiGet.mockResolvedValue(remoteData);

        await store.fetchData({ forceRefresh: true, discardChanges: true });

        expect(store.subscriptions).toEqual([
            expect.objectContaining({ id: 'sub', name: '服务端名称' }),
        ]);
        expect(store.profiles).toEqual(remoteData.profiles);
        expect(store.ruleTemplates).toEqual(remoteData.ruleTemplates);
        expect(store.isDirty).toBe(false);
    });

    it('已有刷新遇到显式放弃请求时仍丢弃本地更改并复用同一请求', async () => {
        const store = await createStore();
        store.updateSubscription('sub', { name: '应当丢弃的名称' });
        const refresh = defineDeferred();
        apiGet.mockReturnValue(refresh.promise);

        const refreshing = store.fetchData(true);
        const discarding = store.fetchData({ forceRefresh: true, discardChanges: true });
        refresh.resolve({
            ...structuredClone(initialData),
            misubs: [{ ...initialData.misubs[0], name: '服务端名称' }],
        });
        await Promise.all([refreshing, discarding]);

        expect(apiGet).toHaveBeenCalledTimes(1);
        expect(store.subscriptions[0].name).toBe('服务端名称');
        expect(store.isDirty).toBe(false);
    });

    it.each(['刷新先完成', '保存先完成'])(
        '%s 时已提交编辑不回退，未保存编辑保留，loading 等两者结束',
        async (order) => {
            const store = await createStore();
            const save = defineDeferred();
            const refresh = defineDeferred();
            apiPost.mockReturnValue(save.promise);
            apiGet.mockReturnValue(refresh.promise);
            store.updateSubscription('sub', { name: '已提交名称' });
            const saving = store.saveData();
            const refreshing = store.fetchData(true);
            const saved = { ...initialData.misubs[0], name: '已提交名称', nodeCount: 10 };
            const finishSave = async () => {
                save.resolve({ success: true, data: { misubs: [saved], profiles: [] } });
                await saving;
            };
            const finishRefresh = async () => {
                refresh.resolve(structuredClone(initialData));
                await refreshing;
            };
            if (order === '刷新先完成') await finishRefresh();
            else await finishSave();
            expect(store.subscriptions[0].name).toBe('已提交名称');
            expect(store.isLoading).toBe(true);
            await expect(store.saveData()).resolves.toBe(false);
            expect(apiPost).toHaveBeenCalledTimes(1);
            store.subscriptions[0].url = 'https://edited.test';
            if (order === '刷新先完成') await finishSave();
            else await finishRefresh();
            expect(store.subscriptions[0]).toMatchObject({
                name: '已提交名称',
                nodeCount: 10,
                url: 'https://edited.test',
            });
            expect(store.isLoading).toBe(false);
            expect(store.isDirty).toBe(true);
            expect(JSON.parse(sessionStorage.getItem('misub_data_cache')).misubs[0]).toEqual(saved);
        }
    );

    it.each(['刷新先完成', '保存先完成'])(
        '%s 时仅服务端刷新变化不会产生未保存内容',
        async (order) => {
            const store = await createStore();
            const save = defineDeferred();
            const refresh = defineDeferred();
            apiPost.mockReturnValue(save.promise);
            apiGet.mockReturnValue(refresh.promise);
            store.updateSubscription('sub', { name: '已提交名称' });
            const saving = store.saveData();
            const refreshing = store.fetchData(true);
            const finishSave = async () => {
                save.resolve({
                    success: true,
                    data: {
                        misubs: [{ ...initialData.misubs[0], name: '已提交名称', nodeCount: 10 }],
                        profiles: [],
                    },
                });
                await saving;
            };
            const finishRefresh = async () => {
                refresh.resolve({
                    ...structuredClone(initialData),
                    misubs: [{ ...initialData.misubs[0], nodeCount: 9 }],
                });
                await refreshing;
            };
            if (order === '刷新先完成') {
                await finishRefresh();
                await finishSave();
            } else {
                await finishSave();
                await finishRefresh();
            }
            expect(store.subscriptions[0]).toMatchObject({ name: '已提交名称', nodeCount: 10 });
            expect(store.isDirty).toBe(false);
        }
    );

    it('保存前自愈后的快照用于无 data 回包，不恢复无效引用或残留 dirty', async () => {
        const store = await createStore();
        store.profiles = [
            { id: 'profile', subscriptions: ['sub', 'missing', 'sub'], manualNodes: ['missing'] },
        ];
        store.markDirty();
        apiPost.mockResolvedValue({ success: true });
        await store.saveData();
        expect(apiPost.mock.calls[0][1].profiles[0].subscriptions).toEqual(['sub']);
        expect(store.profiles[0]).toMatchObject({ subscriptions: ['sub'], manualNodes: [] });
        expect(store.isDirty).toBe(false);
        expect(
            JSON.parse(sessionStorage.getItem('misub_data_cache')).profiles[0].subscriptions
        ).toEqual(['sub']);
    });

    it.each(['刷新', '保存', '模板保存'])(
        '%s 完成后与已保存数据相同的编辑清除 dirty',
        async (operation) => {
            const store = await createStore();
            const pending = defineDeferred();
            apiGet.mockReturnValue(pending.promise);
            apiPost.mockReturnValue(pending.promise);
            store.markDirty();
            const task =
                operation === '刷新'
                    ? store.fetchData(true)
                    : operation === '保存'
                      ? store.saveData()
                      : store.saveRuleTemplates();
            store.subscriptions[0].isUpdating = true;
            pending.resolve(
                operation === '刷新'
                    ? structuredClone(initialData)
                    : operation === '保存'
                      ? {
                            success: true,
                            data: { misubs: structuredClone(initialData.misubs), profiles: [] },
                        }
                      : { success: true, data: structuredClone(initialData.ruleTemplates) }
            );
            await task;
            expect(store.isDirty).toBe(false);
        }
    );

    it('服务端已包含刷新前的本地编辑时清除 dirty', async () => {
        const store = await createStore();
        store.updateSubscription('sub', { name: '已同步名称' });
        apiGet.mockResolvedValue({
            ...structuredClone(initialData),
            misubs: [{ ...initialData.misubs[0], name: '已同步名称' }],
        });
        await store.fetchData(true);
        expect(store.isDirty).toBe(false);
    });

    it('独立模板草稿的新增删除与规范化结果完整替换未变动 store', async () => {
        const store = await createStore();
        const draft = [{ id: 'new', name: ' 新模板 ', rules: ['REJECT'] }];
        const canonical = [{ ...draft[0], name: '新模板', serverField: true }];
        apiPost.mockResolvedValue({ success: true, data: canonical });
        await expect(store.saveRuleTemplates(draft)).resolves.toEqual(canonical);
        expect(store.ruleTemplates).toEqual(canonical);
        expect(store.isDirty).toBe(false);
    });

    it('独立模板草稿提交期间 store 的真实新编辑保留，未改字段接受服务端结果', async () => {
        const store = await createStore();
        const save = defineDeferred();
        apiPost.mockReturnValue(save.promise);
        const draft = [{ ...initialData.ruleTemplates[0], name: '草稿提交名称' }];
        const saving = store.saveRuleTemplates(draft);
        store.ruleTemplates[0].rules = ['REJECT'];
        save.resolve({ success: true, data: [{ ...draft[0], serverField: true }] });
        await saving;
        expect(store.ruleTemplates[0]).toMatchObject({
            name: '草稿提交名称',
            rules: ['REJECT'],
            serverField: true,
        });
        expect(store.isDirty).toBe(true);
    });

    it('模板保存成功仅清除模板 dirty，订阅编辑仍保留', async () => {
        const store = await createStore();
        store.ruleTemplates[0].name = '已保存模板';
        store.updateSubscription('sub', { name: '未保存订阅' });
        apiPost.mockResolvedValue({
            success: true,
            data: JSON.parse(JSON.stringify(store.ruleTemplates)),
        });
        await store.saveRuleTemplates();
        expect(store.isDirty).toBe(true);
    });

    it('普通保存不会将预先存在的模板编辑标记为已保存', async () => {
        const store = await createStore();
        store.ruleTemplates[0].name = '未保存模板';
        store.markDirty();
        apiPost.mockResolvedValue({
            success: true,
            data: { misubs: structuredClone(initialData.misubs), profiles: [] },
        });
        await store.saveData();
        expect(store.ruleTemplates[0].name).toBe('未保存模板');
        expect(store.isDirty).toBe(true);
        expect(JSON.parse(sessionStorage.getItem('misub_data_cache')).ruleTemplates).toEqual(
            initialData.ruleTemplates
        );
    });

    it('保存期间并行完成模板保存不会被普通保存回退或错误标 dirty', async () => {
        const store = await createStore();
        const save = defineDeferred();
        apiPost.mockImplementation((url) =>
            url === '/api/misubs'
                ? save.promise
                : Promise.resolve({
                      success: true,
                      data: [{ ...initialData.ruleTemplates[0], name: '已保存模板' }],
                  })
        );
        const saving = store.saveData();
        await store.saveRuleTemplates([{ ...initialData.ruleTemplates[0], name: '已保存模板' }]);
        save.resolve({
            success: true,
            data: { misubs: structuredClone(initialData.misubs), profiles: [] },
        });
        await saving;
        expect(store.ruleTemplates[0].name).toBe('已保存模板');
        expect(store.isDirty).toBe(false);
    });

    it.each(['刷新失败先结束', '保存失败先结束'])(
        '%s 后仍等待另一个请求，失败不丢本地编辑',
        async (order) => {
            const store = await createStore();
            const save = defineDeferred();
            const refresh = defineDeferred();
            apiPost.mockReturnValue(save.promise);
            apiGet.mockReturnValue(refresh.promise);
            store.updateSubscription('sub', { name: '未保存名称' });
            const saving = store.saveData();
            const refreshing = store.fetchData(true);
            if (order === '刷新失败先结束') {
                refresh.reject(new Error('刷新失败'));
                await expect(refreshing).resolves.toBe(false);
                expect(store.isLoading).toBe(true);
                save.reject(new Error('保存失败'));
                await expect(saving).resolves.toBe(false);
            } else {
                save.reject(new Error('保存失败'));
                await expect(saving).resolves.toBe(false);
                expect(store.isLoading).toBe(true);
                refresh.resolve(structuredClone(initialData));
                await expect(refreshing).resolves.toBe(true);
            }
            expect(store.isLoading).toBe(false);
            expect(store.subscriptions[0].name).toBe('未保存名称');
            expect(store.isDirty).toBe(true);
        }
    );

    it('刷新期间重复刷新只发送一次请求，并在完成后释放 loading', async () => {
        const store = await createStore();
        const refresh = defineDeferred();
        apiGet.mockReturnValue(refresh.promise);
        const first = store.fetchData(true);
        const second = store.fetchData(true);
        expect(apiGet).toHaveBeenCalledTimes(1);
        refresh.resolve(structuredClone(initialData));
        await Promise.all([first, second]);
        expect(store.isLoading).toBe(false);
        expect(store.isDirty).toBe(false);
    });

    it('刷新途中已完成的独立模板保存优先于迟到 GET，缓存也保持已保存模板', async () => {
        const store = await createStore();
        const refresh = defineDeferred();
        const templates = [{ id: 'new', name: '已保存模板', rules: ['REJECT'] }];
        apiGet.mockReturnValue(refresh.promise);
        apiPost.mockResolvedValue({ success: true, data: templates });
        const refreshing = store.fetchData(true);
        await store.saveRuleTemplates(templates);
        refresh.resolve(structuredClone(initialData));
        await refreshing;
        expect(store.ruleTemplates).toEqual(templates);
        expect(store.isDirty).toBe(false);
        expect(JSON.parse(sessionStorage.getItem('misub_data_cache')).ruleTemplates).toEqual(
            templates
        );
    });

    it('直接修改 store 的模板保存成功后清除本次实际编辑的 dirty', async () => {
        const store = await createStore();
        store.ruleTemplates[0].name = '已保存模板';
        store.markDirty();
        apiPost.mockResolvedValue({
            success: true,
            data: [{ ...initialData.ruleTemplates[0], name: '已保存模板' }],
        });
        await store.saveRuleTemplates();
        expect(store.isDirty).toBe(false);
    });

    it.each(['先提交先返回', '后提交先返回'])(
        '模板重叠保存%s 时采用最后提交的成功结果并保留后续编辑',
        async (order) => {
            const store = await createStore();
            const first = defineDeferred();
            const second = defineDeferred();
            apiPost.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
            const firstDraft = [{ ...initialData.ruleTemplates[0], name: '第一次' }];
            const secondDraft = [{ ...initialData.ruleTemplates[0], name: '第二次' }];
            const savingFirst = store.saveRuleTemplates(firstDraft);
            const savingSecond = store.saveRuleTemplates(secondDraft);
            store.ruleTemplates[0].rules = ['REJECT'];
            const finishFirst = async () => {
                first.resolve({ success: true, data: [{ ...firstDraft[0], canonical: 'first' }] });
                await savingFirst;
            };
            const finishSecond = async () => {
                second.resolve({
                    success: true,
                    data: [{ ...secondDraft[0], canonical: 'second' }],
                });
                await savingSecond;
            };
            if (order === '先提交先返回') {
                await finishFirst();
                await finishSecond();
            } else {
                await finishSecond();
                await finishFirst();
            }
            expect(store.ruleTemplates[0]).toMatchObject({
                name: '第二次',
                canonical: 'second',
                rules: ['REJECT'],
            });
            expect(store.isDirty).toBe(true);
            expect(JSON.parse(sessionStorage.getItem('misub_data_cache')).ruleTemplates).toEqual([
                { ...secondDraft[0], canonical: 'second' },
            ]);
            // 再刷新验证已保存快照没有被旧回包回退。
            apiGet.mockResolvedValue({
                ...structuredClone(initialData),
                ruleTemplates: [{ ...secondDraft[0], canonical: 'second' }],
            });
            await store.fetchData(true);
            expect(store.ruleTemplates[0].name).toBe('第二次');
        }
    );

    it('模板保存期间刷新的服务端字段不会被当成后续本地编辑', async () => {
        const store = await createStore();
        const save = defineDeferred();
        apiPost.mockReturnValue(save.promise);
        const saving = store.saveRuleTemplates();
        apiGet.mockResolvedValue({
            ...structuredClone(initialData),
            ruleTemplates: [{ ...initialData.ruleTemplates[0], name: '刷新名称' }],
        });
        await store.fetchData(true);
        save.resolve({
            success: true,
            data: [{ ...initialData.ruleTemplates[0], name: '保存名称' }],
        });
        await saving;
        expect(store.ruleTemplates[0].name).toBe('保存名称');
        expect(store.isDirty).toBe(false);
    });

    it('强制刷新接受未编辑记录和字段的服务端删除，同时保留其他编辑', async () => {
        const store = await createStore();
        store.hydrateFromData({
            ...structuredClone(initialData),
            misubs: [
                { ...initialData.misubs[0], obsolete: true },
                { id: 'removed', name: '服务端删除' },
            ],
        });
        store.updateSubscription('sub', { name: '本地编辑' });
        apiGet.mockResolvedValue(structuredClone(initialData));
        await store.fetchData(true);
        expect(store.subscriptions).toEqual([
            expect.objectContaining({ id: 'sub', name: '本地编辑' }),
        ]);
        expect(store.subscriptions[0]).not.toHaveProperty('obsolete');
        expect(store.isDirty).toBe(true);
    });

    it('丢弃失败时返回 false 并保留本地编辑和缓存', async () => {
        const store = await createStore();
        const cached = sessionStorage.getItem('misub_data_cache');
        store.updateSubscription('sub', { name: '保留草稿' });
        apiGet.mockRejectedValue(new Error('网络失败'));
        await expect(store.fetchData({ discardChanges: true })).resolves.toBe(false);
        expect(store.subscriptions[0].name).toBe('保留草稿');
        expect(store.isDirty).toBe(true);
        expect(sessionStorage.getItem('misub_data_cache')).toBe(cached);
    });

    it('丢弃收到无效数据时失败，不能清除草稿或 dirty', async () => {
        const store = await createStore();
        store.updateSubscription('sub', { name: '保留草稿' });
        apiGet.mockResolvedValue({ misubs: {} });
        await expect(store.fetchData({ discardChanges: true })).resolves.toBe(false);
        expect(store.subscriptions[0].name).toBe('保留草稿');
        expect(store.isDirty).toBe(true);
    });

    it('较新的模板保存失败后仍接受较早成功结果，loading 等待全部模板保存', async () => {
        const store = await createStore();
        const { useEditorStore } = await import('../../src/stores/editor.js');
        const first = defineDeferred();
        const second = defineDeferred();
        apiPost.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
        const draft = [{ ...initialData.ruleTemplates[0], name: '较早成功' }];
        const savingFirst = store.saveRuleTemplates(draft);
        const savingSecond = store.saveRuleTemplates([{ ...draft[0], name: '较新失败' }]);
        const failure = expect(savingSecond).rejects.toThrow('保存失败');
        second.resolve({ success: false, message: '保存失败' });
        await failure;
        expect(useEditorStore().isLoading).toBe(true);
        first.resolve({ success: true, data: draft });
        await savingFirst;
        expect(useEditorStore().isLoading).toBe(false);
        expect(store.ruleTemplates).toEqual(draft);
        expect(store.isDirty).toBe(false);
    });

    it('模板保存缓存只写已保存快照，继续编辑和订阅草稿不会混入缓存', async () => {
        const store = await createStore();
        store.updateSubscription('sub', { name: '未保存订阅' });
        const pending = defineDeferred();
        apiPost.mockReturnValue(pending.promise);
        const saving = store.saveRuleTemplates();
        store.ruleTemplates[0].rules = ['REJECT'];
        pending.resolve({ success: true, data: structuredClone(initialData.ruleTemplates) });
        await saving;
        const cached = JSON.parse(sessionStorage.getItem('misub_data_cache'));
        expect(cached.misubs[0].name).toBe('原名称');
        expect(cached.ruleTemplates).toEqual(initialData.ruleTemplates);
        expect(store.ruleTemplates[0].rules).toEqual(['REJECT']);
        expect(store.isDirty).toBe(true);
    });

    it('saveData 成功后用真实 misubs key 写入缓存', async () => {
        const store = await createStore();
        apiPost.mockResolvedValue({
            success: true,
            data: {
                misubs: [{ id: 'sub', name: '服务端名称', url: 'https://sub.test' }],
                profiles: [],
            },
        });

        await expect(store.saveData()).resolves.toBe(true);

        const cached = JSON.parse(sessionStorage.getItem('misub_data_cache'));
        expect(cached.misubs).toEqual([{ id: 'sub', name: '服务端名称', url: 'https://sub.test' }]);
        expect(cached.subscriptions).toBeUndefined();
    });
});
