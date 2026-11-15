# Hover Edit

A quality of life [SillyTavern](https://github.com/SillyTavern/SillyTavern) extension that lets you hover your mouse right where you want to edit a message, press a hotkey (or just double click), and be instantly brought to that exact spot in edit mode, instead of having to scroll and read through the edit box to find it first.

## Features

- **Hover + hotkey editing.** Point at a word in any message, press the hotkey, and the message switches to edit mode with the text caret already sitting where your mouse was.
- **Works with the mouse alone.** Double click a word in a message to edit it there, and click anywhere outside the edit box to save. No hotkeys needed. Both can be turned off, and the double click can be turned into a single click.
- **Fully rebindable hotkeys.** Click a hotkey button in the settings, press whatever combination you want (with or without Ctrl / Alt / Shift / Meta), done.
- **Caret stays under your mouse.** After entering edit mode, the chat scrolls so the caret lands where your cursor is, so the text doesn't jump away from where you were looking. This can be turned off.
- **Scrolls back to your caret when you finish, whether you save or cancel.** When you save an edit (checkmark, a save hotkey, or clicking outside) or cancel it (X button or `Esc`), the chat scrolls to the spot in the rendered message where your caret was, at the same screen position, instead of jumping to the top or bottom of the message. This can be turned off.
- **Reopens collapsible blocks you edited in.** If the caret was inside a collapsible block (a `<details>` block, like the "Internal States" block some presets add), the block is reopened after saving or canceling, so the scroll and highlight can land on the right spot instead of the block staying collapsed. This can be turned off.
- **Selects the word at the caret.** When you enter edit mode, the word under the caret is a real text selection. Start typing, paste, or delete to replace that word just like any other selected text. Arrow keys and other selection commands keep their normal browser behavior. After saving or canceling, the corresponding word is highlighted in the rendered message. This can be turned off.
- **Save hotkey.** Press it while typing in the editor to save the edit. SillyTavern's own `Ctrl + Enter` keeps working too.
- **Save as a new swipe.** While editing a character message, press the swipe hotkey to add your edited text as a new swipe of the same message and switch to it. The swipe you were editing stays exactly as it was, so you can swipe back and compare.
- **Post as character.** While typing in the send box, press the post hotkey to post the text as a message from the character instead of sending it to the AI. Handy when your API isn't connected, or when you simply want to write the character's reply yourself. In a group chat the character who spoke last is used.
- **Markdown and format aware.** Works with messages containing `*actions*`, `**bold**`, quotes, HTML (including multi-line tags and comments), `{{macros}}`, entities, links and images, numbered lists, inline code spans, and code blocks such as fenced JSON, even though the edit box shows different text than the rendered message.
- **Copy the whole message with a hotkey.** Hover anywhere on a message and press the copy hotkey to put its full raw text (what the edit box shows) on the clipboard. If the message is open in the editor, the current editor content is copied.
- **Delete a message with a hotkey.** Hover a message and press the delete hotkey. By default Hover Edit asks for confirmation first; the confirmation can be turned off in the settings.
- Works on user messages, character messages, and swipes.

## Default hotkeys

All of these can be changed in **Extensions → Hover Edit**.

| Action | Default | Where it works |
| --- | --- | --- |
| Edit | `Alt + E` | Hover a message that isn't being edited |
| Copy whole message | `Alt + C` | Hover any message (including one being edited) |
| Delete message | `Alt + Delete` | Hover any message |
| Save edit | `Alt + W` | While typing in a message editor |
| Save edit as new swipe | `Alt + Q` | While typing in a character message editor |
| Post as character | `Alt + Enter` | While typing in the send box |

## Installation

### From inside SillyTavern (recommended)

1. Open the **Extensions** panel (the stacked-blocks icon).
2. Click **Install extension**.
3. Paste this URL and confirm:

   ```
   https://github.com/serioos/Hover-Edit
   ```

4. Reload SillyTavern if it doesn't refresh on its own.

Installing this way also lets SillyTavern update the extension for you.

### Manual

1. Download or clone this repository.
2. Put the folder (named `Hover-Edit`) in your SillyTavern extensions directory:
   - `data/<your-user>/extensions/` (usually `data/default-user/extensions/`), or
   - `public/scripts/extensions/third-party/` on older versions.
3. Reload SillyTavern.

## Usage

1. Move your mouse over the exact spot in a message you want to change.
2. Press the edit hotkey (default `Alt + E`), or double click the word.
3. The word at the caret is selected when highlighting is enabled. Start typing to replace it, or use the arrow keys to move the caret normally.
4. Save with the save hotkey (default `Alt + W`), `Ctrl + Enter`, the checkmark, or by clicking outside the editor. Press `Alt + Q` instead to keep the original and save your version as a new swipe.

Open **Extensions → Hover Edit** to change settings.

## Settings

| Setting | Default | What it does |
| --- | --- | --- |
| Enabled | On | Turns the extension on or off. |
| Scroll so the caret lands under the mouse | On | After entering edit mode, scrolls the chat so the caret is at the same screen position your mouse was. |
| After saving or canceling an edit, scroll to where the caret was | On | When an edit is saved or canceled, scrolls the chat so the rendered text at your last caret position is where the caret was on screen (or centered if it was off-screen). Stops if you scroll, click or type. |
| Highlight the word at the caret | On | Selects the word at the caret in the editor, and highlights the corresponding word in the rendered message after saving or canceling. The editor selection is real, so typing replaces the selected word. |
| Click a word in a message to edit it | On | A click on a word does the same as the edit hotkey. Links, images, buttons and other clickable things inside messages keep their normal behavior, clicks on spaces or punctuation are ignored, and dragging to select text never starts an edit. Ctrl, Alt, Shift or Meta clicks are ignored too. |
| Require a double click | On | Makes click-to-edit need a double click instead of a single click, to avoid accidental edits. |
| Click outside the editor to save the edit | On | Clicking outside the message editor presses its save (checkmark) button, so scrolling back and highlighting work as usual. Clicks on message buttons (the X to cancel, delete, copy...), reasoning toggles, extension settings, and popups are left alone. Selecting text in the editor and releasing the mouse outside it does not save. Use the X button or `Esc` to cancel. |
| After an edit, reopen the collapsed block the caret was in | On | After saving or canceling, reopens the collapsible (`<details>`) block that contains your last caret position, since SillyTavern re-renders it closed. |
| Edit hotkey | `Alt + E` | Click the button, then press the combination you want. `Esc`, clicking the button again, or clicking elsewhere cancels, and **Reset** restores the default. |
| Copy hotkey | `Alt + C` | Same way. Copies the whole message under the mouse (raw text, without reasoning). |
| Delete hotkey | `Alt + Delete` | Same way. Deletes the message under the mouse. |
| Ask for confirmation before deleting | On | Shows a confirm popup (with a short preview of the message) before the delete hotkey removes anything. When off, the message is deleted immediately and SillyTavern's own delete prompt is skipped as well. |
| Save hotkey | `Alt + W` | Same way. Saves the edit while you are typing in a message editor. Needs Ctrl, Alt or Meta (or an `F` key like `F2`) since you press it while typing. SillyTavern's own `Ctrl + Enter` keeps working too, and if you bind the save hotkey to `Ctrl + Enter` itself, SillyTavern does the saving and Hover Edit only watches it. |
| Save as new swipe hotkey | `Alt + Q` | Same way. While a character message is open in the editor, adds the edited text as a new swipe of that message (and switches to it) instead of overwriting the current one. Needs Ctrl, Alt or Meta (or an `F` key). Does nothing if the text is unchanged. |
| Post as character hotkey | `Alt + Enter` | Same way. In the send box, posts the text as a message from the character without sending anything to the AI, whatever the connection status is. Needs Ctrl, Alt or Meta (or an `F` key). In a group chat the character who spoke last is used; with no character open, or no earlier character message in a group, nothing is posted. |

**Notes**

- A hotkey with no modifier (for example just `E`) is ignored while you're typing in a text box, so it can't interfere with normal typing. Combinations that include Ctrl, Alt, or Meta work everywhere.
- The edit hotkey only does something when your mouse is over the text of a message that isn't already being edited. The copy and delete hotkeys work anywhere on a message (text, name, avatar), including a message that is being edited.
- Two actions can't share one combination: Hover Edit refuses a combo that is already used by another of its hotkeys.
- Like SillyTavern's own delete button, deleting the last character message when it has several swipes removes only the current swipe. The confirmation popup says "swipe" in that case.
- With **Click outside the editor to save** on, the click (or double click) that saves the edit only saves it. It does not also start a new edit, so click again to edit another message.
- Save as new swipe only works on character messages (SillyTavern has no swipes for user messages). It triggers SillyTavern's "message swiped" event, like a normal swipe change, and saves the chat.
- Default settings only apply to options you haven't saved yet. If you are updating from an older version and want the new defaults, press the **Reset** buttons next to the hotkeys and tick the options you want.

## How it works

What you see in the chat is rendered text, but the edit box contains the raw text (markdown symbols, macros, and so on), so a simple character offset doesn't line up. Hover Edit:

1. Finds which character in the rendered message is under your mouse.
2. Reduces both the rendered and raw text to just their letters and numbers, ignoring markdown, punctuation, whitespace differences, and things that never render as text (HTML tags and comments, `{{macros}}`, entities, code fence lines like ` ```json `, link and image targets). Inside code blocks and inline code spans HTML/entities/links are kept as is, since they render literally.
3. Matches the text around your mouse (centered, before, and after it) against the raw text to find the same spot, then places the caret there.

It only maps text when you invoke editing or finish an edit; it does not poll the chat. Listeners are dynamically attached only as needed for enabled options—when disabled, no global chat or click listeners remain active. Temporary listeners are used only while a save/cancel restoration is running.

## Limitations and troubleshooting

- In unusual cases, such as heavy regex-script replacements, or a phrase repeated many times in one message, the caret can land a few words from where you pointed. It picks the closest match to the same relative position in the message.
- The hotkeys are hover-based, so they aren't useful on touch-only devices. The click options also work with taps.
- If a hotkey does nothing, check that **Enabled** is on, that your mouse is over message text (for the hover hotkeys) or the right text box has focus, and that the combination isn't being captured by your OS or browser. Try rebinding it.
- Found a bug? Please [open an issue](https://github.com/serioos/Hover-Edit/issues) and include your SillyTavern version, your browser, and a short description of the message you were hovering.

## Changelog

See [CHANGELOG.md](CHANGELOG.md).

## License

[MIT](LICENSE)