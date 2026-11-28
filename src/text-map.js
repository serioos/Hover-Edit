// Hover Edit 2.0.0 — Rendered <-> Raw Markdown Text Mapping & Word Boundaries

const KEEP = /[\p{L}\p{N}]/u;
const WORDCH = /[\p{L}\p{N}\p{M}]/u;
const NO_SPACE_SCRIPT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}]/u;

// O(1) ASCII lookup tables.
// Underscore ('_') is deliberately excluded from ASCII_WORD: isWordAt() allows it only
// between two word chars (snake_case), so _italic_ / __bold__ selections exclude Markdown underscores.
const ASCII_KEEP = new Array(128).fill('');
const ASCII_WORD = new Uint8Array(128);
for (let c = 48; c <= 57; c++) { ASCII_KEEP[c] = String.fromCharCode(c); ASCII_WORD[c] = 1; }
for (let c = 65; c <= 90; c++) { ASCII_KEEP[c] = String.fromCharCode(c + 32); ASCII_WORD[c] = 1; }
for (let c = 97; c <= 122; c++) { ASCII_KEEP[c] = String.fromCharCode(c); ASCII_WORD[c] = 1; }

// Sticky regexes: match strictly at lastIndex.
// HTML tags (excluding <https://...> and <user@email.com> autolinks).
const RE_TAG = /<\/?(?![a-zA-Z][a-zA-Z0-9+.\-]{1,31}:[^\s>]*>)(?![^\s<>"]+@[^\s<>"]+>)[a-zA-Z](?:"[^"]*"|'[^']*'|[^'">]){0,2000}>/y;
// {{macros}} allowing single '}' inside macro arguments (e.g. JSON).
const RE_MACRO = /\{\{(?:[^}\n]|\}(?!\}))*\}\}/y;
// HTML entities.
const RE_ENTITY = /&(?:#\d{1,7}|#[xX][0-9a-fA-F]{1,6}|[a-zA-Z][a-zA-Z0-9]{1,31});/y;

const keepCache = new Map();
const wordCache = new Map();
let cachedSegmenter = null;

function sticky(re, str, i) {
    re.lastIndex = i;
    return re.test(str) ? re.lastIndex : -1;
}

function nextCharIndex(str, idx) {
    const cp = str.codePointAt(idx);
    return idx + (cp !== undefined && cp > 0xFFFF ? 2 : 1);
}

function skipTag(str, i) {
    if (str.charCodeAt(i + 1) === 33 && str.startsWith('<!--', i)) {
        const end = str.indexOf('-->', i + 4);
        return end < 0 ? str.length : end + 3;
    }
    return sticky(RE_TAG, str, i);
}

// i is at ']' directly followed by '(': returns index after matching ')' or -1.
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

// i is at '![': skips the entire markdown image (alt text is not rendered as visible text).
function skipImage(str, i) {
    let depth = 1;
    const lim = Math.min(str.length, i + 500);
    for (let j = i + 2; j < lim; j++) {
        const ch = str.charCodeAt(j);
        if (ch === 10) return -1;
        if (ch === 91 && !isEscaped(str, j)) {
            depth++;
        } else if (ch === 93 && !isEscaped(str, j)) {
            if (--depth === 0) {
                return str.charCodeAt(j + 1) === 40 ? skipLinkDest(str, j) : -1;
            }
        }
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

/**
 * Reduce a string to lowercased letters/digits, tracking each kept char's source index.
 * For raw markdown, skips HTML tags/comments, {{macros}}, entities, code fence headers,
 * and link/image targets (while keeping literal content inside code blocks/spans).
 */
export function normalize(str, isRaw = false, withMap = true, splitOffset = -1) {
    const n = str.length;
    let out = '';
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
                out += ch;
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
                if ((c === 96 || c === 126) && atLineStart(str, i)) {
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
                    if (end !== -1) {
                        inlineCodeEnd = end;
                    } else {
                        while (i < n && str.charCodeAt(i) === 96) i++;
                        continue;
                    }
                }
                let next = -1;
                if (c === 123) {
                    if (str.charCodeAt(i + 1) === 123) next = sticky(RE_MACRO, str, i);
                } else if (fenceChar === 0 && i >= inlineCodeEnd && !isEscaped(str, i)) {
                    if (c === 60) next = skipTag(str, i);
                    else if (c === 38) next = sticky(RE_ENTITY, str, i);
                    else if (c === 93 && str.charCodeAt(i + 1) === 40) next = skipLinkDest(str, i);
                    else if (c === 33 && str.charCodeAt(i + 1) === 91) next = skipImage(str, i);
                }
                if (next !== -1) { i = next; continue; }
            }
            i++;
            continue;
        }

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
            out += v;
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
        text: out,
        map: map ? map.subarray(0, mLen) : null,
        splitCount,
        lastKeptEnd,
    };
}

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
            break;
        }
    }
    return best;
}

export function matchIndex(srcText, dstText, k) {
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

export function countBelow(arr, v) {
    let lo = 0;
    let hi = arr.length;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (arr[mid] < v) lo = mid + 1; else hi = mid;
    }
    return lo;
}

/**
 * Map a caret offset in rendered visible text to the corresponding index in raw markdown.
 */
