// Settings › Updates: 4lii OS itself (aiw update), whether it updates by itself, what is new, and the system's own updates.

import Adw from 'gi://Adw?version=1';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

const DATA = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace']);
const SERVICE = 'aiworkspace-update.service';

const read = (...path) => {
    try {
        return new TextDecoder().decode(GLib.file_get_contents(GLib.build_filenamev([DATA, ...path]))[1]).trim();
    } catch {
        return '';
    }
};

// "2026-12-24 (562f336)": the day is what people read
const day = version => version.replace(/ \(.*/, '');

export class UpdatesPage {
    constructor(run, aiw) {
        this._run = run;
        this._aiw = aiw;
        this.widget = new Adw.PreferencesPage();

        const main = new Adw.PreferencesGroup();
        this._row = new Adw.ActionRow({title: '4lii OS', subtitle: ' '});
        this._row.subtitle_lines = 0;
        this._row.add_prefix(new Gtk.Image({icon_name: 'aiworkspace-4lii', pixel_size: 48, margin_top: 8, margin_bottom: 8}));
        this._spinner = new Gtk.Spinner({valign: Gtk.Align.CENTER, visible: false});
        this._button = new Gtk.Button({valign: Gtk.Align.CENTER, visible: false});
        this._button.connect('clicked', () => this._clicked?.());
        this._row.add_suffix(this._spinner);
        this._row.add_suffix(this._button);
        main.add(this._row);
        this._auto = new Adw.SwitchRow({title: 'Update by itself', subtitle: 'Every day and after you log in. Your settings and files stay as they are.'});
        this._auto.connect('notify::active', () => {
            if (!this._syncing) this._run([this._aiw, 'update', 'auto', this._auto.active ? 'on' : 'off'], () => this._readAuto());
        });
        main.add(this._auto);
        this.widget.add(main);

        this._news = new Adw.PreferencesGroup({title: 'What is new'});
        this._newsRows = [];
        this.widget.add(this._news);

        const system = new Adw.PreferencesGroup({title: 'Everything else'});
        const other = new Adw.ActionRow({title: 'System and apps', activatable: true,
            subtitle: 'Security, drivers and apps come from the system’s own updater. It may ask for your password.'});
        other.add_suffix(new Gtk.Image({icon_name: 'adw-external-link-symbolic', css_classes: ['dim-label']}));
        other.connect('activated', () => {
            const found = [['update-manager'], ['gnome-software', '--mode=updates']].find(([app]) => GLib.find_program_in_path(app));
            if (!found || !this._run(found)) other.subtitle = 'No updater was found on this PC.';
        });
        system.add(other);
        this.widget.add(system);
    }

    // busy: with the spinner; button: [words, what a click does]
    _say(title, subtitle, {busy = false, button = null} = {}) {
        this._row.title = title;
        this._row.subtitle = GLib.markup_escape_text(subtitle, -1);
        this._spinner.visible = this._spinner.spinning = busy;
        this._button.visible = !!button;
        this._clicked = button?.[1];
        if (button) this._button.label = button[0];
        this._button.css_classes = button?.[2] ? ['suggested-action'] : [];
    }

    _readAuto() {
        this._syncing = true;
        this._auto.active = !GLib.file_test(GLib.build_filenamev([DATA, 'auto-update-off']), GLib.FileTest.EXISTS);
        this._syncing = false;
    }

    _showNews(text) {
        for (const row of this._newsRows) this._news.remove(row);
        this._newsRows = [];
        let date = '';
        for (const line of text.split('\n')) {
            if (!line.startsWith('- ')) {
                date = line.trim() || date;
                continue;
            }
            const row = new Adw.ActionRow({title: GLib.markup_escape_text(line.slice(2), -1), subtitle: date});
            this._news.add(row);
            this._newsRows.push(row);
        }
        this._news.visible = this._newsRows.length > 0;
    }

    open() {
        if (this._busy) return;
        this._readAuto();
        this._showNews(read('app', 'news.txt'));
        this.check();
    }

    check(after = null) {
        const have = read('app', 'version.txt');
        this._busy = true;
        this._say('Looking for a new version…', have ? `You have ${day(have)}` : '', {busy: true});
        this._run([this._aiw, 'update', 'check'], () => {
            this._busy = false;
            const now = read('app', 'version.txt'), [latest, ...news] = read('latest.txt').split('\n');
            const again = ['Check again', () => this.check()];
            if (!latest) {
                this._say('Could not look for a new version', 'Check the internet connection, then try again.', {button: again});
            } else if (latest === now) {
                this._showNews(read('app', 'news.txt'));
                if (after !== null && after !== now)
                    this._say('4lii OS is up to date', `Version ${now}. Log out and in once to see everything new.`,
                        {button: ['Log out…', () => this._run(['gnome-session-quit', '--logout']), true]});
                else this._say('4lii OS is up to date', `Version ${now}`, {button: again});
            } else if (after !== null) {
                this._say('The update did not finish', 'Nothing is broken: you still have the version from before. Check the internet connection, then try again.',
                    {button: ['Try again', () => this.update()]});
            } else {
                this._showNews(news.join('\n'));
                this._say('A new version is ready', `${latest}${now ? `, you have ${now}` : ''}`, {button: ['Update now', () => this.update(), true]});
            }
        });
    }

    // as a service of the user, so it goes on when this window is closed
    update() {
        if (this._busy) return;
        this._busy = true;
        const before = read('app', 'version.txt');
        this._say('Updating 4lii OS…', 'This can take a few minutes. You can close this window and go on working.', {busy: true});
        const done = () => this.check(before);
        try {
            GLib.file_set_contents(GLib.build_filenamev([DATA, 'update-now']), '');  // the person asked: low data does not hold it back
        } catch {}
        this._run(['systemctl', '--user', 'start', SERVICE], out => {
            if (/fail|not found|not loaded/i.test(out)) this._run([this._aiw, 'update'], done);
            else done();
        });
    }
}
