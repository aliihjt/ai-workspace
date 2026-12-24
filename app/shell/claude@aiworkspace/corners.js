// Hot corners: rest the pointer in a corner of the screen and it does something (4lii's Taste › Desktop). The pointer has
// to stay there for a moment, no button may be down, and a full-screen app has the corners for itself.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import St from 'gi://St';

import * as Layout from 'resource:///org/gnome/shell/ui/layout.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const SIZE = 2, REST_MS = 280;
const CORNERS = [['cornertl', 0, 0], ['cornertr', 1, 0], ['cornerbl', 0, 1], ['cornerbr', 1, 1]];

export class HotCorners {
    constructor(ext) {
        this._ext = ext;
        this._spots = [];
        this._id = Main.layoutManager.connect('monitors-changed', () => this.sync());
        // GNOME has one of its own at the top left: it rests while ours has that corner
        const self = this, proto = Layout.HotCorner.prototype;
        this._theirs = proto._toggleOverview;
        proto._toggleOverview = function (...args) {
            if (self._ext.conf.cornertl === 'none') self._theirs.apply(this, args);
        };
        Main.layoutManager._updateHotCorners();  // the one that is there has kept the old one
        this.sync();
    }

    sync() {
        this._clear();
        const m = Main.layoutManager.primaryMonitor;
        if (!m) return;
        for (const [key, right, bottom] of CORNERS) {
            if (this._ext.conf[key] === 'none') continue;
            const spot = new St.Widget({reactive: true, width: SIZE, height: SIZE,
                x: right ? m.x + m.width - SIZE : m.x, y: bottom ? m.y + m.height - SIZE : m.y});
            Main.layoutManager.addTopChrome(spot, {trackFullscreen: true});
            spot.connect('enter-event', () => {
                this._wait(key);
                return Clutter.EVENT_PROPAGATE;
            });
            spot.connect('leave-event', () => {
                this._stopWaiting();
                return Clutter.EVENT_PROPAGATE;
            });
            this._spots.push(spot);
        }
    }

    _wait(key) {
        this._stopWaiting();
        this._timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, REST_MS, () => {
            this._timer = 0;
            const [, , buttons] = global.get_pointer();
            const held = buttons & (Clutter.ModifierType.BUTTON1_MASK | Clutter.ModifierType.BUTTON2_MASK | Clutter.ModifierType.BUTTON3_MASK);
            if (!held && (Main.actionMode & 3)) this.run(this._ext.conf[key]);  // the desktop or the overview, not a menu or a dialog
            return GLib.SOURCE_REMOVE;
        });
    }

    _stopWaiting() {
        if (this._timer) GLib.source_remove(this._timer);
        this._timer = 0;
    }

    run(what) {
        const does = {
            windows: () => Main.overview.toggle(),
            desktop: () => this.showDesktop(),
            menu: () => this._ext.openAppsMenu(),
            claude: () => this._ext.show(this._ext.voiceFirst()),
            lock: () => Main.screenShield?.lock(true),
        };
        try {
            does[what]?.();
        } catch (e) {
            console.error(`AI Workspace: corner: ${e.message}`);
        }
    }

    // all windows away; the second time they come back
    showDesktop() {
        const workspace = global.workspace_manager.get_active_workspace();
        const open = global.display.get_tab_list(Meta.TabList.NORMAL_ALL, workspace).filter(w => !w.minimized && w.can_minimize());
        if (open.length) {
            this._away = open;
            open.forEach(w => w.minimize());
            return;
        }
        for (const w of [...this._away ?? []].reverse()) if (w.get_compositor_private() && w.minimized) w.unminimize();
        this._away = null;
    }

    _clear() {
        this._stopWaiting();
        for (const spot of this._spots) {
            Main.layoutManager.removeChrome(spot);
            spot.destroy();
        }
        this._spots = [];
    }

    destroy() {
        this._clear();
        Main.layoutManager.disconnect(this._id);
        Layout.HotCorner.prototype._toggleOverview = this._theirs;
        Main.layoutManager._updateHotCorners();
        this._away = null;
    }
}
