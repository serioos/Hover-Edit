// Hover Edit 2.0.0 — Settings, Hotkey Formatting & Settings Drawer UI

import {
    DEFAULT_SETTINGS,
    HOTKEY_DEFAULTS,
    HOTKEY_SLOTS,
    KEY_LABELS,
    MODULE,
    MODIFIER_CODES,
    NON_BINDABLE_CODES,
} from './constants.js';
import { getExtensionSettings, saveSettingsDebounced } from './st-api.js';

const RE_FN_KEY = /^F(?:[1-9]|1[0-9]|2[0-4])$/;

let capturingSlot = null; // null | 'edit' | 'copy' | 'delete' | 'save' | 'swipe' | 'post'
let onSettingsChanged = () => {};

function sanitizeHotkey(raw, def) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ...def };
    if (typeof raw.code !== 'string' || !raw.code || raw.code === 'Unidentified') return { ...def };
    return {
        code: raw.code,
        ctrl: Boolean(raw.ctrl),
        alt: Boolean(raw.alt),
        shift: Boolean(raw.shift),
        meta: Boolean(raw.meta),
    };
}

function hotkeysEqual(a, b) {
    return a.code === b.code
        && a.ctrl === b.ctrl
        && a.alt === b.alt
        && a.shift === b.shift
        && a.meta === b.meta;
}

export function loadSettings() {
    const ext = getExtensionSettings();
    const saved = ext[MODULE] && typeof ext[MODULE] === 'object' && !Array.isArray(ext[MODULE])
        ? ext[MODULE]
        : {};
    const s = Object.assign({}, DEFAULT_SETTINGS, saved);
    for (const slot of Object.values(HOTKEY_SLOTS)) {
        s[slot.setting] = sanitizeHotkey(saved[slot.setting], slot.def);
    }
    ext[MODULE] = s;
    return s;
}

export function cfg() {
    return getExtensionSettings()[MODULE];
}

export function getCapturingSlot() {
    return capturingSlot;
}

export function cancelCapture() {
    if (!capturingSlot) return false;
    capturingSlot = null;
    onSettingsChanged();
    refreshHotkeyButtons();
    return true;
}

function keyLabel(code) {
    if (KEY_LABELS[code]) return KEY_LABELS[code];
    return String(code).replace(/^Key/, '').replace(/^Digit/, '');
}

function hotkeyLabel(hk) {
    const parts = [];
    if (hk.ctrl) parts.push('Ctrl');
    if (hk.alt) parts.push('Alt');
    if (hk.shift) parts.push('Shift');
    if (hk.meta) parts.push('Meta');
    parts.push(keyLabel(hk.code));
    return parts.join(' + ');
}

export function hotkeyMatches(e, hk) {
    return e.code === hk.code
        && e.ctrlKey === hk.ctrl
        && e.altKey === hk.alt
        && e.shiftKey === hk.shift
        && e.metaKey === hk.meta;
}

export function isNativeSave(hk) {
    return hk.code === 'Enter' && (hk.ctrl !== hk.meta) && !hk.alt && !hk.shift;
}

export function handleCaptureKeyDown(e) {
    if (!capturingSlot) return false;
    e.preventDefault();
    e.stopImmediatePropagation();

    if (!e.code || e.code === 'Unidentified' || MODIFIER_CODES.has(e.code) || NON_BINDABLE_CODES.has(e.code)) {
        return true;
    }

    if (e.code === 'Escape') {
        cancelCapture();
        return true;
    }

    if (e.code === 'Tab' && !e.ctrlKey && !e.altKey && !e.metaKey) {
        window.toastr?.warning('Tab cannot be bound without Ctrl, Alt or Meta.', 'Hover Edit');
        return true;
    }

    const slot = HOTKEY_SLOTS[capturingSlot];
    if (slot.needsModifierInInput && !e.ctrlKey && !e.altKey && !e.metaKey && !RE_FN_KEY.test(e.code)) {
        window.toastr?.warning('Hotkeys used while editing need Ctrl, Alt or Meta (or a non-typing key like F2).', 'Hover Edit');
        return true;
    }

    const clash = Object.entries(HOTKEY_SLOTS)
        .find(([key, other]) => key !== capturingSlot && hotkeyMatches(e, cfg()[other.setting]));
    if (clash) {
        window.toastr?.warning(`That combination is already used for the ${clash[1].name} hotkey.`, 'Hover Edit');
        return true;
    }

    cfg()[slot.setting] = {
        code: e.code,
        ctrl: e.ctrlKey,
        alt: e.altKey,
        shift: e.shiftKey,
        meta: e.metaKey,
    };
    capturingSlot = null;
    onSettingsChanged();
    saveSettingsDebounced();
    refreshHotkeyButtons();
    return true;
}

