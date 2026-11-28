// Hover Edit 2.0.0 — Constants & Defaults

export const MODULE = 'hover_edit';
export const LOG = '[Hover Edit]';
export const VERSION = '2.0.0';

export const HOTKEY_DEFAULTS = Object.freeze({
    edit: Object.freeze({ code: 'KeyE', ctrl: false, alt: true, shift: false, meta: false }),
    copy: Object.freeze({ code: 'KeyC', ctrl: false, alt: true, shift: false, meta: false }),
    delete: Object.freeze({ code: 'Delete', ctrl: false, alt: true, shift: false, meta: false }),
    save: Object.freeze({ code: 'KeyW', ctrl: false, alt: true, shift: false, meta: false }),
    swipe: Object.freeze({ code: 'KeyQ', ctrl: false, alt: true, shift: false, meta: false }),
    post: Object.freeze({ code: 'Enter', ctrl: false, alt: true, shift: false, meta: false }),
});

export const HOTKEY_SLOTS = Object.freeze({
    edit: Object.freeze({
        setting: 'hotkey',
        def: HOTKEY_DEFAULTS.edit,
        btn: '#hover_edit_hotkey_btn',
        reset: '#hover_edit_reset_btn',
        name: 'edit',
        needsModifierInInput: false,
    }),
    copy: Object.freeze({
        setting: 'copyHotkey',
        def: HOTKEY_DEFAULTS.copy,
        btn: '#hover_edit_copy_hotkey_btn',
        reset: '#hover_edit_copy_reset_btn',
        name: 'copy',
        needsModifierInInput: false,
    }),
    delete: Object.freeze({
        setting: 'deleteHotkey',
        def: HOTKEY_DEFAULTS.delete,
        btn: '#hover_edit_delete_hotkey_btn',
        reset: '#hover_edit_delete_reset_btn',
        name: 'delete',
        needsModifierInInput: false,
    }),
    save: Object.freeze({
        setting: 'saveHotkey',
        def: HOTKEY_DEFAULTS.save,
        btn: '#hover_edit_save_hotkey_btn',
        reset: '#hover_edit_save_reset_btn',
        name: 'save',
        needsModifierInInput: true,
    }),
    swipe: Object.freeze({
        setting: 'swipeHotkey',
        def: HOTKEY_DEFAULTS.swipe,
        btn: '#hover_edit_swipe_hotkey_btn',
        reset: '#hover_edit_swipe_reset_btn',
        name: 'save as new swipe',
        needsModifierInInput: true,
    }),
    post: Object.freeze({
        setting: 'postHotkey',
        def: HOTKEY_DEFAULTS.post,
        btn: '#hover_edit_post_hotkey_btn',
        reset: '#hover_edit_post_reset_btn',
        name: 'post as character',
        needsModifierInInput: true,
    }),
});

export const DEFAULT_SETTINGS = Object.freeze({
    enabled: true,
    alignCaret: true,          // scroll the chat so the caret ends up under the mouse
    scrollOnDone: true,        // after an edit is saved or canceled, scroll to where the caret was
    highlight: true,           // highlight the word at the caret (entering, saving, canceling)
    reopenCollapsed: true,     // after an edit, reopen a collapsed <details> block that holds the caret
    clickToEdit: true,         // click a word in a message to edit it (same as the edit hotkey)
    clickNeedsDouble: true,    // ...but only on a double click
    saveOnOutsideClick: true,  // click outside the message editor to save the edit
    confirmDelete: true,       // ask before the delete hotkey removes a message
    hotkey: { ...HOTKEY_DEFAULTS.edit },
    saveHotkey: { ...HOTKEY_DEFAULTS.save },
    copyHotkey: { ...HOTKEY_DEFAULTS.copy },
    deleteHotkey: { ...HOTKEY_DEFAULTS.delete },
    swipeHotkey: { ...HOTKEY_DEFAULTS.swipe },
    postHotkey: { ...HOTKEY_DEFAULTS.post },
});

export const TIMING = Object.freeze({
    CLICK_SLOP_PX: 5,
    OUTSIDE_SAVE_GRACE_MS: 400,
    DOUBLE_AFTER_SAVE_MS: 500,
    TOKEN_COUNT_WAIT_MS: 150,
    EDITOR_OPEN_TIMEOUT_MS: 1500,
    EDITOR_CLOSE_TIMEOUT_MS: 5000,
    RESTORE_QUIET_MS: 450,     // keep guarding until layout/DOM/scroll is quiet for this long
    RESTORE_MAX_MS: 2500,      // hard upper bound so restoration never lingers indefinitely
    SELF_SCROLL_WINDOW_MS: 80, // ignore scroll events caused by our own scrollTo within this window
    SCROLL_DRIFT_TOLERANCE_PX: 2,
});

// Elements inside a message with native interactive behavior: never trigger click-to-edit on them.
export const INTERACTIVE_IN_TEXT = [
    'a', 'button', 'input', 'select', 'textarea', 'summary', 'label',
    'img', 'video', 'audio', 'canvas', 'iframe', 'svg',
    '[onclick]', '[role="button"]', '[contenteditable="true"]',
    '.code-copy', '.mes_img_container',
].join(', ');

// Elements where clicking never counts as "outside the editor".
export const KEEP_EDITING_SELECTORS = [
    '.mes_buttons', '.mes_edit_buttons', '.extraMesButtons', '.hover_edit_settings',
    'dialog', '.popup', '#toast-container', '.swal2-container',
    '.ui-dialog', '.ui-autocomplete', '.select2-container', '.select2-dropdown',
].join(', ');

// Elements inside .mes_text whose textContent is non-visible code/metadata (e.g. from formatting extensions).
export const NON_VISIBLE_TAGS = new Set(['STYLE', 'SCRIPT', 'NOSCRIPT', 'TEMPLATE']);

export const MODIFIER_CODES = new Set([
    'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight',
    'ShiftLeft', 'ShiftRight', 'MetaLeft', 'MetaRight',
]);

export const NON_BINDABLE_CODES = new Set([
    'CapsLock', 'NumLock', 'ScrollLock', 'Pause', 'ContextMenu', 'PrintScreen',
]);

export const KEY_LABELS = Object.freeze({
    Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']',
    Backslash: '\\', Semicolon: ';', Quote: '\'', Comma: ',', Period: '.', Slash: '/',
    ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
});
