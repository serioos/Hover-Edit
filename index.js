// Hover Edit 2.0.0 — Main Entrypoint & Event Coordinator
// https://github.com/serioos/Hover-Edit

import {
    INTERACTIVE_IN_TEXT,
    KEEP_EDITING_SELECTORS,
    LOG,
    TIMING,
    VERSION,
} from './src/constants.js';
import { isAutoSaveEditsEnabled, onEvent } from './src/st-api.js';
import {
    buildSettingsUI,
    cancelCapture,
    cfg,
    getCapturingSlot,
    handleCaptureKeyDown,
    hotkeyMatches,
    isNativeSave,
    loadSettings,
} from './src/settings.js';
import {
    activeEditor,
    caretFromPoint,
    editorState,
    findEditTextarea,
    hoveredMesText,
    hoveredMessage,
    isEditTextarea,
    isEditableElement,
    pointOnWord,
    registerFallbackTextarea,
    waitFor,
} from './src/dom-caret.js';
import { cancelActiveRestore, onEditFinishing } from './src/restore.js';
import {
    actionState,
    cancelPendingDraftPurge,
    copyHovered,
    deleteHovered,
    postFromSendBox,
    refreshMessageTokenCount,
    saveEditAsNewSwipe,
    triggerEdit,
} from './src/actions.js';

let lastX = 0;
let lastY = 0;
let lastDown = null; // { x, y, editorRef }
let lastOutsideSaveAt = 0;

const HOTKEY_ACTIONS = [
    { setting: 'hotkey', canRun: (x, y) => Boolean(hoveredMesText(x, y)), run: () => triggerEdit(lastX, lastY) },
    { setting: 'copyHotkey', canRun: (x, y) => Boolean(hoveredMessage(x, y)), run: () => copyHovered(lastX, lastY) },
    { setting: 'deleteHotkey', canRun: (x, y) => Boolean(hoveredMessage(x, y)), run: () => deleteHovered(lastX, lastY) },
];

/* ------------------------------------------------------------------ */
/* Event handlers                                                      */
/* ------------------------------------------------------------------ */

function isPlainClick(e) {
    if (e.detail === 0) return false;
    return !lastDown || Math.hypot(e.clientX - lastDown.x, e.clientY - lastDown.y) <= TIMING.CLICK_SLOP_PX;
}

function tryClickEdit(e) {
    if (e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || !isPlainClick(e)) return;
    const target = e.target;
    if (!(target instanceof Element) || target.closest(INTERACTIVE_IN_TEXT)) return;
    const mesText = hoveredMesText(e.clientX, e.clientY);
    if (!mesText) return;
    const pos = caretFromPoint(e.clientX, e.clientY);
    if (!pointOnWord(e.clientX, e.clientY, pos)) return;
    triggerEdit(e.clientX, e.clientY, { mesText, pos });
}

function saveOnOutsideClick(e) {
    if (getCapturingSlot() || e.detail === 0 || !isPlainClick(e)) return false;
    if (performance.now() - actionState.editStartedAt < TIMING.OUTSIDE_SAVE_GRACE_MS) return false;

    const ta = activeEditor();
    const target = e.target;
    if (!ta || !(target instanceof Element) || !target.isConnected) return false;

    if (target === ta || lastDown?.editorRef?.deref() === ta) return false;
    if (target.closest(KEEP_EDITING_SELECTORS)) return false;

    const mes = ta.closest('.mes');
    if (mes?.contains(target) && target.closest('textarea, input, select, button, a, summary, .menu_button, [contenteditable="true"]')) {
        return false;
    }

    const doneBtn = mes?.querySelector('.mes_edit_done');
    if (!doneBtn) return false;
    lastOutsideSaveAt = performance.now();
    doneBtn.click();
    return true;
}

