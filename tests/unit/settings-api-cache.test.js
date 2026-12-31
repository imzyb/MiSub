import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createStorageCache } from '../../src/utils/cache-helper.js';

const post = vi.hoisted(() => vi.fn());

vi.mock('../../src/lib/http.js', () => ({
    api: { post },
    APIError: class APIError extends Error {},
}));

vi.mock('../../src/i18n/index.js', () => ({ t: (key) => key }));

import { saveSettings } from '../../src/lib/api.js';

const dataCache = createStorageCache('misub_data_cache', 60000);
const cachedData = {
    config: { FileName: 'old' },
    misubs: [{ id: 'subscription-1' }],
    profiles: [{ id: 'profile-1' }],
};
let cacheBeforeSave;
let timestampBeforeSave;

function expectCacheUnchanged() {
    expect(sessionStorage.getItem('misub_data_cache')).toBe(cacheBeforeSave);
    expect(sessionStorage.getItem('misub_data_cache_ts')).toBe(timestampBeforeSave);
    expect(dataCache.get()).toEqual(cachedData);
}

describe('saveSettings session cache invalidation', () => {
    beforeEach(() => {
        post.mockReset();
        sessionStorage.clear();
        dataCache.set(cachedData);
        cacheBeforeSave = sessionStorage.getItem('misub_data_cache');
        timestampBeforeSave = sessionStorage.getItem('misub_data_cache_ts');
        sessionStorage.setItem('unrelated-setting', 'keep');
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
        sessionStorage.clear();
    });

    it('clears the complete real cache and timestamp after a successful save', async () => {
        const result = { success: true, restartRequired: true };
        post.mockResolvedValue(result);
        expectCacheUnchanged();

        await expect(saveSettings({ FileName: 'new' })).resolves.toBe(result);

        expect(post).toHaveBeenCalledWith('/api/settings', { FileName: 'new' });
        expect(sessionStorage.getItem('misub_data_cache')).toBeNull();
        expect(sessionStorage.getItem('misub_data_cache_ts')).toBeNull();
        expect(dataCache.get()).toBeNull();
        expect(sessionStorage.getItem('unrelated-setting')).toBe('keep');
    });

    it.each([{ success: false, error: 'failed' }, {}, null])(
        'keeps the complete cache when success is not reported (%j)',
        async (result) => {
            post.mockResolvedValue(result);
            await expect(saveSettings({ FileName: 'new' })).resolves.toBe(result);
            expectCacheUnchanged();
        }
    );

    it('keeps the cache when the request rejects', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        post.mockRejectedValue(new TypeError('fetch failed'));
        await expect(saveSettings({ FileName: 'new' })).resolves.toMatchObject({
            success: false,
            errorType: 'network',
        });
        expectCacheUnchanged();
    });

    it('only invalidates after the pending request succeeds', async () => {
        let resolveSave;
        post.mockReturnValue(
            new Promise((resolve) => {
                resolveSave = resolve;
            })
        );
        const saving = saveSettings({ FileName: 'new' });
        expectCacheUnchanged();
        resolveSave({ success: true });
        await saving;
        expect(sessionStorage.getItem('misub_data_cache')).toBeNull();
        expect(sessionStorage.getItem('misub_data_cache_ts')).toBeNull();
    });

    it('preserves success when session storage throws', async () => {
        post.mockResolvedValue({ success: true });
        vi.stubGlobal('sessionStorage', {
            removeItem: vi.fn(() => {
                throw new Error('Storage unavailable');
            }),
        });
        await expect(saveSettings({})).resolves.toEqual({ success: true });
    });

    it('preserves success when accessing session storage throws', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        post.mockResolvedValue({ success: true });
        const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
        try {
            Object.defineProperty(globalThis, 'sessionStorage', {
                configurable: true,
                get() {
                    throw new Error('Storage access denied');
                },
            });
            await expect(saveSettings({})).resolves.toEqual({ success: true });
        } finally {
            Object.defineProperty(globalThis, 'sessionStorage', descriptor);
        }
    });

    it('preserves success without browser session storage', async () => {
        post.mockResolvedValue({ success: true });
        vi.stubGlobal('sessionStorage', undefined);
        await expect(saveSettings({})).resolves.toEqual({ success: true });
    });
});
