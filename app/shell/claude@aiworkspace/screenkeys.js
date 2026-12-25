// A keyboard on the screen that floats: move it by its top, make it bigger or smaller, Persian and English (`screenkeys`).
// Letters go in through the desktop's own typing service, so the app keeps its cursor and the keyboard language need not be
// changed; apps that do not use that service get real keys. On its top: speak instead of typing, read aloud, emoji, the
// clipboard, and Claude (`aikeys`): three ways to go on, or he fixes what is written. On a touch screen it comes instead of
// GNOME's own keyboard; on the lock screen and in the system's password windows GNOME's stays.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Keyboard} from 'resource:///org/gnome/shell/ui/keyboard.js';
import {getInputSourceManager} from 'resource:///org/gnome/shell/ui/status/keyboard.js';

import {ask} from './ai.js';
import {pressKeys, pressValue, readyKeyboard, setKeys} from './extras.js';
import {hint} from './hint.js';
import {HALF_SPACE, LAYOUTS, SIGNS, face, joined, languageOf, startsSentence} from './keylayouts.js';

const FILE = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace', 'keyboard.json']);
const SIZES = [[42, 38], [54, 46], [68, 58]], SPACE = 5;   // a key: width and height; between two keys
const SECRET = new Set([8, 9]), PRIVATE = 1 << 11;         // IBus: password, PIN; what is typed here is private
const CTRL = 29, ALT = 56, WIN = 125, SHIFT = 42;
const REPEAT_WAIT = 420, REPEAT = 55;
const BACK = 14, TAB = 15, ENTER = 28, BLANK = 57, ESC = 1;

export class ScreenKeys {
    constructor(ext) {
        this._ext = ext;
        this._hosts = [];
        this._timers = {};
        this._state = {size: 1, more: false, language: ''};
        try {
            Object.assign(this._state, JSON.parse(new TextDecoder().decode(GLib.file_get_contents(FILE)[1])));
        } catch {}
        this._sources = getInputSourceManager();
        this._sourceId = this._sources.connect('current-source-changed', () => this._follow());
        this._textId = Main.inputMethod.connect('surrounding-text-set', () => this.visible && this._written());
        this._watch();
        setKeys(this);
    }

    get visible() { return !!this.box; }

    toggle() {
        if (this.box) this.hide();
        else this.show();
    }

    // by itself: it came because a finger touched a text field, and goes with it
    show(byItself = false) {
        this._stop('leave');
        if (this.box) return;
        this._byItself = byItself;
        readyKeyboard();
        this._page = 'letters';
        this._shift = 0;           // 1: for one letter, 2: until it is pressed again
        this._held = new Set();    // Ctrl, Alt, Windows: for the next key
        this._language = languageOf(this._sources.currentSource?.xkbId) || this._state.language || 'en';
        this.box = new St.BoxLayout({vertical: true, reactive: true, style_class: `aiw-popup aiw-keys${this._ext.isLight() ? ' aiw-light' : ''}`, text_direction: Clutter.TextDirection.LTR});
        // nothing goes through it to what is behind
        for (const signal of ['button-press-event', 'button-release-event', 'scroll-event', 'touch-event']) this.box.connect(signal, () => Clutter.EVENT_STOP);
        Main.layoutManager.addTopChrome(this.box);
        this._build();
        const m = Main.layoutManager.focusMonitor ?? Main.layoutManager.primaryMonitor, [w, h] = this._measure();
        this._move(this._state.x ?? m.x + (m.width - w) / 2, this._state.y ?? m.y + m.height - h - 90);
        if (this._hosts.length) this._live(this._hosts.at(-1));
        this._ext.trackEdge(this.box);
        this._written();
        this._ext._cc?.sync?.();
    }

    hide() {
        for (const name of Object.keys(this._timers)) this._stop(name);
        this._asking?.cancel();
        this._asking = null;
        this._drag?.dismiss();
        this._drag = null;
        this.box?.destroy();
        this.box = this._ways = this._tools = null;
        this._ext._cc?.sync?.();
    }

