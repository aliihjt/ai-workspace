// Small tools for every day, each a setting of its own and without Claude: the words and the colours on the screen
// (screentools), a window that stays on top or plays small in a corner (windowtools), a PC that stays awake (awake), and apps
// that open together, each in its place (sets).

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as QuickSettings from 'resource:///org/gnome/shell/ui/quickSettings.js';
import {PickPixel} from 'resource:///org/gnome/shell/ui/screenshot.js';

import {AreaPicker, Popup, putWords} from './extras.js';
import {hint} from './hint.js';
import {WindowOpener, openWindows} from './session.js';

const DATA = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace']);
const OCR = GLib.build_filenamev([DATA, 'app', 'system', 'ocr.py']);
const SETS = GLib.build_filenamev([DATA, 'sets.json']), COLOURS = GLib.build_filenamev([DATA, 'picked-colours.json']);
const KEEP_COLOURS = 8, MOST_SETS = 12;
const copy = text => St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, text);

const readJson = (path, otherwise) => {
    try {
        return JSON.parse(new TextDecoder().decode(GLib.file_get_contents(path)[1])) ?? otherwise;
    } catch {
        return otherwise;
    }
};

const writeJson = (path, what) => {
    try {
        GLib.file_set_contents_full(path, JSON.stringify(what), GLib.FileSetContentsFlags.CONSISTENT, 0o600);
    } catch (e) {
        console.error(`AI Workspace: ${path}: ${e.message}`);
    }
};

export function head(popup, title) {
    const line = new St.BoxLayout({style_class: 'aiw-clip-head'});
    const words = new St.Label({text: title, style_class: 'aiw-popup-title', x_expand: true, y_align: Clutter.ActorAlign.CENTER});
    const close = new St.Button({style_class: 'aiw-popup-link', can_focus: true, accessible_name: 'Close', child: new St.Icon({icon_name: 'window-close-symbolic', icon_size: 14})});
    close.connect('clicked', () => popup.close());
    line.add_child(words);
    line.add_child(hint(close, 'Close'));
    popup.card.add_child(line);
    return words;
}

export const button = (label, run, style = '') => {
    const b = new St.Button({label, style_class: `aiw-group-button ${style}`, can_focus: true});
    b.connect('clicked', run);
    return b;
};

// ------------------------------------------------------------------ words and colours
export class ScreenTools {
    constructor(ext) { this._ext = ext; }

    // draw a box: the words in it are copied. Read on this PC, English and Persian
    words() {
        this._area?._close(null);
        this._area = new AreaPicker(path => {
            this._area = null;
            if (path && !this._gone) this.read(path);
        }, 'Drag around the words you want to copy');
        this._area.open();
    }

