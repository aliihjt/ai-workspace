// The start screen: the sign of 4lii OS while the desktop gets ready after log-in, then it fades into the desktop.
// Only at log-in (not after unlocking), never in the way: clicks go through it, and it goes away by itself even if the
// desktop never says that it is ready.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const STAY_MS = 900, FADE_MS = 450, GIVE_UP_MS = 7000;

export class StartScreen {
    constructor(sign, light) {
        this._timers = [];
        this.actor = new St.Widget({style_class: `aiw-start${light ? ' aiw-light' : ''}`, reactive: false});
        this.actor.add_constraint(new Clutter.BindConstraint({source: global.stage, coordinate: Clutter.BindCoordinate.SIZE}));
        const box = this._box = new St.BoxLayout({vertical: true, style_class: 'aiw-start-box'});
        box.add_child(new St.Icon({gicon: new Gio.FileIcon({file: Gio.File.new_for_path(sign)}), icon_size: 128,
            x_align: Clutter.ActorAlign.CENTER}));
        box.add_child(new St.Label({text: '4lii OS', style_class: 'aiw-start-name', x_align: Clutter.ActorAlign.CENTER}));
        this.actor.add_child(box);
        // above everything: GNOME makes its own part small and clear while it starts
        global.stage.add_child(this.actor);
        this._place();
        box.connect('notify::size', () => this._place());
        this._monitorsId = Main.layoutManager.connect('monitors-changed', () => this._place());
        this._readyId = Main.layoutManager.connect('startup-complete', () => this._later(STAY_MS, () => this._leave()));
        this._later(GIVE_UP_MS, () => this._leave());
    }

    _later(ms, f) {
        const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
            this._timers = this._timers.filter(t => t !== id);
            f();
            return GLib.SOURCE_REMOVE;
        });
        this._timers.push(id);
    }

    _place() {
        const m = Main.layoutManager.primaryMonitor;
        if (!m || !this.actor) return;
        const [, width] = this._box.get_preferred_width(-1), [, height] = this._box.get_preferred_height(-1);
        this._box.set_position(Math.round(m.x + (m.width - width) / 2), Math.round(m.y + (m.height - height) / 2));
    }

    _leave() {
        if (!this.actor || this._leaving) return;
        this._leaving = true;
        this.actor.ease({opacity: 0, duration: FADE_MS, mode: Clutter.AnimationMode.EASE_IN_QUAD, onStopped: () => this.destroy()});
    }

    destroy() {
        if (!this.actor) return;
        const actor = this.actor;
        this.actor = null;
        this._timers.forEach(id => GLib.source_remove(id));
        this._timers = [];
        Main.layoutManager.disconnect(this._monitorsId);
        Main.layoutManager.disconnect(this._readyId);
        actor.destroy();
    }
}
