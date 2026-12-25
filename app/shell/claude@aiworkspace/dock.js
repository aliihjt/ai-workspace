// A dock like macOS: floating at the bottom centre, app icons that zoom under the pointer, a dot under running
// apps, the app's name above it, right-click for New Window / Keep in Dock / Quit. Claude and the Trash at the end.
// Zorin's own taskbar steps aside while the dock is on (extension.js does that).

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as AppFavorites from 'resource:///org/gnome/shell/ui/appFavorites.js';

import {hint} from './hint.js';

const SIZE = 48;          // icon size, px
const ZOOM = 0.55;        // how much bigger the icon under the pointer gets
const REACH = 2.4;        // how many icons around the pointer grow too
const GAP = 8;            // between the dock and the screen edge

// One Settings: the few pages that only GNOME's own window has belong to our icon, never to a second one
const OURS = 'aiworkspace-home.desktop', THEIRS = 'org.gnome.Settings.desktop';
const theirs = app => (app.get_id() === OURS ? Shell.AppSystem.get_default().lookup_app(THEIRS) : null);
// you in a circle, for a recording (recorder.js): not an app to switch to
const hidden = app => app.get_windows().length > 0 && app.get_windows().every(w => /aiworkspace\.(Camera|Shelf)/.test(w.get_wm_class() ?? ''));
const windowsOf = app => [...app.get_windows(), ...theirs(app)?.get_windows() ?? []];

export class MacDock {
    constructor(ext) {
        this._ext = ext;
        this._ids = [];
        this._items = [];
    }

    enable() {
        this._box = new St.BoxLayout({style_class: 'aiw-dock', reactive: true, track_hover: true,
            y_align: Clutter.ActorAlign.END});
        this._outer = new St.Widget({layout_manager: new Clutter.BinLayout(), reactive: false});
        this._outer.add_child(this._box);
        // no background blur: on GNOME 46 it fills the whole square (dark corners around the rounded dock) and it
        // flickers on some graphics drivers; a deeper glass colour (stylesheet.css) looks the same and stays steady
        this._label = new St.Label({style_class: 'aiw-dock-label', visible: false});
        Main.layoutManager.addChrome(this._outer, {affectsStruts: true, trackFullscreen: true});
        Main.layoutManager.addTopChrome(this._label);
        this._outer.connect('destroy', () => {  // GNOME itself is closing, with the pointer on an icon
            this._items = [];
        });

        this._box.connect('motion-event', (_a, event) => {
            this._zoom(event.get_coords()[0]);
            return Clutter.EVENT_PROPAGATE;
        });
        this._box.connect('leave-event', () => {
            this._zoom(null);
            return Clutter.EVENT_PROPAGATE;
        });

        const appSystem = Shell.AppSystem.get_default();
        const favorites = AppFavorites.getAppFavorites();
        const tracker = Shell.WindowTracker.get_default();
        const rebuild = () => this._queueRebuild();
        this._ids.push([appSystem, appSystem.connect('app-state-changed', rebuild)]);
        this._ids.push([appSystem, appSystem.connect('installed-changed', rebuild)]);
        this._ids.push([favorites, favorites.connect('changed', rebuild)]);
        this._ids.push([tracker, tracker.connect('notify::focus-app', () => this._syncDots())]);
        this._ids.push([Main.overview, Main.overview.connect('showing', () => this._outer.hide())]);
        this._ids.push([Main.overview, Main.overview.connect('hidden', () => this._outer.show())]);
        // like Zorin and Ubuntu's own dock: log-in opens the desktop, not GNOME's overview. On a slow disk the
        // overview may have started to open before the extensions were read (without 'showing'): close it then
        const desktop = () => {
            if (Main.overview.visible) Main.overview.hide();
            else this._outer?.show();
        };
        if (Main.overview.visible) this._outer.hide();
        if (Main.layoutManager._startingUp) {
            const had = Main.sessionMode.hasOverview;
            Main.sessionMode.hasOverview = false;
            const id = Main.layoutManager.connect('startup-complete', () => {
                Main.layoutManager.disconnect(id);
                if (had) Main.sessionMode.hasOverview = true;
                if (this._outer) desktop();
            });
        } else {
            desktop();
        }
        this._ids.push([Main.layoutManager, Main.layoutManager.connect('monitors-changed', () => this._queuePlace())]);
        // the size is only right once the dock's style has loaded: place it again then
        this._box.connect('style-changed', () => this._queuePlace());
        this._box.connect('notify::mapped', () => this._queuePlace());
        this._rebuild();
    }

    disable() {
        this._items = [];  // first, as in _rebuild: the pointer may be on an icon
        if (this._rebuildId) GLib.source_remove(this._rebuildId);
        this._rebuildId = 0;
        if (this._placeId) GLib.source_remove(this._placeId);
        this._placeId = 0;
        this._ids.forEach(([obj, id]) => obj.disconnect(id));
        this._ids = [];
        this._menu?.destroy();
        this._menu = null;
        this._label?.destroy();
        this._label = null;
        this._outer?.destroy();
        this._outer = null;
        this._box = null;
        this._items = [];
    }

