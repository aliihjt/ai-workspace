// More of the OS: a Control Center like macOS, clipboard history (Windows+V), "Ask about part of the screen"
// (Windows+Shift+S) and pasting text where the cursor is (voice typing uses it too). All are in 4lii's Taste.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Slider from 'resource:///org/gnome/shell/ui/slider.js';

// ---- a centred card that closes on Esc or a click outside it
class Popup {
    constructor(styleClass, onClose) {
        this._onClose = onClose;
        this.backdrop = new St.Widget({reactive: true, style_class: 'aiw-popup-backdrop',
            x: 0, y: 0, width: global.stage.width, height: global.stage.height});
        this.card = new St.BoxLayout({vertical: true, style_class: `aiw-popup ${styleClass}`, reactive: true});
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
    }

    place(x, y) {
        const m = Main.layoutManager.primaryMonitor;
        const [, w] = this.card.get_preferred_width(-1);
        const [, h] = this.card.get_preferred_height(w);
        this.card.set_position(Math.round(x ?? m.x + (m.width - w) / 2), Math.round(y ?? m.y + Math.max(40, (m.height - h) / 3)));
    }

    close() {
        if (!this.backdrop) return;
        if (this._grab) Main.popModal(this._grab);
        this._grab = null;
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
    }

    get open() { return !!this._popup; }

    toggle() {
        if (this._popup) this._popup.close();
        else this.show();
    }

    show() {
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
            text: 'Enter or click pastes  ·  ✦ asks Claude about it  ·  kept until you lock or log out'}));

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
        this._ext.trackRainbow(card);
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
const TERMINALS = /terminal|kgx|ptyxis|console|tilix|kitty|alacritty|konsole|xterm|terminator|wezterm|foot|blackbox/i;
let keyboard = null;

export function forgetKeyboard() {
    keyboard = null;
}

export function pasteText(text, {restore = false} = {}) {
    const clipboard = St.Clipboard.get_default();
    const put = previous => {
        clipboard.set_text(St.ClipboardType.CLIPBOARD, text);
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 180, () => {
            try {
                const seat = Clutter.get_default_backend().get_default_seat();
                keyboard ??= seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
                const win = global.display.focus_window;
                const keys = TERMINALS.test(`${win?.get_wm_class() ?? ''} ${win?.get_wm_class_instance() ?? ''}`)
                    ? [KEY_LEFTCTRL, KEY_LEFTSHIFT, KEY_V] : [KEY_LEFTCTRL, KEY_V];
                let t = GLib.get_monotonic_time();
                for (const key of keys) keyboard.notify_key(t += 10, key, Clutter.KeyState.PRESSED);
                for (const key of keys.reverse()) keyboard.notify_key(t += 10, key, Clutter.KeyState.RELEASED);
            } catch (e) {
                console.error(`Claude (AI Workspace): paste: ${e.message}`);
            }
            if (restore && previous) {
                GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1200, () => {
                    clipboard.set_text(St.ClipboardType.CLIPBOARD, previous);
                    return GLib.SOURCE_REMOVE;
                });
            }
            return GLib.SOURCE_REMOVE;
        });
    };
    if (restore) clipboard.get_text(St.ClipboardType.CLIPBOARD, (_c, previous) => put(previous));
    else put(null);
}

// ---- Ask about part of the screen: drag a box, Claude gets a picture of it
export class AreaPicker {
    constructor(done) {
        this._done = done;  // done(path) with the picture, or done(null)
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
            text: 'Drag around what you want to ask Claude about   ·   Esc to cancel'});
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

    _finish(r) {
        this._overlay.hide();  // take the picture without the box on it
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 120, () => {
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
                            this._close(path);
                        } catch (e) {
                            console.error(`Claude (AI Workspace): area: ${e.message}`);
                            this._close(null);
                        }
                    });
            } catch (e) {
                console.error(`Claude (AI Workspace): area: ${e.message}`);
                this._close(null);
            }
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

// ---- Control Center like macOS: big rounded modules for Wi-Fi/Bluetooth, Focus, display, sound and Claude.
// The switches are GNOME's own (this only shows them differently); "More controls" opens GNOME's full menu.
export class ControlCenter {
    constructor(ext) {
        this._ext = ext;
        this._ids = [];
    }

    get open() { return !!this._popup; }

    toggle() {
        if (this._popup) this._popup.close();
        else this.show();
    }

    close() {
        this._popup?.close();
    }

