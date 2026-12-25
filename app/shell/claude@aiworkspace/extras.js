// More of the OS: the Control Center, clipboard history (Windows+V), "Ask about part of the screen"
// (Windows+Shift+S) and pasting text where the cursor is (voice typing uses it too). All are in 4lii's Taste.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {hint} from './hint.js';

// ---- a centred card that closes on Esc or a click outside it
// words in a card: Persian (and any text that is mostly so) begins on the right
export function putWords(label, words) {
    const persian = (words.match(/[\u0590-\u08ff]/g) ?? []).length > (words.match(/[A-Za-z]/g) ?? []).length;
    label.style = persian ? 'text-align: right;' : null;  // the style sheet decides, not Clutter's own line_alignment
    label.text = words;
}

// the keyboard on the screen (screenkeys.js): it has to be inside what is open over the desktop, or it gets no clicks
let keys = null;
export const setKeys = k => (keys = k);
export const hostKeys = actor => keys?.host(actor);
export const unhostKeys = actor => keys?.unhost(actor);

export class Popup {
    constructor(styleClass, onClose) {
        this._onClose = onClose;
        this.backdrop = new St.Widget({reactive: true, style_class: 'aiw-popup-backdrop',
            x: 0, y: 0, width: global.stage.width, height: global.stage.height});
        this.card = new St.BoxLayout({vertical: true, style_class: `aiw-popup ${styleClass}`, reactive: true});
        this.card.request_mode = Clutter.RequestMode.HEIGHT_FOR_WIDTH;  // or wrapped lines are not counted
        this.backdrop.add_child(this.card);
        Main.layoutManager.addTopChrome(this.backdrop);
        this.backdrop.connect('button-press-event', (_a, event) => {
            const [x, y] = event.get_coords();
            const [cx, cy] = this.card.get_transformed_position();
            if (x < cx || y < cy || x > cx + this.card.width || y > cy + this.card.height) this.close();
            return Clutter.EVENT_STOP;
        });
        this.backdrop.connect('key-press-event', (_a, event) => {
            if (event.get_key_symbol() === Clutter.KEY_Escape) {
                this.close();
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });
        this._grab = Main.pushModal(this.backdrop);
        hostKeys(this.backdrop);
    }

    place(x, y) {
        const m = Main.layoutManager.primaryMonitor;
        const [, w] = this.card.get_preferred_width(-1);
        const [, h] = this.card.get_preferred_height(w);
        x = Math.round(x ?? m.x + (m.width - w) / 2);
        y = Math.round(y ?? m.y + Math.max(40, (m.height - h) / 3));
        this.card.set_position(x, keys?.clear(x, y, w, h) ?? y);
    }

    // next to the cursor ({x, top, bottom}): under it, or above it when there is no room; without it, in the middle
    near(at) {
        if (!at) {
            this.place();
            return;
        }
        const m = Main.layoutManager.monitors.find(({x, y, width, height}) => at.x >= x && at.x < x + width && at.top >= y && at.top < y + height) ??
            Main.layoutManager.primaryMonitor;
        const [, w] = this.card.get_preferred_width(-1), [, h] = this.card.get_preferred_height(w);
        const under = at.bottom + 12 + h <= m.y + m.height;
        this.place(Math.max(m.x + 8, Math.min(at.x - 40, m.x + m.width - w - 8)), under ? at.bottom + 12 : Math.max(m.y + 40, at.top - h - 12));
    }

    close() {
        if (!this.backdrop) return;
        if (this._grab) Main.popModal(this._grab);
        this._grab = null;
        unhostKeys(this.backdrop);
        this.backdrop.destroy();
        this.backdrop = null;
        this._onClose?.();
    }
}

// ---- Clipboard history: the last 30 things you copied (text), kept in memory only (gone after lock or log-out)
export class ClipboardHistory {
    constructor(ext) {
        this._ext = ext;
        this.items = [];
    }

    enable() {
        const selection = global.display.get_selection();
        this._id = selection.connect('owner-changed', (_s, type) => {
            if (type === Meta.SelectionType.SELECTION_CLIPBOARD) this._read();
        });
    }

    disable() {
        if (this._id) global.display.get_selection().disconnect(this._id);
        this._id = 0;
        this._popup?.close();
        this.items = [];
    }

    _read() {
        St.Clipboard.get_default().get_text(St.ClipboardType.CLIPBOARD, (_c, text) => this.add(text));
    }

