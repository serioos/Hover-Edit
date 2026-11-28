// Hover Edit 2.0.0 — Core Message Actions
// Edit at point, copy raw message, delete message/swipe, save as new swipe, post as character,
// and non-blocking token count refresh.

import { LOG, TIMING } from './constants.js';
import {
    addOneMessage,
    countMessageTokens,
    countMessageTokensDetailed,
    deleteMessageDirect,
    deleteSwipeDirect,
    emitEvent,
    getChatArray,
    getContext,
    getTimestamp,
    hasDeleteMessageDirect,
    hideSwipeButtons,
    isGenerationInProgress,
    refreshSwipeButtons,
    saveChat,
    showConfirmPopup,
    showSwipeButtons,
    updateMessageBlock,
} from './st-api.js';
import { cfg } from './settings.js';
import {
    alignCaret,
    editorState,
    findEditTextarea,
    findMessageById,
    getMesId,
    getRenderedContext,
    hlIntact,
    hoveredMesText,
    hoveredMessage,
    placeCaret,
    registerFallbackTextarea,
    settleLayout,
    sleep,
    waitFor,
} from './dom-caret.js';
import { computeRawIndex } from './text-map.js';
import { cancelActiveRestore, onEditFinishing } from './restore.js';

export const actionState = {
    busy: false,
    swipeSaving: false,
    posting: false,
    editStartedAt: 0,
    internalFinish: false,
    internalEditClick: false,
};

let pendingDraftTimer = 0;

export function cancelPendingDraftPurge() {
    if (pendingDraftTimer) {
        clearTimeout(pendingDraftTimer);
        pendingDraftTimer = 0;
    }
}

const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = (str) => String(str).replace(/[&<>"']/g, (ch) => ESC_MAP[ch]);

/* ------------------------------------------------------------------ */
/* Token count refresh                                                 */
/* ------------------------------------------------------------------ */

export async function refreshMessageTokenCount(id) {
    const chatArr = getChatArray();
    const msg = chatArr?.[id];
    if (!msg || typeof msg.mes !== 'string') return;

    const editedText = msg.mes;
    const expectedSwipe = msg.swipe_id;
    const prevCount = msg.extra?.token_count;

    const { ok, count } = await countMessageTokensDetailed(editedText);
    if (!ok) return;

    const curChat = getChatArray();
    if (curChat?.[id] !== msg || msg.mes !== editedText || msg.swipe_id !== expectedSwipe) return;

    if (!msg.extra || typeof msg.extra !== 'object') msg.extra = {};
    if (count !== null) msg.extra.token_count = count;
    else delete msg.extra.token_count;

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
        await saveChat(true);
    }
}

/* ------------------------------------------------------------------ */
/* Edit at point                                                       */
/* ------------------------------------------------------------------ */

function waitForEditTextarea(mes, existing) {
    return waitFor(mes, () => {
        const ta = findEditTextarea(mes);
        if (ta) return ta;
        for (const t of mes.querySelectorAll('.mes_text textarea')) {
            if (!existing.has(t)) {
                registerFallbackTextarea(t);
                return t;
            }
        }
        return null;
    }, TIMING.EDITOR_OPEN_TIMEOUT_MS);
}

async function editAtPoint(x, y, hit = null) {
    const mesText = hit?.mesText?.isConnected ? hit.mesText : hoveredMesText(x, y);
    if (!mesText) return;

    const mes = mesText.closest('.mes');
    const editBtn = mes?.querySelector('.mes_edit');
    if (!editBtn) return;

    const { full, caretOffset } = getRenderedContext(mesText, x, y, hit?.pos);
    const existing = new Set(mes.querySelectorAll('.mes_text textarea'));

    cancelActiveRestore();
    actionState.editStartedAt = performance.now();
    actionState.internalEditClick = true;
    try {
        editBtn.click();
    } finally {
        actionState.internalEditClick = false;
    }

    const textarea = await waitForEditTextarea(mes, existing);
    if (!textarea) return;

    actionState.editStartedAt = performance.now();
    editorState.currentEditor = textarea;
    editorState.originalEditValues.set(textarea, textarea.value);

    const initialValue = textarea.value;
    const pos = Math.min(computeRawIndex(initialValue, full, caretOffset), initialValue.length);
    const settings = cfg();

    placeCaret(textarea, pos, settings.highlight);

    await settleLayout(textarea);
    if (!textarea.isConnected || textarea.value !== initialValue) return;
    const marker = hlIntact();
    const selectionUnchanged = marker?.ta === textarea
        || (!marker && textarea.selectionStart === pos && textarea.selectionEnd === pos);
    if (!selectionUnchanged) return;

    if (cfg().alignCaret) {
        try {
            alignCaret(textarea, pos, y);
        } catch (err) {
            console.warn(LOG, 'caret alignment failed', err);
        }
    }
    if (textarea.isConnected && document.activeElement !== textarea) {
        textarea.focus({ preventScroll: true });
    }
}

export async function triggerEdit(x, y, hit = null) {
    if (actionState.busy) return;
    actionState.busy = true;
    try {
        await editAtPoint(x, y, hit);
    } catch (err) {
        console.error(LOG, err);
    } finally {
        actionState.busy = false;
    }
}

/* ------------------------------------------------------------------ */
/* Copy hovered message                                                */
/* ------------------------------------------------------------------ */

function getFullMessageText(mes) {
    const ta = findEditTextarea(mes);
    if (ta) return ta.value;
    const id = getMesId(mes);
    const msg = id >= 0 ? getChatArray()?.[id] : null;
    if (msg && typeof msg.mes === 'string') return msg.mes;
    return mes.querySelector('.mes_text')?.textContent ?? '';
}

async function writeClipboard(text) {
    try {
        if (navigator.clipboard && window.isSecureContext) {
            await navigator.clipboard.writeText(text);
            return true;
        }
    } catch { /* fallback below */ }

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
        if (active?.isConnected && typeof active.focus === 'function') {
            active.focus({ preventScroll: true });
            if (typeof selStart === 'number' && typeof active.setSelectionRange === 'function') {
                try { active.setSelectionRange(selStart, selEnd); } catch { /* ignore */ }
            }
        }
    }
}

