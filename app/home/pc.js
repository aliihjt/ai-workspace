// Settings › This PC: two of its tabs. Storage: what fills the disk and what can go (app/system/storage.py).
// Startup apps: what opens by itself after log-in (the usual autostart folders; nothing needs a password).

import Adw from 'gi://Adw?version=1';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

import {ask} from '../shell/claude@aiworkspace/ai.js';
import {readSettings} from '../shell/claude@aiworkspace/taste.js';

const size = bytes => (bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : `${Math.round(bytes / 1024 ** 2)} MB`);
// a row with Claude's button: ask when it is clicked, and its first words under it
function claudeRow({title, subtitle, button, task, data, done}) {
    const row = new Adw.ActionRow({title, subtitle});
    row.subtitle_lines = 0;
    row.add_prefix(new Gtk.Image({icon_name: 'starred-symbolic'}));
    const go = new Gtk.Button({label: button, valign: Gtk.Align.CENTER});
    go.connect('clicked', () => {
        go.sensitive = false;
        row.subtitle = 'Claude is looking…';
        ask(task, data(), (got, error) => {
            go.sensitive = true;
            row.subtitle = escape(got ? got.text : error);
            if (got) done(got.notes);
        });
    });
    row.add_suffix(go);
    return row;
}

const canAsk = () => {
    const conf = readSettings();
    return conf.enabled === 'on' && conf.aisystem === 'on';
};

const escape = text => GLib.markup_escape_text(text, -1);

function confirm(widget, heading, body, yes, run) {
    const ask = new Adw.MessageDialog({transient_for: widget.get_root(), heading, body});
    ask.add_response('no', 'Cancel');
    ask.add_response('yes', yes);
    ask.set_response_appearance('yes', Adw.ResponseAppearance.DESTRUCTIVE);
    ask.connect('response', (_d, answer) => answer === 'yes' && run());
    ask.present();
}

export class StoragePage {
    constructor(run, aiw) {
        this._run = run;
        this._aiw = aiw;
        this.widget = new Adw.PreferencesPage();
        this._groups = [];
        const top = new Adw.PreferencesGroup();
        this._disk = new Adw.ActionRow({title: 'This disk', subtitle: 'Looking…'});
        this._bar = new Gtk.LevelBar({valign: Gtk.Align.CENTER, width_request: 180, max_value: 1});
        for (const name of ['low', 'high', 'full']) this._bar.remove_offset_value(name);
        this._again = new Gtk.Button({icon_name: 'view-refresh-symbolic', valign: Gtk.Align.CENTER, tooltip_text: 'Look again', css_classes: ['flat']});
        this._again.connect('clicked', () => this.look());
        this._disk.add_suffix(this._bar);
        this._disk.add_suffix(this._again);
        top.add(this._disk);
        this.widget.add(top);
    }

    // when the page is opened: it reads every folder, so not before
    open() {
        if (!this._seen) this.look();
    }

    look() {
        if (this._busy) return;
        this._busy = this._seen = true;
        this._again.sensitive = false;
        this._disk.subtitle = 'Looking through your files…';
        this._run([this._aiw, 'storage', '--json'], out => {
            this._busy = false;
            this._again.sensitive = true;
            try {
                this._show(JSON.parse(out));
            } catch {
                this._disk.subtitle = 'It could not look. Try again.';
            }
        });
    }

    _group(title, description = null) {
        const group = new Adw.PreferencesGroup({title, description});
        this.widget.add(group);
        this._groups.push(group);
        return group;
    }