function refreshHotkeyButtons() {
    const s = cfg();
    for (const [key, slot] of Object.entries(HOTKEY_SLOTS)) {
        const isCap = capturingSlot === key;
        $(slot.btn)
            .text(isCap ? 'Press a key combo… (Esc to cancel)' : hotkeyLabel(s[slot.setting]))
            .toggleClass('capturing', isCap);
    }
    $('#hover_edit_save_note').text(isNativeSave(s.saveHotkey)
        ? `${hotkeyLabel(s.saveHotkey)} is already built into SillyTavern, so Hover Edit leaves the saving to it and only watches it (to scroll back and highlight). Pick another combo and Hover Edit saves the edit itself.`
        : 'Hover Edit saves the edit with this combo while you are typing in a message editor. SillyTavern\'s own Ctrl/Cmd + Enter still works too.');
}

export function buildSettingsUI(syncCallback) {
    onSettingsChanged = syncCallback;

    if ($('.hover_edit_settings').length) {
        refreshHotkeyButtons();
        return;
    }

    const container = $('#extensions_settings2').length
        ? $('#extensions_settings2')
        : $('#extensions_settings');
    if (!container.length) return;

    const html = `
    <div class="hover_edit_settings">
        <div class="inline-drawer">
            <div class="inline-drawer-toggle inline-drawer-header">
                <b>Hover Edit</b>
                <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
            </div>
            <div class="inline-drawer-content">
                <label class="checkbox_label" for="hover_edit_enabled">
                    <input type="checkbox" id="hover_edit_enabled" />
                    <span>Enabled</span>
                </label>
                <label class="checkbox_label" for="hover_edit_align">
                    <input type="checkbox" id="hover_edit_align" />
                    <span>Scroll so the caret lands under the mouse</span>
                </label>
                <label class="checkbox_label" for="hover_edit_scroll_done">
                    <input type="checkbox" id="hover_edit_scroll_done" />
                    <span>After saving or canceling an edit, scroll to where the caret was</span>
                </label>
                <label class="checkbox_label" for="hover_edit_highlight">
                    <input type="checkbox" id="hover_edit_highlight" />
                    <span>Highlight the word at the caret (entering, saving, canceling)</span>
                </label>
                <label class="checkbox_label" for="hover_edit_reopen" title="Messages with collapsible blocks (such as an Internal States block) are re-rendered with them closed after saving. This reopens the block you were editing in.">
                    <input type="checkbox" id="hover_edit_reopen" />
                    <span>After an edit, reopen the collapsed block the caret was in</span>
                </label>
                <hr class="hover_edit_divider" />
                <small class="hover_edit_section_label">Mouse-only use (no hotkeys needed):</small>
                <label class="checkbox_label" for="hover_edit_click_edit" title="Does the same as the edit hotkey, at the word you click. Links, images and buttons inside messages keep working, and dragging to select text does not start an edit.">
                    <input type="checkbox" id="hover_edit_click_edit" />
                    <span>Click a word in a message to edit it</span>
                </label>
                <label class="checkbox_label hover_edit_indent" for="hover_edit_click_double">
                    <input type="checkbox" id="hover_edit_click_double" />
                    <span>Require a double click</span>
                </label>
                <label class="checkbox_label" for="hover_edit_click_save" title="Clicking anywhere outside the message editor presses its save (checkmark) button. Use the X button or Esc to cancel instead.">
                    <input type="checkbox" id="hover_edit_click_save" />
                    <span>Click outside the editor to save the edit</span>
                </label>
                <hr class="hover_edit_divider" />
                <div class="hover_edit_hotkey_group">
                    <small>Edit hotkey (hover a message, then press it):</small>
                    <div class="hover_edit_hotkey_row">
                        <div id="hover_edit_hotkey_btn" class="menu_button hover_edit_hotkey_btn" role="button" tabindex="0"></div>
                        <div id="hover_edit_reset_btn" class="menu_button" role="button" tabindex="0" title="Reset to ${hotkeyLabel(HOTKEY_DEFAULTS.edit)}">Reset</div>
                    </div>
                    <small class="hover_edit_hint">
                        Keys without Ctrl/Alt/Meta are ignored while you're typing in a text box.
                    </small>
                </div>
                <div class="hover_edit_hotkey_group">
                    <small>Copy hotkey (hover a message, then press it to copy the whole message):</small>
                    <div class="hover_edit_hotkey_row">
                        <div id="hover_edit_copy_hotkey_btn" class="menu_button hover_edit_hotkey_btn" role="button" tabindex="0"></div>
                        <div id="hover_edit_copy_reset_btn" class="menu_button" role="button" tabindex="0" title="Reset to ${hotkeyLabel(HOTKEY_DEFAULTS.copy)}">Reset</div>
                    </div>
                </div>
                <div class="hover_edit_hotkey_group">
                    <small>Delete hotkey (hover a message, then press it to delete it):</small>
                    <div class="hover_edit_hotkey_row">
                        <div id="hover_edit_delete_hotkey_btn" class="menu_button hover_edit_hotkey_btn" role="button" tabindex="0"></div>
                        <div id="hover_edit_delete_reset_btn" class="menu_button" role="button" tabindex="0" title="Reset to ${hotkeyLabel(HOTKEY_DEFAULTS.delete)}">Reset</div>
                    </div>
                    <label class="checkbox_label" for="hover_edit_confirm_delete" title="When off, the delete hotkey removes the message right away, without any prompt.">
                        <input type="checkbox" id="hover_edit_confirm_delete" />
                        <span>Ask for confirmation before deleting</span>
                    </label>
                </div>
                <div class="hover_edit_hotkey_group">
                    <small>Save hotkey (while editing a message):</small>
                    <div class="hover_edit_hotkey_row">
                        <div id="hover_edit_save_hotkey_btn" class="menu_button hover_edit_hotkey_btn" role="button" tabindex="0"></div>
                        <div id="hover_edit_save_reset_btn" class="menu_button" role="button" tabindex="0" title="Reset to ${hotkeyLabel(HOTKEY_DEFAULTS.save)}">Reset</div>
                    </div>
                    <small id="hover_edit_save_note" class="hover_edit_hint"></small>
                </div>
                <div class="hover_edit_hotkey_group">
                    <small>Save as new swipe hotkey (while editing a character message):</small>
                    <div class="hover_edit_hotkey_row">
                        <div id="hover_edit_swipe_hotkey_btn" class="menu_button hover_edit_hotkey_btn" role="button" tabindex="0"></div>
                        <div id="hover_edit_swipe_reset_btn" class="menu_button" role="button" tabindex="0" title="Reset to ${hotkeyLabel(HOTKEY_DEFAULTS.swipe)}">Reset</div>
                    </div>
                    <small class="hover_edit_hint">Adds your edited text as a new swipe of the same message and switches to it. The swipe you were editing stays as it was.</small>
                </div>
                <div class="hover_edit_hotkey_group">
                    <small>Post as character hotkey (while typing in the send box):</small>
                    <div class="hover_edit_hotkey_row">
                        <div id="hover_edit_post_hotkey_btn" class="menu_button hover_edit_hotkey_btn" role="button" tabindex="0"></div>
                        <div id="hover_edit_post_reset_btn" class="menu_button" role="button" tabindex="0" title="Reset to ${hotkeyLabel(HOTKEY_DEFAULTS.post)}">Reset</div>
                    </div>
                    <small class="hover_edit_hint">Posts what is in the send box as a message from the character, right away, without sending anything to the AI. Works whatever the connection status is.</small>
                </div>
            </div>
        </div>
    </div>`;

    container.append(html);

    const bind = (id, key) => {
        $(id).prop('checked', cfg()[key]).on('change', function () {
            cfg()[key] = Boolean($(this).prop('checked'));
            onSettingsChanged();
            saveSettingsDebounced();
        });
    };

    bind('#hover_edit_enabled', 'enabled');
    bind('#hover_edit_align', 'alignCaret');
    bind('#hover_edit_scroll_done', 'scrollOnDone');
    bind('#hover_edit_highlight', 'highlight');
    bind('#hover_edit_reopen', 'reopenCollapsed');
    bind('#hover_edit_click_edit', 'clickToEdit');
    bind('#hover_edit_click_double', 'clickNeedsDouble');
    bind('#hover_edit_click_save', 'saveOnOutsideClick');
    bind('#hover_edit_confirm_delete', 'confirmDelete');

    const syncClickOptions = () => $('#hover_edit_click_double').prop('disabled', !cfg().clickToEdit);
    $('#hover_edit_click_edit').on('change', syncClickOptions);
    syncClickOptions();

    const activateOnKey = (handler) => (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            handler();
        }
    };

    for (const [key, slot] of Object.entries(HOTKEY_SLOTS)) {
        const onToggleCapture = () => {
            capturingSlot = capturingSlot === key ? null : key;
            onSettingsChanged();
            refreshHotkeyButtons();
        };
        const onReset = () => {
            const clash = Object.entries(HOTKEY_SLOTS)
                .find(([otherKey, other]) => otherKey !== key && hotkeysEqual(slot.def, cfg()[other.setting]));
            if (clash) {
                window.toastr?.warning(
                    `Cannot reset ${slot.name} hotkey: ${hotkeyLabel(slot.def)} is already used for the ${clash[1].name} hotkey.`,
                    'Hover Edit',
                );
                return;
            }
            cfg()[slot.setting] = { ...slot.def };
            capturingSlot = null;
            onSettingsChanged();
            saveSettingsDebounced();
            refreshHotkeyButtons();
        };
        $(slot.btn).on('click', onToggleCapture).on('keydown', activateOnKey(onToggleCapture));
        $(slot.reset).on('click', onReset).on('keydown', activateOnKey(onReset));
    }

    refreshHotkeyButtons();
}
