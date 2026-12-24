// One line of Claude inside a menu of the Control Center: tell it something, or one click; the answer comes under it.

import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {ask} from './ai.js';
import {hint} from './hint.js';

export class AskLine {
    // key: its setting; task: of quick.py; data(wish) → what Claude gets, or null; done(answer) → what to say.
    // With `write` (a placeholder) it is a text line, otherwise only the button
    constructor(ext, {key, task, write = null, button, words, data, done}) {
        Object.assign(this, {_ext: ext, _key: key, _task: task, _data: data, _done: done});
        this.item = new PopupMenu.PopupBaseMenuItem({activate: false, hover: false, can_focus: false});
        const box = new St.BoxLayout({vertical: true, x_expand: true, style_class: 'aiw-ask-line'});
        const row = new St.BoxLayout({style_class: 'aiw-clip-head'});
        const run = () => this._run();
        if (write) {
            this._entry = new St.Entry({hint_text: write, can_focus: true, x_expand: true, style_class: 'aiw-ask-entry'});
            this._entry.clutter_text.connect('activate', run);
            row.add_child(this._entry);
        }
        const inside = new St.BoxLayout({style_class: 'aiw-clip-head'});
        inside.add_child(new St.Icon({gicon: ext.claudeIcon(), icon_size: 14, y_align: Clutter.ActorAlign.CENTER}));
        inside.add_child(new St.Label({text: button, y_align: Clutter.ActorAlign.CENTER}));
        const go = new St.Button({child: inside, style_class: 'aiw-app-close', can_focus: true, accessible_name: button, y_align: Clutter.ActorAlign.CENTER});
        go.connect('clicked', run);
        row.add_child(hint(go, words));
        box.add_child(row);
        this._label = new St.Label({style_class: 'aiw-ask-answer', visible: false, x_expand: true});
        this._label.clutter_text.set({line_wrap: true, line_wrap_mode: Pango.WrapMode.WORD_CHAR, ellipsize: Pango.EllipsizeMode.NONE});
        box.add_child(this._label);
        this.item.add_child(box);
        this.item.connect('destroy', () => {
            this._asking?.cancel();
            this._asking = null;
            this._label = null;
        });
        this.sync();
    }

    sync() { this.item.visible = this._ext.canAI(this._key); }

    say(text) {
        if (!this._label) return;
        this._label.text = text;
        this._label.visible = !!text;
    }

    // the menu was closed: an old answer is not for the next time
    reset() {
        this._asking?.cancel();
        this._asking = null;
        this.say('');
    }

    _run() {
        const wish = this._entry?.text.trim() ?? '';
        if (this._entry && !wish) {
            this._entry.grab_key_focus();
            return;
        }
        const data = this._data(wish);
        if (!data) return;
        this._asking?.cancel();
        this.say('Claude is looking…');
        this._asking = ask(this._task, data, (got, error) => {
            this._asking = null;
            if (got && this._entry) this._entry.text = '';
            this.say(got ? this._done(got) : error);
        });
    }
}