export async function copyHovered(x, y) {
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

/* ------------------------------------------------------------------ */
/* Delete hovered message / swipe                                      */
/* ------------------------------------------------------------------ */

function isSwipeOnlyDelete(mes) {
    const id = getMesId(mes);
    if (id < 0) return false;
    const chat = getChatArray();
    const msg = chat?.[id];
    return Boolean(msg && Array.isArray(msg.swipes) && msg.swipes.length > 1 && !msg.is_user && id === chat.length - 1);
}

function closeOpenEditorQuietly(mes) {
    if (!findEditTextarea(mes)) return;
    const cancelBtn = mes.querySelector('.mes_edit_cancel');
    if (cancelBtn) {
        actionState.internalFinish = true;
        try { cancelBtn.click(); } finally { actionState.internalFinish = false; }
    }
    editorState.currentEditor = null;
}

async function confirmDeletion(mes, swipeOnly) {
    const id = getMesId(mes);
    const msg = id >= 0 ? getChatArray()?.[id] : null;
    const what = swipeOnly ? 'swipe' : 'message';
    let preview = (typeof msg?.mes === 'string' ? msg.mes : (mes.querySelector('.mes_text')?.textContent ?? ''))
        .replace(/\s+/g, ' ').trim();
    if (preview.length > 140) preview = `${preview.slice(0, 140)}…`;
    const html = `<h3>Delete this ${what}?</h3>`
        + (preview ? `<div class="hover_edit_confirm_preview">${escapeHtml(preview)}</div>` : '');

    const res = await showConfirmPopup(html, 'Delete', 'Cancel');
    if (res !== null) return res;
    return window.confirm(`Delete this ${what}?`);
}

async function deleteAtPoint(x, y) {
    const mes = hoveredMessage(x, y);
    if (!mes) return;
    const mesIdStr = mes.getAttribute('mesid');
    const mesId = getMesId(mes);
    if (mesId < 0) return;

    const wasSwipeOnly = isSwipeOnlyDelete(mes);
    if (cfg().confirmDelete && !(await confirmDeletion(mes, wasSwipeOnly))) return;
    if (!mes.isConnected || mes.getAttribute('mesid') !== mesIdStr) return;

    const nowSwipeOnly = isSwipeOnlyDelete(mes);
    if (cfg().confirmDelete && nowSwipeOnly !== wasSwipeOnly) {
        if (!(await confirmDeletion(mes, nowSwipeOnly))) return;
        if (!mes.isConnected || mes.getAttribute('mesid') !== mesIdStr) return;
    }

    cancelActiveRestore();

    if (nowSwipeOnly) {
        closeOpenEditorQuietly(mes);
        const ok = await deleteSwipeDirect();
        if (!ok) {
            window.toastr?.warning('This SillyTavern version has no way for Hover Edit to delete a single swipe.', 'Hover Edit');
        }
        return;
    }

    // Fast path on SillyTavern 1.19+: delete directly via context API without edit-mode flicker.
    if (hasDeleteMessageDirect()) {
        closeOpenEditorQuietly(mes);
        if (await deleteMessageDirect(mesId, undefined)) return;
    }

    // Fallback for older SillyTavern versions: open editor and click .mes_edit_delete.
    let openedForDelete = false;
    if (!findEditTextarea(mes)) {
        const editBtn = mes.querySelector('.mes_edit');
        if (!editBtn) {
            window.toastr?.warning('This message cannot be deleted.', 'Hover Edit');
            return;
        }
        const existing = new Set(mes.querySelectorAll('.mes_text textarea'));
        actionState.editStartedAt = performance.now();
        actionState.internalEditClick = true;
        try { editBtn.click(); } finally { actionState.internalEditClick = false; }
        const textarea = await waitForEditTextarea(mes, existing);
        if (!textarea) {
            window.toastr?.warning('Could not open the message to delete it.', 'Hover Edit');
            return;
        }
        openedForDelete = true;
    }

    const delBtn = mes.querySelector('.mes_edit_delete');
    if (!delBtn) {
        if (openedForDelete) closeOpenEditorQuietly(mes);
        window.toastr?.warning('Could not find the delete button of this message.', 'Hover Edit');
        return;
    }
    editorState.currentEditor = null;
    $(delBtn).trigger('click', { fromSlashCommand: true });
}

export async function deleteHovered(x, y) {
    if (actionState.busy) return;
    actionState.busy = true;
    try {
        await deleteAtPoint(x, y);
    } catch (err) {
        console.error(LOG, err);
    } finally {
        actionState.busy = false;
    }
}

/* ------------------------------------------------------------------ */
/* Save edit as new swipe                                              */
/* ------------------------------------------------------------------ */

function cloneExtra(extra, keepTokenCount = false) {
    let copy;
    try { copy = structuredClone(extra ?? {}); } catch { copy = { ...(extra ?? {}) }; }
    if (!keepTokenCount) delete copy.token_count;
    return copy;
}

export async function saveEditAsNewSwipe(mes, textarea, initialEvent = null) {
    if (actionState.swipeSaving) return;
    const mesId = getMesId(mes);
    const chatArr = getChatArray();
    const msg = mesId >= 0 ? chatArr?.[mesId] : null;
    if (!msg) {
        window.toastr?.warning('Could not find this message in the chat.', 'Hover Edit');
        return;
    }
    if (msg.is_user || msg.is_system) {
        window.toastr?.warning('Only character messages can have swipes.', 'Hover Edit');
        return;
    }
    const newText = textarea.value;
    const baseline = editorState.originalEditValues.get(textarea);
    if (newText === msg.mes || (baseline !== undefined && newText === baseline)) {
        window.toastr?.info('Nothing was changed, so there is no new swipe to make.', 'Hover Edit');
        return;
    }
    const cancelBtn = mes.querySelector('.mes_edit_cancel');
    if (!cancelBtn) return;

    actionState.swipeSaving = true;
    try {
        const tokenPromise = countMessageTokens(newText);

        onEditFinishing(mes, textarea, 'swipe', initialEvent, cfg).catch((err) => console.warn(LOG, err));

        if (!Array.isArray(msg.swipes) || !msg.swipes.length) {
            msg.swipes = [msg.mes];
            msg.swipe_id = 0;
        }
        if (!Array.isArray(msg.swipe_info)) msg.swipe_info = [];
        const cur = Number.isInteger(msg.swipe_id) && msg.swipe_id >= 0 && msg.swipe_id < msg.swipes.length ? msg.swipe_id : 0;
        while (msg.swipe_info.length < msg.swipes.length) {
            msg.swipe_info.push({ send_date: msg.send_date, gen_started: msg.gen_started, gen_finished: msg.gen_finished, extra: {} });
        }
        msg.swipe_info[cur] = { ...(msg.swipe_info[cur] ?? {}), extra: cloneExtra(msg.extra, true) };

        const sendDate = getTimestamp();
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

        actionState.internalFinish = true;
        try { cancelBtn.click(); } finally { actionState.internalFinish = false; }
        if (findEditTextarea(mes)) {
            try { updateMessageBlock(mesId, msg); } catch (err) { console.warn(LOG, 're-render failed', err); }
        }

        const counter = mes.querySelector('.swipes-counter');
        if (counter) counter.textContent = `${msg.swipe_id + 1}\u200b/\u200b${msg.swipes.length}`;
        if (mesId === chatArr.length - 1) {
            showSwipeButtons();
            refreshSwipeButtons(true);
        }

        const tokCount = await Promise.race([tokenPromise, sleep(TIMING.TOKEN_COUNT_WAIT_MS).then(() => undefined)]);
        const tokEl = mes.querySelector('.tokenCounterDisplay');
        if (typeof tokCount === 'number') {
            if (msg.swipe_info[newSwipeIdx]) {
                msg.swipe_info[newSwipeIdx].extra = { ...(msg.swipe_info[newSwipeIdx].extra ?? {}), token_count: tokCount };
            }
            const curChat = getChatArray();
            if (curChat?.[mesId] === msg && msg.swipe_id === newSwipeIdx && msg.mes === newText) {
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
                    const curChat = getChatArray();
                    if (curChat?.[mesId] !== msg || msg.swipe_id !== newSwipeIdx || msg.mes !== newText) return;
                    msg.extra.token_count = lateCount;
                    const curMes = findMessageById(document.getElementById('chat'), mesId);
                    const curTok = curMes?.querySelector('.tokenCounterDisplay');
                    if (curTok) curTok.textContent = `${lateCount}t`;
                    return saveChat(true);
                }).catch((err) => console.warn(LOG, err));
            }
        }

        try { await emitEvent('MESSAGE_SWIPED', mesId); } catch (err) { console.warn(LOG, err); }
        await saveChat(false);
        window.toastr?.success(`Saved as swipe ${msg.swipe_id + 1}/${msg.swipes.length}.`, 'Hover Edit');
    } catch (err) {
        console.error(LOG, err);
        window.toastr?.error('Could not save the edit as a new swipe. See the console for details.', 'Hover Edit');
    } finally {
        actionState.swipeSaving = false;
    }
}

