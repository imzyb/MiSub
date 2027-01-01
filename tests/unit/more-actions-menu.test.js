import { afterEach, describe, expect, it, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import MoreActionsMenu from '../../src/components/shared/MoreActionsMenu.vue';

const wrappers = [];
function render(props = {}) {
    const wrapper = mount(MoreActionsMenu, {
        attachTo: document.body,
        props,
        slots: {
            menu: '<button>First</button><button disabled>Disabled</button><button>Last</button>',
        },
    });
    wrappers.push(wrapper);
    return wrapper;
}
afterEach(() => {
    wrappers.splice(0).forEach((wrapper) => wrapper.unmount());
    vi.restoreAllMocks();
});

describe('more actions menu', () => {
    it('uses a scope-specific accessible name and a non-submit trigger', () => {
        const wrapper = render({ label: 'Airport A actions' });
        expect(wrapper.get('button').attributes('aria-label')).toBe('Airport A actions');
        expect(wrapper.get('button').attributes('type')).toBe('button');
    });

    it('navigates enabled items with arrows, Home and End and restores focus on Escape', async () => {
        const wrapper = render();
        await wrapper.get('button').trigger('keydown', { key: 'ArrowDown' });
        await nextTick();
        const items = wrapper.findAll('[role="menu"] button');
        expect(document.activeElement).toBe(items[0].element);
        await items[0].trigger('keydown', { key: 'ArrowDown' });
        expect(document.activeElement).toBe(items[2].element);
        await items[2].trigger('keydown', { key: 'ArrowDown' });
        expect(document.activeElement).toBe(items[0].element);
        await items[0].trigger('keydown', { key: 'ArrowUp' });
        expect(document.activeElement).toBe(items[2].element);
        await items[2].trigger('keydown', { key: 'Home' });
        expect(document.activeElement).toBe(items[0].element);
        await items[0].trigger('keydown', { key: 'End' });
        expect(document.activeElement).toBe(items[2].element);
        await items[2].trigger('keydown', { key: 'Escape' });
        expect(wrapper.find('[role="menu"]').exists()).toBe(false);
        expect(document.activeElement).toBe(wrapper.get('button').element);
    });

    it('opens at the last enabled item with ArrowUp', async () => {
        const wrapper = render();
        await wrapper.get('button').trigger('keydown', { key: 'ArrowUp' });
        await nextTick();
        expect(document.activeElement.textContent).toBe('Last');
    });

    it('keeps a teleported menu above a trigger near the viewport bottom', async () => {
        const wrapper = render({ teleportToBody: true });
        vi.spyOn(wrapper.element, 'getBoundingClientRect').mockReturnValue({
            top: 710,
            bottom: 754,
            right: 100,
            left: 56,
        });
        await wrapper.get('button').trigger('click');
        await nextTick();
        const menu = document.querySelector('[role="menu"]');
        expect(parseFloat(menu.style.maxHeight)).toBeLessThanOrEqual(694);
        expect(menu.style.bottom).not.toBe('');
        expect(menu.style.overflowY).toBe('auto');
    });
});
