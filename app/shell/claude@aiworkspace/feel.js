// Small things you feel: drawing with the right button on a window's title bar, the volume by scrolling on the top bar, a pointer that
// grows when you shake it, a wallpaper that moves gently, and softer windows. Each is its own setting and works without Claude.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Mtk from 'gi://Mtk';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {getPointerWatcher} from 'resource:///org/gnome/shell/ui/pointerWatcher.js';

import {pressKeys} from './extras.js';
import {readStroke, shaken} from './strokes.js';

const every = (ms, f) => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, f);
const HELD = Clutter.ModifierType.BUTTON2_MASK | Clutter.ModifierType.BUTTON3_MASK;  // the right one has either name
const ALT = 56, LEFT = 105, RIGHT = 106;  // evdev, by position

// ---- mouse gestures. The apps ask GNOME for the window menu when the right button goes down on their title bar (or anywhere in the
// window while the Windows key is held); until it goes up again, a line can be drawn. Without a line it is the usual menu.
export class Gestures {
    constructor(ext) {
        this._ext = ext;
        this._menus = Main.wm._windowMenuManager;
        this._theirs = this._menus.showWindowMenuForWindow;
        this._menus.showWindowMenuForWindow = (window, type, rect) => {
            const [x, y, buttons] = global.get_pointer();
            if (!(buttons & HELD) || Main.modalCount > 0 || !this._start(window, x, y, () => this._theirs.call(this._menus, window, type, rect)))
                this._theirs.call(this._menus, window, type, rect);
        };
        this._does = {
            left: ['Back', 'go-previous-symbolic', () => pressKeys([ALT, LEFT])],
            right: ['Forward', 'go-next-symbolic', () => pressKeys([ALT, RIGHT])],
            up: ['Full size, or back', 'view-fullscreen-symbolic', w => (w.get_maximized() ? w.unmaximize(Meta.MaximizeFlags.BOTH) : w.can_maximize() && w.maximize(Meta.MaximizeFlags.BOTH))],
            down: ['Put away', 'window-minimize-symbolic', w => w.can_minimize() && w.minimize()],
            'down right': ['Close', 'window-close-symbolic', w => w.delete(global.get_current_time())],
            'down left': ['The window before', 'focus-windows-symbolic', w => {
                const list = global.display.get_tab_list(Meta.TabList.NORMAL, global.workspace_manager.get_active_workspace());
                list.find(o => o !== w)?.activate(global.get_current_time());
            }],
            'down up': ['Ask Claude about it', 'aiw-claude', () => this._ext.conf.enabled === 'on' && this._ext.show(this._ext.voiceFirst())],
        };
    }

    _start(window, x, y, menu) {
        if (this._layer) return true;
        this._window = window;
        this._points = [[x, y]];
        const layer = this._layer = new St.DrawingArea({reactive: true, style_class: 'aiw-gesture', x: 0, y: 0, width: global.stage.width, height: global.stage.height});
        layer.connect('repaint', area => this._paint(area));
        Main.layoutManager.addTopChrome(layer);
        this._grab = global.stage.grab(layer);
        layer.connect('motion-event', (_a, event) => {
            const [px, py] = event.get_coords(), [lx, ly] = this._points.at(-1);
            if (Math.hypot(px - lx, py - ly) < 6) return Clutter.EVENT_STOP;
            this._points.push([px, py]);
            this._say(readStroke(this._points));
            layer.queue_repaint();
            return Clutter.EVENT_STOP;
        });
        layer.connect('button-release-event', () => {
            this._finish(menu);
            return Clutter.EVENT_STOP;
        });
        // the button went up before this began
        this._watch = every(150, () => {
            if (global.get_pointer()[2] & HELD) return GLib.SOURCE_CONTINUE;
            this._watch = 0;
            this._finish(menu);
            return GLib.SOURCE_REMOVE;
        });
        // held still: the lines and what they do
        this._help = every(600, () => {
            this._help = 0;
            if (this._points.length === 1) this._legend();
            return GLib.SOURCE_REMOVE;
        });
        return true;
    }

