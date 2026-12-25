// Settings › Files: find a photo by what is in it (app/files/photos.py), tidy up Downloads and files that are there twice
// (app/files/tidy.py). It suggests; the person chooses, and what goes, goes to the trash.

import Adw from 'gi://Adw?version=1';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gdk from 'gi://Gdk?version=4.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

import {AskFolder} from './ask.js';
import {RecallPage} from './recall.js';

const APP = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace', 'app', 'files']);
const TIDY = ['/usr/bin/python3', '-I', GLib.build_filenamev([APP, 'tidy.py'])], PHOTOS = ['/usr/bin/python3', GLib.build_filenamev([APP, 'photos.py'])];
const HOME = GLib.get_home_dir(), THUMB = 170, PART = 40;
const escape = text => GLib.markup_escape_text(text, -1);
const short = path => (path.startsWith(`${HOME}/`) ? path.slice(HOME.length + 1) : path);
const size = b => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b >= 1e6 ? `${Math.round(b / 1e6)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);

// a program that tells what it does, one line of JSON at a time
function talk(argv, heard, give = null) {
    let proc;
    try {
        proc = Gio.Subprocess.new(argv, Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE | (give === null ? 0 : Gio.SubprocessFlags.STDIN_PIPE));
    } catch (e) {
        heard({error: e.message});
        return null;
    }
    if (give !== null) {
        const pipe = proc.get_stdin_pipe();
        pipe.write_bytes_async(new TextEncoder().encode(give), GLib.PRIORITY_DEFAULT, null, (_p, res) => {
            try {
                pipe.write_bytes_finish(res);
            } catch {}
            pipe.close(null);
        });
    }
    const lines = new Gio.DataInputStream({base_stream: proc.get_stdout_pipe()});
    const next = () => lines.read_line_async(GLib.PRIORITY_DEFAULT, null, (_s, res) => {
        let line = null;
        try {
            [line] = lines.read_line_finish_utf8(res);
        } catch {}
        if (line === null) {
            heard({end: true});
            return;
        }
        try {
            heard(JSON.parse(line));
        } catch {}
        next();
    });
    next();
    return proc;
}

const open = path => Gio.AppInfo.launch_default_for_uri(Gio.File.new_for_path(path).get_uri(), null);
const show = path => Gio.Subprocess.new(['nautilus', '--select', Gio.File.new_for_path(path).get_uri()], Gio.SubprocessFlags.STDERR_SILENCE);
const button = (icon_name, tooltip_text, clicked) => {
    const b = new Gtk.Button({icon_name, tooltip_text, valign: Gtk.Align.CENTER, css_classes: ['flat']});
    b.connect('clicked', clicked);
    return b;
};

// a picture in small, read without holding up the window
function thumbnail(path) {
    const picture = new Gtk.Picture({width_request: THUMB, height_request: THUMB, content_fit: Gtk.ContentFit.COVER, css_classes: ['aiw-photo'], overflow: Gtk.Overflow.HIDDEN});
    Gio.File.new_for_path(path).read_async(GLib.PRIORITY_LOW, null, (f, res) => {
        try {
            GdkPixbuf.Pixbuf.new_from_stream_at_scale_async(f.read_finish(res), THUMB * 2, THUMB * 2, true, null, (_p, done) => {
                try {
                    picture.paintable = Gdk.Texture.new_for_pixbuf(GdkPixbuf.Pixbuf.new_from_stream_finish(done).apply_embedded_orientation());
                } catch {}
            });
        } catch {}
    });
    return picture;
}

class Photos {
    constructor(row) {
        this.widget = new Adw.ToolbarView();
        const top = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 8, margin_top: 18, margin_bottom: 8, margin_start: 28, margin_end: 28});
        this._entry = new Gtk.SearchEntry({placeholder_text: 'What is in the photo: “dog on the beach”, «تولد»', search_delay: 300, sensitive: false});
        this._entry.connect('activate', () => this.find(this._entry.text));
        this._said = new Gtk.Label({wrap: true, xalign: 0, css_classes: ['dim-label']});
        top.append(this._entry);
        top.append(this._said);
        this.widget.add_top_bar(new Adw.Clamp({child: top, maximum_size: 760}));
        this._grid = new Gtk.FlowBox({selection_mode: Gtk.SelectionMode.NONE, homogeneous: true, row_spacing: 8, column_spacing: 8, max_children_per_line: 8, valign: Gtk.Align.START,
            margin_start: 28, margin_end: 28, margin_bottom: 22});
        this._setup = new Adw.StatusPage({icon_name: 'image-x-generic-symbolic', title: 'Find a photo by what is in it',
            description: 'In Persian, English and other languages, without the internet: no photo leaves this PC.\nFor that it first gets a picture model, once, about 270 MB.'});
        const get = new Gtk.Button({label: 'Get it', halign: Gtk.Align.CENTER, css_classes: ['pill', 'suggested-action']});
        get.connect('clicked', () => {
            get.sensitive = false;
            talk([...PHOTOS, 'setup'], ({say, ok, error, end}) => {
                if (say) this._setup.description = say;
                if (error) this._setup.description = error;
                if (ok) this.open();
                if (end) get.sensitive = true;
            });
        });
        this._setup.child = get;
        this._stack = new Gtk.Stack({vexpand: true});
        this._stack.add_named(this._setup, 'setup');
        this._stack.add_named(new Gtk.ScrolledWindow({child: this._grid}), 'grid');
        this.widget.content = this._stack;
        const bottom = new Gtk.ListBox({selection_mode: Gtk.SelectionMode.NONE, css_classes: ['boxed-list'], margin_start: 28, margin_end: 28, margin_bottom: 14, margin_top: 8});
        bottom.append(row);
        this.widget.add_bottom_bar(new Adw.Clamp({child: bottom, maximum_size: 760}));
    }

    open(words = '') {
        if (words) this._entry.text = words;
        talk([...PHOTOS, 'state'], ({ready, photos}) => {
            if (ready === undefined) return;
            this._stack.visible_child_name = ready ? 'grid' : 'setup';
            this._entry.sensitive = ready;
            if (!ready) return;
            if (!words && !this._proc && !this._grid.get_first_child()) this._said.label = `${photos} photos in Pictures, Downloads and on the desktop`;
            if (words) this.find(words);
            else this._entry.grab_focus();
        });
    }

    find(words) {
        if (!words.trim()) return;
        this._proc?.force_exit();
        this._said.label = 'Looking…';
        const proc = this._proc = talk([...PHOTOS, 'find', words.trim()], ({say, found, error, end}) => {
            if (this._proc !== proc) return;
            if (say || error) this._said.label = say ?? error;
            if (end) {
                this._proc = null;
                if (this._said.label === 'Looking…') this._said.label = 'That did not work. Try again.';
            }
            if (!found) return;
            this._said.label = found.length ? `${found.length} that may fit, the nearest first. Click one to open it, right-click for its folder.` : 'No photo fits these words. Try simpler ones.';
            this._grid.remove_all();
            for (const path of found) {
                const b = new Gtk.Button({child: thumbnail(path), tooltip_text: short(path), css_classes: ['flat', 'aiw-photo-button']});
                b.connect('clicked', () => open(path));
                const right = new Gtk.GestureClick({button: 3});
                right.connect('pressed', () => show(path));
                b.add_controller(right);
                this._grid.append(b);
            }
        });
    }
}

class Tidy {
    constructor(row) {
        this.widget = new Adw.PreferencesPage();
        this._head = new Adw.PreferencesGroup({title: 'Downloads', description: 'Looking…'});
        this._go = new Gtk.Button({label: 'Move them', valign: Gtk.Align.CENTER, css_classes: ['suggested-action', 'pill'], sensitive: false});
        this._go.connect('clicked', () => this._move());
        this._back = new Gtk.Button({label: 'Put them back', valign: Gtk.Align.CENTER, css_classes: ['pill'], visible: false});
        this._back.connect('clicked', () => talk([...TIDY, 'undo'], got => got.moved !== undefined && this._done(got, `${got.moved} files are back in Downloads`, false)));
        const keys = new Gtk.Box({spacing: 8});
        keys.append(this._back);
        keys.append(this._go);
        this._head.header_suffix = keys;
        this.widget.add(this._head);
        this._last = new Adw.PreferencesGroup();
        this._last.add(row);
        this._groups = [];
        this.widget.add(this._last);
    }

    open() {
        talk([...TIDY, 'downloads'], got => Array.isArray(got) && this._fill(got));
    }

    _fill(list) {
        for (const g of this._groups) this.widget.remove(g);
        this._groups = [];
        this.widget.remove(this._last);
        this._picked = new Map(list.map(f => [f.path, f]));
        const kinds = new Map();
        for (const f of list) kinds.set(f.kind, [...kinds.get(f.kind) ?? [], f]);
        for (const [kind, files] of kinds) {
            const group = new Adw.PreferencesGroup(), all = new Adw.ExpanderRow({title: `${kind}: ${files.length}`, subtitle: escape(`To ${short(files[0].to)}, ${size(files.reduce((a, f) => a + f.size, 0))}`)});
            const checks = [], whole = new Gtk.CheckButton({active: true, valign: Gtk.Align.CENTER, tooltip_text: 'All of them'});
            whole.connect('toggled', () => checks.forEach(c => (c.active = whole.active)));
            all.add_prefix(whole);
            for (const f of files) {
                const row = new Adw.ActionRow({title: escape(f.name), subtitle: size(f.size), title_lines: 1}), check = new Gtk.CheckButton({active: true, valign: Gtk.Align.CENTER});
                check.connect('toggled', () => {
                    if (check.active) this._picked.set(f.path, f);
                    else this._picked.delete(f.path);
                    this._count();
                });
                checks.push(check);
                row.add_prefix(check);
                row.activatable_widget = check;
                row.add_suffix(button('document-open-symbolic', 'Open it', () => open(f.path)));
                all.add_row(row);
            }
            group.add(all);
            this.widget.add(group);
            this._groups.push(group);
        }
        this.widget.add(this._last);
        if (!this._told) this._head.description = list.length ? 'A folder for each kind. Untick what should stay; nothing is deleted.' : 'All tidy: there is nothing to move. Files from the last ten minutes are left alone.';
        this._told = false;
        this._count();
    }

    _count() {
        this._go.sensitive = this._picked.size > 0;
        this._go.label = this._picked.size ? `Move ${this._picked.size}` : 'Move them';
    }

    _move() {
        this._go.sensitive = false;
        talk([...TIDY, 'move'], got => got.moved !== undefined && this._done(got, `${got.moved} files moved`, true), JSON.stringify([...this._picked.values()]));
    }

    _done({moved, errors}, words, back) {
        this._head.description = escape([words, ...errors.slice(0, 3)].join('. '));
        this._told = true;
        this._back.visible = back && moved > 0;
        this.open();
    }
}

class Twice {
    constructor() {
        this.widget = new Adw.PreferencesPage();
        this._head = new Adw.PreferencesGroup({title: 'Files that are there twice', description: 'The same content, whatever the name. You choose; one of each stays.'});
        this._look = new Gtk.Button({label: 'Look for them', valign: Gtk.Align.CENTER, css_classes: ['pill']});
        this._look.connect('clicked', () => this.look());
        this._go = new Gtk.Button({label: 'To the trash', valign: Gtk.Align.CENTER, css_classes: ['pill', 'destructive-action'], visible: false});
        this._go.connect('clicked', () => this._drop());
        const keys = new Gtk.Box({spacing: 8});
        keys.append(this._look);
        keys.append(this._go);
        this._head.header_suffix = keys;
        this.widget.add(this._head);
        this._groups = [];
        this._picked = new Map();
    }

    look() {
        this._look.sensitive = false;
        this._look.label = 'Looking…';
        talk([...TIDY, 'twice'], ({groups, waste, end}) => {
            if (end) {
                this._look.sensitive = true;
                this._look.label = 'Look again';
            }
            if (groups) this._fill(groups, waste);
        });
    }

    _fill(groups, waste) {
        for (const g of this._groups) this.widget.remove(g);
        this._picked.clear();
        this._head.description = groups.length ? `${groups.length} files are there more than once and take ${size(waste)} for nothing.${groups.length > PART ? ` The ${PART} largest are here.` : ''} Untick a copy to keep it.` : 'None in Downloads, Documents, Pictures, Videos, Music and on the desktop.';
        this._groups = groups.slice(0, PART).map(({size: each, paths}) => {
            const group = new Adw.PreferencesGroup({title: escape(GLib.path_get_basename(paths[0])), description: `${size(each)} each`});
            const checks = paths.map((path, i) => {
                const row = new Adw.ActionRow({title: escape(short(path)), subtitle: i ? '' : 'Stays'}), check = new Gtk.CheckButton({valign: Gtk.Align.CENTER, tooltip_text: 'To the trash'});
                check.connect('toggled', () => {
                    if (check.active) this._picked.set(path, each);
                    else this._picked.delete(path);
                    if (checks.every(([c]) => c.active)) checks.find(([c]) => c !== check)[0].active = false;  // one always stays
                    for (const [c, r] of checks) r.subtitle = c.active ? 'To the trash' : 'Stays';
                    this._count();
                });
                row.add_prefix(check);
                row.activatable_widget = check;
                row.add_suffix(button('document-open-symbolic', 'Open it', () => open(path)));
                row.add_suffix(button('folder-open-symbolic', 'Show it in its folder', () => show(path)));
                group.add(row);
                return [check, row];
            });
            checks.slice(1).forEach(([check]) => (check.active = true));
            this.widget.add(group);
            return group;
        });
        this._count();
    }

    _count() {
        this._go.visible = this._picked.size > 0;
        this._go.label = `${this._picked.size} to the trash, ${size([...this._picked.values()].reduce((a, b) => a + b, 0))}`;
    }

    _drop() {
        let gone = 0;
        for (const path of this._picked.keys()) {
            try {
                gone += Gio.File.new_for_path(path).trash(null) ? 1 : 0;
            } catch {}
        }
        this._go.visible = false;
        this._head.description = `${gone} went to the trash. You can take them back from there.`;
        for (const g of this._groups) this.widget.remove(g);
        this._groups = [];
    }
}

export class FilesPage {
    constructor(run, taste) {
        this._views = {ask: new AskFolder(taste.row('aifolder', 'Claude answers here', 'Off: nothing of your documents is sent')), seen: new RecallPage(run, taste.row('recall', 'Remember my screen', 'Off until you turn it on. You can forget any part of it below.')),
            photos: new Photos(taste.row('photosearch', 'Offer it in the menu’s search', 'What you type in the menu can be looked for in your photos')),
            tidy: new Tidy(taste.row('tidy', 'Say when Downloads is full of files', 'A line with a button, at most once a day')), twice: new Twice()};
        this.stack = new Adw.ViewStack({vexpand: true});
        for (const [id, title, icon] of [['ask', 'Ask a folder', 'folder-open-symbolic'], ['photos', 'Find a photo', 'image-x-generic-symbolic'], ['seen', 'Seen before', 'document-open-recent-symbolic'], ['tidy', 'Tidy up', 'folder-download-symbolic'], ['twice', 'Twice', 'edit-copy-symbolic']])
            this.stack.add_titled_with_icon(this._views[id].widget, id, title, icon);
        this.stack.connect('notify::visible-child-name', () => this.widget.get_mapped() && this._views[this.stack.visible_child_name].open?.());
        this.widget = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL});
        this.widget.append(new Adw.ViewSwitcher({stack: this.stack, policy: Adw.ViewSwitcherPolicy.WIDE, halign: Gtk.Align.CENTER, margin_top: 10}));
        this.widget.append(this.stack);
    }

    open(tab = null) {  // photos:WORDS looks for them at once
        const [id, ...words] = (tab ?? '').split(':');
        if (this._views[id]) this.stack.visible_child_name = id;
        this._views[this.stack.visible_child_name].open?.(words.join(':'));
    }
}

// Settings › Privacy: who used the camera and the microphone, and when
export function sensorsGroup(row) {
    const group = new Adw.PreferencesGroup({title: 'Who used the camera and the microphone', description: 'Kept for 30 days, only on this PC. Claude’s own listening is not in the list; its switches are in 4lii’s Taste.'});
    group.add(row);
    let rows = [];
    const fill = () => {
        rows.forEach(r => group.remove(r));
        let list = [];
        try {
            list = JSON.parse(new TextDecoder().decode(GLib.file_get_contents(GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace', 'sensors.json']))[1]));
        } catch {}
        const time = s => GLib.DateTime.new_from_unix_local(s).format('%a %-d %b, %H:%M');
        rows = list.reverse().slice(0, 30).map(({what, app, from, to}) => {
            const long = to ? Math.max(1, Math.round((to - from) / 60)) : 0;
            const r = new Adw.ActionRow({title: escape(app), subtitle: `${what === 'camera' ? 'Camera' : 'Microphone'}, ${time(from)}, ${to ? `${long} min` : 'now'}`});
            r.add_prefix(new Gtk.Image({icon_name: what === 'camera' ? 'camera-web-symbolic' : 'audio-input-microphone-symbolic'}));
            group.add(r);
            return r;
        });
        if (!rows.length) {
            rows = [new Adw.ActionRow({title: 'Nobody yet'})];
            group.add(rows[0]);
        }
    };
    group.connect('map', fill);
    return group;
}
