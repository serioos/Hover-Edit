// Hover Edit - SillyTavern extension
// Hover over text in a message, press a hotkey, and jump straight into edit mode
// with the caret placed exactly where your mouse was. Also: hover hotkeys to copy or delete a
// message, a hotkey to save an edit as a new swipe, mouse-only editing (click to edit, click
// outside to save), and a hotkey that posts what is in the send box as the character's message.
// https://github.com/serioos/Hover-Edit

import { extension_settings } from '../../../extensions.js';
import { saveSettingsDebounced } from '../../../../script.js';
// Namespace import: an export that a given SillyTavern version lacks is just undefined
import * as ST from '../../../../script.js';

const MODULE = 'hover_edit';
const LOG = '[Hover Edit]';

const HOTKEY_EDIT_DEFAULT = { code: 'KeyE', ctrl: false, alt: true, shift: false, meta: false };
// SillyTavern also saves an edit on Ctrl/Cmd + Enter by itself; that keeps working alongside this.
const HOTKEY_SAVE_DEFAULT = { code: 'KeyW', ctrl: false, alt: true, shift: false, meta: false };
const HOTKEY_COPY_DEFAULT = { code: 'KeyC', ctrl: false, alt: true, shift: false, meta: false };
const HOTKEY_DELETE_DEFAULT = { code: 'Delete', ctrl: false, alt: true, shift: false, meta: false };
const HOTKEY_SWIPE_DEFAULT = { code: 'KeyQ', ctrl: false, alt: true, shift: false, meta: false };
const HOTKEY_POST_DEFAULT = { code: 'Enter', ctrl: false, alt: true, shift: false, meta: false };

// Every rebindable hotkey: where it lives in the settings, its default, and its settings buttons
const HOTKEY_SLOTS = {
    edit: { setting: 'hotkey', def: HOTKEY_EDIT_DEFAULT, btn: '#hover_edit_hotkey_btn', reset: '#hover_edit_reset_btn', name: 'edit' },
    copy: { setting: 'copyHotkey', def: HOTKEY_COPY_DEFAULT, btn: '#hover_edit_copy_hotkey_btn', reset: '#hover_edit_copy_reset_btn', name: 'copy' },
    delete: { setting: 'deleteHotkey', def: HOTKEY_DELETE_DEFAULT, btn: '#hover_edit_delete_hotkey_btn', reset: '#hover_edit_delete_reset_btn', name: 'delete' },
    save: { setting: 'saveHotkey', def: HOTKEY_SAVE_DEFAULT, btn: '#hover_edit_save_hotkey_btn', reset: '#hover_edit_save_reset_btn', name: 'save' },
    swipe: { setting: 'swipeHotkey', def: HOTKEY_SWIPE_DEFAULT, btn: '#hover_edit_swipe_hotkey_btn', reset: '#hover_edit_swipe_reset_btn', name: 'save as new swipe' },
    post: { setting: 'postHotkey', def: HOTKEY_POST_DEFAULT, btn: '#hover_edit_post_hotkey_btn', reset: '#hover_edit_post_reset_btn', name: 'post as character' },
};

const defaultSettings = {
    enabled: true,
    alignCaret: true,          // scroll the chat so the caret ends up under the mouse
    scrollOnDone: true,        // after an edit is saved or canceled, scroll to where the caret was
    highlight: true,           // highlight the word at the caret (entering, saving, canceling)
    reopenCollapsed: true,     // after an edit, reopen a collapsed <details> block that holds the caret
    clickToEdit: true,         // click a word in a message to edit it (same as the edit hotkey)
    clickNeedsDouble: true,    // ...but only on a double click
    saveOnOutsideClick: true,  // click outside the message editor to save the edit
    confirmDelete: true,       // ask before the delete hotkey removes a message
    hotkey: { ...HOTKEY_EDIT_DEFAULT },
    saveHotkey: { ...HOTKEY_SAVE_DEFAULT },
    copyHotkey: { ...HOTKEY_COPY_DEFAULT },
    deleteHotkey: { ...HOTKEY_DELETE_DEFAULT },
    swipeHotkey: { ...HOTKEY_SWIPE_DEFAULT },
    postHotkey: { ...HOTKEY_POST_DEFAULT },
};

let lastX = 0;
let lastY = 0;
let capturing = null;        // null | 'edit' | 'copy' | 'delete' | 'save' | 'swipe' | 'post'
let busy = false;            // guards against double triggers while entering edit mode or deleting
let lastDown = null;         // { x, y, editorRef } of the latest primary pointer press
let editStartedAt = 0;       // performance.now() when an edit session was last started
let lastOutsideSaveAt = 0;   // performance.now() when saveOnOutsideClick last triggered
let currentEditor = null;    // cached reference to the currently open message edit textarea
let hasFallbackEditArea = false;
let internalFinish = false;  // true while our own programmatic cancel/save click runs
let internalEditClick = false; // true while our own programmatic .mes_edit click runs
let swipeSaving = false;     // guards against double triggers of the save-as-new-swipe hotkey
let cachedTokenCounter;      // undefined = unresolved, null = unavailable, function = counter

const CLICK_SLOP = 5;             // px a press may move and still count as a click (not a drag)
const OUTSIDE_SAVE_GRACE = 400;   // ms after an edit starts during which outside clicks are ignored
const DOUBLE_AFTER_SAVE_MS = 500; // ms after an outside-save during which dblclick is suppressed
const TOKEN_COUNT_WAIT_MS = 150;  // max ms to wait before rendering when counting tokens asynchronously

// Things inside a message that have their own click behavior: never turn those into an edit
const INTERACTIVE_IN_TEXT = 'a, button, input, select, textarea, summary, label, img, video, audio, canvas, iframe, svg, '
    + '[onclick], [role="button"], [contenteditable="true"], .code-copy, .mes_img_container';
// Clicks here never count as "outside the editor": message buttons, popups, and our own settings
const KEEP_EDITING = '.mes_buttons, .mes_edit_buttons, .extraMesButtons, .hover_edit_settings, '
    + 'dialog, .popup, #toast-container, .swal2-container, .ui-dialog, .ui-autocomplete, '
    + '.select2-container, .select2-dropdown';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// rAF is paused in background tabs, so pair it with a timeout and clean up whichever loses
const nextFrame = () => new Promise((r) => {
    let rafId = 0;
    let timerId = 0;
    const fin = () => {
        cancelAnimationFrame(rafId);
        clearTimeout(timerId);
        r();
    };
    rafId = requestAnimationFrame(fin);
    timerId = setTimeout(fin, 50);
});

// Resolves with check()'s first truthy result, as soon as the DOM under `root` makes it
// true (no polling), or null after `timeout` ms.
function waitFor(root, check, timeout) {
    return new Promise((resolve) => {
        let v = check();
        if (v) { resolve(v); return; }
        const obs = new MutationObserver(() => {
            v = check();
            if (v) finish(v);
        });
        const timer = setTimeout(() => finish(null), timeout);
        function finish(val) {
            obs.disconnect();
            clearTimeout(timer);
            resolve(val);
        }
        obs.observe(root, { childList: true, subtree: true });
    });
}