    _finish(menu) {
        const what = this._does[readStroke(this._points)], drawn = this._points.length > 3, window = this._window, helped = !!this._list;
        this._clear();
        GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            if (what && window.get_compositor_private()) what[2](window);
            else if (!drawn && !helped) menu();
            return GLib.SOURCE_REMOVE;
        });
    }

    _say(name) {
        const what = this._does[name];
        this._list?.destroy();
        this._list = null;
        if (this._name === name) return;
        this._name = name;
        this._pill?.destroy();
        this._pill = null;
        if (!what) return;
        this._pill = this._row(what, 'aiw-float aiw-suggest');
        Main.layoutManager.addTopChrome(this._pill);
        const [x, y] = this._points[0], [, w] = this._pill.get_preferred_width(-1), m = Main.layoutManager.currentMonitor;
        this._pill.set_position(Math.round(Math.max(m.x + 8, Math.min(x - w / 2, m.x + m.width - w - 8))), Math.round(Math.max(m.y + 8, y - 70)));
    }

    _row([label, icon_name], style_class, before = null) {
        const row = new St.BoxLayout({style_class: `${style_class}${this._ext.isLight() ? ' aiw-light' : ''}`});
        if (before) row.add_child(new St.Label({text: before, style_class: 'aiw-gesture-sign', y_align: Clutter.ActorAlign.CENTER}));
        row.add_child(new St.Icon(icon_name === 'aiw-claude' ? {gicon: this._ext.claudeIcon(), icon_size: 16} : {icon_name, icon_size: 16}));
        row.add_child(new St.Label({text: label, style_class: 'aiw-suggest-words', y_align: Clutter.ActorAlign.CENTER}));
        return row;
    }

    _legend() {
        const signs = {left: '←', right: '→', up: '↑', down: '↓', 'down right': '↓→', 'down left': '↓←', 'down up': '↓↑'};
        const list = this._list = new St.BoxLayout({vertical: true, style_class: `aiw-shot aiw-guide${this._ext.isLight() ? ' aiw-light' : ''}`});
        list.add_child(new St.Label({text: 'Draw a line', style_class: 'aiw-popup-title'}));
        for (const [name, what] of Object.entries(this._does)) if (name !== 'down up' || this._ext.conf.enabled === 'on') list.add_child(this._row(what, 'aiw-gesture-row', signs[name]));
        Main.layoutManager.addTopChrome(list);
        const m = Main.layoutManager.currentMonitor, [x, y] = this._points[0], [, w] = list.get_preferred_width(-1), [, h] = list.get_preferred_height(w);
        list.set_position(Math.round(Math.max(m.x + 8, Math.min(x + 30, m.x + m.width - w - 8))), Math.round(Math.max(m.y + 8, Math.min(y + 20, m.y + m.height - h - 8))));
    }

    _paint(area) {
        const cr = area.get_context(), c = area.get_theme_node().get_foreground_color();
        cr.setSourceRGBA(c.red / 255, c.green / 255, c.blue / 255, 0.9);
        cr.setLineWidth(5);
        cr.setLineCap(1);
        cr.setLineJoin(1);
        this._points.forEach(([x, y], i) => (i ? cr.lineTo(x, y) : cr.moveTo(x, y)));
        cr.stroke();
        cr.$dispose();
    }

    _clear() {
        for (const id of [this._watch, this._help]) if (id) GLib.source_remove(id);
        this._watch = this._help = 0;
        this._grab?.dismiss();
        for (const part of [this._layer, this._pill, this._list]) part?.destroy();
        this._grab = this._layer = this._pill = this._list = this._name = null;
    }

    destroy() {
        this._clear();
        delete this._menus.showWindowMenuForWindow;
    }
}

// ---- scroll on the top bar: the left half is the brightness, the rest the sound
export class ScrollLevels {
    constructor(ext) {
        this._ext = ext;
        this._ids = [];
        this._left = 0;
        this.sync();
    }

    // (the bar is made anew when its settings change)
    sync() {
        this._drop();
        for (const bar of [Main.panel, this._ext._macBar?._bar]) if (bar) this._ids.push([bar, bar.connect('scroll-event', (_a, event) => this._scroll(bar, event)), bar.connect('destroy', () => (this._ids = this._ids.filter(([b]) => b !== bar)))]);
    }