export function computeRawIndex(raw, full, caretOffset) {
    const R = normalize(full, false, false, caretOffset);
    const W = normalize(raw, true, true);
    const wLen = W.text.length;

    if (!wLen) return caretOffset === 0 ? 0 : raw.length;

    const k = R.splitCount;
    const a = Math.max(0, Math.min(wLen, matchIndex(R.text, W.text, k)));
    const gap = Math.max(0, caretOffset - R.lastKeptEnd);

    const base = a > 0 ? nextCharIndex(raw, W.map[a - 1]) : 0;
    const limit = a < wLen ? W.map[a] : raw.length;

    if (gap > 0 && caretOffset > 0) {
        const prevCh = full[caretOffset - 1];
        if (/\s/.test(prevCh)) {
            const nextCh = full[caretOffset];
            if (nextCh && !KEEP.test(nextCh)) {
                const hit = raw.indexOf(nextCh, base);
                if (hit !== -1 && hit < limit) return hit;
            }
            return limit;
        }
        const hit = raw.lastIndexOf(prevCh, limit - 1);
        if (hit >= base) return hit + 1;
    }

    return Math.min(base + gap, limit);
}

/**
 * Map a caret position from a modified raw string back to a related raw string (used on cancel).
 */
export function mapRawPosition(fromRaw, toRaw, pos) {
    if (fromRaw === toRaw) return Math.max(0, Math.min(toRaw.length, pos));

    const from = normalize(fromRaw, true);
    const to = normalize(toRaw, true);
    if (!to.text.length) return toRaw.length;

    const clamped = Math.max(0, Math.min(fromRaw.length, pos));
    const k = countBelow(from.map, clamped);
    const a = Math.max(0, Math.min(to.text.length, matchIndex(from.text, to.text, k)));
    const fromBase = k > 0 ? nextCharIndex(fromRaw, from.map[k - 1]) : 0;
    const gap = fromRaw.slice(fromBase, Math.max(fromBase, clamped));
    const toBase = a > 0 ? nextCharIndex(toRaw, to.map[a - 1]) : 0;
    const toLimit = a < to.text.length ? to.map[a] : toRaw.length;

    if (/\s$/.test(gap)) return toLimit;
    return Math.max(toBase, Math.min(toBase + gap.length, toLimit));
}

export function prepareRawFinishState(raw, pos) {
    const W = normalize(raw, true);
    const k = countBelow(W.map, pos);
    let afterSpace = k === 0;
    if (!afterSpace) {
        const from = nextCharIndex(raw, W.map[k - 1]);
        afterSpace = /\s/.test(raw.slice(from, Math.max(from, pos)));
    }
    return { W, k, afterSpace };
}

export function locateRenderedFromState(full, rawState, kOffset = 0, normFull = null) {
    const R = normFull ?? normalize(full);
    if (!R.text.length) return null;
    const { W, k, afterSpace } = rawState;
    const targetK = Math.max(0, Math.min(W.text.length, k + kOffset));
    const a = Math.max(0, Math.min(R.text.length, matchIndex(W.text, R.text, targetK)));
    const useNext = a < R.text.length && (a === 0 || (kOffset === 0 && afterSpace));
    const li = useNext ? a : a - 1;
    return li >= 0 ? R.map[li] : null;
}

/* ------------------------------------------------------------------ */
/* Word boundary utilities                                             */
/* ------------------------------------------------------------------ */

export function isWordCh(str, i) {
    const c = str.charCodeAt(i);
    if (c !== c) return false;
    if (c < 128) return ASCII_WORD[c] === 1;
    if (c >= 0xD800 && c <= 0xDFFF) {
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

export function isWordAt(str, i) {
    if (isWordCh(str, i)) return true;
    const c = str.charCodeAt(i);
    return (c === 39 || c === 8217 || c === 95)
        && i > 0 && isWordCh(str, i - 1) && isWordCh(str, i + 1);
}

export function expandWord(str, i) {
    const LIM = 200;
    const ci = str.charCodeAt(i);
    const cpStart = (ci & 0xFC00) === 0xDC00 && i > 0 && (str.charCodeAt(i - 1) & 0xFC00) === 0xD800 ? i - 1 : i;
    const sc = str.charCodeAt(cpStart);
    const cpEnd = cpStart + ((sc & 0xFC00) === 0xD800 && cpStart + 1 < str.length && (str.charCodeAt(cpStart + 1) & 0xFC00) === 0xDC00 ? 2 : 1);

    let s = cpStart;
    let e = cpEnd;
    while (s > 0 && i - s < LIM && isWordAt(str, s - 1)) s--;
    while (e < str.length && e - i < LIM && isWordAt(str, e)) e++;
    const slice = str.slice(s, e);
    if (e - s > 24 || NO_SPACE_SCRIPT.test(slice)) {
        try {
            cachedSegmenter = cachedSegmenter || new Intl.Segmenter(undefined, { granularity: 'word' });
            for (const seg of cachedSegmenter.segment(slice)) {
                const a = s + seg.index;
                const b = a + seg.segment.length;
                if (i >= a && i < b) return [a, b];
            }
        } catch { /* Intl.Segmenter unavailable */ }
        return [cpStart, cpEnd];
    }
    return [s, e];
}

export function wordIndexNear(str, pos) {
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