// Fast C++ selector lookup for a message by its mesid attribute
function findMessageById(chat, mesId) {
    if (!chat || mesId === null || mesId === undefined) return null;
    const escaped = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(String(mesId)) : String(mesId).replace(/["\\]/g, '\\$&');
    return chat.querySelector(`.mes[mesid="${escaped}"]`);
}

// Safe numeric mesid parser: avoids Number(null) / Number('') evaluating to 0
function getMesId(mes) {
    const raw = mes?.getAttribute?.('mesid');
    if (raw === null || raw === undefined || raw === '') return -1;
    const id = Number(raw);
    return Number.isInteger(id) && id >= 0 ? id : -1;
}

// Scrolls `#chat` immediately regardless of CSS `scroll-behavior: smooth`
function scrollChatBy(chat, delta) {
    if (!chat || !delta) return;
    if (typeof chat.scrollTo === 'function') {
        try {
            chat.scrollTo({ top: chat.scrollTop + delta, behavior: 'instant' });
            return;
        } catch { /* older browser fallback */ }
    }
    chat.scrollTop += delta;
}

/* ------------------------------------------------------------------ */
/* Token counting                                                      */
/* ------------------------------------------------------------------ */

async function resolveTokenCounter() {
    if (cachedTokenCounter !== undefined) return cachedTokenCounter;
    const ctx = window.SillyTavern?.getContext?.();
    if (typeof ctx?.getTokenCountAsync === 'function') return (cachedTokenCounter = ctx.getTokenCountAsync);
    if (typeof ST.getTokenCountAsync === 'function') return (cachedTokenCounter = ST.getTokenCountAsync);
    try {
        const mod = await import('../../../tokenizers.js');
        if (typeof mod?.getTokenCountAsync === 'function') return (cachedTokenCounter = mod.getTokenCountAsync);
        if (typeof mod?.getTokenCount === 'function') return (cachedTokenCounter = mod.getTokenCount);
    } catch { /* older SillyTavern version without scripts/tokenizers.js */ }
    if (typeof ctx?.getTokenCount === 'function') return (cachedTokenCounter = ctx.getTokenCount);
    return (cachedTokenCounter = null);
}

async function countMessageTokens(text) {
    if (!text) return null;
    try {
        const fn = await resolveTokenCounter();
        if (!fn) return null;
        const count = await fn(text, 0);
        return Number.isFinite(count) && count > 0 ? Math.round(count) : null;
    } catch (err) {
        console.warn(LOG, 'could not count tokens', err);
        return null;
    }
}

async function refreshMessageTokenCount(id) {
    const chatArr = ST.chat ?? getChatArray();
    const msg = chatArr?.[id];
    if (!msg || typeof msg.mes !== 'string') return;

    const editedText = msg.mes;
    const expectedSwipe = msg.swipe_id;
    const prevCount = msg.extra?.token_count;

    const counter = await resolveTokenCounter();
    if (!counter) return;

    let count = null;
    try {
        const raw = await counter(editedText, 0);
        count = Number.isFinite(raw) && raw > 0 ? Math.round(raw) : null;
    } catch (err) {
        console.warn(LOG, 'could not count tokens', err);
        return;
    }

    // Abort if chat switched, message changed/deleted, or user swiped while counting
    const curChat = ST.chat ?? getChatArray();
    if (curChat?.[id] !== msg || msg.mes !== editedText || msg.swipe_id !== expectedSwipe) return;

    if (!msg.extra || typeof msg.extra !== 'object') msg.extra = {};
    if (count !== null) msg.extra.token_count = count;
    else delete msg.extra.token_count;

    // Keep the active swipe's swipe_info entry in sync so swiping away and back preserves it
    if (Array.isArray(msg.swipes) && Array.isArray(msg.swipe_info)) {
        const cur = Number.isInteger(msg.swipe_id) && msg.swipe_id >= 0 && msg.swipe_id < msg.swipes.length ? msg.swipe_id : 0;
        const info = msg.swipe_info[cur];
        if (info && typeof info === 'object') {
            if (!info.extra || typeof info.extra !== 'object') info.extra = {};
            if (count !== null) info.extra.token_count = count;
            else delete info.extra.token_count;
        }
    }

    const mesEl = findMessageById(document.getElementById('chat'), id);
    const tokEl = mesEl?.querySelector('.tokenCounterDisplay');
    if (tokEl) tokEl.textContent = count !== null ? `${count}t` : '';

    if (count !== prevCount) {
        const ctx = window.SillyTavern?.getContext?.();
        const save = ST.saveChatDebounced ?? ctx?.saveChatDebounced ?? ST.saveChatConditional ?? ctx?.saveChat;
        await save?.();
    }
}

function onMessageEdited(mesId) {
    if (!cfg().enabled) return;
    const id = Number(mesId);
    if (!Number.isInteger(id) || id < 0) return;
    // Defer one microtask so other MESSAGE_EDITED listeners finish first and
    // SillyTavern's messageEditDone() is never blocked by slow/remote tokenizers.
    Promise.resolve().then(() => refreshMessageTokenCount(id));
}

/* ------------------------------------------------------------------ */
/* Settings                                                            */
/* ------------------------------------------------------------------ */

function loadSettings() {
    const s = Object.assign({}, defaultSettings, extension_settings[MODULE]);
    s.hotkey = Object.assign({}, defaultSettings.hotkey, s.hotkey);
    s.saveHotkey = Object.assign({}, defaultSettings.saveHotkey, s.saveHotkey);
    s.copyHotkey = Object.assign({}, defaultSettings.copyHotkey, s.copyHotkey);
    s.deleteHotkey = Object.assign({}, defaultSettings.deleteHotkey, s.deleteHotkey);
    s.swipeHotkey = Object.assign({}, defaultSettings.swipeHotkey, s.swipeHotkey);
    s.postHotkey = Object.assign({}, defaultSettings.postHotkey, s.postHotkey);
    extension_settings[MODULE] = s;
}

function cfg() {
    return extension_settings[MODULE];
}

const KEY_LABELS = {
    Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']',
    Backslash: '\\', Semicolon: ';', Quote: '\'', Comma: ',', Period: '.', Slash: '/',
    ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
};

function keyLabel(code) {
    if (KEY_LABELS[code]) return KEY_LABELS[code];
    return code.replace(/^Key/, '').replace(/^Digit/, '');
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

function hotkeyMatches(e, hk) {
    return e.code === hk.code
        && e.ctrlKey === hk.ctrl
        && e.altKey === hk.alt
        && e.shiftKey === hk.shift
        && e.metaKey === hk.meta;
}

// True when the save hotkey is SillyTavern's own Ctrl + Enter. In that case SillyTavern does
// the saving and Hover Edit only watches it (to scroll / highlight afterwards).
function isNativeSave(hk) {
    return hk.code === 'Enter' && hk.ctrl && !hk.alt && !hk.shift && !hk.meta;
}

const MODIFIER_CODES = new Set([
    'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight',
    'ShiftLeft', 'ShiftRight', 'MetaLeft', 'MetaRight',
]);

const NON_BINDABLE_CODES = new Set([
    'CapsLock', 'NumLock', 'ScrollLock', 'Pause', 'ContextMenu', 'PrintScreen',
]);

/* ------------------------------------------------------------------ */
/* Text mapping: rendered text -> raw markdown text                    */
/* ------------------------------------------------------------------ */

const KEEP = /[\p{L}\p{N}]/u;
const WORDCH = /[\p{L}\p{N}\p{M}]/u;

// Precomputed ASCII lookup tables for O(1) branching and lowercasing
// Underscore ('_') is deliberately NOT in ASCII_WORD: isWordAt() allows it only between
// word chars (snake_case), so _italic_ / __bold__ selections exclude Markdown underscores.
const ASCII_KEEP = new Array(128).fill('');
const ASCII_WORD = new Uint8Array(128);
for (let c = 48; c <= 57; c++) { ASCII_KEEP[c] = String.fromCharCode(c); ASCII_WORD[c] = 1; }
for (let c = 65; c <= 90; c++) { ASCII_KEEP[c] = String.fromCharCode(c + 32); ASCII_WORD[c] = 1; }
for (let c = 97; c <= 122; c++) { ASCII_KEEP[c] = String.fromCharCode(c); ASCII_WORD[c] = 1; }

// Sticky regexes: they only match exactly at lastIndex.
// HTML tag (attributes may span lines and contain quoted ">"); <https://autolinks> and
// <user@email.com> autolinks are NOT HTML tags.
const RE_TAG = /<\/?(?![a-zA-Z][a-zA-Z0-9+.\-]{1,31}:[^\s>]*>)(?![^\s<>"]+@[^\s<>"]+>)[a-zA-Z](?:"[^"]*"|'[^']*'|[^'">]){0,2000}>/y;
// Allows single '}' inside macros (e.g. JSON arguments) without breaking on the first brace
const RE_MACRO = /\{\{(?:[^}\n]|\}(?!\}))*\}\}/y;
const RE_ENTITY = /&(?:#\d{1,7}|#[xX][0-9a-fA-F]{1,6}|[a-zA-Z][a-zA-Z0-9]{1,31});/y;

function sticky(re, str, i) {
    re.lastIndex = i;
    return re.test(str) ? re.lastIndex : -1;
}

function skipTag(str, i) {
    if (str.charCodeAt(i + 1) === 33 && str.startsWith('<!--', i)) { // HTML comment
        const e = str.indexOf('-->', i + 4);
        return e < 0 ? str.length : e + 3;
    }
    return sticky(RE_TAG, str, i);
}

// i is at "]" directly followed by "(": returns the index after the matching ")" or -1
function skipLinkDest(str, i) {
    let depth = 1;
    const lim = Math.min(str.length, i + 2000);
    for (let j = i + 2; j < lim; j++) {
        const ch = str.charCodeAt(j);
        if (ch === 10) return -1;
        if (ch === 40) depth++;
        else if (ch === 41 && --depth === 0) return j + 1;
    }
    return -1;
}

// i is at "![": skip the whole image (alt text isn't rendered as text)
function skipImage(str, i) {
    const lim = Math.min(str.length, i + 500);
    for (let j = i + 2; j < lim; j++) {
        const ch = str.charCodeAt(j);
        if (ch === 10) return -1;
        if (ch === 93 && str.charCodeAt(j + 1) === 40) return skipLinkDest(str, j);
    }
    return -1;
}

function atLineStart(str, i) {
    let j = i;
    while (j > 0 && i - j < 3 && str.charCodeAt(j - 1) === 32) j--;
    return j === 0 || str.charCodeAt(j - 1) === 10;
}

function isEscaped(str, i) {
    let slashes = 0;
    while (i - 1 - slashes >= 0 && str.charCodeAt(i - 1 - slashes) === 92) slashes++;
    return (slashes & 1) === 1;
}

function matchFenceOpen(str, i, ch) {
    let len = 1;
    while (str.charCodeAt(i + len) === ch) len++;
    if (len < 3) return null;
    const nl = str.indexOf('\n', i + len);
    const lineEnd = nl === -1 ? str.length : nl + 1;
    if (ch === 96) {
        // CommonMark: backtick fence info strings cannot contain backticks (otherwise inline code)
        const bt = str.indexOf('`', i + len);
        if (bt !== -1 && bt < lineEnd) return null;
    }
    return { char: ch, len, next: lineEnd };
}

function matchFenceClose(str, i, fenceChar, fenceLen) {
    let len = 0;
    while (str.charCodeAt(i + len) === fenceChar) len++;
    if (len < fenceLen) return -1;
    const nl = str.indexOf('\n', i + len);
    const lineContentEnd = nl === -1 ? str.length : nl;
    for (let k = i + len; k < lineContentEnd; k++) {
        const cc = str.charCodeAt(k);
        if (cc !== 32 && cc !== 9 && cc !== 13) return -1;
    }
    return nl === -1 ? str.length : nl + 1;
}

function findInlineCodeEnd(str, i) {
    let openLen = 1;
    while (str.charCodeAt(i + openLen) === 96) openLen++;
    const lim = Math.min(str.length, i + 4000);
    for (let j = i + openLen; j < lim;) {
        const ch = str.charCodeAt(j);
        if (ch === 10) {
            // Stop at blank line (inline code spans cannot cross paragraph boundaries)
            let k = j + 1;
            while (k < lim) {
                const wc = str.charCodeAt(k);
                if (wc === 10) return -1;
                if (wc !== 32 && wc !== 9 && wc !== 13) break;
                k++;
            }
            j++;
            continue;
        }
        if (ch === 96) {
            let closeLen = 1;
            while (str.charCodeAt(j + closeLen) === 96) closeLen++;
            if (closeLen === openLen) return j + closeLen;
            j += closeLen;
            continue;
        }
        j++;
    }
    return -1;
}

const keepCache = new Map();
const wordCache = new Map();

// lowercase form of a code point if it is a letter/digit, otherwise ''
function keepChar(cp) {
    let v = keepCache.get(cp);
    if (v === undefined) {
        const ch = String.fromCodePoint(cp);
        v = KEEP.test(ch) ? ch.toLowerCase() : '';
        if (keepCache.size > 8000) keepCache.clear();
        keepCache.set(cp, v);
    }
    return v;
}

function isWordCodePoint(cp) {
    let v = wordCache.get(cp);
    if (v === undefined) {
        v = WORDCH.test(String.fromCodePoint(cp));
        if (wordCache.size > 8000) wordCache.clear();
        wordCache.set(cp, v);
    }
    return v;
}

// Reduce a string to only letters/digits (lowercased), remembering where each kept
// character came from in the original string. This makes matching immune to markdown
// symbols, quotes, whitespace differences, <br> vs newlines, etc.
// For raw text, things that never show up as rendered text are skipped as well: HTML tags and
// comments, {{macros}}, entities, code fence lines (```json), and link / image targets.
// Inside fenced or inline code, HTML/entities/links render literally and only macros are skipped.
// If `splitOffset >= 0` is given, also counts how many normalized characters came from indices
// `< splitOffset` and where the last kept character before `splitOffset` ended.
function normalize(str, isRaw = false, withMap = true, splitOffset = -1) {
    let text = '';
    const n = str.length;
    let map = withMap ? new Int32Array(n) : null;
    let mLen = 0;
    let fenceChar = 0;
    let fenceLen = 0;
    let inlineCodeEnd = 0;
    let splitCount = 0;
    let lastKeptEnd = 0;

    for (let i = 0; i < n;) {
        const c = str.charCodeAt(i);

        if (c < 128) {
            const ch = ASCII_KEEP[c];
            if (ch) {
                text += ch;
                if (map) {
                    if (mLen >= map.length) {
                        const grown = new Int32Array(map.length * 2 || 16);
                        grown.set(map);
                        map = grown;
                    }
                    map[mLen++] = i;
                }
                if (i < splitOffset) {
                    splitCount++;
                    lastKeptEnd = i + 1;
                }
                i++;
                continue;
            }
            if (isRaw) {
                if ((c === 96 || c === 126) && atLineStart(str, i)) { // ` or ~
                    if (fenceChar === 0) {
                        const open = matchFenceOpen(str, i, c);
                        if (open) { fenceChar = open.char; fenceLen = open.len; inlineCodeEnd = 0; i = open.next; continue; }
                    } else if (c === fenceChar) {
                        const closeEnd = matchFenceClose(str, i, fenceChar, fenceLen);
                        if (closeEnd !== -1) { fenceChar = 0; fenceLen = 0; i = closeEnd; continue; }
                    }
                }
                if (fenceChar === 0 && c === 96 && i >= inlineCodeEnd && !isEscaped(str, i)) {
                    const end = findInlineCodeEnd(str, i);
                    if (end !== -1) inlineCodeEnd = end;
                }
                let next = -1;
                if (c === 123) { // {
                    if (str.charCodeAt(i + 1) === 123) next = sticky(RE_MACRO, str, i);
                } else if (fenceChar === 0 && i >= inlineCodeEnd) {
                    if (c === 60) next = skipTag(str, i);                                           // <
                    else if (c === 38) next = sticky(RE_ENTITY, str, i);                            // &
                    else if (c === 93 && str.charCodeAt(i + 1) === 40) next = skipLinkDest(str, i); // ](
                    else if (c === 33 && str.charCodeAt(i + 1) === 91) next = skipImage(str, i);    // ![
                }
                if (next !== -1) { i = next; continue; }
            }
            i++;
            continue;
        }

        // Only decode surrogate pairs when `c` is in the high-surrogate range
        let step = 1;
        let v;
        if (c >= 0xD800 && c <= 0xDBFF) {
            const cp = str.codePointAt(i);
            step = cp > 0xFFFF ? 2 : 1;
            v = keepChar(cp);
        } else {
            v = keepChar(c);
        }
        if (v) {
            text += v;
            if (map) {
                if (mLen + v.length > map.length) {
                    const grown = new Int32Array(Math.max(map.length * 2, mLen + v.length));
                    grown.set(map);
                    map = grown;
                }
                for (let j = 0; j < v.length; j++) map[mLen++] = i;
            }
            if (i < splitOffset) {
                splitCount += v.length;
                lastKeptEnd = Math.min(splitOffset, i + step);
            }
        }
        i += step;
    }
    return {
        text,
        map: map ? map.subarray(0, mLen) : null,
        splitCount,
        lastKeptEnd,
    };
}

// Finds the occurrence of `needle` in `haystack` whose `(index + offset)` is closest to
// `expected`, without allocating an array and breaking early once matches pass `expected`.
function findBestOccurrence(haystack, needle, offset, expected) {
    let idx = haystack.indexOf(needle);
    if (idx === -1) return -1;
    let best = idx + offset;
    let bestDist = Math.abs(best - expected);

    while ((idx = haystack.indexOf(needle, idx + 1)) !== -1) {
        const candidate = idx + offset;
        const d = Math.abs(candidate - expected);
        if (d < bestDist) {
            bestDist = d;
            best = candidate;
        } else if (candidate > expected) {
            break; // Subsequent occurrences only increase `candidate` further from `expected`
        }
    }
    return best;
}

// Given an index `k` into the normalized text `srcText`, find the matching index in the
// normalized text `dstText`. Exact when both are identical; otherwise matches the text
// around the index (centered, then only the text before it, then only the text after it,
// from long to short) and picks the closest occurrence to the same relative position.
function matchIndex(srcText, dstText, k) {
    if (srcText === dstText) return k;
    const sl = srcText.length;
    const expected = sl ? (k / sl) * dstText.length : 0;
    for (const size of [32, 20, 12, 8, 5, 3]) {
        for (let mode = 0; mode < 3; mode++) {
            let start;
            let end;
            if (mode === 0) { start = Math.max(0, k - size); end = Math.min(sl, k + size); }
            else if (mode === 1) { start = Math.max(0, k - size * 2); end = k; }
            else { start = k; end = Math.min(sl, k + size * 2); }
            if (end - start < 3) continue;
            const needle = srcText.slice(start, end);
            const best = findBestOccurrence(dstText, needle, k - start, expected);
            if (best !== -1) return best;
        }
    }
    return Math.round(expected);
}

// number of entries in the sorted array that are < v
function countBelow(arr, v) {
    let lo = 0;
    let hi = arr.length;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (arr[mid] < v) lo = mid + 1; else hi = mid;
    }
    return lo;
}

