import { readFile } from 'node:fs/promises';
import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('vue-router', () => ({
    useRoute: () => ({ query: {}, path: '/settings' }),
}));

vi.mock('../../src/i18n/index.js', () => ({
    useI18n: () => ({ t: (key) => key }),
}));

vi.mock('../../src/composables/useSettingsLogic.js', () => ({
    useSettingsLogic: () => ({
        settings: {},
        disguiseConfig: {},
        isLoading: false,
        isSaving: false,
        showMigrationModal: false,
        restartCountdown: 3,
        hasWhitespace: false,
        isStorageTypeValid: true,
        loadSettings: vi.fn(),
        handleSave: vi.fn(),
        handleMigrationSuccess: vi.fn(),
        handleReset: vi.fn(),
        exportBackup: vi.fn(),
        importBackup: vi.fn(),
    }),
}));

import SettingsView from '../../src/views/SettingsView.vue';
import SettingsPanel from '../../src/components/modals/SettingsPanel.vue';

const read = (path) => readFile(new URL(path, import.meta.url), 'utf8');
const components = [
    ['SettingsView.vue', SettingsView, '../../src/views/SettingsView.vue'],
    ['SettingsPanel.vue', SettingsPanel, '../../src/components/modals/SettingsPanel.vue'],
];
const wrappers = [];

afterEach(() => {
    wrappers.splice(0).forEach((wrapper) => wrapper.unmount());
    vi.restoreAllMocks();
});

describe('settings reload event handlers', () => {
    it.each(components)(
        '%s delegates reload to a setup-scope function',
        async (_name, _component, path) => {
            const source = await read(path);
            expect(source).toMatch(/@reload-now="[a-zA-Z_$][\w$]*"/);
            expect(source).not.toMatch(/@reload-now="\(\) => window\.location\.reload\(\)"/);
        }
    );

    it.each(components)('%s reloads once when reload-now is clicked', async (_name, component) => {
        const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => {});
        const wrapper = mount(component, {
            global: {
                // Reproduce application globalProperties without window. The
                // template must resolve the browser global through setup scope.
                stubs: {
                    SettingsContent: {
                        emits: ['reload-now'],
                        template:
                            '<button data-test="reload" @click="$emit(\'reload-now\')">立即刷新</button>',
                    },
                    MigrationModal: true,
                },
            },
        });
        wrappers.push(wrapper);
        expect(reload).not.toHaveBeenCalled();
        await wrapper.get('[data-test="reload"]').trigger('click');
        expect(reload).toHaveBeenCalledTimes(1);
    });
});