    _show({disk: [used, all], folders, clean, big, partial}) {
        for (const group of this._groups) this.widget.remove(group);
        this._groups = [];
        this._bar.value = used / all;
        this._disk.subtitle = `${size(used)} of ${size(all)} used, ${size(all - used)} free${partial ? '. So many files: this is only a part.' : ''}`;

        const bigRows = [];
        if (canAsk() && (big.length || folders.length)) {
            this._group('').add(claudeRow({title: 'What can go?', subtitle: 'Claude looks at the names and sizes, not into the files, and says what is safe to delete. It deletes nothing.',
                button: 'Ask Claude', task: 'storage',
                data: () => ({disk: `${size(used)} of ${size(all)} used`, folders: folders.map(([name, bytes]) => [name, size(bytes)]),
                    big: big.map(({path, bytes, time}) => ({path: path.replace(GLib.get_home_dir(), 'Home'), size: size(bytes),
                        date: GLib.DateTime.new_from_unix_local(time).format('%-d %b %Y')}))}),
                done: notes => {
                    for (const {id, note, advice} of notes) {
                        const row = bigRows[id];
                        if (row?.sensitive) row.subtitle = escape(`${{delete: 'Can go', keep: 'Keep', look: 'Look first'}[advice]}: ${note}`);
                    }
                }}));
        }
        const can = this._group('Can be cleared', clean.length ? 'Nothing is cleared until you click.' : null);
        if (!clean.length) can.add(new Adw.ActionRow({title: 'All clean', subtitle: 'There is nothing extra to clear'}));
        for (const {id, title, about, bytes} of clean) {
            const row = new Adw.ActionRow({title: escape(title), subtitle: escape(about)});
            row.add_suffix(new Gtk.Label({label: size(bytes), css_classes: ['dim-label']}));
            const button = new Gtk.Button({label: id === 'downloads' ? 'To the Trash' : 'Clear', valign: Gtk.Align.CENTER,
                tooltip_text: id === 'downloads' ? 'You can still take them back from the Trash' : `Frees ${size(bytes)}`});
            button.connect('clicked', () => {
                const go = () => {
                    button.sensitive = false;
                    button.label = 'Clearing…';
                    this._run([this._aiw, 'storage', 'clean', id], () => this.look());
                };
                if (id === 'trash') confirm(this.widget, 'Empty the Trash?', `${size(bytes)} is deleted for good.`, 'Empty', go);
                else go();
            });
            row.add_suffix(button);
            can.add(row);
        }

        if (big.length) {
            const group = this._group('Big files', 'The biggest files in your folders. They go to the Trash, not away for good.');
            for (const {path, bytes, time} of big) {
                const file = Gio.File.new_for_path(path);
                const when = GLib.DateTime.new_from_unix_local(time).format('%-d %b %Y');
                const row = new Adw.ActionRow({title: escape(file.get_basename()),
                    subtitle: escape(`${file.get_parent().get_path().replace(GLib.get_home_dir(), 'Home')}, ${when}`)});
                row.add_suffix(new Gtk.Label({label: size(bytes), css_classes: ['dim-label']}));
                const show = new Gtk.Button({icon_name: 'folder-open-symbolic', valign: Gtk.Align.CENTER, tooltip_text: 'Show the file', css_classes: ['flat']});
                show.connect('clicked', () => Gio.DBus.session.call('org.freedesktop.FileManager1', '/org/freedesktop/FileManager1',
                    'org.freedesktop.FileManager1', 'ShowItems', new GLib.Variant('(ass)', [[file.get_uri()], '']), null,
                    Gio.DBusCallFlags.NONE, -1, null, null));
                const drop = new Gtk.Button({icon_name: 'user-trash-symbolic', valign: Gtk.Align.CENTER, tooltip_text: 'Move it to the Trash', css_classes: ['flat']});
                drop.connect('clicked', () => {
                    try {
                        file.trash(null);
                        row.sensitive = false;
                        row.subtitle = 'In the Trash. Empty the Trash to free the room.';
                    } catch (e) {
                        row.subtitle = escape(e.message);
                    }
                });
                bigRows.push(row);
                row.add_suffix(show);
                row.add_suffix(drop);
                group.add(row);
            }
        }

        const group = this._group('Your folders');
        for (const [name, bytes] of folders) {
            const row = new Adw.ActionRow({title: escape(name)});
            row.add_suffix(new Gtk.LevelBar({value: bytes / Math.max(1, folders[0][1]), max_value: 1, valign: Gtk.Align.CENTER, width_request: 140}));
            row.add_suffix(new Gtk.Label({label: size(bytes), width_chars: 9, xalign: 1, css_classes: ['dim-label']}));
            group.add(row);
        }
    }
}

