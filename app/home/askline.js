// Tell Claude something on a page of Settings: one line to write in, the answer under it, and buttons for what it suggests.

import Adw from 'gi://Adw?version=1';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

import {ask} from '../shell/claude@aiworkspace/ai.js';
import {readSettings} from '../shell/claude@aiworkspace/taste.js';

export class ClaudeLine {
    // key: its setting; task: of quick.py; data(wish) → what Claude gets, or null; done(answer) → [what to say, [[button, run], …]].
    // widget is null while the setting is off
    constructor({key, title, description = '', task, data, done}) {
        const conf = readSettings();
        this.widget = null;
        if (conf.enabled !== 'on' || conf[key] !== 'on') return;
        this.widget = new Adw.PreferencesGroup({description});
        const entry = new Adw.EntryRow({title, show_apply_button: true});
        entry.add_prefix(new Gtk.Image({icon_name: 'starred-symbolic'}));
        this._said = new Adw.ActionRow({visible: false, title_selectable: true});
        this._said.title_lines = 0;
        this._buttons = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 6, valign: Gtk.Align.CENTER});
        this._said.add_suffix(this._buttons);
        this.ask = wish => {
            const given = wish && data(wish);
            if (!given) return;
            entry.sensitive = false;
            this.say('Claude is looking…');
            ask(task, given, (got, error) => {
                entry.sensitive = true;
                if (got) this.say(...done(got));
                else this.say(error);
            });
        };
        entry.connect('apply', () => this.ask(entry.text.trim()));
        this.widget.add(entry);
        this.widget.add(this._said);
    }

    say(text, buttons = []) {
        if (!this.widget) return;
        this._said.visible = !!text;
        this._said.title = GLib.markup_escape_text(text, -1);
        for (let b = this._buttons.get_first_child(); b; b = this._buttons.get_first_child()) this._buttons.remove(b);
        for (const [label, run] of buttons) {
            const button = new Gtk.Button({label});
            button.connect('clicked', () => {
                button.sensitive = false;
                run();
            });
            this._buttons.append(button);
        }
    }
}