/* ------------------------------------------------------------------ */
/* Post send-box text as character                                     */
/* ------------------------------------------------------------------ */

function resolvePostSpeaker(ctx, chatArr) {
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
    const sendDate = getTimestamp();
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

    hideSwipeButtons();
    chatArr.push(msg);
    const id = chatArr.length - 1;
    let rendered = false;
    let countedText = text;
    let tokenPromise;
    let fastCount;

    try {
        await emitEvent('MESSAGE_RECEIVED', id, 'extension');
        countedText = msg.mes;
        tokenPromise = countMessageTokens(countedText);
        fastCount = await Promise.race([tokenPromise, sleep(TIMING.TOKEN_COUNT_WAIT_MS).then(() => undefined)]);
        if (typeof fastCount === 'number') {
            msg.extra.token_count = fastCount;
            msg.swipe_info[0].extra.token_count = fastCount;
        }
        addOneMessage(msg);
        rendered = true;
        await emitEvent('CHARACTER_MESSAGE_RENDERED', id, 'extension');
    } catch (err) {
        const at = chatArr.lastIndexOf(msg);
        if (at !== -1) chatArr.splice(at, 1);
        if (rendered) findMessageById(document.getElementById('chat'), id)?.remove();
        showSwipeButtons();
        throw err;
    }

    showSwipeButtons();
    try {
        await saveChat(false);
    } catch (err) {
        console.warn(LOG, 'message posted, but chat could not be saved', err);
        window.toastr?.warning('Message posted, but the chat could not be saved.', 'Hover Edit');
    }

    if (fastCount === undefined && tokenPromise) {
        tokenPromise.then((lateCount) => {
            if (typeof lateCount !== 'number') return;
            if (msg.swipe_info[0]) {
                msg.swipe_info[0].extra = { ...(msg.swipe_info[0].extra ?? {}), token_count: lateCount };
            }
            const curChat = getChatArray();
            if (curChat?.[id] !== msg || msg.swipe_id !== 0 || msg.mes !== countedText) return;
            msg.extra.token_count = lateCount;
            const counter = findMessageById(document.getElementById('chat'), id)?.querySelector('.tokenCounterDisplay');
            if (counter) counter.textContent = `${lateCount}t`;
            return saveChat(true);
        }).catch((err) => console.warn(LOG, err));
    }
}

