// "Customize your OS how you want": tell Claude what to change; it asks before each change, each can be undone.
// One page shared by 4lii's Taste (prefs.js) and AI Home (app/home/home.js). Plain GTK/libadwaita, no Shell imports.

import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import {CUSTOMIZE_IDEAS, TWEAKS_DIR, readTweaks} from './taste.js';

const AIW = GLib.build_filenamev([GLib.get_home_dir(), '.local', 'bin', 'aiw']);

export class CustomizePage {
    // send(text) → a note to show (or null when it could not be sent); called when they ask for a change
    constructor({send, isOn, whereToAnswer}) {
        this._send = send;
        this._isOn = isOn;
        this._where = whereToAnswer;
        const page = new Adw.PreferencesPage({title: 'Customize', icon_name: 'document-edit-symbolic'});
        this.page = page;
        const ask = new Adw.PreferencesGroup({title: 'Customize your OS how you want',
            description: 'Tell Claude what to change on your computer, in your own words (English or Persian). ' +
                'Claude asks before every change, and you can undo each one below.'});
        const entry = new Adw.EntryRow({title: 'What do you want to change?', show_apply_button: true});
        entry.connect('apply', () => this.customize(entry.text, entry));
        ask.add(entry);
        const ideas = new Gtk.FlowBox({selection_mode: Gtk.SelectionMode.NONE, column_spacing: 6, row_spacing: 6,
            margin_top: 12, max_children_per_line: 4, homogeneous: false});
        for (const idea of CUSTOMIZE_IDEAS) {
            const button = new Gtk.Button({label: idea, css_classes: ['pill']});
            button.connect('clicked', () => this.customize(idea));
            ideas.append(button);
        }
        ask.add(ideas);
        this._status = new Gtk.Label({wrap: true, xalign: 0, css_classes: ['dim-label'], margin_top: 8, visible: false});
        ask.add(this._status);
        page.add(ask);

        this._group = new Adw.PreferencesGroup({title: 'Your changes',
            description: 'Everything Claude changed here, newest first. Undo puts the setting back as it was.'});
        this._undoAll = new Gtk.Button({label: 'Undo all', css_classes: ['flat'], valign: Gtk.Align.CENTER});
        this._undoAll.connect('clicked', () => this._aiw(['tweak', 'undo', 'all']));
        this._group.set_header_suffix(this._undoAll);
        this._rows = [];
        page.add(this._group);
        this.fill();
        // Claude changes things while the window is open: the list follows
        try {
            GLib.mkdir_with_parents(TWEAKS_DIR, 0o755);
            this._monitor = Gio.File.new_for_path(TWEAKS_DIR).monitor_directory(Gio.FileMonitorFlags.NONE, null);
            this._monitor.connect('changed', () => this.fill());
        } catch {}
    }

    customize(text, entry = null) {
        text = (text ?? '').trim();
        if (!text) return;
        let note;
        if (!this._isOn()) {
            note = 'Turn on Claude first (4lii’s Taste › Simple, the switch at the top).';
        } else if (!this._send(text)) {
            note = 'Claude in the desktop is not running. Log out and in, then try again.';
        } else {
            note = `Sent to Claude: “${text}”. Choose Allow or Don’t allow ${this._where} for each change.`;
            if (entry) entry.text = '';
        }
        this._status.label = note;
        this._status.visible = true;
    }

    fill() {
        this._rows.forEach(row => this._group.remove(row));
        this._rows = [];
        const tweaks = readTweaks();
        for (const t of tweaks) {
            const row = new Adw.ActionRow({title: t.what || t.key, use_markup: false,
                subtitle: `${t.date}  ·  ${t.key}: ${t.old} → ${t.now}`});
            const undo = new Gtk.Button({label: 'Undo', valign: Gtk.Align.CENTER});
            undo.connect('clicked', () => {
                undo.sensitive = false;
                this._aiw(['tweak', 'undo', t.id]);
            });
            row.add_suffix(undo);
            this._group.add(row);
            this._rows.push(row);
        }
        if (!tweaks.length) {
            const row = new Adw.ActionRow({title: 'No changes yet',
                subtitle: 'What Claude changes here shows up in this list, with an Undo button.'});
            this._group.add(row);
            this._rows.push(row);
        }
        this._undoAll.sensitive = tweaks.length > 0;
    }

    close() {
        this._monitor?.cancel();
        this._monitor = null;
    }

    _aiw(args) {
        try {
            const proc = Gio.Subprocess.new([AIW, ...args], Gio.SubprocessFlags.STDOUT_SILENCE);
            proc.wait_async(null, () => this.fill());
        } catch (e) {
            this._status.label = `Could not undo: ${e.message}`;
            this._status.visible = true;
        }
    }
}
