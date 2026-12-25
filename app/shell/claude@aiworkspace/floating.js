// Floating buttons: they come by themselves, where they are needed, in any app, and go away again.
//  - while you type: emoji, voice typing, Claude (writer.js) and the clipboard, next to the cursor
//  - when you select text: copy it, or Claude explains, translates or rewrites it
//  - when you moved a window: put it on the left, on the right or on the whole screen
// They never take the keyboard, and never come in a password, a number or an address, in a terminal or over a full screen.
// Where the cursor is comes from the desktop's own typing service (the one that places the windows of input methods).

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import St from 'gi://St';

import {getIBusManager} from 'resource:///org/gnome/shell/misc/ibusManager.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {isError} from './claudetools.js';
import {TERMINALS} from './extras.js';
import {hint} from './hint.js';
import {snapWindow} from './windows.js';

const PAUSE_MS = 350;              // they come when the typing stops for a moment, so they do not run after each letter
const STAY_S = {typing: 6, selection: 8, window: 5, error: 14};
const PURPOSES = new Set([0, 1, 7]);  // IBus: free text, letters, a name. Not: numbers, phone, address, e-mail, password, PIN, terminal
const PRIVATE = 1 << 11;           // IBus: what is typed here is private
const GAP = 10;

// is the keyboard in something of the desktop itself? (GNOME answers with the stage when it is not)
const ownFocus = () => ![null, global.stage].includes(global.stage.get_key_focus());

export class FloatingButtons {
    constructor(ext) {
        this._ext = ext;
        this._quiet = new Set();   // apps where × was clicked, until the next log-in
        this._timers = {};
        this._purpose = 0;         // what the X apps' field is for (the others say it to Main.inputMethod)
        this._hints = 0;
        this._ids = [];
        const on = (object, signal, f) => this._ids.push([object, object.connect(signal, f)]);
        on(Main.inputMethod, 'cursor-location-changed', (_m, r) => {
            this._purpose = Main.inputMethod._purpose ?? 0;
            this._hints = Main.inputMethod._hints ?? 0;
            this._caretMoved({x: r.get_x(), y: r.get_y(), width: r.get_width(), height: r.get_height()});
        });
        const ibus = getIBusManager();
        on(ibus, 'set-content-type', (_m, purpose, hints) => {
            this._purpose = purpose;
            this._hints = hints;
        });
        on(ibus, 'set-cursor-location', (_m, r) => this._caretMoved(r));
        on(ibus, 'focus-out', () => {
            this._writing = null;
            if (this._kind === 'typing') this._hide();
        });
        on(global.display.get_selection(), 'owner-changed', (_s, type, source) => {
            if (type === Meta.SelectionType.SELECTION_PRIMARY) this._selected(!!source);
        });
        on(global.display, 'grab-op-begin', () => this._hide());
        on(global.display, 'grab-op-end', (_d, win, op) => (op & ~1024) === Meta.GrabOp.MOVING && this._moved(win));
        on(global.display, 'notify::focus-window', () => {
            this._writing = null;
            this._stop('typing');
            this._stop('selection');
            this._hide();
        });
        on(global.display, 'in-fullscreen-changed', () => this._hide());
        on(global.workspace_manager, 'active-workspace-changed', () => this._hide());
        on(Main.overview, 'showing', () => this._hide());
        on(global.stage, 'notify::key-focus', () => ownFocus() && this._hide());
    }