    _scroll(bar, event) {
        const way = event.get_scroll_direction();
        let step = way === Clutter.ScrollDirection.UP ? 4 : way === Clutter.ScrollDirection.DOWN ? -4 : 0;
        if (way === Clutter.ScrollDirection.SMOOTH) {
            this._left -= event.get_scroll_delta()[1] * 4;
            step = Math.trunc(this._left);
            this._left -= step;
        }
        if (!step) return Clutter.EVENT_PROPAGATE;
        const [x] = event.get_coords(), [bx] = bar.get_transformed_position();
        const bright = x - bx < bar.width / 2 && Main.panel.statusArea.quickSettings?._brightness?.quickSettingsItems?.[0]?.visible;
        this._ext.level(bright ? 'brightness' : 'volume', step);
        return Clutter.EVENT_STOP;
    }

    _drop() {
        for (const [bar, ...ids] of this._ids) ids.forEach(id => bar.disconnect(id));
        this._ids = [];
    }

    destroy() {
        this._drop();
    }
}

// ---- shake the pointer and a big one shows where it is. GNOME's own watcher asks for the place only while the mouse is used
export class FindPointer {
    constructor() {
        this._past = [];
        this._watch = getPointerWatcher().addWatch(40, (x, y) => this._moved(x, y));
    }

    _moved(x, y) {
        const now = GLib.get_monotonic_time() / 1000;
        this._past = [...this._past.filter(p => now - p[2] < 700), [x, y, now]];
        if (this._big) this._big.set_position(x, y);
        if (global.get_pointer()[2] & (Clutter.ModifierType.BUTTON1_MASK | HELD) || global.display.focus_window?.is_fullscreen() || !shaken(this._past)) return;
        this._show(x, y);
        if (this._timer) GLib.source_remove(this._timer);
        this._timer = every(650, () => {
            this._timer = 0;
            this._past = [];
            this._hide();
            return GLib.SOURCE_REMOVE;
        });
    }

