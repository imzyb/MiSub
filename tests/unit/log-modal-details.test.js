import { mount, flushPromises } from '@vue/test-utils';
import { createPinia } from 'pinia';
import { describe, expect, it, vi } from 'vitest';
import LogModal from '../../src/components/modals/LogModal.vue';
import { createI18n } from '../../src/i18n/index.js';

const state = vi.hoisted(() => ({
    response: {
        data: [
            {
                id: 'cached-log',
                profileId: 'p1',
                profileName: 'Cached Profile',
                clientIp: '203.0.113.8',
                timestamp: 1730000000000,
                status: 'success',
                userAgent: 'Clash',
                geoInfo: {
                    country: 'JP',
                    region: 'Tokyo',
                    city: 'Tokyo',
                    isp: 'Example ISP',
                    asn: 64500,
                },
                details: {
                    totalNodes: 12,
                    sourceCount: 2,
                    successCount: 0,
                    failCount: 0,
                    duration: 0,
                    cached: true,
                },
            },
            {
                id: 'error-log',
                profileId: 'p1',
                profileName: 'Cached Profile',
                clientIp: '203.0.113.9',
                timestamp: 1730000001000,
                status: 'error',
                userAgent: 'Clash',
                details: { error: 'Upstream timeout' },
            },
        ],
        total: 1500,
        truncated: true,
    },
}));

vi.mock('../../src/lib/http.js', () => ({
    api: {
        get: vi.fn(async () => state.response),
        del: vi.fn(async () => ({})),
    },
}));

vi.mock('../../src/stores/toast', () => ({
    useToastStore: () => ({ showToast: vi.fn() }),
}));

function mountModal() {
    return mount(LogModal, {
        props: { show: false },
        global: {
            plugins: [createPinia(), createI18n({ initialLocale: 'en-US' })],
            stubs: { Teleport: true },
        },
    });
}

describe('LogModal details rendering', () => {
    it('renders localized location, cached stats, error details and hints', async () => {
        const wrapper = mountModal();
        await wrapper.setProps({ show: true });
        await flushPromises();

        const text = wrapper.text();
        expect(text).toContain('203.0.113.8');
        expect(text).toContain('Japan');
        expect(text).toContain('Tokyo');
        expect(text).toContain('Cache hit');
        expect(text).toContain('Total 12 (sources: 2)');
        expect(text).toContain('Upstream timeout');
        expect(text).toContain('Showing the latest 2 of 1500 records.');
        expect(text).toContain('Lightweight mode merges repeated visits');
    });
});
