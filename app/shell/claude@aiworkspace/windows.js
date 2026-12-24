// Windows: snapping (drag a window to the top of the screen, or Windows+Z, and pick a place for it) and an
// Alt+Tab that shows the windows themselves.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as SwitcherPopup from 'resource:///org/gnome/shell/ui/switcherPopup.js';

import {ask} from './ai.js';
import {hint} from './hint.js';

// each layout: places as [x, y, width, height], parts of the screen
const LAYOUTS = [
    [[0, 0, 1 / 2, 1], [1 / 2, 0, 1 / 2, 1]],
    [[0, 0, 2 / 3, 1], [2 / 3, 0, 1 / 3, 1]],
    [[0, 0, 1 / 3, 1], [1 / 3, 0, 1 / 3, 1], [2 / 3, 0, 1 / 3, 1]],
    [[0, 0, 1 / 2, 1], [1 / 2, 0, 1 / 2, 1 / 2], [1 / 2, 1 / 2, 1 / 2, 1 / 2]],
    [[0, 0, 1 / 2, 1 / 2], [1 / 2, 0, 1 / 2, 1 / 2], [0, 1 / 2, 1 / 2, 1 / 2], [1 / 2, 1 / 2, 1 / 2, 1 / 2]],
    [[0, 0, 1, 1]],
];
const GAP = 8;                 // between the windows, and to the screen's edge
const TILE_W = 104, TILE_H = 64;
const NEAR_TOP = 26;           // how close to the top a dragged window opens the layouts
const DRAG_POLL_MS = 40;
const SETTLING = new Set();    // timers of windows that were just placed

function placeOn(monitor, zone) {
    const area = Main.layoutManager.getWorkAreaForMonitor(monitor);
    const [zx, zy, zw, zh] = zone;
    const x1 = Math.round(area.x + GAP / 2 + (area.width - GAP) * zx + GAP / 2);
    const y1 = Math.round(area.y + GAP / 2 + (area.height - GAP) * zy + GAP / 2);
    const x2 = Math.round(area.x + GAP / 2 + (area.width - GAP) * (zx + zw) - GAP / 2);
    const y2 = Math.round(area.y + GAP / 2 + (area.height - GAP) * (zy + zh) - GAP / 2);
    return {x: x1, y: y1, width: x2 - x1, height: y2 - y1};
}

export function snapWindow(win, monitor, zone) {
    if (!win?.get_compositor_private()) return;
    if (win.minimized) win.unminimize();
    if (win.get_maximized?.() || win.is_maximized?.()) win.unmaximize(Meta.MaximizeFlags?.BOTH);
    const r = placeOn(monitor, zone);
    if (win.allows_resize()) win.move_resize_frame(true, r.x, r.y, r.width, r.height);
    else win.move_frame(true, r.x, r.y);
    // an app that can't be that small answers with its own size, and GNOME then leaves it where it was
    const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
        SETTLING.delete(id);
        if (!win.get_compositor_private()) return GLib.SOURCE_REMOVE;
        const now = win.get_frame_rect(), area = Main.layoutManager.getWorkAreaForMonitor(monitor);
        const x = Math.max(area.x, Math.min(r.x, area.x + area.width - GAP - now.width));
        const y = Math.max(area.y, Math.min(r.y, area.y + area.height - GAP - now.height));
        if (now.x !== x || now.y !== y) win.move_frame(true, x, y);
        return GLib.SOURCE_REMOVE;
    });
    SETTLING.add(id);
}

export class Snap {
    constructor(ext) {
        this._ext = ext;
        this._ids = [
            global.display.connect('grab-op-begin', (_d, win, op) => {
                // the lowest bits say which grab it is; GNOME adds flags above them
                if (win && (op & ~1024) === Meta.GrabOp.MOVING) this._dragStart(win);
            }),
            global.display.connect('grab-op-end', () => this._dragEnd()),
        ];
    }

