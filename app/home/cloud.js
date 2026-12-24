// Settings › Cloud files: OneDrive, Google Drive, Dropbox, … as folders in Files. app/system/cloud.py does the work.

import Adw from 'gi://Adw?version=1';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

const CLOUD = ['python3', '-I', GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace', 'app', 'system', 'cloud.py'])];
const KINDS = [['onedrive', 'OneDrive', 'Microsoft; the browser opens to sign in'], ['drive', 'Google Drive', 'The browser opens to sign in. Google must be reachable, also later.'],
    ['dropbox', 'Dropbox', 'The browser opens to sign in'], ['pcloud', 'pCloud', 'The browser opens to sign in'],
    ['mega', 'MEGA', 'Your e-mail and password', ['user', 'password']], ['webdav', 'Nextcloud', 'Your server’s address, name and password', ['address', 'user', 'password']]];
const escape = text => GLib.markup_escape_text(text ?? '', -1);

export class CloudPage {
    constructor(run) {
        this._run = run;
        this._rows = [];
        this.widget = new Adw.PreferencesPage();
        this._mine = new Adw.PreferencesGroup({title: 'Your clouds', description: 'Each one is a folder in Files. A file is fetched when you open it, so nothing fills the disk.'});
        this.widget.add(this._mine);
        this._said = new Adw.ActionRow({visible: false});
        this._said.subtitle_lines = 0;
        this._spinner = new Gtk.Spinner({valign: Gtk.Align.CENTER, visible: false});
        this._stop = new Gtk.Button({label: 'Stop', valign: Gtk.Align.CENTER, visible: false});
        this._stop.connect('clicked', () => this._proc?.force_exit());
        this._said.add_suffix(this._spinner);
        this._said.add_suffix(this._stop);

        const group = this._add = new Adw.PreferencesGroup({title: 'Add one', description: 'The sign-in stays on this PC.'});
        group.add(this._said);
        this._choices = [];
        for (const [kind, title, about, fields] of KINDS) {
            const row = fields ? new Adw.ExpanderRow({title, subtitle: about}) : new Adw.ActionRow({title, subtitle: about, activatable: true});
            if (fields) {
                const entries = fields.map(field => {
                    const Row = field === 'password' ? Adw.PasswordEntryRow : Adw.EntryRow;
                    const entry = new Row({title: {address: 'Address, like cloud.example.org', user: kind === 'mega' ? 'E-mail' : 'Name', password: 'Password'}[field]});
                    row.add_row(entry);
                    return [field, entry];
                });
                const go = new Gtk.Button({label: 'Add', css_classes: ['suggested-action'], valign: Gtk.Align.CENTER});
                const last = new Adw.ActionRow({title: kind === 'webdav' ? 'With two-step sign-in: use an app password' : ''});
                last.add_suffix(go);
                row.add_row(last);
                go.connect('clicked', () => {
                    this._connect(kind, title, JSON.stringify(Object.fromEntries(entries.map(([field, entry]) => [field, entry.text]))), () => {
                        for (const [, entry] of entries) entry.text = '';
                        row.expanded = false;
                    });
                });
            } else {
                row.add_suffix(new Gtk.Image({icon_name: 'list-add-symbolic'}));
                row.connect('activated', () => this._connect(kind, title, ''));
            }
            group.add(row);
            this._choices.push(row);
        }
        this.widget.add(group);
    }

    open() { this._fill(); }

    _tell(title, subtitle = '', busy = false) {
        this._said.visible = !!title;
        this._said.title = escape(title);
        this._said.subtitle = escape(subtitle);
        this._spinner.visible = this._spinner.spinning = this._stop.visible = busy;
        for (const row of this._choices) row.sensitive = !busy;
    }

    _fill() {
        this._run([...CLOUD, 'list'], out => {
            let list = [];
            try {
                list = JSON.parse(out);
            } catch {}
            for (const row of this._rows) this._mine.remove(row);
            this._rows = list.map(({name, kind, folder, on}) => {
                const row = new Adw.ActionRow({title: escape(name), activatable: on,
                    subtitle: escape(on ? `${name === kind ? '' : `${kind} · `}In Files › ${name}` : 'Waiting for the internet. It comes back by itself.')});
                row.add_prefix(new Gtk.Image({icon_name: 'folder-remote-symbolic'}));
                let lose = false;
                const drop = new Gtk.Button({icon_name: 'user-trash-symbolic', valign: Gtk.Align.CENTER, css_classes: ['flat'], tooltip_text: 'Take it off this PC. The files stay in the cloud.'});
                drop.connect('clicked', () => {
                    drop.sensitive = false;
                    this._run([...CLOUD, 'remove', name, ...lose ? ['--lose'] : []], answer => {
                        let error = '', unsent = false;
                        try {
                            ({error, unsent} = JSON.parse(answer));
                        } catch {}
                        this._tell(error ?? '');
                        if (unsent) {  // the person decides: wait, or lose what was not sent
                            lose = true;
                            drop.label = 'Remove anyway and lose them';
                            drop.remove_css_class('flat');
                            drop.add_css_class('destructive-action');
                            drop.sensitive = true;
                            return;
                        }
                        this._fill();
                    });
                });
                row.add_suffix(drop);
                row.connect('activated', () => this._run(['xdg-open', folder]));
                this._mine.add(row);
                return row;
            });
            if (!list.length) {
                const none = new Adw.ActionRow({title: 'None yet', subtitle: 'Choose one below'});
                this._mine.add(none);
                this._rows = [none];
            }
        });
    }

    // the sign-in goes in through a pipe: nobody can read it in the list of programs
    _connect(kind, title, sign, done = null) {
        if (this._proc) return;
        this._tell(`Adding ${title}…`, sign ? 'The first time it gets a small helper (25 MB).' : 'The first time it gets a small helper (25 MB). Then sign in, in the browser that opens.', true);
        try {
            const proc = this._proc = Gio.Subprocess.new([...CLOUD, 'add', kind], Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
            proc.communicate_utf8_async(sign, null, (p, res) => {
                this._proc = null;
                let got = null;
                try {
                    got = JSON.parse(p.communicate_utf8_finish(res)[1]);
                } catch {}
                if (got?.name) {
                    done?.();
                    this._tell(`${got.name} is in Files now`);
                } else {
                    this._tell('Nothing was added', got?.error ?? 'You stopped it.');
                }
                this._fill();
            });
        } catch (e) {
            this._proc = null;
            this._tell('Nothing was added', e.message);
        }
    }
}