const MINE = GLib.build_filenamev([GLib.get_user_config_dir(), 'autostart']);
const ADDED = 'X-AIWorkspace-Added', SWITCHED = 'X-AIWorkspace-Switched', ENABLED = 'X-GNOME-Autostart-enabled';
const ENTRY = 'Desktop Entry';

export class StartupPage {
    constructor(restoreRow) {
        this.widget = new Adw.PreferencesPage();
        const first = new Adw.PreferencesGroup();
        first.add(restoreRow);
        this.widget.add(first);
        this._group = null;
        this.fill();
    }

    open() { this.fill(); }

    _read(path) {
        const key = new GLib.KeyFile();
        try {
            key.load_from_file(path, GLib.KeyFileFlags.KEEP_COMMENTS | GLib.KeyFileFlags.KEEP_TRANSLATIONS);
            return key;
        } catch {
            return null;
        }
    }

    // [{file, name, about, icon, on, key, system: the system's own file, or null}], what a person can decide about
    _entries() {
        const flag = (key, name, otherwise) => {
            try {
                return key.get_boolean(ENTRY, name);
            } catch {
                return otherwise;
            }
        };
        const text = (key, name) => {
            try {
                return key.get_locale_string(ENTRY, name, 'en');
            } catch {
                return '';
            }
        };
        const found = new Map();
        const dirs = [...GLib.get_system_config_dirs().map(d => GLib.build_filenamev([d, 'autostart'])), MINE];
        for (const dir of dirs) {
            let list;
            try {
                list = Gio.File.new_for_path(dir).enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
            } catch {
                continue;
            }
            for (let info = list.next_file(null); info; info = list.next_file(null)) {
                const file = info.get_name(), path = GLib.build_filenamev([dir, file]);
                const key = file.endsWith('.desktop') ? this._read(path) : null;
                if (!key) continue;
                const system = dir === MINE ? found.get(file)?.system ?? null : path;
                if (dir === MINE || !found.has(file)) found.set(file, {file, key, system});
            }
        }
        const out = [];
        for (const entry of found.values()) {
            const {key} = entry;
            const only = text(key, 'OnlyShowIn');
            // parts of the desktop itself are not for switching off here
            if (flag(key, 'NoDisplay', false) || text(key, 'X-GNOME-Autostart-Phase') || (only && !/GNOME|Zorin|ubuntu/i.test(only)) ||
                /GNOME/.test(text(key, 'NotShowIn')) || !text(key, 'Name')) continue;
            out.push({...entry, name: text(key, 'Name'), about: text(key, 'Comment'), icon: text(key, 'Icon'), added: flag(key, ADDED, false),
                on: !flag(key, 'Hidden', false) && flag(key, ENABLED, true)});
        }
        return out.sort((a, b) => a.name.localeCompare(b.name));
    }

    _write(entry, on) {
        GLib.mkdir_with_parents(MINE, 0o755);
        const path = GLib.build_filenamev([MINE, entry.file]);
        const {key} = entry;
        let ours = false;
        try {
            ours = key.get_boolean(ENTRY, SWITCHED);
        } catch {}
        if (on && ours && entry.system) {  // only our copy said no: the system's own file counts again
            GLib.unlink(path);
            return;
        }
        if (!GLib.file_test(path, GLib.FileTest.EXISTS)) key.set_boolean(ENTRY, SWITCHED, true);
        key.set_boolean(ENTRY, ENABLED, on);
        if (on) key.set_boolean(ENTRY, 'Hidden', false);
        key.save_to_file(path);
    }

