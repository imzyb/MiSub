import { nextTick, onUnmounted, watch } from 'vue';

const modalStack = [];
let scrollLockCount = 0;
let previousOverflow = '';
let previousPaddingRight = '';

const FOCUSABLE_SELECTOR = [
    'a[href]',
    'button:not([disabled])',
    'input:not([disabled])',
    'select:not([disabled])',
    'textarea:not([disabled])',
    '[tabindex]:not([tabindex="-1"])',
].join(', ');

function isFocusableVisible(element) {
    if (element.matches(':disabled, [tabindex="-1"], input[type="hidden"]')) return false;
    for (let current = element; current; current = current.parentElement) {
        const style = window.getComputedStyle(current);
        if (
            current.hidden ||
            current.inert ||
            current.getAttribute('aria-hidden') === 'true' ||
            style.display === 'none' ||
            style.visibility === 'hidden' ||
            style.visibility === 'collapse'
        )
            return false;
    }
    return true;
}

function getFocusableElements(panel) {
    return panel
        ? Array.from(panel.querySelectorAll(FOCUSABLE_SELECTOR)).filter(isFocusableVisible)
        : [];
}

function getInitialFocusElement(panel) {
    const focusable = getFocusableElements(panel);
    return (
        focusable.find((element) => !element.hasAttribute('data-modal-close')) ||
        focusable[0] ||
        panel
    );
}

function lockBodyScroll() {
    if (scrollLockCount === 0) {
        previousOverflow = document.body.style.overflow;
        previousPaddingRight = document.body.style.paddingRight;
        document.body.style.overflow = 'hidden';
    }
    scrollLockCount += 1;
}

function unlockBodyScroll() {
    scrollLockCount = Math.max(0, scrollLockCount - 1);
    if (scrollLockCount === 0) {
        document.body.style.overflow = previousOverflow;
        document.body.style.paddingRight = previousPaddingRight;
        previousOverflow = '';
        previousPaddingRight = '';
    }
}

function handleKeydown(event) {
    const activeModal = modalStack[modalStack.length - 1];
    if (!activeModal) return;

    if (event.key === 'Escape') {
        event.preventDefault();
        activeModal.onEscape();
        return;
    }

    if (event.key !== 'Tab') return;

    const focusable = getFocusableElements(activeModal.getPanel());
    if (!focusable.length) {
        event.preventDefault();
        activeModal.getPanel()?.focus();
        return;
    }

    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
    }
}

function activateModal(entry) {
    const existingIndex = modalStack.indexOf(entry);
    if (existingIndex !== -1) modalStack.splice(existingIndex, 1);
    modalStack.push(entry);
    lockBodyScroll();
    window.addEventListener('keydown', handleKeydown);
    nextTick(() => {
        if (modalStack[modalStack.length - 1] !== entry) return;
        getInitialFocusElement(entry.getPanel())?.focus();
    });
}

function deactivateModal(entry) {
    const index = modalStack.indexOf(entry);
    if (index === -1) return;
    modalStack.splice(index, 1);
    unlockBodyScroll();
    if (modalStack.length === 0) window.removeEventListener('keydown', handleKeydown);
}

export function useModalFocus({ show, getPanel, onEscape, onCloseFocus }) {
    const entry = { getPanel, onEscape };
    let previouslyFocused = null;
    let active = false;

    const setActive = async (value) => {
        if (value && !active) {
            previouslyFocused = document.activeElement;
            active = true;
            activateModal(entry);
        } else if (!value && active) {
            active = false;
            deactivateModal(entry);
            if (previouslyFocused && typeof previouslyFocused.focus === 'function') {
                if (onCloseFocus) onCloseFocus(previouslyFocused);
                else if (previouslyFocused.isConnected) previouslyFocused.focus();
                previouslyFocused = null;
            }
        }
    };

    watch(show, setActive, { immediate: true });
    onUnmounted(() => {
        if (active) {
            active = false;
            deactivateModal(entry);
        }
        previouslyFocused = null;
    });

    return { getFocusableElements: () => getFocusableElements(getPanel()) };
}
