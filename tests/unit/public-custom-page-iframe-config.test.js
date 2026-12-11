import { describe, expect, it, vi } from 'vitest';

const createAdapter = vi.fn();
const getStorageType = vi.fn();
const settings = {};

vi.mock('../../functions/storage-adapter.js', () => ({
    StorageFactory: {
        createAdapter: (...args) => createAdapter(...args),
        getStorageType: (...args) => getStorageType(...args),
        createNodeStore: vi.fn(() => null),
        resolveKV: vi.fn(() => ({})),
    },
    SettingsCache: {
        get: vi.fn(async () => settings),
        clear: vi.fn(),
    },
    STORAGE_TYPES: { KV: 'kv', D1: 'd1' },
}));

vi.mock('../../functions/modules/notifications.js', () => ({
    sendTgNotification: vi.fn(),
    checkAndNotify: vi.fn().mockResolvedValue(null),
}));

describe('公开页的自定义页面配置', () => {
    it('包含 iframe 模式需要的地址与尺寸字段', async () => {
        settings.profileToken = 'profiles';
        settings.customPage = {
            enabled: true,
            type: 'iframe-url',
            content: '',
            css: '',
            iframeUrl: 'https://panel.example.com/status',
            iframeHeight: '80vh',
            iframeFullWidth: false,
            iframeAllowFullscreen: false,
            iframeFillViewport: true,
            iframePaddingY: '16px',
            iframeRadius: '12px',
            iframeShadow: true,
        };
        createAdapter.mockReturnValue({
            getAllProfiles: vi.fn(async () => []),
            get: vi.fn(async () => null),
        });
        getStorageType.mockResolvedValue('kv');
        const { handlePublicProfilesRequest } =
            await import('../../functions/modules/api-handler.js');

        const response = await handlePublicProfilesRequest({ MISUB_KV: {} });
        const customPage = (await response.json()).config.customPage;

        // 渲染器靠这些字段决定嵌入什么、怎么排；缺了 iframeUrl 会回退成站点自身地址
        expect(customPage).toMatchObject({
            enabled: true,
            type: 'iframe-url',
            iframeUrl: 'https://panel.example.com/status',
            iframeHeight: '80vh',
            iframeFullWidth: false,
            iframeAllowFullscreen: false,
            iframeFillViewport: true,
            iframePaddingY: '16px',
            iframeRadius: '12px',
            iframeShadow: true,
        });
    });

    it('未配置 iframe 字段时与默认设置保持一致', async () => {
        settings.profileToken = 'profiles';
        settings.customPage = { enabled: false, type: 'html' };
        createAdapter.mockReturnValue({
            getAllProfiles: vi.fn(async () => []),
            get: vi.fn(async () => null),
        });
        getStorageType.mockResolvedValue('kv');
        const { handlePublicProfilesRequest } =
            await import('../../functions/modules/api-handler.js');

        const response = await handlePublicProfilesRequest({ MISUB_KV: {} });
        const customPage = (await response.json()).config.customPage;

        expect(customPage).toMatchObject({
            iframeUrl: '',
            iframeHeight: '100vh',
            iframeFullWidth: true,
            iframeAllowFullscreen: true,
            iframeFillViewport: false,
            iframePaddingY: '0px',
            iframeRadius: '0px',
            iframeShadow: false,
        });
    });
});