    destroy() {
        this.hide();
        setKeys(null);
        this._sources.disconnect(this._sourceId);
        Main.inputMethod.disconnect(this._textId);
        Object.assign(Keyboard.prototype, this._before);
    }

    syncAI() {
        if (this.box) this._build();
    }

    // ---- while a window of the desktop itself is open (Claude, the menu, a card) only what is inside it gets clicks
    host(actor) {
        this._hosts.push(actor);
        if (this.box) this._live(actor);
    }

    unhost(actor) {
        this._hosts = this._hosts.filter(a => a !== actor);
        if (this.box) this._live(this._hosts.at(-1) ?? null);
    }

    _live(host) {
        const [x, y] = this._at, parent = this.box.get_parent();
        if (parent === (host ?? Main.layoutManager.uiGroup)) return;
        if (parent === Main.layoutManager.uiGroup) Main.layoutManager.removeChrome(this.box);
        else parent?.remove_child(this.box);
        if (host) host.add_child(this.box);
        else Main.layoutManager.addTopChrome(this.box);
        this._move(x, y);
    }

    // where a card of this size can stand so that the keyboard does not cover it
    clear(x, y, w, h) {
        if (!this.box) return y;
        const [bx, by] = this._at, [bw, bh] = this._measure();
        if (x + w <= bx || x >= bx + bw || y + h <= by || y >= by + bh) return y;
        return by - h - 8 >= 0 ? by - h - 8 : Math.min(by + bh + 8, global.stage.height - h);
    }

    // ---- instead of GNOME's own on a touch screen
    _watch() {
        const keys = this, own = Keyboard.prototype;
        this._before = {open: own.open, close: own.close, gestureActivate: own.gestureActivate, gestureProgress: own.gestureProgress};
        const ours = () => !Main.sessionMode.isLocked && (Main.modalCount === 0 || keys._hosts.length > 0);
        const {open, close, gestureActivate, gestureProgress} = this._before;
        own.open = function (...args) {
            if (ours()) keys.show(true);
            else open.apply(this, args);
        };
        own.close = function (...args) {
            close.apply(this, args);
            if (keys.box && keys._byItself) keys._later('leave', 400, () => keys.hide());
        };
        own.gestureActivate = function (...args) {
            if (ours()) keys.show();
            else gestureActivate.apply(this, args);
        };
        own.gestureProgress = function (...args) {
            if (!ours()) gestureProgress.apply(this, args);
        };
    }