    // Zorin OS 18 has its own drag-to-snap (Tiling Shell): two of them would fight, so ours leaves dragging to it
    _otherTiling() {
        return Main.extensionManager.getUuids().some(uuid => /tiling/i.test(uuid) &&
            Main.extensionManager.lookup(uuid)?.state === 1);
    }

    // the row of layouts, at the top of a screen
    _build(monitor) {
        this._monitor = monitor;
        this._bar = new St.BoxLayout({style_class: 'aiw-snap', reactive: true});
        if (this._ext.isLight()) this._bar.add_style_class_name('aiw-light');
        this._zones = [];
        for (const layout of LAYOUTS) {
            const tile = new St.Widget({style_class: 'aiw-snap-layout', layout_manager: new Clutter.FixedLayout(),
                width: TILE_W, height: TILE_H});
            for (const zone of layout) {
                const [x, y, w, h] = zone;
                const part = new St.Button({style_class: 'aiw-snap-zone', can_focus: true,
                    x: Math.round(x * TILE_W) + 2, y: Math.round(y * TILE_H) + 2,
                    width: Math.round(w * TILE_W) - 4, height: Math.round(h * TILE_H) - 4});
                part._zone = zone;
                tile.add_child(part);
                this._zones.push(part);
            }
            this._bar.add_child(tile);
        }
        this._preview = new St.Widget({style_class: 'aiw-snap-preview', visible: false});
        Main.uiGroup.add_child(this._preview);
        Main.uiGroup.add_child(this._bar);
        const area = Main.layoutManager.getWorkAreaForMonitor(monitor);
        const [, w] = this._bar.get_preferred_width(-1);
        this._bar.set_position(Math.round(area.x + (area.width - w) / 2), area.y + 10);
    }

    _choose(part) {
        if (part === this._chosen) return;
        this._chosen?.remove_style_pseudo_class('hover');
        this._chosen = part;
        part?.add_style_pseudo_class('hover');
        if (part) {
            const r = placeOn(this._monitor, part._zone);
            this._preview.set_position(r.x, r.y);
            this._preview.set_size(r.width, r.height);
        }
        this._preview.visible = !!part;
    }

    _clear() {
        this._bar?.destroy();
        this._preview?.destroy();
        this._bar = this._preview = this._chosen = null;
        this._zones = [];
    }