function handleEditorKey(e) {
    const ta = e.target;
    const mes = ta.closest('.mes');
    if (!mes || e.isComposing) return false;
    const c = cfg();
    if (!c.enabled) return false;

    // Custom save hotkey (when not bound to SillyTavern's native Ctrl/Cmd + Enter)
    if (!e.repeat && !isNativeSave(c.saveHotkey) && hotkeyMatches(e, c.saveHotkey)) {
        const doneBtn = mes.querySelector('.mes_edit_done');
        if (doneBtn) {
            e.preventDefault();
            e.stopImmediatePropagation();
            doneBtn.click();
            return true;
        }
    }

    // Save edit as a new swipe
    if (!e.repeat && hotkeyMatches(e, c.swipeHotkey)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        saveEditAsNewSwipe(mes, ta, e);
        return true;
    }

    // Escape: SillyTavern 1.19+ saves on Escape when power_user.auto_save_msg_edits is true,
    // and cancels otherwise. Match that exact reason so caret mapping uses the right text.
    if (!e.repeat && e.key === 'Escape' && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) {
        const reason = isAutoSaveEditsEnabled() ? 'save' : 'cancel';
        onEditFinishing(mes, ta, reason, e, cfg).catch((err) => console.warn(LOG, err));
        return false;
    }

    // SillyTavern's native Ctrl/Cmd + Enter save
    if (!e.repeat && e.key === 'Enter' && (e.ctrlKey !== e.metaKey) && !e.altKey && !e.shiftKey) {
        onEditFinishing(mes, ta, 'save', e, cfg).catch((err) => console.warn(LOG, err));
        return false;
    }

    return false;
}

function onKeyDown(e) {
    if (handleCaptureKeyDown(e)) return;
    if (!cfg().enabled) return;

    if (e.target?.id === 'send_textarea' && e.isTrusted && !e.repeat && !e.isComposing
        && hotkeyMatches(e, cfg().postHotkey) && postFromSendBox(e)) {
        return;
    }

    if (isEditTextarea(e.target) && handleEditorKey(e)) return;
    if (e.repeat || !e.isTrusted || e.isComposing) return;

    const action = HOTKEY_ACTIONS.find((a) => hotkeyMatches(e, cfg()[a.setting]));
    if (!action) return;

    const hk = cfg()[action.setting];
    const hasModifier = hk.ctrl || hk.alt || hk.meta;
    if (!hasModifier && isEditableElement(e.target)) return;
    if (!action.canRun(lastX, lastY)) return;

    e.preventDefault();
    e.stopPropagation();
    action.run();
}

function onPointerMove(e) {
    lastX = e.clientX;
    lastY = e.clientY;
}

function onPointerDown(e) {
    lastX = e.clientX;
    lastY = e.clientY;
    if (e.button === 0) {
        lastDown = {
            x: e.clientX,
            y: e.clientY,
            editorRef: isEditTextarea(e.target) && typeof WeakRef === 'function' ? new WeakRef(e.target) : null,
        };
    }
    if (getCapturingSlot() && !e.target?.closest?.('.hover_edit_hotkey_btn')) {
        cancelCapture();
    }
    if (editorState.activeHl && e.target === editorState.activeHl.ta) {
        editorState.activeHl = null;
    }
}

function onDblClick(e) {
    const c = cfg();
    if (!e.isTrusted || !c.enabled || !c.clickToEdit || !c.clickNeedsDouble) return;
    if (performance.now() - lastOutsideSaveAt < TIMING.DOUBLE_AFTER_SAVE_MS) return;
    tryClickEdit(e);
}