    add(text) {
        if (!text || !text.trim() || text.length > 20000) return;
        this.items = [text, ...this.items.filter(t => t !== text)].slice(0, 30);
        this._ext._part_suggest?.copied(text);
    }

    get open() { return !!this._popup; }

    toggle() {
        if (this._popup) this._popup.close();
        else this.show();
    }

    show() {
        if (this._popup) return;
        const popup = new Popup('aiw-clip', () => {
            this._popup = null;
        });
        this._popup = popup;
        const card = popup.card;
        const head = new St.BoxLayout({style_class: 'aiw-clip-head'});
        head.add_child(new St.Label({text: 'Clipboard', style_class: 'aiw-popup-title', x_expand: true,
            y_align: Clutter.ActorAlign.CENTER}));
        const clear = new St.Button({label: 'Clear all', style_class: 'aiw-popup-link', can_focus: true});
        clear.connect('clicked', () => {
            this.items = [];
            fill('');
        });
        head.add_child(clear);
        card.add_child(head);
        const entry = new St.Entry({hint_text: 'Search what you copied…', style_class: 'aiw-popup-entry', can_focus: true});
        card.add_child(entry);
        const list = new St.BoxLayout({vertical: true, style_class: 'aiw-clip-list'});
        const scroll = new St.ScrollView({style_class: 'aiw-clip-scroll', hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC, overlay_scrollbars: true});
        scroll.set_child(list);
        card.add_child(scroll);
        card.add_child(new St.Label({style_class: 'aiw-popup-help',
            text: 'Click one to paste it. Forgotten when you lock or log out.'}));

        const fill = query => {
            list.destroy_all_children();
            const q = query.trim().toLowerCase();
            const found = this.items.filter(t => !q || t.toLowerCase().includes(q));
            if (!found.length) {
                list.add_child(new St.Label({style_class: 'aiw-clip-empty', text: this.items.length
                    ? 'Nothing matches.' : 'Nothing copied yet. Copy some text (Ctrl+C) and it shows up here.'}));
                return;
            }
            for (const text of found) {
                const row = new St.BoxLayout({style_class: 'aiw-clip-row'});
                const flat = text.replace(/\s+/g, ' ').trim();
                const paste = new St.Button({style_class: 'aiw-clip-item', x_expand: true, can_focus: true,
                    child: new St.Label({text: flat.length > 110 ? `${flat.slice(0, 107)}…` : flat,
                        x_align: Clutter.ActorAlign.START, x_expand: true})});
                paste.connect('clicked', () => this._paste(text));
                const ask = new St.Button({style_class: 'aiw-clip-ask', label: '✦', can_focus: true,
                    accessible_name: 'Ask Claude about it'});
                hint(ask, 'Ask Claude about this text');
                ask.connect('clicked', () => {
                    popup.close();
                    this._ext.askAbout('clip', text);
                });
                row.add_child(paste);
                row.add_child(ask);
                list.add_child(row);
            }
        };
        fill('');
        entry.clutter_text.connect('text-changed', () => fill(entry.get_text()));
        entry.clutter_text.connect('activate', () => {
            const q = entry.get_text().trim().toLowerCase();
            const first = this.items.find(t => !q || t.toLowerCase().includes(q));
            if (first) this._paste(first);
        });
        entry.clutter_text.connect('key-press-event', (_a, event) => {
            if (event.get_key_symbol() === Clutter.KEY_Down) {
                list.get_first_child()?.get_first_child()?.grab_key_focus();
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });
        card.connect('key-press-event', (_a, event) => {
            const key = event.get_key_symbol();
            if (key === Clutter.KEY_Down || key === Clutter.KEY_Up) {
                card.navigate_focus(global.stage.get_key_focus(),
                    key === Clutter.KEY_Down ? St.DirectionType.DOWN : St.DirectionType.UP, false);
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });
        this._ext.trackEdge(card);
        popup.place();
        entry.grab_key_focus();
    }

    // put it back on the clipboard and paste it where you were typing
    _paste(text) {
        this._popup?.close();
        pasteText(text);
    }
}

// ---- paste text where the cursor is: on the clipboard, then Ctrl+V (Ctrl+Shift+V in a terminal).
// The keys are sent by position, so it works with the Persian keyboard layout too. restore: put back what was on
// the clipboard before (voice typing), once the app has taken the text.
const KEY_LEFTCTRL = 29;
const KEY_LEFTSHIFT = 42;
const KEY_V = 47;
const KEY_A = 30;
const KEY_C = 46;
export const KEY_RIGHT = 106;
export const TERMINALS = /terminal|kgx|ptyxis|console|tilix|kitty|alacritty|konsole|xterm|terminator|wezterm|foot|blackbox/i;
let keyboard = null;

// made before the first key: an older app (X11) misses what is typed in the same moment
export function readyKeyboard() {
    keyboard ??= Clutter.get_default_backend().get_default_seat().create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
}

export function forgetKeyboard() {
    keyboard = null;
}

// press these keys together, by their place on the keyboard (so they work with the Persian layout too)
export function pressKeys(keys) {
    try {
        readyKeyboard();
        let t = GLib.get_monotonic_time();
        for (const key of keys) keyboard.notify_key(t += 10, key, Clutter.KeyState.PRESSED);
        for (const key of [...keys].reverse()) keyboard.notify_key(t += 10, key, Clutter.KeyState.RELEASED);
    } catch (e) {
        console.error(`Claude (AI Workspace): keys: ${e.message}`);
    }
}

// a key by what it types: only what the system's keyboard has now
export function pressValue(value) {
    try {
        readyKeyboard();
        const t = GLib.get_monotonic_time();
        keyboard.notify_keyval(t, value, Clutter.KeyState.PRESSED);
        keyboard.notify_keyval(t + 10, value, Clutter.KeyState.RELEASED);
    } catch (e) {
        console.error(`Claude (AI Workspace): keys: ${e.message}`);
    }
}

// All that is written in the field with the cursor: select all, copy, and the clipboard is as before. The text stays
// selected. '' when there is nothing.
export function readField(history, done) {
    const clipboard = St.Clipboard.get_default(), selection = global.display.get_selection();
    const wait = (ms, f) => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
        f();
        return GLib.SOURCE_REMOVE;
    });
    clipboard.get_text(St.ClipboardType.CLIPBOARD, (_c, previous) => wait(60, () => {
        let copied = false;
        const known = new Set(history?.items ?? []);
        const id = selection.connect('owner-changed', (_s, type) => {
            if (type === Meta.SelectionType.SELECTION_CLIPBOARD) copied = true;
        });
        pressKeys([KEY_LEFTCTRL, KEY_A]);
        wait(120, () => pressKeys([KEY_LEFTCTRL, KEY_C]));
        wait(450, () => {
            selection.disconnect(id);
            if (!copied) {
                done('');
                return;
            }
            clipboard.get_text(St.ClipboardType.CLIPBOARD, (_d, text) => wait(20, () => {
                if (previous) clipboard.set_text(St.ClipboardType.CLIPBOARD, previous);
                if (history && text && !known.has(text)) history.items = history.items.filter(t => t !== text);  // they did not copy it
                done(text ?? '');
            }));
        });
    }));
}

export function pasteText(text, {restore = false} = {}) {
    const clipboard = St.Clipboard.get_default();
    const put = previous => {
        clipboard.set_text(St.ClipboardType.CLIPBOARD, text);
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 180, () => {
            const win = global.display.focus_window;
            pressKeys(TERMINALS.test(`${win?.get_wm_class() ?? ''} ${win?.get_wm_class_instance() ?? ''}`)
                ? [KEY_LEFTCTRL, KEY_LEFTSHIFT, KEY_V] : [KEY_LEFTCTRL, KEY_V]);
            if (restore && previous) {
                GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1200, () => {
                    clipboard.set_text(St.ClipboardType.CLIPBOARD, previous);
                    return GLib.SOURCE_REMOVE;
                });
            }
            return GLib.SOURCE_REMOVE;
        });
    };
    // Never carry on inside this callback: with an empty clipboard GNOME calls it at once, and reading the clipboard
    // again from in there (our history does, when the text is put) crashes the whole shell
    if (restore) {
        clipboard.get_text(St.ClipboardType.CLIPBOARD, (_c, previous) => {
            GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
                put(previous);
                return GLib.SOURCE_REMOVE;
            });
        });
    } else {
        put(null);
    }
}