    _dragStart(win) {
        if (this._picker || this._otherTiling()) return;
        this._dragged = win;
        if (this._poll) GLib.source_remove(this._poll);
        this._poll = GLib.timeout_add(GLib.PRIORITY_DEFAULT, DRAG_POLL_MS, () => {
            this._dragMove();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _dragMove() {
        const [x, y] = global.get_pointer();
        if (!this._bar) {
            const monitor = Main.layoutManager.monitors.findIndex(m =>
                x >= m.x && x < m.x + m.width && y >= m.y && y < m.y + m.height);
            if (monitor < 0 || y > Main.layoutManager.getWorkAreaForMonitor(monitor).y + NEAR_TOP) return;
            this._build(monitor);
        }
        const [bx, by] = this._bar.get_transformed_position();
        const [bw, bh] = this._bar.get_transformed_size();
        if (y > by + bh + 70 || x < bx - 160 || x > bx + bw + 160) {  // the drag went on elsewhere
            this._clear();
            return;
        }
        this._choose(this._zones.find(part => {
            const [zx, zy] = part.get_transformed_position();
            return x >= zx - 2 && x <= zx + part.width + 2 && y >= zy - 2 && y <= zy + part.height + 2;
        }) ?? null);
    }

    _dragEnd() {
        if (this._poll) GLib.source_remove(this._poll);
        this._poll = 0;
        const win = this._dragged, zone = this._chosen?._zone, monitor = this._monitor;
        this._dragged = null;
        if (this._picker) return;
        this._clear();
        if (!win || !zone) return;
        // GNOME finishes its own part of the drag first
        this._place = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 30, () => {
            this._place = 0;
            snapWindow(win, monitor, zone);
            return GLib.SOURCE_REMOVE;
        });
    }

    // Windows+Z: the same layouts for the window in front; mouse, arrows + Enter, Esc
    pick() {
        if (this._picker) {
            this._closePicker();
            return;
        }
        const win = global.display.focus_window;
        if (!win || win.get_window_type() !== Meta.WindowType.NORMAL) return;
        this._clear();
        this._build(win.get_monitor());
        const back = new St.Widget({reactive: true, x: 0, y: 0, width: global.stage.width, height: global.stage.height});
        Main.uiGroup.insert_child_below(back, this._preview);
        this._picker = back;
        const done = part => {
            const monitor = this._monitor;
            this._closePicker();
            snapWindow(win, monitor, part._zone);
        };
        for (const part of this._zones) {
            part.connect('notify::hover', () => part.hover && this._choose(part));
            part.connect('key-focus-in', () => this._choose(part));
            part.connect('clicked', () => done(part));
        }
        back.connect('button-press-event', () => {
            this._closePicker();
            return Clutter.EVENT_STOP;
        });
        this._bar.connect('key-press-event', (_a, event) => {
            const step = {[Clutter.KEY_Left]: -1, [Clutter.KEY_Up]: -1, [Clutter.KEY_Right]: 1, [Clutter.KEY_Down]: 1,
                [Clutter.KEY_Tab]: 1}[event.get_key_symbol()];
            if (event.get_key_symbol() === Clutter.KEY_Escape) {
                this._closePicker();
                return Clutter.EVENT_STOP;
            }
            if (!step) return Clutter.EVENT_PROPAGATE;
            const n = this._zones.length;
            this._zones[(this._zones.indexOf(this._chosen) + step + n) % n].grab_key_focus();
            return Clutter.EVENT_STOP;
        });
        this._grab = Main.pushModal(Main.uiGroup, {actionMode: Shell.ActionMode.POPUP});
        if (this._ext.canAI('aiwindows')) this._buildAsk();
        this._zones[0].grab_key_focus();
    }

    // ---- Claude places the windows: under the layouts, a line to say how (or nothing: it decides)
    _buildAsk() {
        const monitor = this._monitor;
        this._askBox = new St.BoxLayout({style_class: 'aiw-snap aiw-snap-ask', reactive: true, vertical: true});
        const row = new St.BoxLayout({style_class: 'aiw-snap-row'});
        if (this._ext.isLight()) this._askBox.add_style_class_name('aiw-light');
        row.add_child(new St.Icon({gicon: this._ext.claudeIcon(), icon_size: 18, y_align: Clutter.ActorAlign.CENTER}));
        this._entry = new St.Entry({hint_text: 'Tell Claude how to place your windows…', style_class: 'aiw-snap-entry', can_focus: true, x_expand: true});
        const go = () => {
            const wish = this._entry.text.trim();
            this._closePicker();
            this.arrange(wish, monitor);
        };
        this._entry.clutter_text.connect('activate', go);
        const button = new St.Button({label: 'Arrange for me', style_class: 'aiw-snap-button', can_focus: true});
        button.connect('clicked', go);
        hint(button, 'Claude places your open windows side by side');
        row.add_child(this._entry);
        row.add_child(button);
        if (this._before) {
            const back = new St.Button({label: 'Put them back', style_class: 'aiw-snap-button', can_focus: true});
            hint(back, 'Every window goes back to where it was');
            back.connect('clicked', () => {
                this._closePicker();
                this.putBack();
            });
            row.add_child(back);
        }
        this._askBox.add_child(row);
        // Esc closes; typing on a layout goes to the line
        const keys = (_a, event) => {
            if (event.get_key_symbol() !== Clutter.KEY_Escape) return Clutter.EVENT_PROPAGATE;
            this._closePicker();
            return Clutter.EVENT_STOP;
        };
        this._askBox.connect('key-press-event', keys);
        this._entry.clutter_text.connect('key-press-event', keys);
        this._bar.connect('key-press-event', (_a, event) => {
            const letter = event.get_key_unicode();
            if (!letter || letter <= ' ' || letter === '\x7f' || event.get_state() & (Clutter.ModifierType.CONTROL_MASK | Clutter.ModifierType.MOD1_MASK))
                return Clutter.EVENT_PROPAGATE;
            this._entry.grab_key_focus();
            this._entry.clutter_text.insert_text(letter, -1);
            return Clutter.EVENT_STOP;
        });
        Main.uiGroup.add_child(this._askBox);
        const [, w] = this._bar.get_preferred_width(-1), [, h] = this._bar.get_preferred_height(w);
        this._askBox.width = w;
        this._askBox.set_position(this._bar.x, this._bar.y + h + 8);
    }

    // wish: "browser left, Telegram narrow on the right"; empty: as Claude thinks best
    arrange(wish = '', monitor = global.display.get_current_monitor()) {
        if (!this._ext.canAI('aiwindows')) return;
        this._arranging?.cancel();
        const tracker = Shell.WindowTracker.get_default();
        const windows = openWindows().filter(w => w.get_monitor() === monitor && w.located_on_workspace(global.workspace_manager.get_active_workspace()))
            .slice(0, 14);
        if (!windows.length) {
            this._tell('No windows are open here');
            return;
        }
        const area = Main.layoutManager.getWorkAreaForMonitor(monitor);
        this._tell('Placing your windows…', null, 0);
        this._arranging = ask('arrange', {
            wish, width: area.width, height: area.height,
            windows: windows.map((w, i) => ({id: i + 1, app: tracker.get_window_app(w)?.get_name() ?? '', title: w.get_title() ?? '',
                front: w === global.display.focus_window, hidden: w.minimized})),
        }, (answer, error) => {
            this._arranging = null;
            if (!answer) {
                this._tell(error);
                return;
            }
            const alive = id => (windows[id - 1]?.get_compositor_private() ? windows[id - 1] : null);
            this._before = windows.filter(w => w.get_compositor_private()).map(w => ({win: w, rect: w.get_frame_rect(), minimized: w.minimized,
                maximized: !!(w.get_maximized?.() || w.is_maximized?.()), monitor}));
            for (const id of answer.hide) alive(id)?.minimize();
            for (const {id, zone} of answer.places) snapWindow(alive(id), monitor, zone);
            this._tell('Windows placed', ['Put them back', () => this.putBack()]);
        });
    }

    putBack() {
        for (const {win, rect, minimized, maximized} of this._before ?? []) {
            if (!win.get_compositor_private()) continue;
            if (win.minimized && !minimized) win.unminimize();
            win.move_resize_frame(true, rect.x, rect.y, rect.width, rect.height);
            if (maximized) win.maximize(Meta.MaximizeFlags?.BOTH);
            if (minimized) win.minimize();
        }
        this._before = null;
        this._tell();
    }

    // a small pill above the dock (banners come at the top): what Claude is doing, and the way back; tell() removes it
    _tell(text = '', action = null, seconds = 7) {
        if (this._pillTimer) GLib.source_remove(this._pillTimer);
        this._pillTimer = 0;
        const old = this._pill;
        if (old) {  // gone a moment later: GNOME may be about to lay it out
            old.hide();
            GLib.timeout_add(GLib.PRIORITY_DEFAULT, 100, () => {
                old.destroy();
                return GLib.SOURCE_REMOVE;
            });
        }
        this._pill = null;
        if (!text) return;
        const pill = new St.BoxLayout({style_class: 'aiw-snap aiw-snap-pill', reactive: true});
        if (this._ext.isLight()) pill.add_style_class_name('aiw-light');
        pill.add_child(new St.Icon({gicon: this._ext.claudeIcon(), icon_size: 16, y_align: Clutter.ActorAlign.CENTER}));
        pill.add_child(new St.Label({text, y_align: Clutter.ActorAlign.CENTER}));
        if (action) {
            const button = new St.Button({label: action[0], style_class: 'aiw-snap-button'});
            button.connect('clicked', () => action[1]());
            pill.add_child(button);
        }
        Main.layoutManager.addTopChrome(pill);
        const area = Main.layoutManager.getWorkAreaForMonitor(Main.layoutManager.primaryIndex);
        const [, w] = pill.get_preferred_width(-1), [, h] = pill.get_preferred_height(-1);
        pill.set_position(Math.round(area.x + (area.width - w) / 2), area.y + area.height - h - 18);
        this._pill = pill;
        if (!seconds) return;
        this._pillTimer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, seconds, () => {
            this._pillTimer = 0;
            this._tell();
            return GLib.SOURCE_REMOVE;
        });
    }

    syncAI() {
        if (this._ext.canAI('aiwindows')) return;
        this._arranging?.cancel();
        this._arranging = null;
        this._tell();
    }

    _closePicker() {
        if (!this._picker) return;
        Main.popModal(this._grab);
        this._grab = null;
        this._picker.destroy();
        this._picker = null;
        this._askBox?.destroy();
        this._askBox = this._entry = null;
        this._clear();
    }

    destroy() {
        this._ids.forEach(id => global.display.disconnect(id));
        this._ids = [];
        this._closePicker();
        this._arranging?.cancel();
        this._tell();
        this._before = null;
        SETTLING.forEach(id => GLib.source_remove(id));
        SETTLING.clear();
        for (const id of ['_poll', '_place']) {
            if (this[id]) GLib.source_remove(this[id]);
            this[id] = 0;
        }
        this._clear();
    }
}

// ---- Alt+Tab: a live picture of every window, its app's icon and its title
function openWindows() {
    const seen = new Set();
    return global.display.get_tab_list(Meta.TabList.NORMAL_ALL, null)
        .map(w => (w.is_attached_dialog() ? w.get_transient_for() : w))
        .filter(w => w && !w.skip_taskbar && w.get_compositor_private() && !seen.has(w) && seen.add(w));
}

const WindowCards = GObject.registerClass(
class WindowCards extends SwitcherPopup.SwitcherList {
    _init(windows) {
        super._init(false);
        this.add_style_class_name('aiw-switcher');
        const {width} = Main.layoutManager.primaryMonitor;
        const {scaleFactor} = St.ThemeContext.get_for_stage(global.stage);
        // all of them fit on the screen while they stay readable; with more the row scrolls
        const w = Math.max(130 * scaleFactor, Math.min(250 * scaleFactor, width * 0.88 / windows.length - 30 * scaleFactor));
        const h = Math.round(w * 0.62);
        const tracker = Shell.WindowTracker.get_default();
        for (const win of windows) {
            const actor = win.get_compositor_private();
            const box = new St.BoxLayout({vertical: true, style_class: 'aiw-switcher-card'});
            const scale = Math.min(w / Math.max(1, actor.width), h / Math.max(1, actor.height), 1);
            const clone = new Clutter.Clone({source: actor, width: Math.round(actor.width * scale), height: Math.round(actor.height * scale),
                x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.CENTER, x_expand: true, y_expand: true});
            const frame = new St.Widget({layout_manager: new Clutter.BinLayout(), width: Math.round(w), height: h});
            frame.add_child(clone);
            box.add_child(frame);
            const line = new St.BoxLayout({style_class: 'aiw-switcher-line', x_align: Clutter.ActorAlign.CENTER});
            const icon = tracker.get_window_app(win)?.create_icon_texture(20);
            if (icon) line.add_child(icon);
            const label = new St.Label({text: win.get_title() || '', y_align: Clutter.ActorAlign.CENTER});
            label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
            label.set_style(`max-width: ${Math.round(w / scaleFactor) - 34}px;`);
            line.add_child(label);
            box.add_child(line);
            this.addItem(box, label);
        }
    }
});

const WindowPopup = GObject.registerClass(
class WindowPopup extends SwitcherPopup.SwitcherPopup {
    _init(windows, light, askAbout) {
        super._init(windows);
        this._askAbout = askAbout;
        // buttons for the chosen window (W and C do the same)
        this._hint = new St.BoxLayout({style_class: 'aiw-switcher-buttons'});
        const K = Clutter;
        for (const [label, key, words] of [['Close window', K.KEY_w, 'Closes the chosen window'],
            ...askAbout ? [['Ask Claude', K.KEY_c, 'Claude looks at the chosen window and answers about it']] : []]) {
            const button = new St.Button({label, style_class: 'aiw-switcher-hint', reactive: true});
            button.connect('clicked', () => this._keyPressHandler(key, 0));
            this._hint.add_child(hint(button, words));
        }
        this.add_child(this._hint);
        this._switcherList = new WindowCards(windows);
        if (light) this._switcherList.add_style_class_name('aiw-light');
        for (const win of windows) win.connectObject('unmanaged', () => this._gone(win), this);
    }

    vfunc_allocate(box) {
        super.vfunc_allocate(box);
        const list = this._switcherList.get_allocation_box(), [, w] = this._hint.get_preferred_width(-1), [, h] = this._hint.get_preferred_height(-1);
        const x = Math.round((list.x1 + list.x2 - w) / 2);
        this._hint.allocate(new Clutter.ActorBox({x1: x, y1: list.y2 + 10, x2: x + w, y2: list.y2 + 10 + h}));
    }

    _gone(win) {
        const n = this._items.indexOf(win);
        if (n < 0) return;
        this._items.splice(n, 1);
        this._switcherList.removeItem(n);
    }

    _keyPressHandler(keysym, action) {
        const A = Meta.KeyBindingAction, K = Clutter;
        if ([A.SWITCH_WINDOWS, A.SWITCH_APPLICATIONS].includes(action) || keysym === K.KEY_Right) this._select(this._next());
        else if ([A.SWITCH_WINDOWS_BACKWARD, A.SWITCH_APPLICATIONS_BACKWARD].includes(action) || keysym === K.KEY_Left)
            this._select(this._previous());
        // the same keys on a Persian keyboard: ص and ض close, ز asks
        else if ([K.KEY_w, K.KEY_W, K.KEY_q, K.KEY_Q, K.KEY_F4, K.KEY_Delete, K.KEY_Arabic_sad, K.KEY_Arabic_dad].includes(keysym))
            this._items[this._selectedIndex]?.delete(global.get_current_time());
        else if (this._askAbout && [K.KEY_c, K.KEY_C, K.KEY_Arabic_zain].includes(keysym)) {
            const win = this._items[this._selectedIndex], askAbout = this._askAbout;
            this._finish(global.get_current_time());
            if (win) askAbout(win);
        }
        else return Clutter.EVENT_PROPAGATE;
        return Clutter.EVENT_STOP;
    }

    _finish(time) {
        const win = this._items[this._selectedIndex];
        if (win) Main.activateWindow(win);
        super._finish(time);
    }
});

export class Switcher {
    static KEYS = ['switch-applications', 'switch-applications-backward', 'switch-windows', 'switch-windows-backward'];

    constructor(ext) {
        this._ext = ext;
        for (const name of Switcher.KEYS) {
            Main.wm.setCustomKeybindingHandler(name, Shell.ActionMode.NORMAL, (...args) => {
                const binding = args.at(-1);
                this.open(ext.isLight(), binding.is_reversed(), binding.get_name(), binding.get_mask());
            });
        }
    }

    open(light, backward, name, mask) {
        const windows = openWindows();
        if (!windows.length) return null;
        this._popup?.destroy();
        const popup = new WindowPopup(windows, light,
            this._ext.canAI('aiwindows') ? win => this._ext.askAboutWindow(win) : null);
        this._popup = popup;
        popup.connect('destroy', () => {
            if (this._popup === popup) this._popup = null;
        });
        if (!popup.show(backward, name, mask)) popup.destroy();
        return this._popup;
    }

    destroy() {
        this._popup?.destroy();
        for (const name of Switcher.KEYS)
            Main.wm.setCustomKeybindingHandler(name, Shell.ActionMode.NORMAL, Main.wm._startSwitcher.bind(Main.wm));
    }
}
