// The lock screen: the wallpaper clear instead of blurred (GNOME's blur flickers on some graphics drivers), a big
// clock, both dates, the weather and the battery. Unlocking itself is GNOME's own and is not touched.
// The password page keeps GNOME's own parts, too: they only get our look, from the style sheet (.aiw-lock), and the time above them.
// The person's Claude does not run while the screen is locked: extension.js stops it. The line under the weather was
// written earlier (extension.js _writeLockLine); "Ask Claude" is lockask.js, which knows nothing of the person.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {lockLine} from './ai.js';
import {Battery, lastWeather, persianDate} from './center.js';
import {LockAsk} from './lockask.js';

const SIGN = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace', 'app', 'assets', '4lii-symbolic.svg']);

// the unlock dialog GNOME shows now
export function unlockDialog() {
    if (Main.screenShield?._dialog) return Main.screenShield._dialog;
    const find = a => (a._clock && a._backgroundGroup ? a : a.get_children().reduce((found, c) => found ?? find(c), null));
    return find(Main.layoutManager.screenShieldGroup);
}

export class LockLook {
    constructor(ext, dialog = unlockDialog()) {
        const clock = dialog?._clock;
        if (!clock) return;
        this._dialog = dialog;
        this._clock = clock;
        this._dialogId = dialog.connect('destroy', () => this._forget());
        dialog.add_style_class_name('aiw-lock');
        // GNOME asks for its blur again when a screen or the scale changes
        dialog._updateBackgroundEffects = () => this._clearBackground();
        this._clearBackground();

        this._date = clock._date;
        clock.set_child_below_sibling(this._date, clock._time);
        this._persian = new St.Label({style_class: 'aiw-lock-persian', x_align: Clutter.ActorAlign.CENTER});
        this._info = new St.BoxLayout({style_class: 'aiw-lock-info', x_align: Clutter.ActorAlign.CENTER});
        this._weather = this._pill();
        this._power = this._pill();
        this._info.add_child(this._weather);
        this._info.add_child(this._power);
        clock.insert_child_above(this._persian, this._date);
        this._sign = new St.Icon({gicon: new Gio.FileIcon({file: Gio.File.new_for_path(SIGN)}), icon_size: 40,
            style_class: 'aiw-lock-sign', x_align: Clutter.ActorAlign.CENTER});
        clock.insert_child_at_index(this._sign, 0);
        clock.insert_child_above(this._info, clock._time);
        this._line = new St.Label({style_class: 'aiw-lock-line', x_align: Clutter.ActorAlign.CENTER, visible: false});
        clock.insert_child_above(this._line, this._info);
        this._tickId = clock._wallClock.connect('notify::clock', () => this._sync());
        this._battery = new Battery(() => this._sync());
        dialog._stack.translation_y = -Math.round((Main.layoutManager.primaryMonitor?.height ?? 0) * 0.11);  // higher, as on a phone
        this._mine = [this._persian, this._info, this._sign, this._line];

        // the password page: the time stays in sight
        const prompt = dialog._promptBox;
        if (prompt) {
            this._small = new St.BoxLayout({vertical: true, style_class: 'aiw-lock-small', x_align: Clutter.ActorAlign.CENTER});
            this._smallTime = new St.Label({style_class: 'aiw-lock-small-time', x_align: Clutter.ActorAlign.CENTER});
            this._smallDate = new St.Label({style_class: 'aiw-lock-small-date', x_align: Clutter.ActorAlign.CENTER});
            this._small.add_child(this._smallTime);
            this._small.add_child(this._smallDate);
            prompt.insert_child_at_index(this._small, 0);
            this._mine.push(this._small);
        }
        this._sync();
        if (ext?.canAskLocked()) this._ask = new LockAsk(ext, dialog);
    }

    _pill() {
        const box = new St.BoxLayout({style_class: 'aiw-lock-pill', visible: false});
        box._icon = new St.Icon({icon_size: 18, y_align: Clutter.ActorAlign.CENTER});
        box._label = new St.Label({y_align: Clutter.ActorAlign.CENTER});
        box.add_child(box._icon);
        box.add_child(box._label);
        return box;
    }

    _clearBackground() {
        for (const widget of this._dialog?._backgroundGroup.get_children() ?? []) {
            widget.remove_effect_by_name('blur');
            // the lower part darker, so the words stay readable on any wallpaper
            if (!widget._aiwShade) {
                widget._aiwShade = new St.Widget({style_class: 'aiw-lock-shade', width: widget.width, height: widget.height});
                widget.add_child(widget._aiwShade);
            }
            widget.set_child_above_sibling(widget._aiwShade, null);
        }
    }

    _sync() {
        if (!this._dialog) return;
        this._persian.text = persianDate();
        if (this._small) {
            this._smallTime.text = this._clock._time.text;
            this._smallDate.text = this._date.text;
        }
        const w = lastWeather();
        this._weather.visible = !!w;
        if (w) {
            this._weather._icon.icon_name = w.icon;
            this._weather._label.text = `${Math.round(w.temp)}°  ${w.city}`;
        }
        this._line.text = lockLine();
        this._line.visible = !!this._line.text;
        const b = this._battery?.state;
        this._power.visible = !!b;
        if (b) {
            this._power._icon.icon_name = b.icon;
            this._power._label.text = `${b.percent}%`;
        }
    }

    _forget() {
        this._ask?.destroy();
        this._ask = null;
        this._battery?.destroy();
        this._battery = null;
        this._dialog = null;
        this._clock = null;
    }

    // Also while the screen stays locked: GNOME switches all extensions off and on when another one is not for the lock screen
    destroy() {
        if (!this._dialog) return;
        for (const actor of this._mine) actor.destroy();
        this._dialog.remove_style_class_name('aiw-lock');
        delete this._dialog._updateBackgroundEffects;
        this._dialog._stack.translation_y = 0;
        this._dialog.disconnect(this._dialogId);
        this._clock._wallClock.disconnect(this._tickId);
        this._forget();
    }
}