/**
 * @param {string} raw         the raw message text (what the edit textarea contains)
 * @param {string} full        the full rendered text of the message
 * @param {number} caretOffset character index into `full` at the caret position
 * @returns {number} index into raw
 */
function computeRawIndex(raw, full, caretOffset) {
    const R = normalize(full, false, false, caretOffset);
    const W = normalize(raw, true, true);
    const wLen = W.text.length;

    if (!wLen) return caretOffset === 0 ? 0 : raw.length;

    const k = R.splitCount;
    let a = matchIndex(R.text, W.text, k);
    a = Math.max(0, Math.min(wLen, a));

    // Number of non-letter chars (spaces, punctuation) directly before the caret
    const gap = Math.max(0, caretOffset - R.lastKeptEnd);

    const base = a > 0 ? W.map[a - 1] + 1 : 0;   // just after the previous letter
    const limit = a < wLen ? W.map[a] : raw.length; // just before the next letter

    if (gap > 0 && caretOffset > 0) {
        const prevCh = full[caretOffset - 1];
        if (/\s/.test(prevCh)) {
            // Caret sits right after whitespace: if the next rendered char is a letter/digit
            // (or no matching punctuation precedes it), skip markdown delimiters to `limit`.
            const nextCh = full[caretOffset];
            if (nextCh && !KEEP.test(nextCh)) {
                const hit = raw.indexOf(nextCh, base);
                if (hit !== -1 && hit < limit) return hit;
            }
            return limit;
        }
        // Caret sits right after punctuation (e.g. a quote or comma): align right after the
        // matching raw character rather than blindly adding `gap` across markdown markers.
        const hit = raw.lastIndexOf(prevCh, limit - 1);
        if (hit >= base) return hit + 1;
    }

    return Math.min(base + gap, limit);
}

/* ------------------------------------------------------------------ */
/* Words                                                               */
/* ------------------------------------------------------------------ */

function isWordCh(str, i) {
    const c = str.charCodeAt(i);
    if (c !== c) return false; // NaN: out of range
    if (c < 128) return ASCII_WORD[c] === 1;
    if (c >= 0xD800 && c <= 0xDFFF) {
        // Treat astral letters/numbers/marks as word characters, but don't accidentally treat
        // every emoji or other surrogate-pair symbol as part of a word.
        if (c >= 0xDC00) {
            if (i <= 0) return false;
            const prev = str.charCodeAt(i - 1);
            return prev >= 0xD800 && prev <= 0xDBFF && isWordCodePoint(str.codePointAt(i - 1));
        }
        if (i + 1 >= str.length) return false;
        const next = str.charCodeAt(i + 1);
        return next >= 0xDC00 && next <= 0xDFFF && isWordCodePoint(str.codePointAt(i));
    }
    return isWordCodePoint(c);
}

// word character, or an apostrophe / underscore sitting strictly between two word characters
// (don't, it's, snake_case — while leaving _italic_ / __bold__ underscores outside)
function isWordAt(str, i) {
    if (isWordCh(str, i)) return true;
    const c = str.charCodeAt(i);
    return (c === 39 || c === 8217 || c === 95)
        && i > 0 && isWordCh(str, i - 1) && isWordCh(str, i + 1);
}

let segmenter = null;

// [start, end) of the word containing the word character at index i
function expandWord(str, i) {
    const LIM = 200;
    const ci = str.charCodeAt(i);
    const cpStart = (ci & 0xFC00) === 0xDC00 && i > 0 && (str.charCodeAt(i - 1) & 0xFC00) === 0xD800 ? i - 1 : i;
    const sc = str.charCodeAt(cpStart);
    const cpEnd = cpStart + ((sc & 0xFC00) === 0xD800 && cpStart + 1 < str.length && (str.charCodeAt(cpStart + 1) & 0xFC00) === 0xDC00 ? 2 : 1);

    let s = cpStart;
    let e = cpEnd;
    while (s > 0 && i - s < LIM && isWordAt(str, s - 1)) s--;
    while (e < str.length && e - i < LIM && isWordAt(str, e)) e++;
    if (e - s > 24) { // e.g. Chinese/Japanese text has no spaces: let the browser find the word
        try {
            segmenter = segmenter || new Intl.Segmenter(undefined, { granularity: 'word' });
            for (const seg of segmenter.segment(str.slice(s, e))) {
                const a = s + seg.index;
                const b = a + seg.segment.length;
                if (i >= a && i < b) return [a, b];
            }
        } catch { /* no Intl.Segmenter */ }
        return [cpStart, cpEnd];
    }
    return [s, e];
}

// Index of a word character that the caret at `pos` belongs to, or -1.
// "hel|lo" and "|hello" -> hello, "hello|" -> hello, "hello |world" -> world,
// "hello **|world**" -> world; a few punctuation/markup chars are skipped over.
function wordIndexNear(str, pos) {
    if (isWordAt(str, pos)) return pos;
    if (pos > 0 && isWordAt(str, pos - 1)) return pos - 1;
    for (let j = 1; j <= 4; j++) {
        if (str.charCodeAt(pos + j - 1) === 10) break;
        if (isWordAt(str, pos + j)) return pos + j;
    }
    for (let j = 1; j <= 4; j++) {
        if (pos - j >= 0 && str.charCodeAt(pos - j) === 10) break;
        if (isWordAt(str, pos - 1 - j)) return pos - 1 - j;
    }
    return -1;
}

/* ------------------------------------------------------------------ */
/* Caret / hit testing                                                 */
/* ------------------------------------------------------------------ */

const knownEditAreas = new WeakSet(); // fallback for SillyTavern versions with other ids/classes
const originalEditValues = new WeakMap(); // textarea -> raw text when this edit session began

// The message's own editor (NOT a <textarea> that is part of the message's rendered HTML).
// Checks O(1) id/class properties BEFORE walking ancestors with .closest('.mes_text').
function isEditTextarea(el) {
    return !!el && el.tagName === 'TEXTAREA'
        && (el.id === 'curEditTextarea' || el.classList.contains('edit_textarea') || knownEditAreas.has(el))
        && !!el.closest('.mes_text');
}

function findEditTextarea(mes) {
    if (!mes) return null;
    if (currentEditor?.isConnected && mes.contains(currentEditor)) return currentEditor;
    let ta = mes.querySelector('.mes_text textarea#curEditTextarea, .mes_text textarea.edit_textarea');
    if (!ta && hasFallbackEditArea) {
        for (const t of mes.querySelectorAll('.mes_text textarea')) {
            if (knownEditAreas.has(t)) { ta = t; break; }
        }
    }
    if (ta) currentEditor = ta;
    return ta;
}

function caretFromPoint(x, y) {
    if (document.caretPositionFromPoint) {
        const p = document.caretPositionFromPoint(x, y);
        if (p) return { node: p.offsetNode, offset: p.offset };
    }
    if (document.caretRangeFromPoint) {
        const r = document.caretRangeFromPoint(x, y);
        if (r) return { node: r.startContainer, offset: r.startOffset };
    }
    return null;
}

function getRenderedContext(mesText, x, y, knownPos = null) {
    const full = mesText.textContent || '';
    const pos = knownPos ?? caretFromPoint(x, y);
    if (!pos || !mesText.contains(pos.node)) return { full, caretOffset: 0 };

    // Fast path when hit-testing lands directly on a Text node: sum preceding text node
    // lengths without creating a DOM Range or allocating a substring.
    if (pos.node.nodeType === Node.TEXT_NODE) {
        const walker = document.createTreeWalker(mesText, NodeFilter.SHOW_TEXT);
        let acc = 0;
        let node;
        while ((node = walker.nextNode())) {
            if (node === pos.node) return { full, caretOffset: acc + pos.offset };
            acc += node.nodeValue.length;
        }
    }

    try {
        const range = document.createRange();
        range.setStart(mesText, 0);
        range.setEnd(pos.node, pos.offset);
        return { full, caretOffset: range.toString().length };
    } catch {
        return { full, caretOffset: 0 };
    }
}

// The message text element under the given point, if it can be edited right now.
// Uses findEditTextarea() so embedded HTML <textarea> widgets inside messages stay editable.
function hoveredMesText(x, y) {
    const el = document.elementFromPoint(x, y);
    const mesText = el?.closest?.('.mes_text');
    if (!mesText) return null;
    if (findEditTextarea(mesText.closest('.mes'))) return null;
    return mesText;
}

/* ------------------------------------------------------------------ */
/* Highlighting the word at the caret                                  */
/* ------------------------------------------------------------------ */

// Tracks the real word selection we place in the editor, so save/cancel can still use the
// original caret position if the user finishes without changing that selection.
let activeHl = null; // { ta, start, end, pos }

function hlIntact() {
    const h = activeHl;
    if (!h) return null;
    if (!h.ta.isConnected) { activeHl = null; return null; }
    if (h.ta.selectionStart === h.start && h.ta.selectionEnd === h.end) return h;
    activeHl = null;
    return null;
}

// The caret position in the editor, even while its word is highlighted
function caretPos(ta) {
    const h = hlIntact();
    if (h && h.ta === ta) return h.pos;
    return ta.selectionStart ?? ta.value.length;
}

function onBeforeInput(e) {
    // Do not collapse the browser selection here: the browser must replace the highlighted
    // word naturally when the user types, pastes, or deletes. Only discard our caret marker.
    if (activeHl && e.target === activeHl.ta) activeHl = null;
}

// Put the caret at pos, selecting the actual word it is on when highlighting is enabled.
function placeCaret(ta, pos) {
    ta.focus({ preventScroll: true });
    activeHl = null;
    if (cfg().highlight) {
        const v = ta.value;
        const i = wordIndexNear(v, pos);
        const bounds = i >= 0 ? expandWord(v, i) : null;
        if (bounds) {
            const [s, e] = bounds;
            ta.setSelectionRange(s, e);
            activeHl = { ta, start: s, end: e, pos };
            ta.addEventListener('beforeinput', onBeforeInput, { capture: true, once: true });
            return bounds;
        }
    }
    ta.setSelectionRange(pos, pos);
    return null;
}

