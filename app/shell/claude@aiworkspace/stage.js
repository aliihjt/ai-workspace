// Stage Manager: the window you use is in the middle, the others wait as small pictures at the left. Click one and they
// change places; its + puts it next to the window you use. Only the main screen; other screens stay as they are.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {hint} from './hint.js';
import {snapWindow} from './windows.js';

const WIDTH = 176, PICTURE_W = 148, PICTURE_H = 104, MOST = 6;

export class Stage {
    constructor(ext) {
        this._ext = ext;
        this._windows = new Map();  // window › its signal
        this._on = new Set();       // the windows on the stage
        this._mine = new Set();     // the ones this put away: they come back when it is turned off
        this._strip = new St.BoxLayout({vertical: true, style_class: 'aiw-stage', reactive: false, width: WIDTH, y_align: Clutter.ActorAlign.CENTER});
        this._ids = [
            [global.display, global.display.connect('notify::focus-window', () => this._focus())],
            [global.display, global.display.connect('window-created', (_d, win) => this._add(win))],
            [global.workspace_manager, global.workspace_manager.connect('active-workspace-changed', () => this._later())],
            [Main.layoutManager, Main.layoutManager.connect('monitors-changed', () => this._later())],
            [Main.overview, Main.overview.connect('showing', () => this._strip.hide())],
            [Main.overview, Main.overview.connect('hidden', () => this._strip.show())],
        ];
        for (const actor of global.get_window_actors()) this._add(actor.meta_window);
        this._focus();
        this._later();
    }

    _ours(win) {
        return !!win?.get_compositor_private() && win.get_window_type() === Meta.WindowType.NORMAL && !win.get_transient_for() && !win.skip_taskbar &&
            win.get_monitor() === Main.layoutManager.primaryIndex && win.located_on_workspace(global.workspace_manager.get_active_workspace());
    }

    _add(win) {
        if (this._windows.has(win)) return;
        this._windows.set(win, [win.connect('unmanaged', () => {
            for (const set of [this._windows, this._on, this._mine]) set.delete(win);
            this._later();
        }), win.connect('notify::minimized', () => {
            if (win.minimized) this._on.delete(win);
            this._later();
        })]);
        this._later();
    }

    // a dialog belongs to its window
    _focus() {
        let win = global.display.focus_window;
        while (win?.get_transient_for()) win = win.get_transient_for();
        if (!this._ours(win)) return;
        if (!this._on.has(win)) this._on = new Set([win]);
        this._later();
    }

    // several things change at once when a window opens: one look at them, after they did
    _later() {
        this._idle ??= GLib.timeout_add(GLib.PRIORITY_DEFAULT, 60, () => {
            this._idle = null;
            this._arrange();
            return GLib.SOURCE_REMOVE;
        });
    }

    _arrange() {
        const windows = global.display.get_tab_list(Meta.TabList.NORMAL_ALL, null).filter(w => this._ours(w));
        if (![...this._on].some(w => windows.includes(w))) {
            const top = windows.find(w => !w.minimized);
            if (top) this._on = new Set([top]);
        }
        for (const win of windows) {
            if (this._on.has(win)) this._mine.delete(win);
            else if (!win.minimized && win.can_minimize()) {
                this._mine.add(win);
                win.minimize();
            }
        }
        const waiting = windows.filter(w => !this._on.has(w) && w.minimized).slice(0, MOST);
        if (waiting.length === this._shown?.length && waiting.every((w, i) => w === this._shown[i])) return;
        this._shown = waiting;
        this._draw(waiting);
    }

    _draw(windows) {
        this._strip.destroy_all_children();
        const want = windows.length > 0;
        if (want !== !!this._placed) {
            // the strip has its own room: windows that fill the screen begin next to it
            if (want) {
                const area = Main.layoutManager.getWorkAreaForMonitor(Main.layoutManager.primaryIndex);
                this._room = new St.Widget({x: area.x, y: area.y, width: WIDTH, height: area.height});
                Main.layoutManager.addChrome(this._room, {affectsStruts: true, affectsInputRegion: false, trackFullscreen: true});
                Main.layoutManager.addChrome(this._strip, {trackFullscreen: true});
            } else {
                this._leave();
            }
            this._placed = want;
        }
        if (!want) return;
        for (const win of windows) this._strip.add_child(this._picture(win));
        const area = Main.layoutManager.getWorkAreaForMonitor(Main.layoutManager.primaryIndex);
        const [, h] = this._strip.get_preferred_height(WIDTH);
        this._strip.set_position(this._room.x, Math.round(area.y + Math.max(0, (area.height - h) / 2)));
        for (const win of this._on) this._keepClear(win);
    }