    // ---- what it looks like
    _build() {
        const before = this._size();
        this.box.destroy_all_children();
        const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor, m = Main.layoutManager.focusMonitor ?? Main.layoutManager.primaryMonitor;
        const layout = LAYOUTS[this._language], signs = this._page === 'signs', latin = this._held.size > 0;
        // with Ctrl the keys are the ones of a real keyboard: C is C
        const rows = signs ? SIGNS : latin ? LAYOUTS.en.rows : layout.rows, ends = (latin || signs ? LAYOUTS.en : layout).ends;
        const most = Math.max(...rows.map((r, i) => r.length + (i === 3 ? 3 : 0)), 11);
        let [w, h] = SIZES[this._state.size] ?? SIZES[1];
        const room = Math.floor((m.width / scale - 60) / most) - SPACE;
        if (w > room) [w, h] = [room, Math.round(h * room / w)];
        const whole = most * (w + SPACE) - SPACE;
        this._keyFont = Math.round(h * 0.36);

        this.box.add_child(this._head(whole));
        this._ways = new St.BoxLayout({style_class: 'aiw-keys-row', visible: false});
        this.box.add_child(this._ways);

        const shift = this._shift > 0;
        // a big letter that comes by itself leaves the numbers and the full stop alone
        const pick = (plain, shifted) => (shift && (!this._auto || /\p{Lu}/u.test(shifted)) ? shifted : plain);
        const letters = r => r.map(([plain, shifted, code]) => this._key(face(pick(plain, shifted)), () => this._letter(pick(plain, shifted), code), {w, h}));
        const line = children => {
            const row = new St.BoxLayout({style_class: 'aiw-keys-row', x_align: Clutter.ActorAlign.CENTER});
            children.forEach(c => row.add_child(c));
            this.box.add_child(row);
        };
        for (const r of rows.slice(0, 3)) line(letters(r));
        const wide = Math.round(w * 1.4);
        line([this._key('keyboard-shift-filled-symbolic', () => this._pressShift(), {w: wide, h, icon: true, on: shift, name: this._shift === 2 ? 'Shift stays on' : 'Shift; twice: it stays on'}),
            ...letters(rows[3]),
            this._key('edit-clear-symbolic', () => this._special(BACK), {w: wide, h, icon: true, again: true, name: 'Delete a letter'})]);

        const enter = Math.round(w * 1.6), half = this._language === 'fa' && !signs && !latin;
        const used = 2 * (wide + SPACE) + ends.length * (w + SPACE) + enter + SPACE + (half ? wide + SPACE : 0);
        line([this._key(signs ? (this._language === 'fa' ? 'ا ب پ' : 'ABC') : '?123', () => this._go(signs ? 'letters' : 'signs'), {w: wide, h, soft: true}),
            this._key(this._language === 'fa' ? 'EN' : 'فا', () => this._speak(this._language === 'fa' ? 'en' : 'fa'), {w: wide, h, soft: true, name: this._language === 'fa' ? 'English' : 'Persian'}),
            ...(half ? [this._key('half space', () => this._letter(HALF_SPACE, 0), {w: wide, h, soft: true, small: true, name: 'Half space'})] : []),
            this._key(layout.name, () => this._special(BLANK), {w: Math.max(w * 3, whole - used), h, again: true, small: true}),
            ...letters(ends),
            this._key('Enter', () => this._special(ENTER), {w: enter, h, small: true, main: true})]);

        if (this._state.more) {
            const mod = (code, name) => this._key(name, () => this._hold(code), {w, h: Math.round(h * 0.8), small: true, soft: true, on: this._held.has(code)});
            const special = (name, code, icon = false) => this._key(name, () => this._special(code), {w, h: Math.round(h * 0.8), small: true, soft: true, icon, again: icon});
            line([special('Esc', ESC), special('Tab', TAB), mod(CTRL, 'Ctrl'), mod(ALT, 'Alt'), mod(WIN, 'Win'), special('go-previous-symbolic', 105, true), special('go-up-symbolic', 103, true),
                special('go-down-symbolic', 108, true), special('go-next-symbolic', 106, true), special('Del', 111)]);
        }
        this._showWays();
        this._stay(before);
    }

    _key(label, run, {w, h, icon = false, on = false, main = false, soft = false, small = false, again = false, name = null}) {
        const size = small ? Math.round(this._keyFont * 0.72) : this._keyFont;
        const child = icon ? new St.Icon({icon_name: label, icon_size: Math.round(this._keyFont * 1.05)}) : new St.Label({text: label, style: `font-size: ${size}px;`, y_align: Clutter.ActorAlign.CENTER, x_align: Clutter.ActorAlign.CENTER});
        const key = new St.Button({child, style_class: `aiw-key${soft || icon ? ' aiw-key-soft' : ''}${on ? ' aiw-chosen' : ''}${main ? ' aiw-writer-main' : ''}`, style: `width: ${w}px; height: ${h}px;`, can_focus: false,
            accessible_name: name ?? label});
        key._run = run;
        if (icon && name) hint(key, name);
        // typed when it goes down, like a real key, with the mouse and with fingers
        key.connect('notify::pressed', () => {
            this._stop('again');
            if (!key.pressed) return;
            if (again) this._later('again', REPEAT_WAIT, () => this._later('again', REPEAT, () => run() || true));
            // not inside the key's own signal: some keys draw the keyboard again
            this._later(`press${this._presses = (this._presses ?? 0) + 1}`, 0, () => run() && false);
        });
        return key;
    }