function selectionMatches(sPos, ePos) {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount !== 1) return false;
    const r = sel.getRangeAt(0);
    return r.startContainer === sPos.node && r.startOffset === sPos.offset
        && r.endContainer === ePos.node && r.endOffset === ePos.offset;
}

// Selecting the word in the rendered (non-edit) message using pre-resolved DOM positions
function highlightRenderedPositions(sPos, ePos) {
    if (!sPos || !ePos || selectionMatches(sPos, ePos)) return;
    const range = document.createRange();
    range.setStart(sPos.node, sPos.offset);
    range.setEnd(ePos.node, ePos.offset);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
}

/* ------------------------------------------------------------------ */
/* Scrolling the caret under the mouse                                 */
/* ------------------------------------------------------------------ */

const MIRROR_PROPS = [
    'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
    'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'fontVariant', 'fontKerning',
    'fontFeatureSettings', 'fontVariationSettings', 'letterSpacing', 'lineHeight',
    'textTransform', 'textIndent', 'textAlign', 'direction', 'tabSize', 'wordSpacing',
    'whiteSpace', 'overflowWrap', 'wordBreak',
];

let mirrorDiv = null;
let mirrorText = null;
let mirrorSpan = null;

function getMirrorElements() {
    if (!mirrorDiv) {
        mirrorDiv = document.createElement('div');
        mirrorText = document.createTextNode('');
        mirrorSpan = document.createElement('span');
        mirrorSpan.textContent = '\u200b';
        mirrorDiv.append(mirrorText, mirrorSpan);
        mirrorDiv.style.cssText = 'position:fixed;visibility:hidden;top:0;left:-9999px;height:auto;pointer-events:none;box-sizing:border-box;border:0;contain:layout style;';
    }
    return { div: mirrorDiv, text: mirrorText, span: mirrorSpan };
}

function measureCaretTop(textarea, pos) {
    const cs = getComputedStyle(textarea);
    const { div, text, span } = getMirrorElements();

    for (let i = 0; i < MIRROR_PROPS.length; i++) {
        const p = MIRROR_PROPS[i];
        div.style[p] = cs[p];
    }
    // clientWidth is always content + padding excluding borders and vertical scrollbar,
    // regardless of the textarea's box-sizing.
    div.style.width = `${textarea.clientWidth}px`;
    div.style.whiteSpace = cs.whiteSpace || 'pre-wrap';
    div.style.overflowWrap = cs.overflowWrap || 'break-word';

    text.nodeValue = textarea.value.slice(0, pos);
    document.body.appendChild(div);
    const top = span.offsetTop;
    const height = span.offsetHeight;
    div.remove();
    text.nodeValue = '';
    return { top, height };
}

function alignCaret(textarea, pos, mouseY) {
    const { top, height } = measureCaretTop(textarea, pos);

    // Textarea scrolls internally (fixed-height editor)
    if (textarea.scrollHeight > textarea.clientHeight + 2) {
        textarea.scrollTop = Math.max(0, top - textarea.clientHeight / 2);
    }

    const rect = textarea.getBoundingClientRect();
    const caretY = rect.top + textarea.clientTop + top - textarea.scrollTop + height / 2;
    const chat = document.getElementById('chat');
    if (chat) scrollChatBy(chat, caretY - mouseY);
}

/* ------------------------------------------------------------------ */
/* After an edit is saved or canceled                                  */
/* ------------------------------------------------------------------ */

let finishToken = 0; // newest "finishing an edit" run wins

// Viewport Y of the caret inside the edit textarea
function caretViewportY(textarea, pos) {
    const { top, height } = measureCaretTop(textarea, pos);
    const rect = textarea.getBoundingClientRect();
    return rect.top + textarea.clientTop + top - textarea.scrollTop + height / 2;
}

// Single TreeWalker pass to resolve the caret position and optional word [s, e) range at once
function resolveTextPositions(root, caretIdx, wordStart, wordEnd) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const needWord = wordStart >= 0 && wordEnd >= wordStart;
    let acc = 0;
    let node;
    let caret = null;
    let sPos = null;
    let ePos = null;

    while ((node = walker.nextNode())) {
        const len = node.nodeValue.length;
        const nextAcc = acc + len;
        if (!caret && caretIdx < nextAcc) caret = { node, offset: caretIdx - acc };
        if (needWord) {
            if (!sPos && wordStart < nextAcc) sPos = { node, offset: wordStart - acc };
            if (sPos && !ePos && wordEnd <= nextAcc) ePos = { node, offset: wordEnd - acc };
        }
        if (caret && (!needWord || ePos)) break;
        acc = nextAcc;
    }
    return { caret, sPos, ePos };
}

// Translate a caret position from a modified raw string to a related raw string. Used on
// cancel so the caret is mapped through the original text, not through edits that were discarded.
function mapRawPosition(fromRaw, toRaw, pos) {
    if (fromRaw === toRaw) return Math.max(0, Math.min(toRaw.length, pos));

    const from = normalize(fromRaw, true);
    const to = normalize(toRaw, true);
    if (!to.text.length) return toRaw.length;

    const k = countBelow(from.map, Math.max(0, Math.min(fromRaw.length, pos)));
    const a = Math.max(0, Math.min(to.text.length, matchIndex(from.text, to.text, k)));
    const fromBase = k > 0 ? from.map[k - 1] + 1 : 0;
    const gap = fromRaw.slice(fromBase, Math.max(fromBase, Math.min(fromRaw.length, pos)));
    const toBase = a > 0 ? to.map[a - 1] + 1 : 0;
    const toLimit = a < to.text.length ? to.map[a] : toRaw.length;

    if (/\s$/.test(gap)) return toLimit;
    return Math.max(toBase, Math.min(toBase + gap.length, toLimit));
}

// Precompute the normalized raw text state once per finish sequence
function prepareRawFinishState(raw, pos) {
    const W = normalize(raw, true);
    const k = countBelow(W.map, pos);
    let afterSpace = k === 0;
    if (!afterSpace) {
        const from = W.map[k - 1] + 1;
        afterSpace = /\s/.test(raw.slice(from, Math.max(from, pos)));
    }
    return { W, k, afterSpace };
}

// Index into `full` (mesText.textContent) of the letter/digit that the precomputed raw state
// corresponds to in the rendered message (or null).
function locateRenderedFromState(full, rawState) {
    const R = normalize(full);
    if (!R.text.length) return null;
    const { W, k, afterSpace } = rawState;
    const a = Math.max(0, Math.min(R.text.length, matchIndex(W.text, R.text, k)));
    const useNext = a < R.text.length && (a === 0 || afterSpace);
    const li = useNext ? a : a - 1;
    return li >= 0 ? R.map[li] : null;
}

// SillyTavern re-renders a message with its collapsible blocks (<details>) closed, which hides
// the text we want to scroll to / highlight. Reopen the blocks that contain `caretPos`
// (nested ones too); a caret on a block's own <summary> line needs nothing.
function openCollapsedAround(mesText, caretPosObj) {
    const start = caretPosObj?.node?.parentElement;
    if (!start) return;
    const summary = start.closest('summary');
    for (let el = start; el && el !== mesText; el = el.parentElement) {
        if (el.tagName === 'DETAILS' && !el.open && summary?.parentElement !== el) el.open = true;
    }
}

function hasClosedDetailsAncestor(mesText, caretPosObj) {
    const start = caretPosObj?.node?.parentElement;
    if (!start) return false;
    const summary = start.closest('summary');
    for (let el = start; el && el !== mesText; el = el.parentElement) {
        if (el.tagName === 'DETAILS' && !el.open && summary?.parentElement !== el) return true;
    }
    return false;
}

// Viewport Y of the character at `caretPosObj` in mesText
function rectYAtPosition(mesText, caretPosObj) {
    if (!caretPosObj) return null;
    const { node, offset } = caretPosObj;
    const val = node.nodeValue;
    if (!val || offset < 0 || offset >= val.length) return null;
    const c = val.charCodeAt(offset);
    const step = (c & 0xFC00) === 0xD800 && offset + 1 < val.length && (val.charCodeAt(offset + 1) & 0xFC00) === 0xDC00 ? 2 : 1;
    const range = document.createRange();
    range.setStart(node, offset);
    range.setEnd(node, Math.min(val.length, offset + step));
    const rects = range.getClientRects();
    const r = rects.length ? rects[0] : range.getBoundingClientRect();
    if (!r || !r.height) return null;
    return r.top + r.height / 2;
}

function applyFinish(state, chat, mes) {
    const mesText = mes?.querySelector('.mes_text');
    if (!mesText || findEditTextarea(mes)) return; // never restore over a newer, active edit
    const c = cfg();

    state.rawState ??= prepareRawFinishState(state.value, state.pos);

    const full = mesText.textContent || '';
    if (state.cachedMesText !== mesText || state.cachedFull !== full) {
        const idx = locateRenderedFromState(full, state.rawState);
        let wordStart = -1;
        let wordEnd = -1;
        if (idx !== null && idx >= 0 && idx < full.length) {
            [wordStart, wordEnd] = expandWord(full, idx);
        }
        state.cachedMesText = mesText;
        state.cachedFull = full;
        state.cachedIdx = idx;
        state.cachedWordStart = wordStart;
        state.cachedWordEnd = wordEnd;
        state.cachedPositions = null;
    }

    const idx = state.cachedIdx;
    if (idx === null) return;

    const posValid = state.cachedPositions?.caret?.node?.isConnected
        && (!c.highlight || state.cachedWordStart < 0
            || (state.cachedPositions.sPos?.node?.isConnected && state.cachedPositions.ePos?.node?.isConnected));

    if (!posValid) {
        state.cachedPositions = resolveTextPositions(
            mesText,
            idx,
            c.highlight ? state.cachedWordStart : -1,
            c.highlight ? state.cachedWordEnd : -1,
        );
    }

    const { caret, sPos, ePos } = state.cachedPositions;

    // Do this first: hidden text has no position to scroll to or highlight
    if (c.reopenCollapsed && caret) openCollapsedAround(mesText, caret);

    // Selecting a rendered range can cause the browser to scroll it into view (and can auto-open
    // closed <details>). Do that first (skipping if still inside a closed <details>), then apply
    // our scroll correction last.
    if (c.highlight && sPos && ePos && (c.reopenCollapsed || !hasClosedDetailsAncestor(mesText, caret))) {
        try { highlightRenderedPositions(sPos, ePos); } catch (err) { console.warn(LOG, 'highlight failed', err); }
    }

    if (c.scrollOnDone && caret) {
        const y = rectYAtPosition(mesText, caret);
        // If the mapping/geometry isn't trustworthy, leave the current scroll alone instead
        // of jumping to the top of the message as a misleading fallback.
        if (y === null) return;

        // Keep the caret at the same screen position it had in the editor. If that was
        // outside the visible chat area, bring it to the middle instead.
        const cr = chat.getBoundingClientRect();
        const margin = Math.min(40, cr.height / 4);
        let desired = state.y;
        if (desired === null || desired < cr.top + margin || desired > cr.bottom - margin) {
            desired = cr.top + cr.height / 2;
        }
        scrollChatBy(chat, y - desired);
    }
}

// Counts user input only while a finishing run is active, so nothing is listening otherwise
function watchUserInput(initialEvent = null) {
    let moved = false;
    const h = (e) => { if (e !== initialEvent) moved = true; };
    const types = ['wheel', 'touchstart', 'mousedown', 'keydown'];
    for (const t of types) window.addEventListener(t, h, { capture: true, passive: true });
    return {
        moved: () => moved,
        release() { for (const t of types) window.removeEventListener(t, h, true); },
    };
}