    // GNOME's quick settings: its switches (title + checked) and sliders
    _gnome() {
        const qs = Main.panel.statusArea.quickSettings;
        const grid = qs?.menu?._grid;
        const items = grid ? grid.get_children().filter(c => c.visible) : [];
        const toggles = items.filter(c => 'checked' in c && typeof c.title === 'string' && !c.slider);
        const sliders = items.filter(c => c.slider);
        const icon = s => `${s.icon_name ?? ''} ${s.gicon?.to_string?.() ?? ''}`;
        return {
            toggles,
            volume: sliders.find(s => /audio-volume|audio-speakers|audio-headphones/.test(icon(s))) ??
                sliders.find(s => !/microphone|brightness/.test(icon(s))),
            brightness: sliders.find(s => /brightness/.test(icon(s))),
        };
    }

    show() {
        const panel = Main.panel;
        const popup = new Popup('aiw-cc', () => {
            this._ids.forEach(([obj, id]) => obj.disconnect(id));
            this._ids = [];
            this._popup = null;
        });
        this._popup = popup;
        const card = popup.card;
        const {toggles, volume, brightness} = this._gnome();
        const connectivity = toggles.filter(t => /wi-?fi|wired|network|bluetooth|airplane|vpn|hotspot/i
            .test(`${t.title} ${t.icon_name ?? ''}`)).slice(0, 3);
        const others = toggles.filter(t => !connectivity.includes(t));

        // row 1: connectivity (left), Focus + one more switch (right)
        const row1 = new St.BoxLayout({style_class: 'aiw-cc-row'});
        const conn = new St.BoxLayout({vertical: true, style_class: 'aiw-cc-module aiw-cc-conn', x_expand: true});
        for (const t of connectivity) conn.add_child(this._wide(t));
        if (!connectivity.length) conn.add_child(new St.Label({text: 'No network switches', style_class: 'aiw-cc-dim'}));
        row1.add_child(conn);
        const right = new St.BoxLayout({vertical: true, style_class: 'aiw-cc-col', x_expand: true});
        right.add_child(this._focus());
        const dark = others.find(t => /dark/i.test(t.title));
        if (dark) right.add_child(this._wide(dark, true));
        row1.add_child(right);
        card.add_child(row1);

        // display and sound
        if (brightness) card.add_child(this._slider('Display', brightness));
        if (volume) card.add_child(this._slider('Sound', volume));

        // the other switches, as small tiles
        const rest = others.filter(t => t !== dark);
        for (let i = 0; i < rest.length; i += 2) {
            const row = new St.BoxLayout({style_class: 'aiw-cc-row'});
            for (const t of rest.slice(i, i + 2)) row.add_child(this._wide(t, true));
            card.add_child(row);
        }

        // Claude: eight buttons, two by two
        const claude = new St.BoxLayout({style_class: 'aiw-cc-module aiw-cc-claude', vertical: true});
        let pair = null;
        for (const [label, run] of [
            ['✦  Ask Claude', () => this._ext.show(this._ext.voiceFirst())],
            ['🏠  AI Home', () => this._ext.openHome()],
            ['⬚  Ask about the screen', () => this._ext.askAboutArea()],
            ['📋  Clipboard', () => this._ext.showClipboard()],
            ['🎙  Voice typing', () => this._ext.toggleDictation()],
            ['🩺  PC health', () => this._ext.checkHealth()],
            ['⚙  4lii’s Taste', () => this._ext.openTaste()],
            ['🔔  What I missed', () => this._ext.whatDidIMiss()],
        ]) {
            const b = new St.Button({label, style_class: 'aiw-cc-action', x_expand: true, can_focus: true});
            b.connect('clicked', () => {
                popup.close();
                run();
            });
            if (!pair || pair.get_n_children() === 2) {
                pair = new St.BoxLayout({style_class: 'aiw-cc-pair'});
                pair.layout_manager.homogeneous = true;
                claude.add_child(pair);
            }
            pair.add_child(b);
        }
        card.add_child(claude);

        // footer
        const foot = new St.BoxLayout({style_class: 'aiw-cc-foot'});
        const more = new St.Button({label: 'More controls…', style_class: 'aiw-popup-link', can_focus: true,
            x_expand: true, x_align: Clutter.ActorAlign.START});
        more.connect('clicked', () => {
            popup.close();
            this._ext.openGnomeQuickSettings();
        });
        foot.add_child(more);
        for (const [icon, name, run] of [
            ['system-lock-screen-symbolic', 'Lock', () => Main.screenShield.lock(true)],
            ['org.gnome.Settings-symbolic', 'Settings', () => Shell.AppSystem.get_default()
                .lookup_app('org.gnome.Settings.desktop')?.activate()],
            ['system-shutdown-symbolic', 'Power Off…', () => GLib.spawn_command_line_async('gnome-session-quit --power-off')],
        ]) {
            const b = new St.Button({style_class: 'aiw-cc-round', can_focus: true, accessible_name: name,
                child: new St.Icon({icon_name: icon, icon_size: 16})});
            b.connect('clicked', () => {
                popup.close();
                run();
            });
            foot.add_child(b);
        }
        card.add_child(foot);

        this._ext.trackRainbow(card);
        // top right, under the top bar, like a Mac
        const m = Main.layoutManager.primaryMonitor;
        const [, w] = card.get_preferred_width(-1);
        popup.place(m.x + m.width - w - 10, m.y + panel.height + 8);
        card.get_first_child()?.get_first_child()?.get_first_child()?.grab_key_focus();
    }