    _head(width) {
        const ext = this._ext, head = this._tools = new St.BoxLayout({style_class: 'aiw-keys-head', reactive: true, track_hover: true, width: width * St.ThemeContext.get_for_stage(global.stage).scale_factor});
        const tool = (face_, about, run, there = true, on = false) => {
            if (!there) return null;
            const icon = face_ instanceof Gio.Icon ? new St.Icon({gicon: face_, icon_size: 17}) : new St.Icon({icon_name: face_, icon_size: 17});
            const b = new St.Button({child: icon, style_class: `aiw-float-button${on ? ' aiw-chosen' : ''}`, can_focus: false, accessible_name: about});
            b.connect('clicked', run);
            head.add_child(hint(b, about));
            return b;
        };
        const secret = this._secret();
        tool('audio-input-microphone-symbolic', 'Speak instead of typing: Persian or English', () => ext.toggleDictation(), ext.conf.enabled === 'on' && ext.conf.dictation === 'on' && !secret);
        tool(ext.claudeIcon(), 'Claude shows three ways to go on', () => this._goOn(), ext.canAI('aikeys') && !secret);
        tool('tools-check-spelling-symbolic', 'Claude fixes what is written here', () => ext.openWriter({editable: true, start: 'fix'}), ext.canAI('aikeys') && ext.canAI('aiwriting') && !secret);
        tool('audio-speakers-symbolic', 'Read it aloud; again to stop', () => this._read(), !!ext._part_readaloud && !secret);
        tool('face-smile-symbolic', 'Emoji', () => ext._part_emoji?.toggle(), !!ext._part_emoji);
        tool('edit-paste-symbolic', 'Things you copied', () => ext.showClipboard(), !!ext._clip);
        const handle = new St.Bin({x_expand: true, y_expand: true, child: new St.Widget({style_class: 'aiw-keys-handle', y_align: Clutter.ActorAlign.CENTER, x_align: Clutter.ActorAlign.CENTER})});
        head.add_child(handle);
        tool('input-keyboard-symbolic', 'More keys: Ctrl, Alt, Tab, arrows', () => this._set({more: !this._state.more}), true, this._state.more);
        tool('zoom-in-symbolic', 'Bigger or smaller', () => this._set({size: (this._state.size + 1) % SIZES.length}));
        tool('window-close-symbolic', 'Close', () => this.hide());
        head.connect('button-press-event', (_a, e) => this._grab(e));
        head.connect('touch-event', (_a, e) => (e.type() === Clutter.EventType.TOUCH_BEGIN ? this._grab(e) : Clutter.EVENT_PROPAGATE));
        return head;
    }

    // ---- moving it
    _grab(event) {
        if (this._drag) return Clutter.EVENT_STOP;
        const [x0, y0] = event.get_coords(), [bx, by] = this._at, head = this._tools;
        this._drag = global.stage.grab(head);
        const id = head.connect('captured-event', (_a, e) => {
            const type = e.type();
            if (type === Clutter.EventType.MOTION || type === Clutter.EventType.TOUCH_UPDATE) {
                const [x, y] = e.get_coords();
                this._move(bx + x - x0, by + y - y0);
            } else if ([Clutter.EventType.BUTTON_RELEASE, Clutter.EventType.TOUCH_END, Clutter.EventType.TOUCH_CANCEL].includes(type)) {
                head.disconnect(id);
                this._drag?.dismiss();
                this._drag = null;
                [this._state.x, this._state.y] = this._at;
                this._save();
            }
            return Clutter.EVENT_STOP;
        });
        return Clutter.EVENT_STOP;
    }

    _measure() {
        const [, w] = this.box.get_preferred_width(-1), [, h] = this.box.get_preferred_height(w);
        return [w, h];
    }

    _size() { return this._at ? this._measure() : null; }