// Called right before SillyTavern applies (save) or discards (cancel) the edit,
// while the textarea still exists.
async function onEditFinishing(mes, textarea, reason = 'save', initialEvent = null) {
    if (currentEditor === textarea) currentEditor = null;
    const c = cfg();
    if (!c.enabled || (!c.scrollOnDone && !c.highlight && !c.reopenCollapsed)) return;
    const mesId = mes.getAttribute('mesid');
    const chat = document.getElementById('chat');
    if (mesId === null || mesId === '' || !chat) return;

    const currentValue = textarea.value;
    const currentPos = caretPos(textarea);
    const originalValue = originalEditValues.get(textarea);
    const value = reason === 'cancel' && originalValue !== undefined ? originalValue : currentValue;
    const pos = reason === 'cancel' && originalValue !== undefined
        ? mapRawPosition(currentValue, originalValue, currentPos)
        : currentPos;
    const state = {
        mesId,
        pos,
        value,
        y: null,
        rawState: null,
        cachedMesText: null,
        cachedFull: null,
        cachedIdx: null,
        cachedWordStart: -1,
        cachedWordEnd: -1,
        cachedPositions: null,
    };
    if (c.scrollOnDone) {
        try { state.y = caretViewportY(textarea, currentPos); } catch { /* fall back to centering */ }
    }

    const token = ++finishToken;
    // Watch from the start of the finishing sequence, not only after the editor disappears,
    // so scrolling immediately after Save/Cancel takes precedence over delayed restoration.
    // Ignore the event that initiated finishing (e.g. the Escape key itself).
    const watcher = watchUserInput(initialEvent);
    try {
        // Wait for SillyTavern to re-render the message without its editor.
        const done = await waitFor(chat, () => {
            const m = findMessageById(chat, mesId);
            return m && !findEditTextarea(m) ? m : null;
        }, 5000);
        if (!done || token !== finishToken || watcher.moved()) return;

        // Apply once layout has settled, then re-apply briefly in case something else nudges
        // the chat afterwards. Stop immediately if the user scrolls, clicks or types.
        await nextFrame();
        await nextFrame();
        for (const wait of [0, 150, 250]) {
            if (wait) await sleep(wait);
            if (token !== finishToken || watcher.moved()) return;
            const currentMes = findMessageById(chat, mesId);
            if (!currentMes || findEditTextarea(currentMes)) return;
            applyFinish(state, chat, currentMes);
        }
    } finally {
        watcher.release();
    }
}

/* ------------------------------------------------------------------ */
/* Main action                                                         */
/* ------------------------------------------------------------------ */

// Wait until the textarea has stopped resizing (SillyTavern auto-sizes it).
// Initializes `prev` to the current height so an already-sized textarea settles in 1 frame.
async function settleLayout(el, maxFrames = 6) {
    let prev = el.offsetHeight;
    for (let i = 0; i < maxFrames; i++) {
        await nextFrame();
        const h = el.offsetHeight;
        if (h === prev) return;
        prev = h;
    }
}

async function editAtPoint(x, y, hit = null) {
    const mesText = hit?.mesText?.isConnected ? hit.mesText : hoveredMesText(x, y);
    if (!mesText) return;

    const mes = mesText.closest('.mes');
    const editBtn = mes?.querySelector('.mes_edit');
    if (!editBtn) return;

    // Capture rendered context BEFORE entering edit mode (the DOM will change)
    const { full, caretOffset } = getRenderedContext(mesText, x, y, hit?.pos);
    const existing = new Set(mes.querySelectorAll('textarea'));

    // Invalidate any delayed restoration from an older save/cancel before this edit begins.
    finishToken++;
    editStartedAt = performance.now();
    internalEditClick = true;
    try { editBtn.click(); } finally { internalEditClick = false; }

    const textarea = await waitFor(mes, () => {
        const ta = findEditTextarea(mes);
        if (ta) return ta;
        for (const t of mes.querySelectorAll('.mes_text textarea')) {
            if (!existing.has(t)) {
                knownEditAreas.add(t);
                hasFallbackEditArea = true;
                currentEditor = t;
                return t;
            }
        }
        return null;
    }, 1500);
    if (!textarea) return;

    editStartedAt = performance.now();
    currentEditor = textarea;
    originalEditValues.set(textarea, textarea.value);

    const initialValue = textarea.value;
    const pos = Math.min(computeRawIndex(initialValue, full, caretOffset), initialValue.length);

    placeCaret(textarea, pos);

    // Let the textarea finish auto-sizing, then align it under the mouse. If the user has
    // already typed or moved the caret while the layout settled, don't steal focus/selection
    // back or overwrite their interaction with the initial hover position.
    await settleLayout(textarea);
    if (!textarea.isConnected || textarea.value !== initialValue) return;
    const marker = hlIntact();
    const selectionUnchanged = marker?.ta === textarea
        || (!marker && textarea.selectionStart === pos && textarea.selectionEnd === pos);
    if (!selectionUnchanged) return;

    if (cfg().alignCaret) {
        try { alignCaret(textarea, pos, y); } catch (err) { console.warn(LOG, 'caret alignment failed', err); }
    }
    if (textarea.isConnected && document.activeElement !== textarea) {
        textarea.focus({ preventScroll: true });
    }
}

async function trigger(x = lastX, y = lastY, hit = null) {
    if (busy) return;
    busy = true;
    try {
        await editAtPoint(x, y, hit);
    } catch (err) {
        console.error(LOG, err);
    } finally {
        busy = false;
    }
}

/* ------------------------------------------------------------------ */
/* Copy / delete the hovered message                                   */
/* ------------------------------------------------------------------ */

// The whole message (.mes) under the given point: text, name, avatar, anywhere on it
function hoveredMessage(x, y) {
    const el = document.elementFromPoint(x, y);
    return el?.closest?.('#chat .mes') ?? null;
}

function getChatArray() {
    try { return window.SillyTavern?.getContext?.().chat; } catch { return undefined; }
}

// The raw message text (what the edit box shows). While the message is being edited, this is
// the current content of the editor.
function getFullMessageText(mes) {
    const ta = findEditTextarea(mes);
    if (ta) return ta.value;
    const id = getMesId(mes);
    const msg = id >= 0 ? getChatArray()?.[id] : null;
    if (msg && typeof msg.mes === 'string') return msg.mes;
    return mes.querySelector('.mes_text')?.textContent ?? '';
}

// navigator.clipboard only exists on https / localhost, so fall back to execCommand
async function writeClipboard(text) {
    try {
        if (navigator.clipboard && window.isSecureContext) {
            await navigator.clipboard.writeText(text);
            return true;
        }
    } catch { /* try the fallback */ }

    const active = document.activeElement;
    const selStart = active?.selectionStart;
    const selEnd = active?.selectionEnd;
    const tmp = document.createElement('textarea');
    tmp.value = text;
    tmp.setAttribute('readonly', '');
    tmp.style.cssText = 'position:fixed;top:0;left:-9999px;opacity:0;';
    document.body.appendChild(tmp);
    try {
        tmp.select();
        return document.execCommand('copy');
    } catch {
        return false;
    } finally {
        tmp.remove();
        if (active && active.isConnected && typeof active.focus === 'function') {
            active.focus({ preventScroll: true });
            if (typeof selStart === 'number' && typeof active.setSelectionRange === 'function') {
                try { active.setSelectionRange(selStart, selEnd); } catch { /* not a text field */ }
            }
        }
    }
}

async function copyHovered(x = lastX, y = lastY) {
    const mes = hoveredMessage(x, y);
    if (!mes) return;
    const text = getFullMessageText(mes);
    if (!text) {
        window.toastr?.warning('This message is empty, nothing to copy.', 'Hover Edit');
        return;
    }
    const ok = await writeClipboard(text);
    if (ok) window.toastr?.success('Message copied to clipboard.', 'Hover Edit');
    else window.toastr?.error('Could not access the clipboard.', 'Hover Edit');
}

