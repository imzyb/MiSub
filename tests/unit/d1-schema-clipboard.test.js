import { describe, expect, it, vi } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { createPinia } from 'pinia';
import SystemSettings from '../../src/components/settings/sections/SystemSettings.vue';
import MigrationModal from '../../src/components/modals/MigrationModal.vue';
import { createI18n } from '../../src/i18n/index.js';
import { copyTextToClipboard } from '../../src/utils/clipboard.js';
import schema from '../../schema.sql?raw';

vi.mock('../../src/utils/clipboard.js', () => ({
    copyTextToClipboard: vi.fn(async () => true),
}));

const options = () => ({
    global: {
        plugins: [createPinia(), createI18n({ initialLocale: 'en-US' })],
        stubs: { Teleport: true },
    },
});
const normalize = (sql) => sql.replace(/\s+/g, ' ').trim();
const expected = normalize(schema.replace(/^\s*--[^\n]*$/gm, ''));

describe('D1 schema copy buttons', () => {
    it.each([
        ['SystemSettings', SystemSettings, { settings: { storageType: 'kv' } }, 'Copy schema SQL'],
        ['MigrationModal', MigrationModal, { show: true }, 'Copy SQL script'],
    ])('copies only SQL statements from %s', async (_name, component, props, label) => {
        copyTextToClipboard.mockClear();
        const wrapper = mount(component, { props, ...options() });
        try {
            const button = wrapper.findAll('button').find((item) => item.text() === label);
            expect(button).toBeDefined();
            await button.trigger('click');
            await flushPromises();
            expect(copyTextToClipboard).toHaveBeenCalledTimes(1);
            const [sql] = copyTextToClipboard.mock.calls[0];
            expect(sql).not.toMatch(/^\s*--/m);
            expect(normalize(sql)).toBe(expected);
            expect(sql.match(/CREATE TABLE IF NOT EXISTS/g)).toHaveLength(5);
            expect(sql.match(/CREATE INDEX IF NOT EXISTS/g)).toHaveLength(5);
        } finally {
            wrapper.unmount();
        }
    });
});
