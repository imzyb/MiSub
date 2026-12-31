import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { createPinia } from 'pinia';
import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import ProfileModal from '../../src/components/modals/ProfileModal.vue';
import { createI18n } from '../../src/i18n/index.js';

const execFileAsync = promisify(execFile);
const isTimezoneChild = process.env.MISUB_PROFILE_TIMEZONE_CHILD === '1';
const timezoneCases = [
    ['UTC', 0, '2026-12-31T23:59:59.999Z'],
    ['America/Los_Angeles', 480, '2027-01-01T07:59:59.999Z'],
    ['Asia/Shanghai', -480, '2026-12-31T15:59:59.999Z'],
    ['Pacific/Auckland', -780, '2026-12-31T10:59:59.999Z'],
];
const wrappers = [];

function mountProfile(expiresAt) {
    const wrapper = mount(ProfileModal, {
        props: {
            show: true,
            isNew: false,
            profile: {
                id: 'profile-1',
                name: 'Profile',
                expiresAt,
                subscriptions: [],
                manualNodes: [],
                subProfiles: [],
            },
            allSubscriptions: [],
            allManualNodes: [],
        },
        global: {
            plugins: [createI18n(), createPinia()],
            stubs: {
                Modal: {
                    template:
                        '<div><slot name="body" /><button data-test="confirm" @click="$emit(\'confirm\')">Confirm</button></div>',
                },
                ProfileForm: {
                    props: ['localProfile'],
                    template:
                        '<input data-test="expires" type="date" v-model="localProfile.expiresAt" />',
                },
                SubscriptionSelector: true,
                SubProfileSelector: true,
                NodeSelector: true,
            },
        },
    });
    wrappers.push(wrapper);
    return wrapper;
}

function localEndOfDay(value) {
    const [year, month, day] = value.split('-').map(Number);
    return new Date(year, month - 1, day, 23, 59, 59, 999).toISOString();
}

async function saveProfile(wrapper) {
    await wrapper.get('[data-test="confirm"]').trigger('click');
    return wrapper.emitted('save').at(-1)[0];
}

afterEach(() => {
    wrappers.splice(0).forEach((wrapper) => wrapper.unmount());
});

if (!isTimezoneChild) {
    describe('ProfileModal expiration in fixed-TZ subprocesses', () => {
        it.each(timezoneCases)(
            'preserves dates in %s',
            async (timeZone) => {
                // TZ is fixed before Node and the Vitest worker start. Runtime TZ
                // assignment inside a Vitest worker does not reliably affect Date.
                const { stdout } = await execFileAsync(
                    process.execPath,
                    [
                        resolve('node_modules/vitest/vitest.mjs'),
                        'run',
                        'tests/unit/profile-expiration-timezone.test.js',
                        '--maxWorkers=1',
                        '--no-file-parallelism',
                    ],
                    {
                        cwd: process.cwd(),
                        env: { ...process.env, TZ: timeZone, MISUB_PROFILE_TIMEZONE_CHILD: '1' },
                        timeout: 60000,
                        maxBuffer: 1024 * 1024,
                    }
                ).catch((error) => {
                    throw new Error(`${timeZone}\n${error.stdout || ''}\n${error.stderr || ''}`, {
                        cause: error,
                    });
                });
                expect(stdout).toContain('10 passed');
            },
            65000
        );
    });
} else {
    describe(`ProfileModal expiration under ${process.env.TZ}`, () => {
        it('uses the expected real timezone and ISO end of day', () => {
            const [, offset, iso] = timezoneCases.find(([zone]) => zone === process.env.TZ);
            expect(new Date(2026, 11, 31).getTimezoneOffset()).toBe(offset);
            expect(localEndOfDay('2026-12-31')).toBe(iso);
        });

        it.each(['2026-12-31', '2026-03-08', '2026-11-01'])(
            'saves date-only input %s at local end of day',
            async (date) => {
                const wrapper = mountProfile(date);
                expect(wrapper.get('[data-test="expires"]').element.value).toBe(date);
                expect((await saveProfile(wrapper)).expiresAt).toBe(localEndOfDay(date));
            }
        );

        it.each(['2026-12-31', '2026-03-08', '2026-11-01'])(
            'keeps saved ISO date %s stable over repeated edits',
            async (date) => {
                const iso = localEndOfDay(date);
                const wrapper = mountProfile(iso);
                for (let edit = 0; edit < 3; edit += 1) {
                    expect(wrapper.get('[data-test="expires"]').element.value).toBe(date);
                    const saved = await saveProfile(wrapper);
                    expect(saved.expiresAt).toBe(iso);
                    await wrapper.setProps({ profile: { ...saved } });
                }
            }
        );

        it('loads an ISO instant using local calendar fields across UTC midnight', async () => {
            const instant = new Date('2026-12-31T23:30:00.000Z');
            const date = [
                String(instant.getFullYear()).padStart(4, '0'),
                String(instant.getMonth() + 1).padStart(2, '0'),
                String(instant.getDate()).padStart(2, '0'),
            ].join('-');
            const wrapper = mountProfile(instant.toISOString());
            expect(wrapper.get('[data-test="expires"]').element.value).toBe(date);
            expect((await saveProfile(wrapper)).expiresAt).toBe(localEndOfDay(date));
        });

        it('saves a changed date and allows clearing expiration', async () => {
            const wrapper = mountProfile(localEndOfDay('2026-12-31'));
            await wrapper.get('[data-test="expires"]').setValue('2027-01-02');
            expect((await saveProfile(wrapper)).expiresAt).toBe(localEndOfDay('2027-01-02'));
            await wrapper.get('[data-test="expires"]').setValue('');
            expect((await saveProfile(wrapper)).expiresAt).toBe('');
        });

        it('clears invalid stored ISO values before saving', async () => {
            const wrapper = mountProfile('invalid-date');
            expect(wrapper.get('[data-test="expires"]').element.value).toBe('');
            expect((await saveProfile(wrapper)).expiresAt).toBe('');
        });
    });
}
