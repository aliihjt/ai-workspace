// Settings › Privacy: the locked folder. Making it, its recovery key (shown one time), another password, open and lock.

import Adw from 'gi://Adw?version=1';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

const VAULT = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace', 'app', 'system', 'vault.py']);

function ask(args, lines, done) {
    const p = Gio.Subprocess.new(['python3', '-I', VAULT, ...args], Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
    p.communicate_utf8_async(lines.map(l => `${l}\n`).join(''), null, (_p, res) => {
        let out = {error: 'It did not answer.'};
        try {
            out = JSON.parse(p.communicate_utf8_finish(res)[1]);
        } catch {}
        done(out);
    });
}

export class VaultGroup {
    constructor(onRow) {
        this.widget = new Adw.PreferencesGroup({title: 'Locked folder',
            description: 'A folder with its own password. Its files are encrypted: without the password nobody can read them, also not from another system or with the disk taken out.'});
        if (onRow) this.widget.add(onRow);
        this._state = new Adw.ActionRow({title: 'Looking…'});
        this._go = new Gtk.Button({valign: Gtk.Align.CENTER, visible: false});
        this._go.connect('clicked', () => this._clicked?.());
        this._state.add_suffix(this._go);
        this.widget.add(this._state);

        this._new = [new Adw.PasswordEntryRow({title: 'Choose a password (6 letters or more)'}), new Adw.PasswordEntryRow({title: 'The same again'})];
        this._make = this._button('Make the locked folder', () => {
            const [a, b] = this._new.map(r => r.text);
            if (a.length < 6 || a !== b) {
                this._say(a.length < 6 ? 'The password needs 6 letters or more.' : 'The two are not the same.');
                return;
            }
            this._work('Making it…', ['make'], [a], out => {
                this._new.forEach(r => (r.text = ''));
                this._key.visible = !!out.key;
                this._key.subtitle = out.key ?? '';
            });
        });
        this._key = new Adw.ActionRow({title: 'Your recovery key. Write it down now: it is shown only this one time', visible: false, subtitle_selectable: true, subtitle_lines: 0});
        const copy = new Gtk.Button({icon_name: 'edit-copy-symbolic', valign: Gtk.Align.CENTER, css_classes: ['flat'], tooltip_text: 'Copy the key'});
        copy.connect('clicked', () => copy.get_clipboard().set(this._key.subtitle));
        this._key.add_suffix(copy);

        this._change = new Adw.ExpanderRow({title: 'Another password', subtitle: 'Also when you forgot it: with the recovery key'});
        this._words = [new Adw.PasswordEntryRow({title: 'The password now, or the recovery key'}), new Adw.PasswordEntryRow({title: 'The new password'})];
        this._words.forEach(r => this._change.add_row(r));
        this._change.add_row(this._button('Change it', () => this._work('Changing it…', ['password'], this._words.map(r => r.text), () => {
            this._words.forEach(r => (r.text = ''));
            this._change.expanded = false;
            this._say('The password is changed.');
        })));
        for (const r of [...this._new, this._make, this._key, this._change]) this.widget.add(r);
        this.widget.connect('map', () => {
            this.look();
            const window = this.widget.get_root();
            if (window && window !== this._window) (this._window = window).connect('notify::is-active', () => window.is_active && this.widget.get_mapped() && this.look());
        });
    }

    _button(label, f) {
        const row = new Adw.ActionRow({title: label, activatable: true});
        row.add_suffix(new Gtk.Image({icon_name: 'go-next-symbolic', css_classes: ['dim-label']}));
        row.connect('activated', f);
        return row;
    }

    _say(words) {
        this._state.subtitle = words;
    }

    _work(words, args, lines, then) {
        if (this._busy) return;
        this._busy = true;
        this._say(words);
        ask(args, lines, out => {
            this._busy = false;
            if (!out.error) then?.(out);
            const said = this._state.subtitle;
            this._show(out);
            if (out.error || args[0] === 'password') this._say(out.error ?? said);
        });
    }

    look() {
        if (!this._busy) ask(['status'], [], out => !this._busy && this._show(out));
    }

    _show({program, made, open}) {
        for (const r of [...this._new, this._make]) r.visible = !!program && !made;
        this._change.visible = !!program && !!made;
        this._go.visible = !program || !!made;
        if (!program) {
            this._state.title = 'Not here yet';
            this._say('One small program from Ubuntu’s own packages, about 2 MB');
            this._go.label = 'Get it';
            this._clicked = () => this._work('Getting it…', ['get'], []);
        } else if (!made) {
            this._state.title = 'Choose its password';
            this._say('Not the one of this PC. If you lose the password and the recovery key, the files are lost too.');
        } else {
            this._state.title = open ? 'It is open' : 'It is locked';
            this._say(open ? 'The folder “Locked” in your home folder. It locks itself with the screen, and after 30 minutes without use.' : 'Right-click files › Scripts › Lock away puts them in.');
            this._go.label = open ? 'Lock it' : 'Open';
            this._clicked = () => {
                if (open) this._work('Locking it…', ['lock'], []);
                else this._password();
            };
        }
    }

    _password() {
        const entry = new Gtk.PasswordEntry({show_peek_icon: true, activates_default: true});
        const box = new Adw.MessageDialog({heading: 'Locked folder', body: 'Its password', extra_child: entry, transient_for: this.widget.get_root(), modal: true, default_response: 'open'});
        box.add_response('no', 'Cancel');
        box.add_response('open', 'Open');
        box.set_response_appearance('open', Adw.ResponseAppearance.SUGGESTED);
        box.connect('response', (_b, id) => {
            if (id === 'open' && entry.text) this._work('Opening…', ['open'], [entry.text], out => Gio.AppInfo.launch_default_for_uri(Gio.File.new_for_path(out.where).get_uri(), null));
        });
        box.present();
    }
}
