// The volume and brightness pop-ups: a small glass pill above the dock, with the percentage.
// They are GNOME's own pop-ups with another style, so every key that shows one keeps working.

import Clutter from 'gi://Clutter';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {InjectionManager} from 'resource:///org/gnome/shell/extensions/extension.js';

export class OsdStyle {
    constructor(ext) {
        this._ext = ext;
        this._styled = new Set();
        this.byClaude = false;  // Claude changed it, not a key: the pop-up shows its sparkle
        this._injections = new InjectionManager();
        const osd = Main.osdWindowManager._osdWindows?.[0];
        if (!osd) return;
        const style = this;
        const proto = Object.getPrototypeOf(osd);
        // screens come and go and GNOME makes new pop-ups for them: each one is styled when it is shown
        this._injections.overrideMethod(proto, 'show', original => function (...args) {
            style._style(this);
            original.call(this, ...args);
        });
        this._injections.overrideMethod(proto, 'setLevel', original => function (value) {
            original.call(this, value);
            style._percent(this, value);
        });
    }

    _style(osd) {
        if (!this._styled.has(osd)) {
            this._styled.add(osd);
            osd._aiwDestroy = osd.connect('destroy', () => this._styled.delete(osd));
            osd._hbox.add_style_class_name('aiw-osd');
            osd._aiwPercent = new St.Label({style_class: 'aiw-osd-percent', y_align: Clutter.ActorAlign.CENTER, visible: false});
            osd._aiwClaude = new St.Icon({gicon: this._ext.claudeIcon(), style_class: 'aiw-osd-claude', y_align: Clutter.ActorAlign.CENTER, visible: false});
            osd._hbox.add_child(osd._aiwPercent);
            osd._hbox.add_child(osd._aiwClaude);
            this._percent(osd, osd._level.visible ? osd._level.value : null);
        }
        osd._aiwClaude.visible = this.byClaude;
        if (this._ext.isLight()) osd._hbox.add_style_class_name('aiw-light');
        else osd._hbox.remove_style_class_name('aiw-light');
    }

    _percent(osd, value) {
        if (!osd._aiwPercent) return;
        osd._aiwPercent.visible = value !== null && value !== undefined;
        if (osd._aiwPercent.visible) osd._aiwPercent.text = `${Math.round(value * 100)}`;
    }

    destroy() {
        this._injections.clear();
        for (const osd of this._styled) {
            osd.disconnect(osd._aiwDestroy);
            osd._hbox.remove_style_class_name('aiw-osd');
            osd._hbox.remove_style_class_name('aiw-light');
            osd._aiwPercent.destroy();
            osd._aiwClaude.destroy();
            osd._aiwPercent = null;
        }
        this._styled.clear();
    }
}
