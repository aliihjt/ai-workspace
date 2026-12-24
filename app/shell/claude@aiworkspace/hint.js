// A short hint beside a button while the pointer rests on it: hint(button, 'what it does'). One label for all of them.
// The apps (Settings, the preview) use GTK's own tooltips for the same thing.

import GLib from 'gi://GLib';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const WAIT_MS = 300;
let label = null, owner = null, timer = 0;

function hide(actor) {
    if (owner !== actor) return;
    owner = null;
    if (timer) GLib.source_remove(timer);
    timer = 0;
    label?.hide();
}

function show(actor, text) {
    if (!label) {
        label = new St.Label({style_class: 'aiw-tooltip', visible: false});
        Main.uiGroup.add_child(label);
    }
    label.text = text;
    Main.uiGroup.set_child_above_sibling(label, null);
    label.show();
    const [x, y] = actor.get_transformed_position(), [w, h] = actor.get_transformed_size();
    const [, lw] = label.get_preferred_width(-1), [, lh] = label.get_preferred_height(-1);
    const m = Main.layoutManager.findMonitorForActor(actor) ?? Main.layoutManager.primaryMonitor;
    const above = y - lh - 8;
    label.set_position(Math.round(Math.max(m.x + 8, Math.min(x + w / 2 - lw / 2, m.x + m.width - lw - 8))),
        Math.round(above > m.y + 4 ? above : y + h + 8));
}

// text: words, or a function that gives them
export function hint(actor, text) {
    unhint(actor);
    actor.track_hover = true;
    const ids = actor._aiwHint = [];
    ids.push(actor.connect('notify::hover', () => {
        if (!actor.hover) {
            hide(actor);
            return;
        }
        if (owner) hide(owner);
        owner = actor;
        timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, WAIT_MS, () => {
            timer = 0;
            if (actor.mapped) show(actor, typeof text === 'function' ? text() : text);
            return GLib.SOURCE_REMOVE;
        });
    }));
    ids.push(actor.connect('notify::mapped', () => !actor.mapped && hide(actor)));
    ids.push(actor.connect('button-press-event', () => {
        hide(actor);
        return false;
    }));
    ids.push(actor.connect('destroy', () => hide(actor)));
    return actor;
}

// a button of GNOME's own gets its hint only while our part is on
export function unhint(actor) {
    if (!actor?._aiwHint) return;
    hide(actor);
    for (const id of actor._aiwHint) actor.disconnect(id);
    delete actor._aiwHint;
}

export function dropHints() {
    if (owner) hide(owner);
    label?.destroy();
    label = null;
}
