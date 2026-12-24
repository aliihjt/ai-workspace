// "4lii's Taste": every setting of Claude in the desktop, as pages in GNOME's own settings style. Shown inside AI Home
// (app/home/home.js). Changes go to the running desktop over D-Bus, so they apply at once; without it they are saved
// to the file. Plain GTK/libadwaita, no Shell imports.

import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import {ACTIONS, CHOICES, PAGES, PRESET_NAMES, PRESETS, SETTINGS_FILE, currentPreset, readSettings, validValue,
    writeSettings} from './taste.js';

export class TasteSettings {
    // call(method, params, replyType) → the desktop's reply, or null when it isn't running
    constructor(call) {
        this._call = call;
        this._conf = readSettings();
        this._rows = {};
        this._syncing = false;
        // which voice parts are installed (the desktop knows); missing ones can't be turned on
        const reply = this._call('Flags', null, '(s)');
        try {
            this._flags = reply ? JSON.parse(reply.deep_unpack()[0]) : {};
        } catch {
            this._flags = {};
        }
        // `aiw set`, the welcome tour or the panel changed something: show it here too
        this._monitor = Gio.File.new_for_path(SETTINGS_FILE).monitor_file(Gio.FileMonitorFlags.NONE, null);
        this._monitor.connect('changed', () => {
            this._conf = readSettings();
            this.sync();
        });
    }

    // [id, title, Adw.PreferencesPage] for each tab
    pages() {
        return PAGES.map((p, n) => {
            const page = new Adw.PreferencesPage({title: p.title, icon_name: p.icon});
            if (n === 0) page.add(this._header());
            if (p.simple) page.add(this._presets());
            for (const g of p.groups) {
                const group = new Adw.PreferencesGroup({title: g.title});
                for (const [key, title, subtitle] of g.rows) group.add(this.row(key, title, subtitle));
                page.add(group);
            }
            if (n === 0) page.add(this._actions());
            return [p.title.toLowerCase(), p.title, page];
        });
    }

    _header() {
        const group = new Adw.PreferencesGroup({
            title: '',
        });
        const logo = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace', 'app', 'assets', 'ai-workspace.svg']);
        const row = new Adw.SwitchRow({title: 'Claude', subtitle: 'On: Claude is part of your desktop'});
        if (GLib.file_test(logo, GLib.FileTest.EXISTS)) {
            const image = Gtk.Image.new_from_file(logo);
            image.set_pixel_size(32);
            row.add_prefix(image);
        }
        row.connect('notify::active', () => this._set('enabled', row.active ? 'on' : 'off'));
        this._rows.enabled = [row];
        group.add(row);
        return group;
    }

    row(key, title, subtitle) {
        let row;
        if (key in CHOICES) {
            row = new Adw.ComboRow({title, model: Gtk.StringList.new(CHOICES[key].map(([, label]) => label))});
            row.connect('notify::selected', () => {
                const option = CHOICES[key][row.selected];
                if (option) this._set(key, option[0]);
            });
        } else {
            row = new Adw.SwitchRow({title});
            row.connect('notify::active', () => this._set(key, row.active ? 'on' : 'off'));
        }
        if (subtitle) row.set_subtitle(subtitle);
        (this._rows[key] ??= []).push(row);  // a setting can be on two pages (Simple and its own)
        return row;
    }

    // Simple / Balanced / Everything: one tap sets many options
    _presets() {
        const group = new Adw.PreferencesGroup({title: 'Start here',
            description: 'Pick one. You can still change any single option on the other tabs.'});
        this._presetButtons = {};
        const box = new Gtk.Box({css_classes: ['linked'], homogeneous: true, margin_top: 4, margin_bottom: 4});
        for (const [name, label] of PRESET_NAMES) {
            const button = new Gtk.ToggleButton({label, hexpand: true});
            button.connect('clicked', () => {
                if (this._syncing) return;
                if (!button.active) {  // tapping the chosen one again keeps it chosen
                    this.sync();
                    return;
                }
                this._preset(name);
            });
            box.append(button);
            this._presetButtons[name] = button;
        }
        group.add(box);
        this._presetInfo = new Gtk.Label({wrap: true, xalign: 0, css_classes: ['dim-label'], margin_top: 6});
        group.add(this._presetInfo);
        return group;
    }

    _preset(name) {
        if (!PRESETS[name]) return;
        if (!this._call('Preset', new GLib.Variant('(s)', [name]))) {
            Object.assign(this._conf, PRESETS[name]);
            try {
                writeSettings(this._conf);
            } catch (e) {
                console.error(`4lii's Taste: ${e.message}`);
            }
        } else {
            Object.assign(this._conf, PRESETS[name]);
        }
        this.sync();
    }

    _actions() {
        const group = new Adw.PreferencesGroup({title: 'Help and updates'});
        for (const [name, title, subtitle] of ACTIONS) {
            const row = new Adw.ActionRow({title, subtitle, activatable: true});
            row.add_suffix(new Gtk.Image({icon_name: 'go-next-symbolic'}));
            row.connect('activated', () => {
                if (!this._call('Action', new GLib.Variant('(s)', [name]))) {
                    row.set_subtitle('Claude in the desktop is not running. Log out and in, then try again.');
                    return;
                }
                if (name === 'tour') row.get_root()?.minimize();
            });
            group.add(row);
        }
        return group;
    }

    _set(key, value) {
        if (this._syncing || !validValue(key, value) || this._conf[key] === value) return;
        this._conf[key] = value;
        // the desktop saves it and applies it at once; if it isn't running, save it here
        if (!this._call('Set', new GLib.Variant('(ss)', [key, value]))) {
            try {
                writeSettings(this._conf);
            } catch (e) {
                console.error(`4lii's Taste: ${e.message}`);
            }
        }
        this.sync();
    }

    sync() {
        this._syncing = true;
        const conf = this._conf;
        const missing = {
            wake: this._flags.can_wake === false,
            wakeword: this._flags.can_wake === false,
            wakesense: this._flags.can_wake === false,
            speak: this._flags.can_speak === false,
            voice: this._flags.can_speak === false,
            autolisten: this._flags.voice === false,
            hearlang: this._flags.voice === false,
            hearing: this._flags.voice === false || this._flags.accurate === false,
        };
        // the Mac look, the dock and the top bar work whether Claude is on or off
        const own = ['enabled', 'maclook', 'macdock'];
        for (const [key, rows] of Object.entries(this._rows)) {
            for (const row of rows) {
                if (key in CHOICES) row.selected = Math.max(0, CHOICES[key].findIndex(([v]) => v === conf[key]));
                else row.active = conf[key] === 'on' && !missing[key];
                row.sensitive = own.includes(key) || (conf.enabled === 'on' && !missing[key]);
            }
        }
        const preset = currentPreset(conf);
        for (const [name, button] of Object.entries(this._presetButtons ?? {})) button.active = name === preset;
        if (this._presetInfo) {
            this._presetInfo.label = preset ? PRESET_NAMES.find(([n]) => n === preset)[2]
                : 'Your own mix. Pick one above to start over.';
        }
        this._syncing = false;
    }
}
