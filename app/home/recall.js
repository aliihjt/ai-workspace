// Settings › Screen memory: find what was on the screen (app/system/recall.py). Only on this PC, off until the person turns it on.

import Adw from 'gi://Adw?version=1';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

const RECALL = ['/usr/bin/python3', '-I', GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace', 'app', 'system', 'recall.py'])];
const escape = text => GLib.markup_escape_text(text, -1);
const when = s => {
    const t = GLib.DateTime.new_from_unix_local(s), days = Math.floor(GLib.DateTime.new_now_local().difference(t) / 864e8);
    return t.format(days < 1 ? '%H:%M, %A' : '%A %-d %B, %H:%M');
};

export class RecallPage {
    constructor(run, row) {
        this._run = run;
        this.widget = new Adw.PreferencesPage();
        const top = new Adw.PreferencesGroup({title: 'What was that, yesterday?', description: 'While it is on, the words of the window in front are kept with a small picture, so that you can find “that site” again. Only on this PC, for 14 days; Claude does not get it. ' +
            'Not kept: private browser windows, password apps, full screen and the lock screen. Anyone who can open your account here can see it.'});
        top.add(row);
        this._entry = new Adw.EntryRow({title: 'A word you remember', show_apply_button: true});
        this._entry.connect('apply', () => this.find());
        top.add(this._entry);
        this.widget.add(top);
        this._list = new Adw.PreferencesGroup();
        this._rows = [];
        this.widget.add(this._list);
        const forget = new Adw.PreferencesGroup({title: 'Forget'});
        this._state = new Adw.ActionRow({title: 'Kept now', subtitle: '…'});
        const keys = new Gtk.Box({spacing: 8, valign: Gtk.Align.CENTER});
        for (const [label, minutes] of [['The last hour', '60'], ['The last day', '1440'], ['All of it', 'all']]) {
            const b = new Gtk.Button({label, css_classes: minutes === 'all' ? ['destructive-action'] : []});
            b.connect('clicked', () => {
                if (minutes === 'all' && b.label === label) {  // this one asks once more
                    b.label = 'Really all?';
                    return;
                }
                b.label = label;
                this._run([...RECALL, 'forget', minutes], () => this.open());
            });
            keys.append(b);
        }
        this._state.add_suffix(keys);
        forget.add(this._state);
        this.widget.add(forget);
    }

    open(words = '') {
        if (words) this._entry.text = words;
        this._run([...RECALL, 'state'], out => {
            try {
                const {count, bytes} = JSON.parse(out);
                this._state.subtitle = count ? `${count} moments, ${Math.max(1, Math.round(bytes / 1e6))} MB` : 'Nothing';
            } catch {}
        });
        this.find();
    }

    find() {
        this._run([...RECALL, 'find', this._entry.text.trim()], out => {
            let found = [];
            try {
                found = JSON.parse(out);
            } catch {}
            for (const row of this._rows) this._list.remove(row);
            this._list.title = this._entry.text.trim() ? (found.length ? 'Found' : 'Nothing with these words') : found.length ? 'The last ones' : '';
            this._rows = found.slice(0, 40).map(({id, time, app, title, bit, picture}) => {
                const row = new Adw.ActionRow({title: escape(title || app), subtitle: escape(`${app}, ${when(time)}\n${bit}`), activatable: true, title_lines: 1});
                row.subtitle_lines = 3;
                row.add_prefix(new Gtk.Picture({file: Gio.File.new_for_path(picture), width_request: 150, height_request: 90, content_fit: Gtk.ContentFit.COVER, css_classes: ['aiw-photo'], overflow: Gtk.Overflow.HIDDEN, margin_top: 8, margin_bottom: 8}));
                const drop = new Gtk.Button({icon_name: 'user-trash-symbolic', valign: Gtk.Align.CENTER, tooltip_text: 'Forget this one', css_classes: ['flat']});
                drop.connect('clicked', () => this._run([...RECALL, 'forget', 'ID', String(id)], () => this.open()));
                row.add_suffix(drop);
                row.connect('activated', () => Gio.AppInfo.launch_default_for_uri(Gio.File.new_for_path(picture).get_uri(), null));
                this._list.add(row);
                return row;
            });
        });
    }
}