// ---- Ask about part of the screen: drag a box, Claude gets a picture of it
// a picture of a part of the screen, for a question about it; done(path), or done(null)
export function pictureOf(r, done) {
    const dir = GLib.build_filenamev([GLib.get_home_dir(), 'AI', '.screen']);
    const path = GLib.build_filenamev([dir, 'area.png']);
    try {
        GLib.mkdir_with_parents(dir, 0o700);
        const stream = Gio.File.new_for_path(path).replace(null, false, Gio.FileCreateFlags.NONE, null);
        new Shell.Screenshot().screenshot_area(Math.round(r.x), Math.round(r.y), Math.max(1, Math.round(r.w)),
            Math.max(1, Math.round(r.h)), stream, (shooter, res) => {
                try {
                    shooter.screenshot_area_finish(res);
                    stream.close(null);
                    done(path);
                } catch (e) {
                    console.error(`Claude (AI Workspace): area: ${e.message}`);
                    done(null);
                }
            });
    } catch (e) {
        console.error(`Claude (AI Workspace): area: ${e.message}`);
        done(null);
    }
}

export class AreaPicker {
    constructor(done, words = 'Drag around what you want to ask Claude about') {
        this._done = done;  // done(path) with the picture, or done(null)
        this._words = words;
    }

    open() {
        const w = global.stage.width;
        const h = global.stage.height;
        this._overlay = new St.Widget({reactive: true, x: 0, y: 0, width: w, height: h, style_class: 'aiw-area'});
        this._shades = [0, 1, 2, 3].map(() => new St.Widget({style_class: 'aiw-area-shade'}));
        this._shades.forEach(s => this._overlay.add_child(s));
        this._box = new St.Widget({style_class: 'aiw-area-box', visible: false});
        this._overlay.add_child(this._box);
        this._hint = new St.Label({style_class: 'aiw-area-hint',
            text: `${this._words}   ·   Esc to cancel`});
        this._overlay.add_child(this._hint);
        Main.layoutManager.addTopChrome(this._overlay);
        this._shade(0, 0, 0, 0);
        const [, hw] = this._hint.get_preferred_width(-1);
        this._hint.set_position(Math.round((w - hw) / 2), Math.round(h * 0.12));
        this._grab = Main.pushModal(this._overlay);
        global.display.set_cursor(Meta.Cursor.CROSSHAIR);

        this._overlay.connect('button-press-event', (_a, event) => {
            [this._x0, this._y0] = event.get_coords();
            this._dragging = true;
            return Clutter.EVENT_STOP;
        });
        this._overlay.connect('motion-event', (_a, event) => {
            if (!this._dragging) return Clutter.EVENT_PROPAGATE;
            const [x, y] = event.get_coords();
            this._update(x, y);
            return Clutter.EVENT_STOP;
        });
        this._overlay.connect('button-release-event', (_a, event) => {
            if (!this._dragging) return Clutter.EVENT_STOP;
            this._dragging = false;
            const [x, y] = event.get_coords();
            const r = this._update(x, y);
            if (r.w < 8 || r.h < 8) return Clutter.EVENT_STOP;  // a click, not a box: keep going
            this._finish(r);
            return Clutter.EVENT_STOP;
        });
        this._overlay.connect('key-press-event', (_a, event) => {
            if (event.get_key_symbol() === Clutter.KEY_Escape) this._close(null);
            return Clutter.EVENT_STOP;
        });
    }