    get actor() { return this._box; }

    setLight(light) {
        if (!this._box) return;
        if (light) this._box.add_style_class_name('aiw-light');
        else this._box.remove_style_class_name('aiw-light');
    }

    _queueRebuild() {
        if (this._rebuildId) return;
        this._rebuildId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._rebuildId = 0;
            this._rebuild();
            return GLib.SOURCE_REMOVE;
        });
    }

    _rebuild() {
        if (!this._box) return;
        this._items = [];  // first: removing an icon under the pointer sends leave-event, and _zoom must not touch it
        this._showLabel(null);
        this._box.destroy_all_children();
        const favorites = AppFavorites.getAppFavorites().getFavorites();
        const running = Shell.AppSystem.get_default().get_running()
            .map(app => (app.get_id() === THEIRS ? Shell.AppSystem.get_default().lookup_app(OURS) ?? app : app))
            .filter((app, i, all) => !hidden(app) && all.indexOf(app) === i && !favorites.some(f => f.get_id() === app.get_id()));

        this._add(this._special('Apps', new Gio.ThemedIcon({name: 'view-app-grid-symbolic'}),
            () => this._ext.openAppsMenu(), 'aiw-dock-apps'));
        favorites.forEach(app => this._add(this._appItem(app, true)));
        if (running.length) {
            this._box.add_child(new St.Widget({style_class: 'aiw-dock-separator', y_align: Clutter.ActorAlign.CENTER}));
            running.forEach(app => this._add(this._appItem(app, false)));
        }
        this._box.add_child(new St.Widget({style_class: 'aiw-dock-separator', y_align: Clutter.ActorAlign.CENTER}));
        // Claude's pages are in Settings; without it pinned, a Claude button keeps a way in
        if (!AppFavorites.getAppFavorites().isFavorite('aiworkspace-home.desktop')) {
            this._add(this._special('Claude', new Gio.ThemedIcon({names: ['aiworkspace', 'starred-symbolic']}), () => this._ext.show(false)));
        }
        this._addTools();
        this._add(this._special('Trash', new Gio.ThemedIcon({name: 'user-trash'}),
            () => Gio.AppInfo.launch_default_for_uri('trash:///', null)));
        this._syncDots();
        this._queuePlace();
    }

    // Claude's buttons: always there, one click does it (the hint on hover says what)
    _addTools() {
        const tools = this._ext.conf.aibuttons === 'on' ? this._ext.claudeTools() : [];
        this._shown = tools.map(([id]) => id).join();
        this._tools = null;
        if (!tools.length) return;
        this._tools = new St.BoxLayout({style_class: 'aiw-dock-tools', y_align: Clutter.ActorAlign.CENTER});
        for (const [, name, icon, run, words] of tools) {
            const button = new St.Button({style_class: 'aiw-dock-tool', can_focus: true, accessible_name: name,
                child: new St.Icon({icon_name: icon, icon_size: 18})});
            button.connect('clicked', () => run());
            this._tools.add_child(hint(button, `${name}: ${words}`));
        }
        this._box.add_child(this._tools);
    }

    syncTools() {
        const now = this._ext.conf.aibuttons === 'on' ? this._ext.claudeTools().map(([id]) => id).join() : '';
        if (now !== this._shown) this._queueRebuild();
    }

    _add(item) {
        this._box.add_child(item.button);
        this._items.push(item);
    }

    _item(name, gicon) {
        const icon = new St.Icon({gicon, icon_size: SIZE, style_class: 'aiw-dock-icon'});
        const dot = new St.Widget({style_class: 'aiw-dock-dot', opacity: 0, x_align: Clutter.ActorAlign.CENTER});
        const column = new St.BoxLayout({vertical: true});
        column.add_child(icon);
        column.add_child(dot);
        const button = new St.Button({style_class: 'aiw-dock-item', child: column, can_focus: true,
            button_mask: St.ButtonMask.ONE | St.ButtonMask.THREE, accessible_name: name});
        icon.set_pivot_point(0.5, 1);
        button.connect('notify::hover', () => this._showLabel(button.hover ? item : null));
        const item = {name, icon, dot, button};
        return item;
    }

    _special(name, gicon, run, style) {
        const item = this._item(name, gicon);
        if (style) item.button.add_style_class_name(style);
        item.button.connect('clicked', () => {
            this._bounce(item);
            run();
        });
        return item;
    }

    // the icon a window belongs to, for its animation
    iconOf(win) {
        return this._items.find(i => i.app && windowsOf(i.app).includes(win))?.button ?? null;
    }

    _appItem(app, pinned) {
        const item = this._item(app.get_name(), app.get_icon() ?? new Gio.ThemedIcon({name: 'application-x-executable'}));
        item.app = app;
        item.pinned = pinned;
        item.button.connect('clicked', (_b, mouse) => {
            if (mouse === 3) {
                this._openMenu(item);
                return;
            }
            const windows = windowsOf(app), focus = Shell.WindowTracker.get_default().focus_app;
            if (!windows.length) {
                this._bounce(item);
                app.open_new_window(-1);
            } else if (focus === app || focus && focus === theirs(app)) {
                windows.forEach(w => w.minimize());  // like clicking the app again on a Mac with "minimise"
            } else if (app.get_windows().length) {
                app.activate();
            } else {
                theirs(app).activate();
            }
        });
        return item;
    }

    _openMenu(item) {
        this._menu?.destroy();
        const menu = new PopupMenu.PopupMenu(item.button, 0.5, St.Side.BOTTOM);
        this._menu = menu;
        Main.uiGroup.add_child(menu.actor);
        menu.actor.hide();
        const manager = new PopupMenu.PopupMenuManager(item.button);
        manager.addMenu(menu);
        const app = item.app;
        const title = new PopupMenu.PopupMenuItem(app.get_name(), {reactive: false});
        title.label.add_style_class_name('aiw-dock-menu-title');
        menu.addMenuItem(title);
        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        menu.addAction('New Window', () => app.open_new_window(-1));
        const favorites = AppFavorites.getAppFavorites();
        if (favorites.isFavorite(app.get_id()))
            menu.addAction('Remove from Dock', () => favorites.removeFavorite(app.get_id()));
        else
            menu.addAction('Keep in Dock', () => favorites.addFavorite(app.get_id()));
        if (windowsOf(app).length) {
            menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
            menu.addAction('Quit', () => [app, theirs(app)].forEach(a => a?.get_windows().length && a.request_quit()));
        }
        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        menu.addAction('Dock Settings…', () => this._ext.openTaste('desktop'));
        menu.connect('open-state-changed', (_m, open) => {
            if (!open) GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                if (this._menu === menu) this._menu = null;
                menu.destroy();
                return GLib.SOURCE_REMOVE;
            });
        });
        this._showLabel(null);
        menu.open(true);
    }

    _syncDots() {
        const focus = Shell.WindowTracker.get_default().focus_app;
        for (const item of this._items) {
            if (!item.app) continue;
            const running = item.app.state === Shell.AppState.RUNNING || !!theirs(item.app)?.get_windows().length;
            item.dot.opacity = running ? 255 : 0;
            if (item.app === focus || focus && theirs(item.app) === focus) item.dot.add_style_class_name('aiw-dock-dot-focus');
            else item.dot.remove_style_class_name('aiw-dock-dot-focus');
        }
    }

    // icons near the pointer grow, like the magnification on a Mac
    _zoom(x) {
        for (const item of this._items) {
            let scale = 1;
            if (x !== null) {
                const [ix] = item.icon.get_transformed_position();
                const centre = ix + item.icon.width / 2;
                const d = Math.abs(x - centre) / (SIZE + 12);
                scale = 1 + ZOOM * Math.max(0, 1 - d / REACH) ** 2;
            }
            item.icon.ease({scale_x: scale, scale_y: scale, duration: 90, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
        }
        if (x === null) this._showLabel(null);
    }

    _showLabel(item) {
        if (!this._label) return;
        if (!item) {
            this._label.hide();
            return;
        }
        this._label.text = item.name;
        this._label.show();
        const [bx, by] = item.button.get_transformed_position();
        const [, w] = this._label.get_preferred_width(-1);
        this._label.set_position(Math.round(bx + item.button.width / 2 - w / 2),
            Math.round(by - SIZE * ZOOM - 40));
    }

    // a little hop when an app starts
    _bounce(item) {
        item.icon.translation_y = 0;
        item.icon.ease({translation_y: -18, duration: 180, mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            onComplete: () => item.icon.ease({translation_y: 0, duration: 260,
                mode: Clutter.AnimationMode.EASE_OUT_BOUNCE})});
    }

    _queuePlace() {
        if (this._placeId) return;
        this._placeId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._placeId = 0;
            this._place();
            return GLib.SOURCE_REMOVE;
        });
    }

    _place() {
        const m = Main.layoutManager.primaryMonitor;
        if (!m || !this._outer) return;
        this._tools?.show();
        let [, w] = this._box.get_preferred_width(-1);
        if (w > m.width - 16 && this._tools) {  // many apps: the apps come first (the buttons are in the smart menu too)
            this._tools.hide();
            [, w] = this._box.get_preferred_width(-1);
        }
        const [, h] = this._box.get_preferred_height(w);
        this._outer.set_size(Math.min(w, m.width - 16), h + GAP);
        this._outer.set_position(Math.round(m.x + (m.width - this._outer.width) / 2),
            m.y + m.height - this._outer.height);
    }
}