    // a GNOME switch shown Mac style: round icon, name, state; click switches it
    _wide(toggle, small = false) {
        const icon = new St.Icon({style_class: 'aiw-cc-icon', icon_size: 16});
        const title = new St.Label({style_class: 'aiw-cc-title'});
        const sub = new St.Label({style_class: 'aiw-cc-sub'});
        const text = new St.BoxLayout({vertical: true, y_align: Clutter.ActorAlign.CENTER});
        text.add_child(title);
        text.add_child(sub);
        const box = new St.BoxLayout({style_class: 'aiw-cc-line'});
        box.add_child(icon);
        box.add_child(text);
        const button = new St.Button({child: box, can_focus: true, x_expand: true,
            style_class: small ? 'aiw-cc-module aiw-cc-tile' : 'aiw-cc-item'});
        const sync = () => {
            if (toggle.gicon) icon.gicon = toggle.gicon;
            else icon.icon_name = toggle.icon_name || 'emblem-system-symbolic';
            title.text = toggle.title ?? '';
            sub.text = toggle.subtitle || (toggle.checked ? 'On' : 'Off');
            if (toggle.checked) icon.add_style_class_name('aiw-cc-on');
            else icon.remove_style_class_name('aiw-cc-on');
        };
        sync();
        for (const p of ['checked', 'title', 'subtitle', 'gicon', 'icon-name'])
            this._ids.push([toggle, toggle.connect(`notify::${p}`, sync)]);
        button.connect('clicked', () => toggle.emit('clicked', 1));
        return button;
    }

    // Focus: no notification pop-ups
    _focus() {
        const settings = new Gio.Settings({schema_id: 'org.gnome.desktop.notifications'});
        const fake = {
            get checked() { return !settings.get_boolean('show-banners'); },
            title: 'Focus', icon_name: 'notifications-disabled-symbolic',
            get subtitle() { return this.checked ? 'Do Not Disturb' : 'Off'; },
            connect: (sig, fn) => settings.connect('changed::show-banners', fn),
            disconnect: id => settings.disconnect(id),
            emit: () => settings.set_boolean('show-banners', !settings.get_boolean('show-banners')),
        };
        const button = this._wide(fake, true);
        return button;
    }

    // Display / Sound: a slider that moves GNOME's own
    _slider(name, item) {
        const module = new St.BoxLayout({vertical: true, style_class: 'aiw-cc-module aiw-cc-slider'});
        module.add_child(new St.Label({text: name, style_class: 'aiw-cc-title'}));
        const line = new St.BoxLayout({style_class: 'aiw-cc-line'});
        line.add_child(new St.Icon({icon_name: name === 'Display' ? 'display-brightness-symbolic'
            : 'audio-volume-high-symbolic', icon_size: 16, style_class: 'aiw-cc-dim'}));
        const slider = new Slider.Slider(item.slider.value);
        slider.x_expand = true;
        slider.accessible_name = name;
        let syncing = false;
        slider.connect('notify::value', () => {
            if (syncing) return;
            item.slider.value = slider.value;
        });
        this._ids.push([item.slider, item.slider.connect('notify::value', () => {
            syncing = true;
            slider.value = item.slider.value;
            syncing = false;
        })]);
        line.add_child(slider);
        module.add_child(line);
        return module;
    }
}