    read(path) {
        this._popup?.close();
        const popup = this._popup = new Popup('aiw-writer', () => {
            this._popup = null;
            this._reading?.force_exit();
            this._reading = null;
        });
        const title = head(popup, 'Reading…');
        const text = new St.Label({style_class: 'aiw-writer-text', x_expand: true, text: 'On this PC. Nothing is sent anywhere.'});
        text.clutter_text.set({line_wrap: true, line_wrap_mode: Pango.WrapMode.WORD_CHAR, ellipsize: Pango.EllipsizeMode.NONE, selectable: true, reactive: true});
        const page = new St.BoxLayout({vertical: true});
        page.add_child(text);
        const scroll = new St.ScrollView({style_class: 'aiw-writer-page', hscrollbar_policy: St.PolicyType.NEVER, vscrollbar_policy: St.PolicyType.AUTOMATIC, overlay_scrollbars: true});
        scroll.set_child(page);
        popup.card.add_child(scroll);
        const foot = new St.BoxLayout({style_class: 'aiw-clip-head', visible: false});
        foot.add_child(new St.Widget({x_expand: true}));
        const more = (label, run, about) => {
            const b = button(label, () => {
                const said = text.text;
                popup.close();
                run(said);
            });
            foot.add_child(hint(b, about));
        };
        if (this._ext._part_readaloud) more('Read aloud', said => this._ext._part_readaloud?.read(said), 'In a voice of this PC');
        if (this._ext.canAI('aiwriting')) more('Translate', said => this._ext.openWriter({text: said, start: 'translate'}), 'Claude translates it: Persian to English, the rest to Persian');
        if (this._ext.conf.enabled === 'on') more('Ask Claude', said => this._ext.askAbout('clip', said), 'Ask something about these words');
        popup.card.add_child(foot);
        this._ext.trackEdge(popup.card);
        const show = (name, words, good) => {
            title.text = name;
            putWords(text, words);
            const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor, [, width] = popup.card.get_preferred_width(-1);
            scroll.height = Math.min(300 * scale, Math.ceil(text.get_preferred_height(width - 40 * scale)[1]) + 4);
            foot.visible = good;
            popup.near(null);
        };
        show(title.text, text.text, false);
        try {
            const p = this._reading = Gio.Subprocess.new(['/usr/bin/python3', '-I', OCR, path], Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
            const lines = new Gio.DataInputStream({base_stream: p.get_stdout_pipe()});
            const next = () => lines.read_line_async(GLib.PRIORITY_DEFAULT, null, (s, res) => {
                let line = null;
                try {
                    [line] = s.read_line_finish_utf8(res);
                } catch {}
                if (this._reading !== p) return;
                if (line === null) {
                    show('No words', 'The reader stopped by itself. Try it once more.', false);
                    return;
                }
                const got = JSON.parse(line);
                if (got.say) {
                    show('Reading…', got.say, false);
                    next();
                    return;
                }
                this._reading = null;
                if (got.text) copy(got.text);
                show(got.text ? 'Copied' : 'No words', got.text ?? got.error, !!got.text);
            });
            next();
        } catch (e) {
            show('No words', e.message, false);
        }
    }

    // click anywhere: its colour is copied
    async colour() {
        this._popup?.close();
        try {
            const c = await new PickPixel(new Shell.Screenshot()).pickAsync();
            if (c && !this._gone) this.picked(c.red, c.green, c.blue);
        } catch {}  // Esc
    }

    picked(r, g, b) {
        const hex = `#${[r, g, b].map(v => v.toString(16).padStart(2, '0')).join('')}`;
        const last = [hex, ...readJson(COLOURS, []).filter(c => /^#[0-9a-f]{6}$/.test(c) && c !== hex)].slice(0, KEEP_COLOURS);
        writeJson(COLOURS, last);
        this._colour(hex, last);
    }

    _colour(hex, last) {
        copy(hex);
        this._popup?.close();
        const popup = this._popup = new Popup('aiw-colour', () => (this._popup = null));
        head(popup, 'Copied');
        const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
        const max = Math.max(r, g, b) / 255, min = Math.min(r, g, b) / 255, d = max - min, light = (max + min) / 2;
        const turn = !d ? 0 : max === r / 255 ? ((g - b) / 255 / d + 6) % 6 : max === g / 255 ? (b - r) / 255 / d + 2 : (r - g) / 255 / d + 4;
        const hsl = `hsl(${Math.round(turn * 60)}, ${Math.round(d ? d / (1 - Math.abs(2 * light - 1)) * 100 : 0)}%, ${Math.round(light * 100)}%)`;
        const row = new St.BoxLayout({style_class: 'aiw-clip-head'});
        const swatch = (colour, style) => new St.Button({style_class: style, can_focus: true, accessible_name: colour, style: `background-color: ${colour};`});
        row.add_child(new St.Widget({style_class: 'aiw-colour-big', style: `background-color: ${hex};`}));
        const forms = new St.BoxLayout({vertical: true, style_class: 'aiw-colour-forms', x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        for (const form of [hex, `rgb(${r}, ${g}, ${b})`, hsl]) {
            const line = button(form, () => {
                copy(form);
                popup.close();
            });
            forms.add_child(hint(line, 'Copy it like this'));
        }
        row.add_child(forms);
        popup.card.add_child(row);
        const before = new St.BoxLayout({style_class: 'aiw-clip-head'});
        for (const colour of last.slice(1)) {
            const b2 = swatch(colour, 'aiw-colour-small');
            b2.connect('clicked', () => this._colour(colour, last));
            before.add_child(hint(b2, colour));
        }
        before.add_child(new St.Widget({x_expand: true}));
        before.add_child(button('Pick another', () => this.colour()));
        popup.card.add_child(before);
        this._ext.trackEdge(popup.card);
        popup.near(null);
    }

    destroy() {
        this._gone = true;
        this._area?._close(null);
        this._popup?.close();
    }
}

// ------------------------------------------------------------------ a window on top, or small in a corner
const SMALL_W = 380, EDGE = 18;

export const frontWindow = () => global.display.focus_window ?? global.display.get_tab_list(Meta.TabList.NORMAL, global.workspace_manager.get_active_workspace())[0] ?? null;

export class WindowTools {
    constructor(ext) {
        this._ext = ext;
        // a browser's own small video: on Wayland it can't stay on top by itself
        this._id = global.display.connect('window-created', (_d, win) => {
            const look = () => {
                if (!/^picture[- ]in[- ]picture$/i.test(win.get_title() ?? '')) return;
                win.make_above();
                win.stick();
            };
            look();
            const id = win.connect('notify::title', look);
            this._titles.set(win, id);
            win.connect('unmanaged', () => this._titles.delete(win));
        });
        this._titles = new Map();
    }

    get above() { return !!frontWindow()?.is_above(); }

    onTop(win = frontWindow()) {
        if (!win) return;
        if (win.is_above()) win.unmake_above();
        else win.make_above();
    }

    get small() { return !!this._mini; }

    // a live picture of the window in a corner; the window itself can go behind the others
    shrink(win = frontWindow()) {
        const same = this._mini?.win === win;
        this.close();
        const actor = win?.get_compositor_private();
        if (!actor || same || win.minimized) return;
        const f = win.get_frame_rect(), all = win.get_buffer_rect();
        const m = Main.layoutManager.getWorkAreaForMonitor(win.get_monitor());
        const scale = Math.min(SMALL_W / f.width, m.height * 0.45 / f.height, 1);
        const box = new St.Widget({style_class: 'aiw-mini', reactive: true, track_hover: true, clip_to_allocation: true, layout_manager: new Clutter.FixedLayout(),
            width: Math.round(f.width * scale), height: Math.round(f.height * scale), accessible_name: 'A small copy of a window'});
        const clone = new Clutter.Clone({source: actor, width: all.width * scale, height: all.height * scale, x: (all.x - f.x) * scale, y: (all.y - f.y) * scale});
        box.add_child(clone);
        const tools = new St.BoxLayout({style_class: 'aiw-mini-tools', visible: false});
        for (const [icon, words, run] of [['view-restore-symbolic', 'Back to the window', () => this._back()], ['window-close-symbolic', 'Close the small copy', () => this.close()]]) {
            const b = new St.Button({style_class: 'aiw-shot-button', accessible_name: words, child: new St.Icon({icon_name: icon, icon_size: 14})});
            b.connect('clicked', run);
            tools.add_child(hint(b, words));
        }
        box.add_child(tools);
        box.connect('notify::hover', () => {
            tools.visible = box.hover;
            tools.set_position(Math.round(box.width - tools.width - 8), 8);
        });
        Main.layoutManager.addTopChrome(box);
        box.set_position(m.x + m.width - box.width - EDGE, m.y + m.height - box.height - EDGE);
        // drag it anywhere; a double click goes back to the window
        let from = null, clicked = 0;
        box.connect('button-press-event', (_a, e) => {
            const [x, y] = e.get_coords();
            if (e.get_time() - clicked < 350) {
                this._back();
                return Clutter.EVENT_STOP;
            }
            clicked = e.get_time();
            from = {x: x - box.x, y: y - box.y, grab: global.stage.grab(box)};
            return Clutter.EVENT_STOP;
        });
        const drop = () => {
            from?.grab.dismiss();
            from = null;
        };
        box.connect('motion-event', (_a, e) => {
            if (!from) return Clutter.EVENT_PROPAGATE;
            const [x, y] = e.get_coords();
            box.set_position(Math.round(Math.max(0, Math.min(global.stage.width - box.width, x - from.x))), Math.round(Math.max(0, Math.min(global.stage.height - box.height, y - from.y))));
            return Clutter.EVENT_STOP;
        });
        box.connect('button-release-event', () => {
            drop();
            return Clutter.EVENT_STOP;
        });
        box.connect('destroy', drop);
        const ids = [win.connect('unmanaged', () => this.close()),
            // a minimized window has no picture: it goes behind the others instead
            win.connect('notify::minimized', () => {
                if (!win.minimized) return;
                win.unminimize();
                win.lower();
            }),
            win.connect('size-changed', () => {
                const g = win.get_frame_rect(), b = win.get_buffer_rect(), s = Math.min(SMALL_W / g.width, m.height * 0.45 / g.height, 1);
                box.set_size(Math.round(g.width * s), Math.round(g.height * s));
                clone.set({width: b.width * s, height: b.height * s, x: (b.x - g.x) * s, y: (b.y - g.y) * s});
            })];
        this._mini = {win, box, ids};
        win.lower();
        this._ext._cc?.refresh();
    }

    _back() {
        const win = this._mini?.win;
        this.close();
        if (win) Main.activateWindow(win);
    }

    close() {
        const mini = this._mini;
        this._mini = null;
        if (!mini) return;
        for (const id of mini.ids) mini.win.disconnect(id);
        mini.box.hide();
        mini.box.destroy();
        this._ext._cc?.refresh();
    }

    destroy() {
        this.close();
        global.display.disconnect(this._id);
        for (const [win, id] of this._titles) win.disconnect(id);
        this._titles.clear();
    }
}

// ------------------------------------------------------------------ awake
const SPANS = [[30, '30 minutes'], [60, '1 hour'], [120, '2 hours'], [0, 'Until I turn it off']];
// outside of the class: it goes on while the screen is locked, when all parts of the desktop rest
const awake = {cookie: 0, until: 0, timer: 0, changed: null};
const manager = (method, args, done = null) => Gio.DBus.session.call('org.gnome.SessionManager', '/org/gnome/SessionManager', 'org.gnome.SessionManager', method, args, null,
    Gio.DBusCallFlags.NONE, 3000, null, (bus, res) => {
        try {
            done?.(bus.call_finish(res).deepUnpack()[0]);
        } catch (e) {
            console.log(`AI Workspace: awake: ${e.message}`);
        }
    });

function sleepy() {
    if (awake.timer) GLib.source_remove(awake.timer);
    if (awake.cookie) manager('Uninhibit', new GLib.Variant('(u)', [awake.cookie]));
    Object.assign(awake, {cookie: 0, until: 0, timer: 0, on: false});
    awake.changed?.();
}

export class Awake {
    constructor(ext) {
        this._ext = ext;
        const panel = Main.panel.statusArea.quickSettings;
        const tile = this._tile = new QuickSettings.QuickMenuToggle({title: 'Keep awake', iconName: 'weather-clear-symbolic', toggleMode: false});
        tile.menu.setHeader('weather-clear-symbolic', 'Keep awake', 'The screen stays on, the PC does not sleep');
        for (const [minutes, name] of SPANS) tile.menu.addAction(name, () => this.set(minutes));
        tile.connect('clicked', () => (awake.on ? sleepy() : this.set(0)));
        hint(tile, () => (awake.on ? 'Click to let it sleep again' : 'The screen stays on and the PC does not sleep'));
        panel.menu.addItem(tile);
        awake.changed = () => this._sync();
        this._sync();
    }

    get on() { return !!awake.on; }

    set(minutes) {
        sleepy();
        awake.on = true;
        manager('Inhibit', new GLib.Variant('(susu)', ['4lii OS', 0, 'Keep awake', 12]), cookie => {  // 4: no sleep, 8: not idle
            if (awake.on) awake.cookie = cookie;
            else manager('Uninhibit', new GLib.Variant('(u)', [cookie]));
        });
        if (minutes) {
            awake.until = GLib.DateTime.new_now_local().add_minutes(minutes);
            awake.timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, minutes * 60, () => {
                awake.timer = 0;
                sleepy();
                return GLib.SOURCE_REMOVE;
            });
        }
        this._sync();
    }

    _sync() {
        this._tile.checked = !!awake.on;
        this._tile.subtitle = !awake.on ? null : awake.until ? `Until ${awake.until.format('%H:%M')}` : 'Until you turn it off';
        this._ext._cc?.refresh();
    }

    destroy() {
        awake.changed = null;
        if (!Main.sessionMode.isLocked) sleepy();
        this._tile.menu.destroy();
        this._tile.destroy();
    }
}

// ------------------------------------------------------------------ apps that open together
export class AppSets {
    constructor(ext) {
        this._ext = ext;
        const tile = this._tile = new QuickSettings.QuickMenuToggle({title: 'App sets', iconName: 'view-grid-symbolic', toggleMode: false});
        tile.menu.setHeader('view-grid-symbolic', 'App sets', 'Apps that open together, each in its place');
        this._list = new PopupMenu.PopupMenuSection();
        tile.menu.addMenuItem(this._list);
        tile.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        tile.menu.addAction('Save what is open now…', () => ext.runAfterMenu(() => this.save()));
        tile.menu.connect('open-state-changed', (_m, open) => open && this._fill());
        tile.connect('clicked', () => tile.menu.open());
        hint(tile, 'Open several apps with one click, each window in its place');
        Main.panel.statusArea.quickSettings.menu.addItem(tile);
        this._fill();
    }

    get all() { return readJson(SETS, []).filter(s => typeof s?.name === 'string' && Array.isArray(s.apps)); }

    _fill() {
        this._list.removeAll();
        const sets = this.all;
        for (const set of sets) {
            const item = new PopupMenu.PopupMenuItem(set.name);
            item.label.x_expand = true;
            item.connect('activate', () => this.open(set.name));
            hint(item, set.apps.map(a => a.name).join(', '));
            const drop = new St.Button({style_class: 'aiw-popup-link', accessible_name: `Delete ${set.name}`, child: new St.Icon({icon_name: 'user-trash-symbolic', icon_size: 14})});
            drop.connect('clicked', () => {
                writeJson(SETS, this.all.filter(s => s.name !== set.name));
                this._fill();
            });
            item.add_child(hint(drop, `Delete “${set.name}”; the apps stay`));
            this._list.addMenuItem(item);
        }
        if (!sets.length) this._list.addMenuItem(new PopupMenu.PopupMenuItem('None yet. Place your windows, then save them.', {reactive: false}));
        this._tile.subtitle = sets.length ? `${sets.length} saved` : null;
    }

    save() {
        const apps = openWindows(false, global.workspace_manager.get_active_workspace());
        const popup = this._popup = new Popup('aiw-writer', () => (this._popup = null));
        head(popup, apps.length ? 'Save these apps together' : 'No app is open here');
        if (apps.length) {
            const about = new St.Label({text: apps.map(a => (a.windows.length > 1 ? `${a.name} (${a.windows.length})` : a.name)).join(', '), style_class: 'aiw-popup-help'});
            about.clutter_text.set({line_wrap: true, ellipsize: Pango.EllipsizeMode.NONE});
            popup.card.add_child(about);
            const entry = new St.Entry({style_class: 'aiw-popup-entry', can_focus: true, x_expand: true, hint_text: 'A name, like Work'});
            const keep = () => {
                const name = entry.text.trim().slice(0, 40) || apps.slice(0, 2).map(a => a.name).join(' and ');
                popup.close();
                this.keep(name, apps);
            };
            entry.clutter_text.connect('activate', keep);
            popup.card.add_child(entry);
            const foot = new St.BoxLayout({style_class: 'aiw-clip-head'});
            foot.add_child(new St.Widget({x_expand: true}));
            foot.add_child(button('Save', keep, 'aiw-writer-main'));
            popup.card.add_child(foot);
            popup.near(null);
            entry.grab_key_focus();
        } else {
            popup.near(null);
        }
        this._ext.trackEdge(popup.card);
    }

    keep(name, apps) {
        // the place on the screen, not on which workspace: it opens where you are
        const set = {name, apps: apps.map(a => ({id: a.id, name: a.name, windows: a.windows.map(({x, y, w, h, max}) => ({x, y, w, h, max}))}))};
        writeJson(SETS, [set, ...this.all.filter(s => s.name !== name)].slice(0, MOST_SETS));
        this._fill();
    }

    open(name) {
        const set = this.all.find(s => s.name.toLowerCase() === name.toLowerCase());
        if (!set) return;
        this._opener?.stop();
        this._opener = new WindowOpener(() => (this._opener = null));
        this._opener.open(set.apps);
    }

    destroy() {
        this._opener?.stop();
        this._popup?.close();
        this._tile.menu.destroy();
        this._tile.destroy();
    }
}