    // it grew or shrank: its bottom and its middle stay where they are
    _stay(before) {
        if (!before) return;
        const [w, h] = this._measure();
        this._move(this._at[0] + (before[0] - w) / 2, this._at[1] + before[1] - h);
    }

    _move(x, y) {
        const [w, h] = this._measure(), ms = Main.layoutManager.monitors;
        const m = ms.find(a => x + w / 2 >= a.x && x + w / 2 < a.x + a.width && y + h / 2 >= a.y && y + h / 2 < a.y + a.height) ?? Main.layoutManager.primaryMonitor;
        this._at = [Math.round(Math.max(m.x + 4, Math.min(x, m.x + m.width - w - 4))), Math.round(Math.max(m.y + 4, Math.min(y, m.y + m.height - h - 4)))];
        const [px, py] = this.box.get_parent()?.get_transformed_position() ?? [0, 0];
        this.box.set_position(this._at[0] - (px || 0), this._at[1] - (py || 0));
    }

    _set(change) {
        Object.assign(this._state, change);
        this._save();
        this._build();
    }

    _save() {
        try {
            GLib.file_set_contents(FILE, JSON.stringify(this._state));
        } catch (e) {
            console.error(`AI Workspace: keyboard: ${e.message}`);
        }
    }

    // ---- typing
    _letter(c, code) {
        if (this._held.size) {
            if (code) pressKeys([...this._held, ...(this._shift ? [SHIFT] : []), code]);
            this._held.clear();
            this._shift = 0;
            this._build();
            return;
        }
        if (Main.inputMethod.currentFocus) Main.inputMethod.commit(c);
        else if (languageOf(this._sources.currentSource?.xkbId) === this._language || c.charCodeAt(0) < 128 && this._page === 'signs') pressValue(Clutter.unicode_to_keysym(c.codePointAt(0)));
        else if (global.display.focus_window) this._missing();
        if (this._shift === 1) {
            this._shift = 0;
            this._build();
        }
    }

    _special(code) {
        const held = [...this._held];
        pressKeys([...held, ...(this._shift && code !== BLANK ? [SHIFT] : []), code]);
        if (held.length) {
            this._held.clear();
            this._build();
        }
        return true;
    }

    _pressShift() {
        const now = GLib.get_monotonic_time() / 1000;
        this._shift = this._shift === 1 && now - (this._shifted ?? 0) < 500 ? 2 : this._shift ? 0 : 1;
        this._shifted = now;
        this._auto = false;
        this._build();
    }

    _hold(code) {
        if (!this._held.delete(code)) this._held.add(code);
        this._page = 'letters';
        this._build();
    }

    _go(page) {
        this._page = page;
        this._shift = 0;
        this._build();
    }

    // the language of the keys; the system's own keyboard goes with it when it has that language
    _speak(language) {
        this._language = this._state.language = language;
        this._page = 'letters';
        this._shift = 0;
        this._save();
        this._dropWays();
        const source = Object.values(this._sources.inputSources).find(s => languageOf(s.xkbId) === language);
        if (source && source !== this._sources.currentSource) source.activate(true);
        this._build();
        this._written();
    }

    _follow() {
        const now = languageOf(this._sources.currentSource?.xkbId);
        if (!this.box || !now || now === this._language) return;
        this._language = now;
        this._page = 'letters';
        this._build();
    }

    // an app that only knows real keys, and this language is not among the keyboards of the system
    _missing() {
        const {name, add} = LAYOUTS[this._language];
        this._say(`This app needs the ${name} keyboard of the system.`, [['Add it', () => {
            const settings = new Gio.Settings({schema_id: 'org.gnome.desktop.input-sources'}), list = settings.get_value('sources').deepUnpack();
            if (!list.some(([, id]) => languageOf(id) === this._language)) settings.set_value('sources', new GLib.Variant('a(ss)', [...list, ['xkb', add]]));
            this._dropWays();
            this._later('added', 600, () => this._speak(this._language));
        }]]);
    }

