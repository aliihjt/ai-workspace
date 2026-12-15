// "4lii's Taste": the settings window of Claude in the desktop, in GNOME's own settings style.
// Opens from the apps menu (Settings › 4lii's Taste), the 4lii menu in the top bar, the smart menu and `aiw taste`.
// Changes go to the running desktop over D-Bus, so they apply at once; without it they are saved to the file.

import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {ACTIONS, CHOICES, CUSTOMIZE_IDEAS, PAGES, PRESET_NAMES, PRESETS, SETTINGS_FILE, TWEAKS_DIR, currentPreset,
    readSettings, readTweaks, validValue, writeSettings} from './taste.js';

const NAME = 'org.aiworkspace.Claude';
const PATH = '/org/aiworkspace/Claude';
const AIW = GLib.build_filenamev([GLib.get_home_dir(), '.local', 'bin', 'aiw']);

function callDesktop(method, params, replyType = null) {
    try {
        return Gio.DBus.session.call_sync(NAME, PATH, NAME, method, params,
            replyType ? new GLib.VariantType(replyType) : null, Gio.DBusCallFlags.NO_AUTO_START, 2000, null);
    } catch {
        return null;
    }
}

export default class TastePreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        window.set_title("4lii's Taste");
        window.set_default_size(640, 760);
        window.set_search_enabled(true);
        this._conf = readSettings();
        this._rows = {};
        this._syncing = false;

        // which voice parts are installed (the desktop knows); missing ones can't be turned on
        const reply = callDesktop('Flags', null, '(s)');
        try {
            this._flags = reply ? JSON.parse(reply.deep_unpack()[0]) : {};
        } catch {
            this._flags = {};
        }

        PAGES.forEach((p, n) => {
            const page = new Adw.PreferencesPage({title: p.title, icon_name: p.icon});
            if (n === 0) page.add(this._header());
            if (p.simple) page.add(this._presets());
            for (const g of p.groups) {
                const group = new Adw.PreferencesGroup({title: g.title});
                for (const [key, title, subtitle] of g.rows) group.add(this._row(key, title, subtitle));
                page.add(group);
            }
            if (n === 0) page.add(this._actions());
            window.add(page);
            if (n === 0) window.add(this._customizePage());
        });
        // opened on a page (the desktop leaves a note: "customize")
        const note = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace', 'taste-page']);
        try {
            const [ok, bytes] = GLib.file_get_contents(note);
            GLib.unlink(note);
            if (ok && new TextDecoder().decode(bytes).trim() === 'customize') window.set_visible_page(this._customize_page);
        } catch {}
        this._sync();

        // `aiw set`, the welcome tour or the panel changed something: show it here too
        this._monitor = Gio.File.new_for_path(SETTINGS_FILE).monitor_file(Gio.FileMonitorFlags.NONE, null);
        this._monitor.connect('changed', () => {
            this._conf = readSettings();
            this._sync();
        });
        window.connect('close-request', () => {
            this._monitor?.cancel();
            this._monitor = null;
            this._tweaksMonitor?.cancel();
            this._tweaksMonitor = null;
            return false;
        });
    }

    _header() {
        const group = new Adw.PreferencesGroup({
            title: 'Claude in the desktop',
            description: 'Hold the Windows key or say “Hey Claude”. Everything about how Claude works is here.',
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

    _row(key, title, subtitle) {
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
                    this._sync();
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
        if (!callDesktop('Preset', new GLib.Variant('(s)', [name]))) {
            Object.assign(this._conf, PRESETS[name]);
            try {
                writeSettings(this._conf);
            } catch (e) {
                console.error(`4lii's Taste: ${e.message}`);
            }
        } else {
            Object.assign(this._conf, PRESETS[name]);
        }
        this._sync();
    }

    // "Customize your OS how you want": tell Claude what to change; it asks before each change, each can be undone
    _customizePage() {
        const page = new Adw.PreferencesPage({title: 'Customize', icon_name: 'document-edit-symbolic'});
        this._customize_page = page;
        const ask = new Adw.PreferencesGroup({title: 'Customize your OS how you want',
            description: 'Tell Claude what to change on your computer, in your own words (English or Persian). ' +
                'Claude asks before every change, and you can undo each one below.'});
        const entry = new Adw.EntryRow({title: 'What do you want to change?', show_apply_button: true});
        entry.connect('apply', () => this._customize(entry.text, entry));
        ask.add(entry);
        const ideas = new Gtk.FlowBox({selection_mode: Gtk.SelectionMode.NONE, column_spacing: 6, row_spacing: 6,
            margin_top: 12, max_children_per_line: 4, homogeneous: false});
        for (const idea of CUSTOMIZE_IDEAS) {
            const button = new Gtk.Button({label: idea, css_classes: ['pill']});
            button.connect('clicked', () => this._customize(idea));
            ideas.append(button);
        }
        ask.add(ideas);
        this._customizeStatus = new Gtk.Label({wrap: true, xalign: 0, css_classes: ['dim-label'], margin_top: 8,
            visible: false});
        ask.add(this._customizeStatus);
        page.add(ask);

        this._tweaksGroup = new Adw.PreferencesGroup({title: 'Your changes',
            description: 'Everything Claude changed here, newest first. Undo puts the setting back as it was.'});
        this._undoAll = new Gtk.Button({label: 'Undo all', css_classes: ['flat'], valign: Gtk.Align.CENTER});
        this._undoAll.connect('clicked', () => this._aiw(['tweak', 'undo', 'all']));
        this._tweaksGroup.set_header_suffix(this._undoAll);
        this._tweakRows = [];
        page.add(this._tweaksGroup);
        this._fillTweaks();
        // Claude changes things while this window is open: the list follows
        try {
            GLib.mkdir_with_parents(TWEAKS_DIR, 0o755);
            this._tweaksMonitor = Gio.File.new_for_path(TWEAKS_DIR).monitor_directory(Gio.FileMonitorFlags.NONE, null);
            this._tweaksMonitor.connect('changed', () => this._fillTweaks());
        } catch {}
        return page;
    }

    _customize(text, entry = null) {
        text = (text ?? '').trim();
        if (!text) return;
        let note;
        if (this._conf.enabled !== 'on') {
            note = 'Turn on Claude first (the switch at the top of the Simple page).';
        } else if (!callDesktop('Customize', new GLib.Variant('(s)', [text]))) {
            note = 'Claude in the desktop is not running. Log out and in, then try again.';
        } else {
            note = `Sent to Claude: “${text}”. Choose Allow or Don’t allow in the Claude panel for each change.`;
            if (entry) entry.text = '';
        }
        this._customizeStatus.label = note;
        this._customizeStatus.visible = true;
    }

    _fillTweaks() {
        if (!this._tweaksGroup) return;
        this._tweakRows.forEach(row => this._tweaksGroup.remove(row));
        this._tweakRows = [];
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
            this._tweaksGroup.add(row);
            this._tweakRows.push(row);
        }
        if (!tweaks.length) {
            const row = new Adw.ActionRow({title: 'No changes yet',
                subtitle: 'What Claude changes here shows up in this list, with an Undo button.'});
            this._tweaksGroup.add(row);
            this._tweakRows.push(row);
        }
        this._undoAll.sensitive = tweaks.length > 0;
    }

    _aiw(args) {
        try {
            const proc = Gio.Subprocess.new([AIW, ...args], Gio.SubprocessFlags.STDOUT_SILENCE);
            proc.wait_async(null, () => this._fillTweaks());
        } catch (e) {
            this._customizeStatus.label = `Could not undo: ${e.message}`;
            this._customizeStatus.visible = true;
        }
    }

    _actions() {
        const group = new Adw.PreferencesGroup({title: 'More'});
        for (const [name, title, subtitle] of ACTIONS) {
            const row = new Adw.ActionRow({title, subtitle, activatable: true});
            row.add_suffix(new Gtk.Image({icon_name: 'go-next-symbolic'}));
            row.connect('activated', () => {
                if (!callDesktop('Action', new GLib.Variant('(s)', [name]))) {
                    row.set_subtitle('Claude in the desktop is not running. Log out and in, then try again.');
                    return;
                }
                if (name === 'tour') row.get_root()?.close();
            });
            group.add(row);
        }
        return group;
    }

    _set(key, value) {
        if (this._syncing || !validValue(key, value) || this._conf[key] === value) return;
        this._conf[key] = value;
        // the desktop saves it and applies it at once; if it isn't running, save it here
        if (!callDesktop('Set', new GLib.Variant('(ss)', [key, value]))) {
            try {
                writeSettings(this._conf);
            } catch (e) {
                console.error(`4lii's Taste: ${e.message}`);
            }
        }
        this._sync();
    }

    _sync() {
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