function notifyInput(ta) {
    ta.dispatchEvent(new Event('input', { bubbles: true }));
}

function purgeSavedDraft(text) {
    const wanted = String(text ?? '').trim();
    if (!wanted) return;
    const draftKey = /input|draft|textarea|unsent|restore/i;
    const matchesVal = (val) => typeof val === 'string' && val.trim() === wanted;

    for (const store of [window.localStorage, window.sessionStorage]) {
        try {
            for (const key of Object.keys(store)) {
                if (draftKey.test(key) && matchesVal(store.getItem(key))) store.removeItem(key);
            }
        } catch { /* storage unavailable */ }
    }
    try {
        const accountStorage = getContext()?.accountStorage;
        const state = accountStorage?.getState?.() ?? accountStorage?.state;
        if (state && typeof state === 'object') {
            for (const key of Object.keys(state)) {
                if (draftKey.test(key) && matchesVal(state[key])) accountStorage.removeItem(key);
            }
        }
    } catch { /* accountStorage unavailable */ }
}

export function postFromSendBox(e) {
    const ta = document.getElementById('send_textarea');
    if (!ta) return false;
    if (actionState.posting) {
        e.preventDefault();
        e.stopImmediatePropagation();
        return true;
    }
    const text = ta.value ?? '';
    if (!text.trim()) {
        e.preventDefault();
        e.stopImmediatePropagation();
        window.toastr?.info('Type something in the send box first.', 'Hover Edit');
        return true;
    }

    const ctx = getContext();
    const chatArr = getChatArray();
    if (!ctx || !Array.isArray(chatArr)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        window.toastr?.warning('This SillyTavern version does not expose what Hover Edit needs to post a message.', 'Hover Edit');
        return true;
    }
    if (isGenerationInProgress()) {
        e.preventDefault();
        e.stopImmediatePropagation();
        window.toastr?.warning('Wait for the current response to finish generating before posting.', 'Hover Edit');
        return true;
    }

    const speaker = resolvePostSpeaker(ctx, chatArr);
    if (!speaker) {
        e.preventDefault();
        e.stopImmediatePropagation();
        window.toastr?.warning('Could not tell which character should post this. Open a character chat (in a group chat, a character has to have spoken first).', 'Hover Edit');
        return true;
    }

    e.preventDefault();
    e.stopImmediatePropagation();

    actionState.posting = true;
    ta.value = '';
    notifyInput(ta);
    postAsCharacter(text, speaker, chatArr).then(() => {
        purgeSavedDraft(text);
        cancelPendingDraftPurge();
        pendingDraftTimer = setTimeout(() => {
            pendingDraftTimer = 0;
            if (ta.value !== text) purgeSavedDraft(text);
        }, 1500);
    }).catch((err) => {
        console.error(LOG, err);
        if (!ta.value) { ta.value = text; notifyInput(ta); }
        window.toastr?.error('Could not post the message. See the console for details.', 'Hover Edit');
    }).finally(() => {
        actionState.posting = false;
    });
    return true;
}