    _later(name, ms, f) {
        this._stop(name);
        this._timers[name] = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
            if (f() === true) return GLib.SOURCE_CONTINUE;
            this._timers[name] = 0;
            return GLib.SOURCE_REMOVE;
        });
    }

    _stop(name) {
        if (this._timers[name]) GLib.source_remove(this._timers[name]);
        this._timers[name] = 0;
    }

    // the window they may come over, or null
    _window() {
        const win = global.display.focus_window;
        if (!win || Main.modalCount > 0 || Main.overview.visible || ownFocus() || win.is_fullscreen() ||
            this._quiet.has(win.get_wm_class())) return null;
        return win;
    }

    // ---- while typing
    _caretMoved(r) {
        const win = this._window();
        if (!win || (!r.width && !r.height) || !PURPOSES.has(this._purpose) || this._hints & PRIVATE ||
            TERMINALS.test(`${win.get_wm_class() ?? ''} ${win.get_wm_class_instance() ?? ''}`)) {
            this._stop('typing');
            if (this._kind === 'typing') this._hide();
            return;
        }
        const f = win.get_frame_rect();
        if (r.x < f.x - 4 || r.x > f.x + f.width + 4 || r.y < f.y - 4 || r.y > f.y + f.height + 4) return;
        this._caret = r;
        this._writing = win;       // the cursor is in a text field of this window
        // a new line may be right under the buttons: out of the way at once
        if (this._kind === 'typing' && Math.abs(r.y - this._line) > 4) this._hide();
        this._later('typing', PAUSE_MS, () => {
            if (this._window() !== win || this._kind === 'selection' || this._timers.selection) return;
            this._line = r.y;
            this._show('typing', this._typingButtons(r), r.x + GAP, r.y - GAP, r.y + r.height + GAP);
        });
    }

    _typingButtons(r) {
        const ext = this._ext;
        if (ext._part_aireply?.ready) return [[true, ext.claudeIcon(), 'Put the answer here', () => ext._part_aireply?.put(), 'Put the answer here']];
        return [
            [ext._part_emoji, 'face-smile-symbolic', 'Emoji', () => ext._part_emoji?.toggle({x: r.x, top: r.y, bottom: r.y + r.height})],
            [ext._part_screenkeys && !ext._part_screenkeys.visible && Clutter.get_default_backend().get_default_seat().get_touch_mode(), 'input-keyboard-symbolic', 'Keyboard on the screen', () => ext._part_screenkeys?.show()],
            [ext.canDictate(), 'audio-input-microphone-symbolic', 'Speak, and it is typed here', () => ext.toggleDictation()],
            [ext.canAI('aiwriting'), ext.claudeIcon(), 'Claude writes it, or fixes what you wrote',
                () => ext.openWriter({editable: true, at: {x: r.x, top: r.y, bottom: r.y + r.height}})],
            [ext._part_snippets?.any, 'insert-text-symbolic', 'Your snippets', () => ext._part_snippets?.toggle({x: r.x, top: r.y, bottom: r.y + r.height})],
            [ext._clip?.items.length, 'edit-paste-symbolic', 'Paste something you copied before', () => ext.showClipboard()],
        ];
    }

    // ---- text was selected
    _selected(some) {
        this._stop('selection');
        if (this._kind === 'selection') this._hide();
        if (!some || !this._window()) return;
        this._later('selection', 120, () => {
            const [x, y, buttons] = global.get_pointer();
            if (buttons & Clutter.ModifierType.BUTTON1_MASK) return true;  // still dragging over the text
            const win = this._window();
            if (!win) return false;
            St.Clipboard.get_default().get_text(St.ClipboardType.PRIMARY, (_c, text) => {
                // not inside this callback: see pasteText()
                this._later('selection', 60, () => {
                    text = (text ?? '').trim();
                    if (text.length < 2 || this._window() !== win) return;
                    const f = win.get_frame_rect();
                    const inside = x >= f.x && x <= f.x + f.width && y >= f.y && y <= f.y + f.height;
                    const c = this._caret;
                    const at = inside || !c ? {x, top: y - 14, bottom: y + 18} : {x: c.x, top: c.y, bottom: c.y + c.height};
                    this._show('selection', this._selectionButtons(text, at, this._writing === win), at.x, at.top - GAP, at.bottom + GAP);
                });
            });
            return false;
        });
    }

    _selectionButtons(text, at, editable) {
        const write = this._ext.canAI('aiwriting');
        const open = start => () => this._ext.openWriter({text, editable, at, start});
        return [
            [true, 'edit-copy-symbolic', 'Copy', () => St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, text)],
            [write && editable, null, 'Fix it', open('fix'), 'Fix'],
            [write, null, 'Translate it', open('translate'), 'Translate'],
            [this._ext._part_aireply && this._ext.canAI('aireply') && !editable && text.length > 5 && !isError(text), null, 'Three answers to this message', () => this._ext._part_aireply?.open(text, at), 'Reply'],
            [write && !editable && !isError(text), null, 'Explain it', open('explain'), 'Explain'],
            [this._ext._part_aierror && this._ext.canAI('aierror') && isError(text), null, 'What does it mean?', () => this._ext._part_aierror?.about({text}), 'What does it mean?'],
            [this._ext._part_plans && !isError(text), null, 'Put it in your plans', () => this._ext._part_plans?.fromText(text, at), 'To-do'],
            [this._ext._part_readaloud, 'audio-speakers-symbolic', 'Read it aloud', () => this._ext._part_readaloud?.read(text)],
            [this._ext.conf.enabled === 'on', null, 'Ask Claude about it', () => this._ext.askAbout('clip', text), 'Ask Claude'],
        ];
    }

    // ---- a window was moved
    _moved(win) {
        const snap = this._ext._part_snap, tools = this._ext._part_windowtools;
        if (!snap || snap._place || !win || win.get_window_type() !== Meta.WindowType.NORMAL || !win.allows_resize()) return;
        this._later('window', 300, () => {
            if (this._window() !== win || win.get_maximized()) return;
            const f = win.get_frame_rect();
            const put = zone => () => snapWindow(win, win.get_monitor(), zone);
            this._show('window', [
                [true, [0, 0, 0.5, 1], 'Left half', put([0, 0, 0.5, 1])],
                [true, [0.5, 0, 0.5, 1], 'Right half', put([0.5, 0, 0.5, 1])],
                [true, [0, 0, 1, 1], 'Whole screen', put([0, 0, 1, 1])],
                [tools, 'view-pin-symbolic', win.is_above() ? 'Not on top any more' : 'Always on top', () => tools?.onTop(win)],
                [tools, 'view-paged-symbolic', 'Small copy in a corner', () => tools?.shrink(win)],
                [this._ext.canAI('aiwindows'), this._ext.claudeIcon(), 'Claude places all your windows', () => snap.arrange()],
                [true, 'view-more-horizontal-symbolic', 'More places', () => snap.pick()],
            ], f.x + f.width / 2, f.y - GAP, f.y + 48, true);
        });
    }

    // ---- the buttons. Above `top` if there is room, else under `bottom`
    // one button by a window that needs it (claudetools.js)
    offer(kind, words, run, f) {
        this._show(kind, [[true, null, words, run, words]], f.x + f.width / 2, f.y - GAP, f.y + 48, true);
    }

    _show(kind, buttons, x, top, bottom, centre = false) {
        buttons = buttons.filter(([can]) => can);
        if (!buttons.length) return;
        this._drop();
        this._kind = kind;
        const pill = this._pill = new St.BoxLayout({style_class: `aiw-float${this._ext.isLight() ? ' aiw-light' : ''}`,
            reactive: true, track_hover: true, opacity: 0});
        for (const [, face, words, run, label] of buttons) {
            const child = label ? new St.Label({text: label, y_align: Clutter.ActorAlign.CENTER})
                : Array.isArray(face) ? this._picture(face) : face instanceof Gio.Icon ? new St.Icon({gicon: face, icon_size: 16}) : new St.Icon({icon_name: face, icon_size: 16});
            const button = new St.Button({style_class: 'aiw-float-button', child, accessible_name: words});
            button.connect('clicked', () => {
                this._hide();
                run();
            });
            pill.add_child(label ? button : hint(button, words));
        }
        if (kind !== 'window' && kind !== 'error') {
            const never = new St.Button({style_class: 'aiw-float-button aiw-float-close', accessible_name: 'Not in this app',
                child: new St.Icon({icon_name: 'window-close-symbolic', icon_size: 11})});
            never.connect('clicked', () => {
                const app = global.display.focus_window?.get_wm_class();
                if (app) this._quiet.add(app);
                this._hide();
            });
            pill.add_child(hint(never, 'Not in this app, until you log in again'));
        }
        Main.layoutManager.addTopChrome(pill);
        const [, w] = pill.get_preferred_width(-1), [, h] = pill.get_preferred_height(-1);
        const m = Main.layoutManager.monitors.find(({x: mx, y: my, width, height}) => x >= mx && x < mx + width && bottom >= my && top < my + height) ??
            Main.layoutManager.primaryMonitor;
        const area = Main.layoutManager.getWorkAreaForMonitor(Main.layoutManager.monitors.indexOf(m));
        const left = Math.max(area.x + 6, Math.min(centre ? x - w / 2 : x, area.x + area.width - w - 6));
        const y = top - h >= area.y ? top - h : Math.min(bottom, m.y + m.height - h - 6);
        pill.set_position(Math.round(left), Math.round(y));
        pill.ease({opacity: 255, duration: 120});
        this._later('stay', STAY_S[kind] * 1000, () => {
            if (pill.hover) return true;
            this._hide();
            return false;
        });
    }

    _picture([x, y, w, h]) {
        const picture = new St.Widget({style_class: 'aiw-float-screen', layout_manager: new Clutter.FixedLayout(), width: 24, height: 16});
        picture.add_child(new St.Widget({style_class: 'aiw-float-part', x: 2 + x * 20, y: 2 + y * 12, width: w * 20, height: h * 12}));
        return picture;
    }

    _drop() {
        this._stop('stay');
        this._pill?.destroy();
        this._pill = null;
        this._kind = null;
    }

    _hide() {
        this._stop('stay');
        const pill = this._pill;
        this._pill = null;
        this._kind = null;
        if (!pill) return;
        pill.reactive = false;
        pill.get_children().forEach(button => (button.reactive = false));
        pill.ease({opacity: 0, duration: 100, onStopped: () => pill.destroy()});
    }

    destroy() {
        for (const [object, id] of this._ids) object.disconnect(id);
        this._ids = [];
        for (const name of Object.keys(this._timers)) this._stop(name);
        this._drop();
    }
}
