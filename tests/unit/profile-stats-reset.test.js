import { describe, expect, it, vi } from 'vitest';
import {
    clearProfileDownloadCounts,
    PROFILE_DOWNLOAD_COUNT_PREFIX,
} from '../../functions/services/profile-stats-service.js';

function makeAdapter(profiles, { withBulk = true } = {}) {
    const store = new Map();
    for (const profile of profiles) {
        store.set(`${PROFILE_DOWNLOAD_COUNT_PREFIX}${profile.id}`, '42');
        if (profile.customId) {
            store.set(`${PROFILE_DOWNLOAD_COUNT_PREFIX}${profile.customId}`, '7');
        }
    }
    const adapter = {
        store,
        getAllProfiles: vi.fn(async () => profiles),
        delete: vi.fn(async (key) => {
            store.delete(key);
        }),
        put: vi.fn(async () => true),
    };
    if (withBulk) adapter.putAllProfiles = vi.fn(async () => true);
    return adapter;
}

describe('clearProfileDownloadCounts', () => {
    it('deletes counter keys for both id and legacy customId', async () => {
        const profiles = [
            { id: 'uuid-1', customId: 'home', downloadCount: 42 },
            { id: 'uuid-2', downloadCount: 0 },
        ];
        const adapter = makeAdapter(profiles);

        const count = await clearProfileDownloadCounts(adapter);

        expect(count).toBe(2);
        expect(adapter.delete).toHaveBeenCalledWith(`${PROFILE_DOWNLOAD_COUNT_PREFIX}uuid-1`);
        expect(adapter.delete).toHaveBeenCalledWith(`${PROFILE_DOWNLOAD_COUNT_PREFIX}home`);
        expect(adapter.delete).toHaveBeenCalledWith(`${PROFILE_DOWNLOAD_COUNT_PREFIX}uuid-2`);
        expect(adapter.store.size).toBe(0);
    });

    it('zeroes the downloadCount snapshot so the fallback cannot resurrect old numbers', async () => {
        const profiles = [
            { id: 'uuid-1', downloadCount: 128 },
            { id: 'uuid-2', downloadCount: 7 },
        ];
        const adapter = makeAdapter(profiles);

        await clearProfileDownloadCounts(adapter);

        expect(adapter.putAllProfiles).toHaveBeenCalledTimes(1);
        expect(adapter.putAllProfiles.mock.calls[0][0]).toEqual([
            { id: 'uuid-1', downloadCount: 0 },
            { id: 'uuid-2', downloadCount: 0 },
        ]);
    });

    it('writes back the full list when only one profile is targeted', async () => {
        // KV 适配器的 putAllProfiles 是整包覆盖：写回过滤后的单个元素
        // 等于把其余订阅组从存储里抹掉。
        const profiles = [
            { id: 'uuid-1', customId: 'home', downloadCount: 42 },
            { id: 'uuid-2', downloadCount: 7 },
            { id: 'uuid-3', downloadCount: 0 },
        ];
        const adapter = makeAdapter(profiles);

        const count = await clearProfileDownloadCounts(adapter, { profileId: 'uuid-2' });

        expect(count).toBe(1);
        expect(adapter.putAllProfiles).toHaveBeenCalledTimes(1);
        expect(adapter.putAllProfiles.mock.calls[0][0]).toEqual([
            { id: 'uuid-1', customId: 'home', downloadCount: 42 },
            { id: 'uuid-2', downloadCount: 0 },
            { id: 'uuid-3', downloadCount: 0 },
        ]);
    });

    it('writes back the full list through the single collection write as well', async () => {
        const profiles = [
            { id: 'uuid-1', downloadCount: 42 },
            { id: 'uuid-2', downloadCount: 7 },
        ];
        const adapter = makeAdapter(profiles, { withBulk: false });

        await clearProfileDownloadCounts(adapter, { profileId: 'uuid-2' });

        expect(adapter.put).toHaveBeenCalledTimes(1);
        const [key, items] = adapter.put.mock.calls[0];
        expect(key).toContain('profiles');
        expect(items).toEqual([
            { id: 'uuid-1', downloadCount: 42 },
            { id: 'uuid-2', downloadCount: 0 },
        ]);
    });

    it('does not write when the targeted snapshot is already zero', async () => {
        const profiles = [
            { id: 'uuid-1', downloadCount: 42 },
            { id: 'uuid-2', downloadCount: 0 },
        ];
        const adapter = makeAdapter(profiles);

        await clearProfileDownloadCounts(adapter, { profileId: 'uuid-2' });

        expect(adapter.putAllProfiles).not.toHaveBeenCalled();
    });

    it('falls back to a single collection write when putAllProfiles is unavailable', async () => {
        const profiles = [{ id: 'uuid-1', downloadCount: 5 }];
        const adapter = makeAdapter(profiles, { withBulk: false });

        await clearProfileDownloadCounts(adapter);

        expect(adapter.put).toHaveBeenCalledTimes(1);
        expect(adapter.put.mock.calls[0][0]).toContain('profiles');
    });

    it('keeps every profile in a real KV adapter after a scoped reset', async () => {
        // 用真实适配器而不是 mock：mock 掩盖过整包覆盖语义
        const { StorageFactory, STORAGE_TYPES } =
            await import('../../functions/storage-adapter.js');
        const namespace = new Map();
        const kv = {
            async get(key) {
                return namespace.has(key) ? namespace.get(key) : null;
            },
            async put(key, value) {
                namespace.set(key, value);
            },
            async delete(key) {
                namespace.delete(key);
            },
        };
        const adapter = StorageFactory.createAdapter({ MISUB_KV: kv }, STORAGE_TYPES.KV);
        expect(adapter.type).toBe(STORAGE_TYPES.KV);
        await adapter.putAllProfiles([
            { id: 'uuid-1', downloadCount: 42 },
            { id: 'uuid-2', downloadCount: 7 },
            { id: 'uuid-3', downloadCount: 9 },
        ]);

        const count = await clearProfileDownloadCounts(adapter, { profileId: 'uuid-2' });

        expect(count).toBe(1);
        expect(await adapter.getAllProfiles()).toEqual([
            { id: 'uuid-1', downloadCount: 42 },
            { id: 'uuid-2', downloadCount: 0 },
            { id: 'uuid-3', downloadCount: 9 },
        ]);
    });

    it('returns 0 for an empty profile list', async () => {
        const adapter = makeAdapter([]);
        expect(await clearProfileDownloadCounts(adapter)).toBe(0);
    });

    it('tolerates a missing adapter', async () => {
        expect(await clearProfileDownloadCounts(null)).toBe(0);
    });
});