    // for the test: choose a box without a mouse
    pick(x, y, w, h) {
        this._finish({x, y, w, h});
    }

    _update(x, y) {
        const r = {x: Math.min(this._x0, x), y: Math.min(this._y0, y), w: Math.abs(x - this._x0), h: Math.abs(y - this._y0)};
        this._box.set_position(r.x, r.y);
        this._box.set_size(r.w, r.h);
        this._box.show();
        this._shade(r.x, r.y, r.w, r.h);
        return r;
    }

    // darken everything but the box
    _shade(x, y, w, h) {
        const W = global.stage.width;
        const H = global.stage.height;
        const [top, bottom, left, right] = this._shades;
        top.set_position(0, 0);
        top.set_size(W, y);
        bottom.set_position(0, y + h);
        bottom.set_size(W, Math.max(0, H - y - h));
        left.set_position(0, y);
        left.set_size(x, h);
        right.set_position(x + w, y);
        right.set_size(Math.max(0, W - x - w), h);
    }

    // only where, without a picture: done(rectangle), or done(null)
    box(done) {
        this._done = () => done(this._chosen ?? null);
        this._only = true;
        this.open();
    }

    _finish(r) {
        if (this._only) {
            this._chosen = r;
            this._close(null);
            return;
        }
        this._overlay.hide();  // take the picture without the box on it
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 120, () => {
            pictureOf(r, path => this._close(path));
            return GLib.SOURCE_REMOVE;
        });
    }

    _close(path) {
        if (!this._overlay) return;
        global.display.set_cursor(Meta.Cursor.DEFAULT);
        if (this._grab) Main.popModal(this._grab);
        this._grab = null;
        this._overlay.destroy();
        this._overlay = null;
        this._done(path);
    }
}