const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = (str) => String(str).replace(/[&<>"']/g, (ch) => ESC_MAP[ch]);

// SillyTavern removes only the current swipe when the last character message has several
function isSwipeOnlyDelete(mes) {
    const id = getMesId(mes);
    if (id < 0) return false;
    const chat = getChatArray();
    const msg = chat?.[id];
    return !!msg && Array.isArray(msg.swipes) && msg.swipes.length > 1 && !msg.is_user && id === chat.length - 1;
}

// Deletes just the swipe that is showing, using SillyTavern's own swipe deletion (the same one
// behind /swipedel), so the message itself stays.
async function deleteCurrentSwipe(mes) {
    // A message that is open in the editor is closed without saving first
    if (findEditTextarea(mes)) {
        const cancelBtn = mes.querySelector('.mes_edit_cancel');
        if (cancelBtn) {
            internalFinish = true;
            try { cancelBtn.click(); } finally { internalFinish = false; }
        }
    }
    currentEditor = null;
    if (typeof ST.deleteSwipe === 'function') {
        await ST.deleteSwipe();
        return;
    }
    const run = window.SillyTavern?.getContext?.().executeSlashCommandsWithOptions;
    if (typeof run === 'function') {
        await run('/swipedel');
        return;
    }
    window.toastr?.warning('This SillyTavern version has no way for Hover Edit to delete a single swipe.', 'Hover Edit');
}

async function confirmDeletion(mes, swipeOnly = isSwipeOnlyDelete(mes)) {
    const id = getMesId(mes);
    const chat = getChatArray();
    const msg = id >= 0 ? chat?.[id] : null;
    const what = swipeOnly ? 'swipe' : 'message';
    let preview = (typeof msg?.mes === 'string' ? msg.mes : (mes.querySelector('.mes_text')?.textContent ?? ''))
        .replace(/\s+/g, ' ').trim();
    if (preview.length > 140) preview = `${preview.slice(0, 140)}…`;
    const html = `<h3>Delete this ${what}?</h3>`
        + (preview ? `<div style="opacity:0.7; margin-top:6px; word-break:break-word;">${escapeHtml(preview)}</div>` : '');

    try {
        const { callGenericPopup, POPUP_TYPE } = await import('../../../popup.js');
        return !!(await callGenericPopup(html, POPUP_TYPE.CONFIRM, '', { okButton: 'Delete', cancelButton: 'Cancel' }));
    } catch (err) {
        console.warn(LOG, 'popup unavailable, using the browser confirm dialog', err);
        return window.confirm(`Delete this ${what}?`);
    }
}

async function deleteAtPoint(x, y) {
    const mes = hoveredMessage(x, y);
    if (!mes) return;
    const mesId = mes.getAttribute('mesid');
    if (getMesId(mes) < 0) return;

    const wasSwipeOnly = isSwipeOnlyDelete(mes);
    if (cfg().confirmDelete && !(await confirmDeletion(mes, wasSwipeOnly))) return;

    // The chat can change while the popup is open
    if (!mes.isConnected || mes.getAttribute('mesid') !== mesId) return;

    const nowSwipeOnly = isSwipeOnlyDelete(mes);
    if (cfg().confirmDelete && nowSwipeOnly !== wasSwipeOnly) {
        if (!(await confirmDeletion(mes, nowSwipeOnly))) return;
        if (!mes.isConnected || mes.getAttribute('mesid') !== mesId) return;
    }

    // Last character message with several swipes: delete only the swipe that is showing
    if (nowSwipeOnly) {
        await deleteCurrentSwipe(mes);
        return;
    }

    // SillyTavern's delete button works on the message that is open in the editor, so enter
    // edit mode first (unless the message is being edited already).
    let openedForDelete = false;
    if (!findEditTextarea(mes)) {
        const editBtn = mes.querySelector('.mes_edit');
        if (!editBtn) {
            window.toastr?.warning('This message cannot be deleted.', 'Hover Edit');
            return;
        }
        const existing = new Set(mes.querySelectorAll('.mes_text textarea'));
        finishToken++;
        editStartedAt = performance.now();
        internalEditClick = true;
        try { editBtn.click(); } finally { internalEditClick = false; }
        const textarea = await waitFor(mes, () => {
            const ta = findEditTextarea(mes);
            if (ta) return ta;
            for (const t of mes.querySelectorAll('.mes_text textarea')) {
                if (!existing.has(t)) {
                    knownEditAreas.add(t);
                    hasFallbackEditArea = true;
                    currentEditor = t;
                    return t;
                }
            }
            return null;
        }, 1500);
        if (!textarea) {
            window.toastr?.warning('Could not open the message to delete it.', 'Hover Edit');
            return;
        }
        openedForDelete = true;
    }

    const delBtn = mes.querySelector('.mes_edit_delete');
    if (!delBtn) {
        if (openedForDelete) {
            const cancelBtn = mes.querySelector('.mes_edit_cancel');
            if (cancelBtn) {
                internalFinish = true;
                try { cancelBtn.click(); } finally { internalFinish = false; }
            }
            currentEditor = null;
        }
        window.toastr?.warning('Could not find the delete button of this message.', 'Hover Edit');
        return;
    }
    currentEditor = null;
    // Hover Edit already asked (or the option is off), so skip SillyTavern's own prompt too.
    // This is the same flag SillyTavern's /del command uses.
    $(delBtn).trigger('click', { fromSlashCommand: true });
}

async function deleteHovered(x = lastX, y = lastY) {
    if (busy) return;
    busy = true;
    try {
        await deleteAtPoint(x, y);
    } catch (err) {
        console.error(LOG, err);
    } finally {
        busy = false;
    }
}

/* ------------------------------------------------------------------ */
/* Save the edit as a new swipe                                        */
/* ------------------------------------------------------------------ */

function cloneExtra(extra, keepTokenCount = false) {
    let copy;
    try { copy = structuredClone(extra ?? {}); } catch { copy = { ...(extra ?? {}) }; }
    if (!keepTokenCount) delete copy.token_count; // text changed, so a cached count would be wrong
    return copy;
}

// Adds the editor's current text to the message as a NEW swipe (and makes it the current one),
// leaving the swipe that was being edited exactly as it was. Character messages only, since
// SillyTavern has no swipes for user messages.
async function saveEditAsNewSwipe(mes, textarea, initialEvent = null) {
    if (swipeSaving) return;
    const mesId = getMesId(mes);
    const chatArr = ST.chat ?? getChatArray();
    const msg = mesId >= 0 ? chatArr?.[mesId] : null;
    if (!msg) { window.toastr?.warning('Could not find this message in the chat.', 'Hover Edit'); return; }
    if (msg.is_user || msg.is_system) {
        window.toastr?.warning('Only character messages can have swipes.', 'Hover Edit');
        return;
    }
    const newText = textarea.value;
    const baseline = originalEditValues.get(textarea);
    if (newText === msg.mes || (baseline !== undefined && newText === baseline)) {
        window.toastr?.info('Nothing was changed, so there is no new swipe to make.', 'Hover Edit');
        return;
    }
    const cancelBtn = mes.querySelector('.mes_edit_cancel');
    if (!cancelBtn) return;

    swipeSaving = true;
    try {
        const tokenPromise = countMessageTokens(newText);

        // Scroll back / highlight like a normal save: the new swipe holds the text you edited.
        onEditFinishing(mes, textarea, 'save', initialEvent).catch((err) => console.warn(LOG, err));

        // Make sure the message has a consistent swipe list before adding to it
        if (!Array.isArray(msg.swipes) || !msg.swipes.length) {
            msg.swipes = [msg.mes];
            msg.swipe_id = 0;
        }
        if (!Array.isArray(msg.swipe_info)) msg.swipe_info = [];
        const cur = Number.isInteger(msg.swipe_id) && msg.swipe_id >= 0 && msg.swipe_id < msg.swipes.length ? msg.swipe_id : 0;
        while (msg.swipe_info.length < msg.swipes.length) {
            msg.swipe_info.push({ send_date: msg.send_date, gen_started: msg.gen_started, gen_finished: msg.gen_finished, extra: {} });
        }
        // The live message data belongs to the unchanged swipe being left: keep its token_count
        msg.swipe_info[cur] = { ...(msg.swipe_info[cur] ?? {}), extra: cloneExtra(msg.extra, true) };

        const sendDate = ST.getMessageTimeStamp?.() ?? new Date().toISOString();
        const newExtra = cloneExtra(msg.extra, false);
        msg.swipes.push(newText);
        const newSwipeIdx = msg.swipes.length - 1;
        msg.swipe_info.push({ send_date: sendDate, extra: cloneExtra(newExtra, false) });
        msg.swipe_id = newSwipeIdx;
        msg.mes = newText;
        msg.send_date = sendDate;
        msg.extra = newExtra;
        delete msg.gen_started;
        delete msg.gen_finished;

        // Close the editor with SillyTavern's own cancel button (which re-renders .mes_text from
        // `msg` above); only invoke updateMessageBlock as a fallback if the editor stays open.
        internalFinish = true;
        try { cancelBtn.click(); } finally { internalFinish = false; }
        if (findEditTextarea(mes)) {
            try { ST.updateMessageBlock?.(mesId, msg); } catch (err) { console.warn(LOG, 're-render failed', err); }
        }

        const counter = mes.querySelector('.swipes-counter');
        if (counter) counter.textContent = `${msg.swipe_id + 1}\u200b/\u200b${msg.swipes.length}`;
        if (mesId === chatArr.length - 1) { try { ST.showSwipeButtons?.(); } catch { /* cosmetic */ } }

        const save = ST.saveChatConditional ?? window.SillyTavern?.getContext?.().saveChat;
        const tokCount = await Promise.race([tokenPromise, sleep(TOKEN_COUNT_WAIT_MS).then(() => undefined)]);
        const tokEl = mes.querySelector('.tokenCounterDisplay');
        if (typeof tokCount === 'number') {
            if (msg.swipe_info[newSwipeIdx]) {
                msg.swipe_info[newSwipeIdx].extra = { ...(msg.swipe_info[newSwipeIdx].extra ?? {}), token_count: tokCount };
            }
            if (chatArr[mesId] === msg && msg.swipe_id === newSwipeIdx && msg.mes === newText) {
                msg.extra.token_count = tokCount;
                if (tokEl) tokEl.textContent = `${tokCount}t`;
            }
        } else {
            if (tokEl) tokEl.textContent = '';
            if (tokCount === undefined) {
                tokenPromise.then((lateCount) => {
                    if (typeof lateCount !== 'number') return;
                    if (msg.swipe_info[newSwipeIdx]) {
                        msg.swipe_info[newSwipeIdx].extra = { ...(msg.swipe_info[newSwipeIdx].extra ?? {}), token_count: lateCount };
                    }
                    if (chatArr[mesId] !== msg || msg.swipe_id !== newSwipeIdx || msg.mes !== newText) return;
                    msg.extra.token_count = lateCount;
                    const curMes = findMessageById(document.getElementById('chat'), mesId);
                    const curTok = curMes?.querySelector('.tokenCounterDisplay');
                    if (curTok) curTok.textContent = `${lateCount}t`;
                    save?.();
                }).catch((err) => console.warn(LOG, err));
            }
        }

        try { await ST.eventSource?.emit(ST.event_types?.MESSAGE_SWIPED, mesId); } catch (err) { console.warn(LOG, err); }
        await save?.();
        window.toastr?.success(`Saved as swipe ${msg.swipe_id + 1}/${msg.swipes.length}.`, 'Hover Edit');
    } catch (err) {
        console.error(LOG, err);
        window.toastr?.error('Could not save the edit as a new swipe. See the console for details.', 'Hover Edit');
    } finally {
        swipeSaving = false;
    }
}

/* ------------------------------------------------------------------ */
/* Post the send box text as the character's message                   */
/* ------------------------------------------------------------------ */

// Who "speaks" the posted message: the open character, or in a group chat the character who
// spoke last. Returns null when that can't be worked out.
function postSpeaker(ctx, chatArr) {
    if (ctx.groupId) {
        for (let i = chatArr.length - 1; i >= 0; i--) {
            const m = chatArr[i];
            if (m && !m.is_user && !m.is_system && m.name) {
                return { name: m.name, original_avatar: m.original_avatar, force_avatar: m.force_avatar };
            }
        }
        return null;
    }
    if (ctx.characterId === undefined || ctx.characterId === null || ctx.characterId === -1) return null;
    const ch = ctx.characters?.[ctx.characterId];
    if (!ch) return null;
    const name = ctx.name2 ?? ch.name;
    return name ? { name } : null;
}

async function postAsCharacter(text, speaker, chatArr) {
    const sendDate = ST.getMessageTimeStamp?.() ?? new Date().toISOString();
    const msg = {
        name: speaker.name,
        is_user: false,
        is_system: false,
        send_date: sendDate,
        mes: text,
        extra: {},
        swipe_id: 0,
        swipes: [text],
        swipe_info: [{ send_date: sendDate, extra: {} }],
    };
    if (speaker.original_avatar) msg.original_avatar = speaker.original_avatar;
    if (speaker.force_avatar) msg.force_avatar = speaker.force_avatar;

    try { ST.hideSwipeButtons?.(); } catch { /* cosmetic */ }

    // Same steps as a normal character reply: add, announce, count tokens, render, announce, save
    chatArr.push(msg);
    const id = chatArr.length - 1;
    let rendered = false;
    let countedText = text;
    let tokenPromise;
    let fastCount;
    try {
        await ST.eventSource?.emit(ST.event_types?.MESSAGE_RECEIVED, id, 'extension');
        countedText = msg.mes;
        tokenPromise = countMessageTokens(countedText);
        fastCount = await Promise.race([tokenPromise, sleep(TOKEN_COUNT_WAIT_MS).then(() => undefined)]);
        if (typeof fastCount === 'number') {
            msg.extra.token_count = fastCount;
            msg.swipe_info[0].extra.token_count = fastCount;
        }
        ST.addOneMessage(msg);
        rendered = true;
        await ST.eventSource?.emit(ST.event_types?.CHARACTER_MESSAGE_RENDERED, id, 'extension');
    } catch (err) {
        // Don't leave orphaned chat data or orphaned rendered DOM elements on failure
        const at = chatArr.lastIndexOf(msg);
        if (at !== -1) chatArr.splice(at, 1);
        if (rendered) {
            findMessageById(document.getElementById('chat'), id)?.remove();
        }
        try { ST.showSwipeButtons?.(); } catch { /* cosmetic */ }
        throw err;
    }
    try { ST.showSwipeButtons?.(); } catch { /* cosmetic */ }
    const save = ST.saveChatConditional ?? window.SillyTavern?.getContext?.().saveChat;
    await save?.();

    // If counting took longer than the quick wait window (e.g. a remote tokenizer),
    // populate the counter and save once it resolves.
    if (fastCount === undefined && tokenPromise) {
        tokenPromise.then((lateCount) => {
            if (typeof lateCount !== 'number') return;
            if (msg.swipe_info[0]) {
                msg.swipe_info[0].extra = { ...(msg.swipe_info[0].extra ?? {}), token_count: lateCount };
            }
            if (chatArr[id] !== msg || msg.swipe_id !== 0 || msg.mes !== countedText) return;
            msg.extra.token_count = lateCount;
            const counter = findMessageById(document.getElementById('chat'), id)?.querySelector('.tokenCounterDisplay');
            if (counter) counter.textContent = `${lateCount}t`;
            save?.();
        }).catch((err) => console.warn(LOG, err));
    }
}

// Tell SillyTavern the send box changed (a real event, so every listener hears it, including
// the one that remembers unsent text)
function notifyInput(ta) {
    ta.dispatchEvent(new Event('input', { bubbles: true }));
}

// SillyTavern remembers unsent text and puts it back in the send box next session. After posting
// the text as a character message it must not come back, so remove any stored draft matching it.
function purgeSavedDraft(text) {
    const wanted = String(text ?? '').trim();
    if (!wanted) return;
    const draftKey = /input|draft|textarea|unsent|restore/i;
    const matches = (key, val) => typeof val === 'string' && val.trim() === wanted && draftKey.test(key);

    for (const store of [window.localStorage, window.sessionStorage]) {
        try {
            for (const key of Object.keys(store)) {
                if (matches(key, store.getItem(key))) store.removeItem(key);
            }
        } catch { /* storage unavailable */ }
    }
    try {
        const accountStorage = window.SillyTavern?.getContext?.().accountStorage;
        const state = accountStorage?.getState?.() ?? accountStorage?.state;
        if (state && typeof state === 'object') {
            for (const key of Object.keys(state)) {
                if (matches(key, state[key])) accountStorage.removeItem(key);
            }
        }
    } catch { /* accountStorage unavailable */ }
}

// Posts what is in the send box as a message from the character, without sending anything to
// the AI. Returns true when it took over the key press.
function postFromSendBox(e) {
    const ta = document.getElementById('send_textarea');
    if (!ta) return false;
    const text = ta.value ?? '';
    if (!text.trim()) {
        e.preventDefault();
        e.stopImmediatePropagation();
        window.toastr?.info('Type something in the send box first.', 'Hover Edit');
        return true;
    }

    let ctx;
    try { ctx = window.SillyTavern.getContext(); } catch { ctx = null; }
    const chatArr = ST.chat ?? ctx?.chat;
    if (!ctx || !Array.isArray(chatArr) || typeof ST.addOneMessage !== 'function') {
        console.warn(LOG, 'missing SillyTavern functions', { ctx: !!ctx, chat: Array.isArray(chatArr), addOneMessage: typeof ST.addOneMessage });
        window.toastr?.warning('This SillyTavern version does not expose what Hover Edit needs to post a message.', 'Hover Edit');
        return false;
    }
    if (ctx.streamingProcessor || ST.is_send_press) {
        e.preventDefault();
        e.stopImmediatePropagation();
        window.toastr?.warning('Wait for the current response to finish generating before posting.', 'Hover Edit');
        return true;
    }
    const speaker = postSpeaker(ctx, chatArr);
    if (!speaker) {
        window.toastr?.warning('Could not tell which character should post this. Open a character chat (in a group chat, a character has to have spoken first).', 'Hover Edit');
        return false;
    }

    e.preventDefault();
    e.stopImmediatePropagation();

    ta.value = '';
    notifyInput(ta); // lets SillyTavern resize the box and update its saved draft
    postAsCharacter(text, speaker, chatArr).then(() => {
        purgeSavedDraft(text);
        // SillyTavern saves the draft a moment after typing, so check once more shortly after
        setTimeout(() => { if (ta.value !== text) purgeSavedDraft(text); }, 1500);
    }).catch((err) => {
        console.error(LOG, err);
        if (!ta.value) { ta.value = text; notifyInput(ta); } // give the text back
        window.toastr?.error('Could not post the message. See the console for details.', 'Hover Edit');
    });
    return true;
}

// What each action hotkey needs under the mouse, and what it does
const HOTKEY_ACTIONS = [
    { setting: 'hotkey', canRun: (x, y) => !!hoveredMesText(x, y), run: () => trigger() },
    { setting: 'copyHotkey', canRun: (x, y) => !!hoveredMessage(x, y), run: () => copyHovered() },
    { setting: 'deleteHotkey', canRun: (x, y) => !!hoveredMessage(x, y), run: () => deleteHovered() },
];

/* ------------------------------------------------------------------ */
/* Events                                                              */
/* ------------------------------------------------------------------ */

function isEditable(el) {
    if (!el) return false;
    const tag = el.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

// Keys pressed inside a message editor. Returns true when the key was consumed.
function handleEditorKey(e) {
    const ta = e.target;
    const mes = ta.closest('.mes');
    if (!mes || e.isComposing) return false;
    const c = cfg();
    if (!c.enabled) return false;

    // Our own save hotkey (only when it isn't SillyTavern's built-in Ctrl + Enter)
    if (!e.repeat && !isNativeSave(c.saveHotkey) && hotkeyMatches(e, c.saveHotkey)) {
        const doneBtn = mes.querySelector('.mes_edit_done');
        if (doneBtn) {
            e.preventDefault();
            e.stopImmediatePropagation();
            doneBtn.click(); // the click handler takes care of scrolling / highlighting
            return true;
        }
    }

    // Save as a new swipe (keeps the swipe being edited as it was)
    if (!e.repeat && hotkeyMatches(e, c.swipeHotkey)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        saveEditAsNewSwipe(mes, ta, e);
        return true;
    }

    // Cancel (Esc) and SillyTavern's own Ctrl/Cmd + Enter save: SillyTavern does the work,
    // we only remember where the caret is so we can take you back to it afterwards.
    if (e.key === 'Escape' && !e.ctrlKey && !e.altKey && !e.metaKey) {
        onEditFinishing(mes, ta, 'cancel', e).catch((err) => console.warn(LOG, err));
        return false;
    }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) {
        onEditFinishing(mes, ta, 'save', e).catch((err) => console.warn(LOG, err));
        return false;
    }

    // Leave the real selection intact. Normal browser editing replaces the selected word;
    // cursor-navigation keys also keep their standard selection behavior.
    return false;
}

function onKeyDown(e) {
    // Hotkey capture mode (started from the settings buttons)
    if (capturing) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (MODIFIER_CODES.has(e.code) || NON_BINDABLE_CODES.has(e.code)) return;
        if (e.code === 'Escape') {
            capturing = null;
            syncListeners();
            refreshHotkeyButtons();
            return;
        }
        if (e.code === 'Tab' && !e.ctrlKey && !e.altKey && !e.metaKey) {
            window.toastr?.warning('Tab cannot be bound without Ctrl, Alt or Meta.', 'Hover Edit');
            return;
        }
        // The save/post hotkeys are pressed while typing, so anything that types (letters, Enter,
        // Space, Shift + key...) would break typing. Only Ctrl/Alt/Meta combos and F-keys are safe.
        if ((capturing === 'save' || capturing === 'swipe' || capturing === 'post') && !e.ctrlKey && !e.altKey && !e.metaKey && !/^F\d{1,2}$/.test(e.code)) {
            window.toastr?.warning('Hotkeys used while editing need Ctrl, Alt or Meta (or a non-typing key like F2).', 'Hover Edit');
            return;
        }
        const clash = Object.entries(HOTKEY_SLOTS)
            .find(([key, slot]) => key !== capturing && hotkeyMatches(e, cfg()[slot.setting]));
        if (clash) {
            window.toastr?.warning(`That combination is already used for the ${clash[1].name} hotkey.`, 'Hover Edit');
            return;
        }
        cfg()[HOTKEY_SLOTS[capturing].setting] = { code: e.code, ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey, meta: e.metaKey };
        capturing = null;
        syncListeners();
        saveSettingsDebounced();
        refreshHotkeyButtons();
        return;
    }

    if (!cfg().enabled) return;

    // "Post as character" hotkey: in the send box, whatever the connection status is
    if (e.target?.id === 'send_textarea' && e.isTrusted && !e.repeat && !e.isComposing
        && hotkeyMatches(e, cfg().postHotkey) && postFromSendBox(e)) return;

    if (isEditTextarea(e.target) && handleEditorKey(e)) return;

    if (e.repeat) return;
    const action = HOTKEY_ACTIONS.find((a) => hotkeyMatches(e, cfg()[a.setting]));
    if (!action) return;
    const hk = cfg()[action.setting];

    // Don't hijack plain keys while the user is typing somewhere
    const hasModifier = hk.ctrl || hk.alt || hk.meta;
    if (!hasModifier && isEditable(e.target)) return;

    if (!action.canRun(lastX, lastY)) return;

    e.preventDefault();
    e.stopPropagation();
    action.run();
}

function onDblClick(e) {
    const c = cfg();
    if (!e.isTrusted || !c.enabled || !c.clickToEdit || !c.clickNeedsDouble) return;
    // Ignore the second click if click 1 just triggered an outside-click save (which closes
    // the previous editor and can shift message layout underneath the cursor).
    if (performance.now() - lastOutsideSaveAt < DOUBLE_AFTER_SAVE_MS) return;
    tryClickEdit(e);
}

function onMouseMove(e) {
    lastX = e.clientX;
    lastY = e.clientY;
}

// Every primary press: remember where it started (to tell clicks from drags), cancel hotkey
// capture when clicking elsewhere, and drop our word marker when the user places their own caret.
function onPointerDown(e) {
    if (e.button === 0) {
        lastDown = {
            x: e.clientX,
            y: e.clientY,
            editorRef: isEditTextarea(e.target) && typeof WeakRef === 'function' ? new WeakRef(e.target) : null,
        };
    }
    if (capturing && !e.target?.closest?.('.hover_edit_hotkey_btn')) {
        capturing = null;
        syncListeners();
        refreshHotkeyButtons();
    }
    if (activeHl && e.target === activeHl.ta) activeHl = null;
}

// True when the press-and-release of this click stayed in place (so it wasn't a text drag)
function isPlainClick(e) {
    if (e.detail === 0) return false; // keyboard-activated click
    return !lastDown || Math.hypot(e.clientX - lastDown.x, e.clientY - lastDown.y) <= CLICK_SLOP;
}

// Is there a glyph of a word right under this point? (not a gap, punctuation or empty space)
function pointOnWord(x, y, pos = caretFromPoint(x, y)) {
    if (!pos || pos.node.nodeType !== Node.TEXT_NODE) return false;
    const text = pos.node.nodeValue;
    // The caret can sit on either side of the character that was hit
    for (const off of [pos.offset, pos.offset - 1]) {
        if (off < 0 || off >= text.length || !isWordAt(text, off)) continue;
        const c = text.charCodeAt(off);
        const start = c >= 0xDC00 && c <= 0xDFFF && off > 0 ? off - 1 : off;
        const hi = text.charCodeAt(start);
        const end = Math.min(text.length, start + (hi >= 0xD800 && hi <= 0xDBFF ? 2 : 1));
        const range = document.createRange();
        range.setStart(pos.node, start);
        range.setEnd(pos.node, end);
        for (const r of range.getClientRects()) {
            if (x >= r.left - 1 && x <= r.right + 1 && y >= r.top - 1 && y <= r.bottom + 1) return true;
        }
    }
    return false;
}

// "Click a word to edit": same as pressing the edit hotkey with the mouse over that word.
// Passes the resolved `mesText` and `pos` directly into `trigger` so hit-testing only runs once.
function tryClickEdit(e) {
    if (e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || !isPlainClick(e)) return;
    const target = e.target;
    if (!(target instanceof Element) || target.closest(INTERACTIVE_IN_TEXT)) return;
    const mesText = hoveredMesText(e.clientX, e.clientY);
    if (!mesText) return;
    const pos = caretFromPoint(e.clientX, e.clientY);
    if (!pointOnWord(e.clientX, e.clientY, pos)) return;
    trigger(e.clientX, e.clientY, { mesText, pos });
}

// The message editor that is open right now, if any (O(1) in the common case)
function activeEditor() {
    if (currentEditor?.isConnected) return currentEditor;
    const ta = document.getElementById('curEditTextarea')
        ?? document.querySelector('#chat .mes_text textarea.edit_textarea');
    if (ta && isEditTextarea(ta)) return (currentEditor = ta);
    if (hasFallbackEditArea) {
        for (const t of document.querySelectorAll('#chat .mes_text textarea')) {
            if (knownEditAreas.has(t)) return (currentEditor = t);
        }
    }
    return (currentEditor = null);
}

// "Click outside to save": presses the editor's own save button, so SillyTavern does the
// saving and the scroll / highlight restoration works exactly like with the checkmark.
// Returns true when a save was triggered.
function saveOnOutsideClick(e) {
    if (capturing || e.detail === 0 || !isPlainClick(e)) return false;
    if (performance.now() - editStartedAt < OUTSIDE_SAVE_GRACE) return false;
    const ta = activeEditor();
    const target = e.target;
    if (!ta || !(target instanceof Element) || !target.isConnected) return false;

    // Pressing inside the editor and releasing outside (selecting text) is not an outside click
    if (target === ta || lastDown?.editorRef?.deref() === ta) return false;
    if (target.closest(KEEP_EDITING)) return false;
    const mes = ta.closest('.mes');
    // Other interactive elements of this same message (e.g. reasoning editor or <summary> toggle)
    // keep the edit open.
    if (mes?.contains(target) && target.closest('textarea, input, select, button, a, summary, .menu_button, [contenteditable="true"]')) return false;

    const doneBtn = mes?.querySelector('.mes_edit_done');
    if (!doneBtn) return false;
    lastOutsideSaveAt = performance.now();
    doneBtn.click(); // goes through onClickCapture below, which handles scroll / highlight
    return true;
}

// Clicking the checkmark (save), X (cancel), delete, SillyTavern's edit button, or (when enabled)
// a message word / the area outside the editor. Capture phase, so the textarea still exists.
function onClickCapture(e) {
    const c = cfg();
    if (!c.enabled) return;
    const target = e.target;
    if (!(target instanceof Element)) return;

    // Single combined ancestor walk for all message edit buttons
    const btn = target.closest('.mes_edit_done, .mes_edit_cancel, .mes_edit_delete, .mes_edit');
    if (btn) {
        if (btn.classList.contains('mes_edit_delete')) {
            currentEditor = null;
            return;
        }
        if (internalFinish || internalEditClick) return;
        if (!btn.classList.contains('mes_edit')) {
            const mes = btn.closest('.mes');
            const textarea = findEditTextarea(mes);
            if (!textarea) return;
            const reason = btn.classList.contains('mes_edit_cancel') ? 'cancel' : 'save';
            onEditFinishing(mes, textarea, reason, e).catch((err) => console.warn(LOG, err));
            return;
        }

        // A pending save/cancel restoration must never override a newer edit session. Also
        // remember the initial raw value for edits started from SillyTavern's own edit button.
        finishToken++;
        editStartedAt = performance.now();
        const mes = btn.closest('.mes');
        if (!mes) return;
        const existing = new Set(mes.querySelectorAll('.mes_text textarea'));
        waitFor(mes, () => {
            let textarea = findEditTextarea(mes);
            if (!textarea) {
                for (const ta of mes.querySelectorAll('.mes_text textarea')) {
                    if (!existing.has(ta)) {
                        knownEditAreas.add(ta);
                        hasFallbackEditArea = true;
                        currentEditor = ta;
                        textarea = ta;
                        break;
                    }
                }
            }
            if (!textarea) return null;
            editStartedAt = performance.now();
            if (!originalEditValues.has(textarea)) originalEditValues.set(textarea, textarea.value);
            return textarea;
        }, 1500).catch((err) => console.warn(LOG, 'could not capture edit baseline', err));
        return;
    }

    // Real mouse clicks only: our own programmatic clicks must not re-enter these
    if (!e.isTrusted) return;
    if (c.saveOnOutsideClick && saveOnOutsideClick(e)) return;
    if (c.clickToEdit && !c.clickNeedsDouble) tryClickEdit(e);
}

let keyDownAttached = false;
let pointerDownAttached = false;
let clickAttached = false;
let mouseMoveAttached = false;
let dblClickAttached = false;
let attachedEventSource = null;
let attachedEditEvent = null;

// Dynamically attach/detach global listeners so disabled extensions have zero overhead
function syncListeners() {
    const c = cfg();
    const needKeyOrPointer = !!(c.enabled || capturing);
    const needClick = !!c.enabled;
    const needMouseMove = !!c.enabled;
    const needDblClick = !!(c.enabled && c.clickToEdit && c.clickNeedsDouble);

    if (needKeyOrPointer !== keyDownAttached) {
        if (needKeyOrPointer) window.addEventListener('keydown', onKeyDown, true);
        else window.removeEventListener('keydown', onKeyDown, true);
        keyDownAttached = needKeyOrPointer;
    }
    if (needKeyOrPointer !== pointerDownAttached) {
        if (needKeyOrPointer) document.addEventListener('pointerdown', onPointerDown, true);
        else document.removeEventListener('pointerdown', onPointerDown, true);
        pointerDownAttached = needKeyOrPointer;
    }
    if (needClick !== clickAttached) {
        if (needClick) document.addEventListener('click', onClickCapture, true);
        else document.removeEventListener('click', onClickCapture, true);
        clickAttached = needClick;
    }
    if (needMouseMove !== mouseMoveAttached) {
        if (needMouseMove) document.addEventListener('mousemove', onMouseMove, { passive: true });
        else document.removeEventListener('mousemove', onMouseMove);
        mouseMoveAttached = needMouseMove;
    }
    if (needDblClick !== dblClickAttached) {
        if (needDblClick) document.addEventListener('dblclick', onDblClick, true);
        else document.removeEventListener('dblclick', onDblClick, true);
        dblClickAttached = needDblClick;
    }

    const ctx = window.SillyTavern?.getContext?.();
    const evSrc = ST.eventSource ?? ctx?.eventSource;
    const evType = ST.event_types?.MESSAGE_EDITED ?? ctx?.event_types?.MESSAGE_EDITED;
    const needMessageEdited = !!(c.enabled && evSrc && evType);
    if (needMessageEdited !== !!attachedEventSource) {
        if (needMessageEdited) {
            evSrc.on(evType, onMessageEdited);
            attachedEventSource = evSrc;
            attachedEditEvent = evType;
        } else if (attachedEventSource) {
            if (typeof attachedEventSource.removeListener === 'function') {
                attachedEventSource.removeListener(attachedEditEvent, onMessageEdited);
            } else {
                attachedEventSource.off?.(attachedEditEvent, onMessageEdited);
            }
            attachedEventSource = null;
            attachedEditEvent = null;
        }
    }
}

/* ------------------------------------------------------------------ */
/* Settings UI                                                         */
/* ------------------------------------------------------------------ */

function refreshHotkeyButtons() {
    for (const [key, slot] of Object.entries(HOTKEY_SLOTS)) {
        $(slot.btn).text(capturing === key ? 'Press a key combo… (Esc to cancel)' : hotkeyLabel(cfg()[slot.setting]));
    }
    $('#hover_edit_save_note').text(isNativeSave(cfg().saveHotkey)
        ? 'Ctrl + Enter is already built into SillyTavern, so Hover Edit leaves the saving to it and only watches it (to scroll back and highlight). Pick another combo and Hover Edit saves the edit itself.'
        : 'Hover Edit saves the edit with this combo while you are typing in a message editor. SillyTavern\'s own Ctrl + Enter still works too.');
}

function buildSettingsUI() {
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
                <hr style="margin:8px 0;" />
                <small>Mouse-only use (no hotkeys needed):</small>
                <label class="checkbox_label" for="hover_edit_click_edit" title="Does the same as the edit hotkey, at the word you click. Links, images and buttons inside messages keep working, and dragging to select text does not start an edit.">
                    <input type="checkbox" id="hover_edit_click_edit" />
                    <span>Click a word in a message to edit it</span>
                </label>
                <label class="checkbox_label" for="hover_edit_click_double" style="margin-left:22px;">
                    <input type="checkbox" id="hover_edit_click_double" />
                    <span>Require a double click</span>
                </label>
                <label class="checkbox_label" for="hover_edit_click_save" title="Clicking anywhere outside the message editor presses its save (checkmark) button. Use the X button or Esc to cancel instead.">
                    <input type="checkbox" id="hover_edit_click_save" />
                    <span>Click outside the editor to save the edit</span>
                </label>
                <hr style="margin:8px 0;" />
                <div style="margin-top:8px;">
                    <small>Edit hotkey (hover a message, then press it):</small>
                    <div style="display:flex; gap:6px; margin-top:4px;">
                        <div id="hover_edit_hotkey_btn" class="menu_button hover_edit_hotkey_btn" style="flex:1;"></div>
                        <div id="hover_edit_reset_btn" class="menu_button" title="Reset to Alt + E">Reset</div>
                    </div>
                    <small style="opacity:0.7; display:block; margin-top:4px;">
                        Keys without Ctrl/Alt/Meta are ignored while you're typing in a text box.
                    </small>
                </div>
                <div style="margin-top:8px;">
                    <small>Copy hotkey (hover a message, then press it to copy the whole message):</small>
                    <div style="display:flex; gap:6px; margin-top:4px;">
                        <div id="hover_edit_copy_hotkey_btn" class="menu_button hover_edit_hotkey_btn" style="flex:1;"></div>
                        <div id="hover_edit_copy_reset_btn" class="menu_button" title="Reset to ${hotkeyLabel(HOTKEY_COPY_DEFAULT)}">Reset</div>
                    </div>
                </div>
                <div style="margin-top:8px;">
                    <small>Delete hotkey (hover a message, then press it to delete it):</small>
                    <div style="display:flex; gap:6px; margin-top:4px;">
                        <div id="hover_edit_delete_hotkey_btn" class="menu_button hover_edit_hotkey_btn" style="flex:1;"></div>
                        <div id="hover_edit_delete_reset_btn" class="menu_button" title="Reset to ${hotkeyLabel(HOTKEY_DELETE_DEFAULT)}">Reset</div>
                    </div>
                    <label class="checkbox_label" for="hover_edit_confirm_delete" title="When off, the delete hotkey removes the message right away, without any prompt.">
                        <input type="checkbox" id="hover_edit_confirm_delete" />
                        <span>Ask for confirmation before deleting</span>
                    </label>
                </div>
                <div style="margin-top:8px;">
                    <small>Save hotkey (while editing a message):</small>
                    <div style="display:flex; gap:6px; margin-top:4px;">
                        <div id="hover_edit_save_hotkey_btn" class="menu_button hover_edit_hotkey_btn" style="flex:1;"></div>
                        <div id="hover_edit_save_reset_btn" class="menu_button" title="Reset to ${hotkeyLabel(HOTKEY_SAVE_DEFAULT)}">Reset</div>
                    </div>
                    <small id="hover_edit_save_note" style="opacity:0.7; display:block; margin-top:4px;"></small>
                </div>
                <div style="margin-top:8px;">
                    <small>Save as new swipe hotkey (while editing a character message):</small>
                    <div style="display:flex; gap:6px; margin-top:4px;">
                        <div id="hover_edit_swipe_hotkey_btn" class="menu_button hover_edit_hotkey_btn" style="flex:1;"></div>
                        <div id="hover_edit_swipe_reset_btn" class="menu_button" title="Reset to ${hotkeyLabel(HOTKEY_SWIPE_DEFAULT)}">Reset</div>
                    </div>
                    <small style="opacity:0.7; display:block; margin-top:4px;">Adds your edited text as a new swipe of the same message and switches to it. The swipe you were editing stays as it was.</small>
                </div>
                <div style="margin-top:8px;">
                    <small>Post as character hotkey (while typing in the send box):</small>
                    <div style="display:flex; gap:6px; margin-top:4px;">
                        <div id="hover_edit_post_hotkey_btn" class="menu_button hover_edit_hotkey_btn" style="flex:1;"></div>
                        <div id="hover_edit_post_reset_btn" class="menu_button" title="Reset to ${hotkeyLabel(HOTKEY_POST_DEFAULT)}">Reset</div>
                    </div>
                    <small style="opacity:0.7; display:block; margin-top:4px;">Posts what is in the send box as a message from the character, right away, without sending anything to the AI. Works whatever the connection status is.</small>
                </div>
            </div>
        </div>
    </div>`;
    $('#extensions_settings2').append(html);

    const bind = (id, key) => {
        $(id).prop('checked', cfg()[key]).on('change', function () {
            cfg()[key] = !!$(this).prop('checked');
            syncListeners();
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
    // "Require a double click" only means something while click-to-edit is on
    const syncClickOptions = () => $('#hover_edit_click_double').prop('disabled', !cfg().clickToEdit);
    $('#hover_edit_click_edit').on('change', syncClickOptions);
    syncClickOptions();

    for (const [key, slot] of Object.entries(HOTKEY_SLOTS)) {
        $(slot.btn).on('click', () => {
            capturing = capturing === key ? null : key;
            syncListeners();
            refreshHotkeyButtons();
        });
        $(slot.reset).on('click', () => {
            cfg()[slot.setting] = { ...slot.def };
            capturing = null;
            syncListeners();
            saveSettingsDebounced();
            refreshHotkeyButtons();
        });
    }
    refreshHotkeyButtons();
}

jQuery(() => {
    loadSettings();
    buildSettingsUI();
    syncListeners();
    console.log(LOG, 'loaded');
});