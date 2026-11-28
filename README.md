# Hover Edit (v2.0.0)

A quality of life [SillyTavern](https://github.com/SillyTavern/SillyTavern) extension that lets you hover your mouse right where you want to edit a message, press a hotkey (or double click), and jump straight to that exact spot in edit mode—rebuilt from scratch in **2.0.0** for modern SillyTavern (1.19.x+), smoother performance, and resilient scroll restoration alongside message-formatting extensions.

## What's New in 2.0.0

- **Ground-up modular architecture:** Split into focused ES modules (`src/st-api.js`, `src/text-map.js`, `src/dom-caret.js`, `src/restore.js`, `src/actions.js`, `src/settings.js`, `src/constants.js`) plus a scoped `style.css`, keeping zero build steps and 100% settings compatibility with 1.6.x.
- **Resilient caret-scroll restoration against formatting extensions:** Replaced fixed post-save timers with a reactive settling guard (`MESSAGE_UPDATED` sync + `MutationObserver` + `ResizeObserver` + programmatic scroll-drift interception). When another extension reshapes a message into cards, tables, status blocks, or iframes—or nudges scroll—Hover Edit automatically re-anchors the viewport until layout settles, while still yielding immediately on any user wheel, touch, click, or key input.
- **Visible-text-aware DOM walking:** Ignores `<style>`, `<script>`, `<noscript>`, and `<template>` nodes injected by HTML/CSS formatting extensions so both hover-to-edit and post-edit caret mapping stay accurate. Includes nearby-anchor and proportional fallbacks when a formatting extension hides or replaces the edited block.
- **Modern SillyTavern 1.19.x API integration:** Uses `SillyTavern.getContext()` natively (`deleteMessage` without edit-mode flicker, `humanizedDateTime`, `callGenericPopup`, `swipe.refresh`, `powerUserSettings.auto_save_msg_edits`, `eventSource`/`eventTypes`, `getTokenCountAsync`) with safe fallbacks for older versions.
- **Auto-save on Escape fix:** Correctly detects SillyTavern's `auto_save_msg_edits` setting when `Escape` is pressed so caret restoration maps against the saved text instead of the discarded baseline.

## Features

- **Hover + hotkey editing (`Alt + E`):** Point at a word in any message, press the hotkey, and enter edit mode with the caret placed right under your cursor.
- **Mouse-only workflow:** Double click (or optionally single click) any word to edit it, and click anywhere outside the edit box to save.
- **Fully rebindable hotkeys:** Click any hotkey button in **Extensions → Hover Edit** and press your preferred key combination.
- **Caret stays under your mouse:** Scrolls the chat (and internal editor if fixed-height) so the caret lands at your cursor's vertical position.
- **Scrolls back to your caret on save or cancel:** Keeps the rendered text at your last caret position anchored on screen, even when formatting extensions reshape the message afterwards.
- **Reopens collapsible `<details>` blocks:** Automatically reopens collapsible blocks containing your last caret position after saving or canceling.
- **Word highlighting:** Selects the word at the caret when entering edit mode and highlights the corresponding word after saving or canceling.
- **Save hotkey (`Alt + W`):** Saves while typing in an editor; SillyTavern's built-in `Ctrl + Enter` continues working too.
- **Save as new swipe (`Alt + Q`):** Appends your edited text as a new swipe on character messages without modifying the original swipe.
- **Post as character (`Alt + Enter`):** Posts text from the send box directly as the active character (or last-speaking character in a group chat) without calling the AI.
- **Copy (`Alt + C`) & Delete (`Alt + Delete`) hotkeys:** Hover anywhere on a message to copy its raw text or delete it (with optional confirmation and swipe-only deletion on multi-swipe last character messages).
- **Non-blocking token count refresh:** Updates `.tokenCounterDisplay` and cached swipe token counts asynchronously after edits.

## Installation

### Manual

1. Extract the `Hover-Edit` folder into your SillyTavern extensions directory:
   - `data/<your-user>/extensions/` (typically `data/default-user/extensions/`), or
   - `public/scripts/extensions/third-party/` on older versions.
2. Reload SillyTavern.

## License

[MIT](LICENSE)