function onClickCapture(e) {
    const c = cfg();
    if (!c.enabled) return;
    const target = e.target;
    if (!(target instanceof Element)) return;

    const btn = target.closest('.mes_edit_done, .mes_edit_cancel, .mes_edit_delete, .mes_edit');
    if (btn) {
        if (btn.classList.contains('mes_edit_delete')) {
            editorState.currentEditor = null;
            return;
        }
        if (actionState.internalFinish || actionState.internalEditClick) return;

        if (!btn.classList.contains('mes_edit')) {
            const mes = btn.closest('.mes');
            const textarea = findEditTextarea(mes);
            if (!textarea) return;
            const reason = btn.classList.contains('mes_edit_cancel') ? 'cancel' : 'save';
            onEditFinishing(mes, textarea, reason, e, cfg).catch((err) => console.warn(LOG, err));
            return;
        }

        // User clicked SillyTavern's own edit button: invalidate stale restoration and capture baseline.
        cancelActiveRestore();
        actionState.editStartedAt = performance.now();
        const mes = btn.closest('.mes');
        if (!mes) return;
        const existing = new Set(mes.querySelectorAll('.mes_text textarea'));
        waitFor(mes, () => {
            let ta = findEditTextarea(mes);
            if (!ta) {
                for (const t of mes.querySelectorAll('.mes_text textarea')) {
                    if (!existing.has(t)) {
                        registerFallbackTextarea(t);
                        ta = t;
                        break;
                    }
                }
            }
            if (!ta) return null;
            actionState.editStartedAt = performance.now();
            if (!editorState.originalEditValues.has(ta)) {
                editorState.originalEditValues.set(ta, ta.value);
            }
            return ta;
        }, TIMING.EDITOR_OPEN_TIMEOUT_MS).catch((err) => console.warn(LOG, 'could not capture edit baseline', err));
        return;
    }

    if (!e.isTrusted) return;
    if (c.saveOnOutsideClick && saveOnOutsideClick(e)) return;
    if (c.clickToEdit && !c.clickNeedsDouble) tryClickEdit(e);
}

function onMessageEdited(mesId) {
    if (!cfg().enabled) return;
    const id = Number(mesId);
    if (!Number.isInteger(id) || id < 0) return;
    Promise.resolve().then(() => refreshMessageTokenCount(id));
}

function onChatChanged() {
    cancelActiveRestore();
    cancelPendingDraftPurge();
    editorState.currentEditor = null;
    editorState.activeHl = null;
}

/* ------------------------------------------------------------------ */
/* Dynamic listener management (zero overhead when disabled)           */
/* ------------------------------------------------------------------ */

const attached = {
    keyOrPointer: false,
    click: false,
    pointerMove: false,
    dblClick: false,
    offEdited: null,
    offChatChanged: null,
};

function syncListeners() {
    const c = cfg();
    const needKeyOrPointer = Boolean(c.enabled || getCapturingSlot());
    const needClick = Boolean(c.enabled);
    const needPointerMove = Boolean(c.enabled);
    const needDblClick = Boolean(c.enabled && c.clickToEdit && c.clickNeedsDouble);

    if (needKeyOrPointer !== attached.keyOrPointer) {
        if (needKeyOrPointer) {
            window.addEventListener('keydown', onKeyDown, true);
            document.addEventListener('pointerdown', onPointerDown, true);
        } else {
            window.removeEventListener('keydown', onKeyDown, true);
            document.removeEventListener('pointerdown', onPointerDown, true);
        }
        attached.keyOrPointer = needKeyOrPointer;
    }

    if (needClick !== attached.click) {
        if (needClick) document.addEventListener('click', onClickCapture, true);
        else document.removeEventListener('click', onClickCapture, true);
        attached.click = needClick;
    }

    if (needPointerMove !== attached.pointerMove) {
        if (needPointerMove) document.addEventListener('pointermove', onPointerMove, { passive: true });
        else document.removeEventListener('pointermove', onPointerMove);
        attached.pointerMove = needPointerMove;
    }

    if (needDblClick !== attached.dblClick) {
        if (needDblClick) document.addEventListener('dblclick', onDblClick, true);
        else document.removeEventListener('dblclick', onDblClick, true);
        attached.dblClick = needDblClick;
    }

    if (c.enabled && !attached.offEdited) {
        attached.offEdited = onEvent('MESSAGE_EDITED', onMessageEdited);
        attached.offChatChanged = onEvent('CHAT_CHANGED', onChatChanged);
    } else if (!c.enabled && attached.offEdited) {
        attached.offEdited();
        attached.offChatChanged?.();
        attached.offEdited = null;
        attached.offChatChanged = null;
        cancelActiveRestore();
        cancelPendingDraftPurge();
    }
}

/* ------------------------------------------------------------------ */
/* Bootstrap                                                           */
/* ------------------------------------------------------------------ */

jQuery(() => {
    loadSettings();
    buildSettingsUI(syncListeners);
    syncListeners();
    console.log(LOG, `v${VERSION} loaded`);
});