    _secret() {
        const im = Main.inputMethod;
        return !!im.currentFocus && (SECRET.has(im._purpose) || !!(im._hints & PRIVATE));
    }

    // [before the cursor, selected, all of it]; '' where the app does not tell
    _text() {
        const im = Main.inputMethod;
        if (!im.currentFocus || this._secret()) return ['', '', ''];
        const [text, cursor, anchor] = im.getSurroundingText(), all = [...text ?? ''];
        return [all.slice(0, Math.min(cursor, anchor)).join(''), all.slice(Math.min(cursor, anchor), Math.max(cursor, anchor)).join(''), all.join('')];
    }

    // something was written, or the cursor is in another field
    _written() {
        const secret = this._secret(), [before] = this._text();
        const big = this._language === 'en' && this._page === 'letters' && !secret && Main.inputMethod.currentFocus && Main.inputMethod._purpose === 0 && startsSentence(before);
        const shift = this._shift === 2 ? 2 : big ? 1 : this._auto ? 0 : this._shift;
        this._auto = big;
        if (this._waysFor !== undefined && this._waysFor !== before) this._dropWays();
        if (shift === this._shift && secret === this._wasSecret) return;
        this._shift = shift;
        this._wasSecret = secret;
        this._later('written', 0, () => this.box && this._build());
    }

    _read() {
        const aloud = this._ext._part_readaloud, [, selected, all] = this._text();
        if (aloud.reading || !(selected || all).trim()) aloud.toggle();
        else aloud.read(selected || all);
    }

    // ---- Claude: three ways to go on
    _goOn() {
        const [before, , all] = this._text();
        if (!before.trim()) {
            if (all.trim() || !this._ext.canAI('aiwriting')) this._say('Write a few words first.');
            else this._ext.openWriter({editable: true});   // nothing to go on from: say what he should write
            return;
        }
        this._asking?.cancel();
        this._say('Claude is thinking…');
        this._waysFor = before;
        this._asking = ask('goon', {text: before.slice(-1500), language: this._language}, (got, error) => {
            this._asking = null;
            if (!this.box) return;
            if (!got) this._say(error);
            else this._say('', got.ways.map(way => [way, () => this._put(joined(before, way))]));
            this._waysFor = before;
        });
    }

    _put(text) {
        this._dropWays();
        Main.inputMethod.commit(text);
    }

    _say(words, buttons = []) {
        const before = this._size();
        this._line = {words, buttons};
        this._waysFor = undefined;
        this._showWays();
        this._stay(before);
    }

    _dropWays() {
        this._asking?.cancel();
        this._asking = null;
        this._waysFor = undefined;
        if (!this._line) return;
        const before = this._size();
        this._line = null;
        this._showWays();
        this._stay(before);
    }

    _showWays() {
        const {words, buttons} = this._line ?? {};
        this._ways.destroy_all_children();
        this._ways.visible = !!this._line;
        if (!this._line) return;
        if (words) this._ways.add_child(new St.Label({text: words, x_expand: true, y_align: Clutter.ActorAlign.CENTER, style_class: 'aiw-keys-words'}));
        const width = Math.floor(this._tools.width / Math.max(1, buttons.length) - SPACE * 2);
        for (const [label, run] of buttons) {
            const b = new St.Button({label, accessible_name: label, style_class: 'aiw-key aiw-keys-way', can_focus: false, ...(words ? {} : {width})});
            b.connect('clicked', () => this._later('way', 0, () => run() && false));
            this._ways.add_child(words ? b : hint(b, label));
        }
    }

    _later(name, ms, run) {
        this._stop(name);
        const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
            const again = run() === true;
            if (!again && this._timers[name] === id) delete this._timers[name];
            return again;
        });
        this._timers[name] = id;
    }

    _stop(name) {
        if (this._timers[name]) GLib.source_remove(this._timers[name]);
        delete this._timers[name];
    }
}