    fill() {
        if (this._group) this.widget.remove(this._group);
        const group = this._group = new Adw.PreferencesGroup({title: 'Open after log-in', description: 'Fewer of them: the PC is ready sooner.'});
        const add = new Gtk.Button({icon_name: 'list-add-symbolic', tooltip_text: 'Choose an app to open after log-in', css_classes: ['flat'], valign: Gtk.Align.CENTER});
        add.connect('clicked', () => this._choose());
        group.header_suffix = add;
        const entries = this._entries();
        if (!entries.length) group.add(new Adw.ActionRow({title: 'No app opens by itself', subtitle: 'Click + to choose one'}));
        const rows = [];
        if (entries.length && canAsk()) {
            group.add(claudeRow({title: 'Which ones do I need?', subtitle: 'Claude says what each one does. You decide.', button: 'Ask Claude', task: 'startup',
                data: () => ({apps: entries.map(({name, about, key, on}) => {
                    let command = '';
                    try {
                        command = key.get_string(ENTRY, 'Exec');
                    } catch {}
                    return {name, about, command, on};
                })}),
                done: notes => {
                    for (const {id, note, advice} of notes)
                        if (rows[id]) rows[id].subtitle = escape(`${{keep: 'Keep on', off: 'Can be off', choice: 'Up to you'}[advice]}: ${note}`);
                }}));
        }
        for (const entry of entries) {
            const row = new Adw.SwitchRow({title: escape(entry.name), subtitle: escape(entry.about), active: entry.on});
            row.add_prefix(this._icon(entry.icon));
            rows.push(row);
            row.connect('notify::active', () => {
                try {
                    this._write(entry, row.active);
                } catch (e) {
                    row.subtitle = escape(e.message);
                }
            });
            if (entry.added) {
                const remove = new Gtk.Button({icon_name: 'user-trash-symbolic', valign: Gtk.Align.CENTER, css_classes: ['flat'],
                    tooltip_text: 'Take it off this list. The app itself stays.'});
                remove.connect('clicked', () => {
                    GLib.unlink(GLib.build_filenamev([MINE, entry.file]));
                    this.fill();
                });
                row.add_suffix(remove);
            }
            group.add(row);
        }
        this.widget.add(group);
    }

    _icon(name) {
        const image = new Gtk.Image({pixel_size: 28});
        if (name.startsWith('/')) image.set_from_file(name);
        else image.set_from_icon_name(name || 'application-x-executable');
        return image;
    }

    _choose() {
        const there = new Set(this._entries().map(e => e.file));
        const apps = Gio.AppInfo.get_all().filter(a => a.should_show() && a.get_filename?.() && !there.has(a.get_id()))
            .sort((a, b) => a.get_name().localeCompare(b.get_name()));
        const window = new Adw.Window({transient_for: this.widget.get_root(), modal: true, default_width: 420, default_height: 520, title: 'Open after log-in'});
        const search = new Gtk.SearchEntry({placeholder_text: 'Search apps', margin_start: 12, margin_end: 12, margin_bottom: 6});
        const list = new Gtk.ListBox({css_classes: ['boxed-list'], margin_start: 12, margin_end: 12, margin_top: 6, margin_bottom: 12,
            valign: Gtk.Align.START, selection_mode: Gtk.SelectionMode.NONE});
        for (const app of apps) {
            const row = new Adw.ActionRow({title: escape(app.get_name()), activatable: true});
            const image = new Gtk.Image({pixel_size: 28});
            if (app.get_icon()) image.set_from_gicon(app.get_icon());
            row.add_prefix(image);
            row.connect('activated', () => {
                const key = this._read(app.get_filename());
                if (key) {
                    GLib.mkdir_with_parents(MINE, 0o755);
                    key.set_boolean(ENTRY, ADDED, true);
                    key.set_boolean(ENTRY, ENABLED, true);
                    key.save_to_file(GLib.build_filenamev([MINE, app.get_id()]));
                }
                window.close();
                this.fill();
            });
            list.append(row);
        }
        list.set_filter_func(row => row.title.toLowerCase().includes(search.text.toLowerCase().trim()));
        search.connect('search-changed', () => list.invalidate_filter());
        const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL});
        box.append(new Adw.HeaderBar());
        box.append(search);
        box.append(new Gtk.ScrolledWindow({child: list, vexpand: true, hscrollbar_policy: Gtk.PolicyType.NEVER}));
        window.set_content(box);
        window.present();
    }
}
