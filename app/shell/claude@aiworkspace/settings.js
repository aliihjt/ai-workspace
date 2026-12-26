// "4lii's Taste": every setting of Claude in the desktop, behind a front page with search and categories. Shown inside Settings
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

    // The front page (Claude's switch, search, modes, categories) and a page behind each category, as one widget.
    // extra: groups to add at the end of the front page
    widget(...extra) {
        this._nav = new Adw.NavigationView();
        const front = new Adw.PreferencesPage();
        this._parts = [this._header(), this._presets(), this._categories(), this._actions(), ...extra];
        this._found = this._searchGroup();
        front.add(this._searchBox());
        for (const group of [...this._parts, this._found]) front.add(group);
        this._nav.add(new Adw.NavigationPage({title: "4lii's Taste", tag: 'front', child: front}));
        for (const p of PAGES) {
            const page = new Adw.PreferencesPage();
            for (const g of p.groups) {
                const group = new Adw.PreferencesGroup({title: g.title});
                for (const [key, title, subtitle] of g.rows) group.add(this.row(key, title, subtitle));
                page.add(group);
            }
            if (p.weather) page.add(this._weatherCity());
            // its own bar with a back arrow (the window's bar stays above it)
            const view = new Adw.ToolbarView({content: page});
            view.add_top_bar(new Adw.HeaderBar({show_start_title_buttons: false, show_end_title_buttons: false}));
            this._nav.add(new Adw.NavigationPage({title: p.title, tag: p.id, child: view}));
        }
        this.sync();
        return this._nav;
    }

    // open a category by its id; anything else: the front page
    open(id = null) {
        this._nav.replace_with_tags(PAGES.some(p => p.id === id) ? ['front', id] : ['front']);
    }

    // the front page with these words already searched
    find(words) {
        this.open();
        this._entry.text = words;
    }

    _categories() {
        const group = new Adw.PreferencesGroup();
        for (const p of PAGES) {
            const row = new Adw.ActionRow({title: p.title, subtitle: p.about, activatable: true});
            const icon = new Gtk.Image({icon_name: p.icon, pixel_size: 18, valign: Gtk.Align.CENTER,
                css_classes: ['aiw-category']});
            row.add_prefix(icon);
            row.add_suffix(new Gtk.Image({icon_name: 'go-next-symbolic', css_classes: ['dim-label']}));
            row.connect('activated', () => this._nav.push_by_tag(p.id));
            group.add(row);
        }
        return group;
    }

    // search: every setting in one list, filtered while you type
    _searchBox() {
        const group = new Adw.PreferencesGroup();
        const entry = this._entry = new Gtk.SearchEntry({placeholder_text: 'Search settings', css_classes: ['aiw-search']});
        entry.connect('search-changed', () => {
            const words = entry.text.toLowerCase().split(/\s+/).filter(Boolean);
            let hits = 0;
            for (const [row, text] of this._index) {
                row.visible = words.length > 0 && words.every(w => text.includes(w));
                if (row.visible) hits++;
            }
            for (const part of this._parts) part.visible = !words.length;
            this._found.visible = words.length > 0;
            this._found.title = hits ? '' : 'Nothing found';
            this._found.description = hits ? '' : 'Try another word, like “voice”, “dock” or “icons”.';
        });
        group.add(entry);
        return group;
    }

    _searchGroup() {
        const group = new Adw.PreferencesGroup({visible: false});
        this._index = [];
        for (const p of PAGES) {
            for (const g of p.groups) {
                for (const [key, title, subtitle] of g.rows) {
                    const row = this.row(key, title, subtitle || `${p.title} › ${g.title}`);
                    row.visible = false;
                    this._index.push([row, `${title} ${subtitle ?? ''} ${p.title} ${g.title} ${key}`.toLowerCase().replace(/colour/g, 'color')]);
                    group.add(row);
                }
            }
        }
        return group;
    }

    _header() {
        const group = new Adw.PreferencesGroup();
        const row = new Adw.SwitchRow({title: 'Claude', subtitle: 'Part of your desktop', css_classes: ['aiw-master']});
        row.add_prefix(new Gtk.Image({icon_name: 'aiworkspace', pixel_size: 44}));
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
        const group = new Adw.PreferencesGroup({title: 'Mode', description: 'One tap sets many options. You can still change any of them.'});
        this._presetButtons = {};
        const box = new Gtk.Box({homogeneous: true, spacing: 12});
        const icons = {simple: 'weather-clear-night-symbolic', balanced: 'emblem-default-symbolic', everything: 'starred-symbolic'};
        for (const [name, title, about] of PRESET_NAMES) {
            const card = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 6});
            card.append(new Gtk.Image({icon_name: icons[name], pixel_size: 22}));
            card.append(new Gtk.Label({label: title, css_classes: ['heading']}));
            card.append(new Gtk.Label({label: about, wrap: true, justify: Gtk.Justification.CENTER, css_classes: ['caption', 'dim-label']}));
            const button = new Gtk.ToggleButton({child: card, css_classes: ['card', 'aiw-mode']});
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

    // the city of the weather widget; empty: the city of the computer's time zone
    _weatherCity() {
        const file = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace', 'weather-city']);
        const group = new Adw.PreferencesGroup({title: 'Weather',
            description: 'Only the city’s name is sent to the weather service (Open-Meteo or wttr.in). Empty: the city of your time zone.'});
        const row = new Adw.EntryRow({title: 'City, in English', show_apply_button: true});
        try {
            row.text = new TextDecoder().decode(GLib.file_get_contents(file)[1]).trim();
        } catch {}
        row.connect('apply', () => {
            GLib.mkdir_with_parents(GLib.path_get_dirname(file), 0o755);
            GLib.file_set_contents(file, row.text.trim());
            this._call('Action', new GLib.Variant('(s)', ['weather']));
        });
        group.add(row);
        return group;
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
        const own = ['enabled', 'maclook', 'macdock', 'theme', 'rainbowapps', 'appicons', 'center', 'snap', 'switcher', 'preview', 'osd', 'lock',
            'widgets', 'floating', 'emoji', 'langpill', 'modes', 'appvolume', 'sysmon', 'restore', 'shots', 'clipboard',
            'autodark', 'splash', 'iconshape', 'corners', 'cornertl', 'cornertr', 'cornerbl', 'cornerbr', 'stage', 'captions', 'filetools', 'suggest', 'gametile', 'fpsshow', 'fpslimit',
            'phone', 'phonenotify', 'phonecalls', 'phonemedia', 'phonesound', 'screenkeys', 'aikeys', 'readaloud', 'recorder', 'studio', 'plans', 'shelf', 'gestures', 'softwindows', 'scrolllevels', 'findpointer', 'livewall', 'wplans', 'wcountdown', 'wprices', 'wmusic', 'wphoto', 'locked', 'guest', 'ownapps', 'recall', 'aitranslate', 'aierror', 'aifolder', 'dns', 'lowdata', 'netuse', 'sensors', 'photosearch', 'tidy', 'island', 'standby', 'sounds', 'focus', 'eyebreaks', 'screentime', 'persiancal', 'screentools', 'windowtools', 'awake', 'sets', 'snippets', 'phonecode', 'phonelock', 'phonebattery', 'phonepause'];
        for (const [key, rows] of Object.entries(this._rows)) {
            for (const row of rows) {
                if (key === 'theme' && row.model.get_n_items() !== CHOICES.theme.length)  // Claude made one, or one is gone
                    row.model = Gtk.StringList.new(CHOICES.theme.map(([, name]) => name));
                if (key in CHOICES) row.selected = Math.max(0, CHOICES[key].findIndex(([v]) => v === conf[key]));
                else row.active = conf[key] === 'on' && !missing[key];
                row.sensitive = own.includes(key) || (conf.enabled === 'on' && !missing[key]);
            }
        }
        const preset = currentPreset(conf);
        for (const [name, button] of Object.entries(this._presetButtons ?? {})) button.active = name === preset;
        this._syncing = false;
    }
}