    _show(x, y) {
        if (this._big) return;
        const big = this._big = new St.DrawingArea({width: 96, height: 128, x, y, scale_x: 0.2, scale_y: 0.2, reactive: false});
        big.connect('repaint', area => {
            const cr = area.get_context();
            cr.scale(4, 4);
            for (const [i, [px, py]] of [[2, 2], [2, 23], [7, 18.4], [10.4, 26.4], [14, 24.9], [10.6, 17], [17.4, 17]].entries()) i ? cr.lineTo(px, py) : cr.moveTo(px, py);
            cr.closePath();
            cr.setSourceRGBA(0, 0, 0, 1);
            cr.fillPreserve();
            cr.setSourceRGBA(1, 1, 1, 1);
            cr.setLineWidth(1.6);
            cr.stroke();
            cr.$dispose();
        });
        Main.layoutManager.addTopChrome(big, {affectsInputRegion: false});
        big.ease({scale_x: 1, scale_y: 1, duration: 160, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
    }

    _hide() {
        const big = this._big;
        this._big = null;
        big?.ease({scale_x: 0.2, scale_y: 0.2, opacity: 0, duration: 180, mode: Clutter.AnimationMode.EASE_IN_QUAD, onStopped: () => big.destroy()});
    }

    destroy() {
        this._watch.remove();
        if (this._timer) GLib.source_remove(this._timer);
        this._big?.destroy();
        this._big = null;
    }
}

// ---- the wallpaper moves gently, as slowly as clouds: only while nothing covers it, on the mains, and someone is there
const FPS = 12, ZOOM = 1.045, REST_S = 180;

export class LiveWallpaper {
    constructor() {
        this._t = 0;
        this._timer = 0;
        const on = (o, s) => [o, o.connect(s, () => this.sync())];
        this._idle = global.backend.get_core_idle_monitor();
        this._idleId = this._idle.add_idle_watch(REST_S * 1000, () => {
            this._away = true;
            this.sync();
            this._backId = this._idle.add_user_active_watch(() => {
                this._backId = 0;
                this._away = false;
                this.sync();
            });
        });
        this._ids = [on(global.display, 'restacked'), on(global.window_manager, 'minimize'), on(global.window_manager, 'unminimize'), on(global.workspace_manager, 'active-workspace-changed'),
            on(Main.overview, 'showing'), on(Main.overview, 'hidden'), on(Main.layoutManager, 'monitors-changed'), on(global.display, 'window-created')];
        this._power = Gio.DBusProxy.new_for_bus_sync(Gio.BusType.SYSTEM, Gio.DBusProxyFlags.DO_NOT_AUTO_START, null, 'org.freedesktop.UPower', '/org/freedesktop/UPower', 'org.freedesktop.UPower', null);
        this._powerId = this._power.connect('g-properties-changed', () => this.sync());
        this.sync();
    }

    // window minimised or closed: known a moment later
    sync() {
        if (this._soon) return;
        this._soon = every(400, () => {
            this._soon = 0;
            const run = this._may();
            if (run && !this._timer) this._timer = every(1000 / FPS, () => this._step());
            else if (!run && this._timer) this._timer = GLib.source_remove(this._timer) && 0;
            return GLib.SOURCE_REMOVE;
        });
    }

    get moving() { return !!this._timer; }

    _may() {
        if (this._away || Main.overview.visible || !St.Settings.get().enable_animations || this._power.get_cached_property('OnBattery')?.unpack()) return false;
        const here = global.workspace_manager.get_active_workspace();
        return !here.list_windows().some(w => !w.minimized && [Meta.WindowType.NORMAL, Meta.WindowType.DIALOG, Meta.WindowType.MODAL_DIALOG].includes(w.get_window_type()) && !w.is_skip_taskbar());
    }

    _step() {
        this._t += 1 / FPS;
        const rise = Math.min(1, this._t / 8), zoom = 1 + (ZOOM - 1) * rise;  // it begins from where the picture is, not with a jump
        for (const {backgroundActor: a} of Main.layoutManager._bgManagers ?? []) {
            if (!a) continue;
            const room = (zoom - 1) / 2 * 0.9;
            a.set_pivot_point(0.5, 0.5);
            a.set_scale(zoom, zoom);
            a.translation_x = Math.sin(this._t / 23) * a.width * room;
            a.translation_y = Math.sin(this._t / 31) * a.height * room;
        }
        return GLib.SOURCE_CONTINUE;
    }

    destroy() {
        for (const id of [this._timer, this._soon]) if (id) GLib.source_remove(id);
        for (const id of [this._idleId, this._backId]) if (id) this._idle.remove_watch(id);
        for (const [o, id] of this._ids) o.disconnect(id);
        this._power.disconnect(this._powerId);
        for (const {backgroundActor: a} of Main.layoutManager._bgManagers ?? []) a?.set({scale_x: 1, scale_y: 1, translation_x: 0, translation_y: 0});
    }
}

// ---- softer windows: they open growing a little, and minimise into their icon in the dock
export class SoftWindows {
    constructor(ext) {
        this._ext = ext;
        this._id = global.window_manager.connect('map', (_wm, actor) => {
            // after GNOME began its own: that one is ended (GNOME tidies up), then ours goes
            if (Main.overview.visible || !St.Settings.get().enable_animations || actor.meta_window?.get_window_type() !== Meta.WindowType.NORMAL) return;
            GLib.idle_add(GLib.PRIORITY_HIGH, () => {
                if (!actor.get_stage() || !Main.wm._mapping?.has(actor)) return GLib.SOURCE_REMOVE;
                actor.remove_all_transitions();
                actor.set_pivot_point(0.5, 0.5);
                actor.set({scale_x: 0.94, scale_y: 0.94, opacity: 0});
                const done = () => actor.set({scale_x: 1, scale_y: 1, opacity: 255});
                actor.ease({scale_x: 1, scale_y: 1, opacity: 255, duration: 230, mode: Clutter.AnimationMode.EASE_OUT_QUINT, onStopped: done});
                return GLib.SOURCE_REMOVE;
            });
        });
        // GNOME asks this before each of its animations, and shrinks a window to its icon when it knows where that is
        Main.wm._shouldAnimateActor = (actor, types) => {
            this._aim(actor.meta_window);
            return Object.getPrototypeOf(Main.wm)._shouldAnimateActor.call(Main.wm, actor, types);
        };
    }

    _aim(win) {
        const icon = win && this._ext._dock?.iconOf?.(win);
        if (!icon) return;
        const [x, y] = icon.get_transformed_position(), [width, height] = icon.get_transformed_size();
        if (Number.isFinite(x) && width) win.set_icon_geometry(new Mtk.Rectangle({x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height)}));
    }

    destroy() {
        global.window_manager.disconnect(this._id);
        delete Main.wm._shouldAnimateActor;
    }
}
