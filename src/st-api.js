// Hover Edit 2.0.0 — SillyTavern API Adapter (targets SillyTavern 1.19.x with graceful fallbacks)

import { extension_settings } from '../../../../extensions.js';
import * as ST from '../../../../../script.js';
import { LOG } from './constants.js';

let cachedTokenCounter; // undefined = unresolved, null = unavailable, function = counter
let counterPromise = null;

export function getContext() {
    try {
        return window.SillyTavern?.getContext?.() ?? null;
    } catch {
        return null;
    }
}

export function getExtensionSettings() {
    return getContext()?.extensionSettings ?? extension_settings;
}

export function saveSettingsDebounced() {
    const fn = getContext()?.saveSettingsDebounced ?? ST.saveSettingsDebounced;
    fn?.();
}

export function getChatArray() {
    const ctx = getContext();
    return ctx?.chat ?? ST.chat;
}

function getEventSource() {
    const ctx = getContext();
    return ctx?.eventSource ?? ST.eventSource ?? null;
}

function getEventTypes() {
    const ctx = getContext();
    return ctx?.eventTypes ?? ctx?.event_types ?? ST.event_types ?? {};
}

export function isAutoSaveEditsEnabled() {
    const ctx = getContext();
    return Boolean(ctx?.powerUserSettings?.auto_save_msg_edits);
}

export function isGenerationInProgress() {
    const ctx = getContext();
    return Boolean(ctx?.streamingProcessor || ST.is_send_press);
}

export function getTimestamp() {
    const ctx = getContext();
    if (typeof ctx?.humanizedDateTime === 'function') return ctx.humanizedDateTime();
    if (typeof ST.getMessageTimeStamp === 'function') return ST.getMessageTimeStamp();
    return new Date().toISOString();
}

export async function saveChat(debounced = false) {
    const ctx = getContext();
    const fn = debounced
        ? (ST.saveChatDebounced ?? ctx?.saveChat ?? ST.saveChatConditional)
        : (ctx?.saveChat ?? ST.saveChatConditional ?? ST.saveChatDebounced);
    if (typeof fn === 'function') return await fn();
}

export function showSwipeButtons() {
    try {
        const ctx = getContext();
        (ctx?.swipe?.show ?? ST.showSwipeButtons)?.();
    } catch { /* cosmetic */ }
}

export function hideSwipeButtons() {
    try {
        const ctx = getContext();
        (ctx?.swipe?.hide ?? ST.hideSwipeButtons)?.();
    } catch { /* cosmetic */ }
}

export function refreshSwipeButtons(updateCounters = true) {
    try {
        const ctx = getContext();
        (ctx?.swipe?.refresh ?? ST.refreshSwipeButtons)?.(updateCounters, false);
    } catch { /* cosmetic */ }
}

export function addOneMessage(msg, opts) {
    const fn = getContext()?.addOneMessage ?? ST.addOneMessage;
    if (typeof fn !== 'function') throw new Error('addOneMessage is unavailable');
    return fn(msg, opts);
}

export function updateMessageBlock(mesId, msg, opts) {
    const fn = getContext()?.updateMessageBlock ?? ST.updateMessageBlock;
    if (typeof fn === 'function') fn(mesId, msg, opts);
}

export function hasDeleteMessageDirect() {
    const fn = getContext()?.deleteMessage ?? ST.deleteMessage;
    return typeof fn === 'function';
}

export async function deleteMessageDirect(mesId, swipeIdx = undefined) {
    const fn = getContext()?.deleteMessage ?? ST.deleteMessage;
    if (typeof fn !== 'function') return false;
    await fn(Number(mesId), swipeIdx, false);
    return true;
}

export async function deleteSwipeDirect() {
    if (typeof ST.deleteSwipe === 'function') {
        await ST.deleteSwipe();
        return true;
    }
    const run = getContext()?.executeSlashCommandsWithOptions;
    if (typeof run === 'function') {
        await run('/swipedel');
        return true;
    }
    return false;
}

export async function showConfirmPopup(html, okButton = 'Delete', cancelButton = 'Cancel') {
    const ctx = getContext();
    if (typeof ctx?.callGenericPopup === 'function' && ctx?.POPUP_TYPE) {
        return Boolean(await ctx.callGenericPopup(html, ctx.POPUP_TYPE.CONFIRM, '', { okButton, cancelButton }));
    }
    try {
        const { callGenericPopup, POPUP_TYPE } = await import('../../../../popup.js');
        return Boolean(await callGenericPopup(html, POPUP_TYPE.CONFIRM, '', { okButton, cancelButton }));
    } catch (err) {
        console.warn(LOG, 'popup unavailable, falling back to window.confirm', err);
        return null; // caller falls back to window.confirm
    }
}

async function resolveTokenCounter() {
    if (cachedTokenCounter !== undefined) return cachedTokenCounter;
    if (counterPromise) return counterPromise;
    counterPromise = (async () => {
        const ctx = getContext();
        if (typeof ctx?.getTokenCountAsync === 'function') return (cachedTokenCounter = ctx.getTokenCountAsync);
        if (typeof ST.getTokenCountAsync === 'function') return (cachedTokenCounter = ST.getTokenCountAsync);
        try {
            const mod = await import('../../../../tokenizers.js');
            if (typeof mod?.getTokenCountAsync === 'function') return (cachedTokenCounter = mod.getTokenCountAsync);
            if (typeof mod?.getTokenCount === 'function') return (cachedTokenCounter = mod.getTokenCount);
        } catch { /* older SillyTavern version without scripts/tokenizers.js */ }
        if (typeof ctx?.getTokenCount === 'function') return (cachedTokenCounter = ctx.getTokenCount);
        return (cachedTokenCounter = null);
    })().finally(() => {
        counterPromise = null;
    });
    return counterPromise;
}

export async function countMessageTokensDetailed(text) {
    if (!text) return { ok: true, count: null };
    try {
        const fn = await resolveTokenCounter();
        if (!fn) return { ok: false, count: null };
        const raw = await fn(text, 0);
        const count = Number.isFinite(raw) && raw > 0 ? Math.round(raw) : null;
        return { ok: true, count };
    } catch (err) {
        console.warn(LOG, 'could not count tokens', err);
        return { ok: false, count: null };
    }
}

export async function countMessageTokens(text) {
    const res = await countMessageTokensDetailed(text);
    return res.count;
}

export function emitEvent(eventKey, ...args) {
    const evSrc = getEventSource();
    const evTypes = getEventTypes();
    const type = evTypes?.[eventKey];
    if (!evSrc || !type) return Promise.resolve();
    return Promise.resolve(evSrc.emit(type, ...args));
}

export function onEvent(eventKey, handler) {
    const evSrc = getEventSource();
    const evTypes = getEventTypes();
    const type = evTypes?.[eventKey];
    if (!evSrc || !type) return () => {};
    evSrc.on(type, handler);
    return () => {
        if (typeof evSrc.removeListener === 'function') evSrc.removeListener(type, handler);
        else evSrc.off?.(type, handler);
    };
}