    // a window on the stage that lies over the strip moves out of its way
    _keepClear(win) {
        if (!win.get_compositor_private() || win.get_maximized?.() || win.is_fullscreen()) return;
        const r = win.get_frame_rect(), left = this._room.x + WIDTH;
        const area = Main.layoutManager.getWorkAreaForMonitor(Main.layoutManager.primaryIndex);
        if (r.x >= left) return;
        const room = area.x + area.width - left;
        const width = Math.min(r.width, room);
        const x = Math.round(left + (room - width) / 2);
        if (width < r.width && win.allows_resize()) win.move_resize_frame(false, x, r.y, width, r.height);
        else win.move_frame(false, x, r.y);
    }

    _picture(win) {
        const actor = win.get_compositor_private(), app = Shell.WindowTracker.get_default().get_window_app(win);
        const name = app?.get_name() ?? win.get_title() ?? '';
        const scale = Math.min(PICTURE_W / actor.width, PICTURE_H / actor.height, 1);
        const box = new St.Widget({layout_manager: new Clutter.BinLayout(), width: PICTURE_W, height: Math.round(actor.height * scale)});
        box.add_child(new Clutter.Clone({source: actor, width: Math.round(actor.width * scale), height: Math.round(actor.height * scale),
            x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.CENTER, x_expand: true, y_expand: true}));
        if (app) {
            const icon = app.create_icon_texture(28);
            icon.set({x_align: Clutter.ActorAlign.START, y_align: Clutter.ActorAlign.END, x_expand: true, y_expand: true});
            box.add_child(icon);
        }
        const button = new St.Button({style_class: 'aiw-stage-window', child: box, can_focus: true, accessible_name: name, x_align: Clutter.ActorAlign.CENTER});
        button.connect('clicked', () => this.show(win));
        hint(button, () => win.get_title() || name);
        const beside = new St.Button({style_class: 'aiw-stage-add', can_focus: true, accessible_name: 'Side by side',
            child: new St.Icon({icon_name: 'list-add-symbolic', icon_size: 14}), x_align: Clutter.ActorAlign.END, y_align: Clutter.ActorAlign.START, x_expand: true, y_expand: true});
        beside.connect('clicked', () => this.beside(win));
        box.add_child(hint(beside, 'Put it next to the window you use'));
        return button;
    }

    show(win) {
        this._on = new Set([win]);
        this._mine.delete(win);
        win.activate(global.get_current_time());
        this._later();
    }

    beside(win) {
        const first = [...this._on].find(w => w.get_compositor_private() && !w.minimized);
        if (!first) {
            this.show(win);
            return;
        }
        this._on = new Set([first, win]);
        this._mine.delete(win);
        win.activate(global.get_current_time());
        this._later();
        this._beside = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 200, () => {  // after the strip has its new size
            this._beside = 0;
            snapWindow(first, Main.layoutManager.primaryIndex, [0, 0, 1 / 2, 1]);
            snapWindow(win, Main.layoutManager.primaryIndex, [1 / 2, 0, 1 / 2, 1]);
            return GLib.SOURCE_REMOVE;
        });
    }

    _leave() {
        if (this._strip.get_parent()) Main.layoutManager.removeChrome(this._strip);
        if (this._room) {
            Main.layoutManager.removeChrome(this._room);
            this._room.destroy();
        }
        this._room = null;
    }

    destroy() {
        for (const id of [this._idle, this._beside]) if (id) GLib.source_remove(id);
        for (const [object, id] of this._ids) object.disconnect(id);
        for (const [win, ids] of this._windows) for (const id of ids) win.disconnect(id);
        this._leave();
        this._strip.destroy();
        for (const win of this._mine) if (win.get_compositor_private() && win.minimized) win.unminimize();
        const top = [...this._on][0];
        if (top?.get_compositor_private() && !top.minimized) top.raise();
    }
}
