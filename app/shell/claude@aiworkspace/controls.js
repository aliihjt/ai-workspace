// More in GNOME's own Control Center (the top-right menu): the volume of each app, how the PC is doing, and modes.
// Each one is a part of its own (PARTS in extension.js), works without Claude and is a setting in 4lii's Taste.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as QuickSettings from 'resource:///org/gnome/shell/ui/quickSettings.js';
import {Slider} from 'resource:///org/gnome/shell/ui/slider.js';
import * as Volume from 'resource:///org/gnome/shell/ui/status/volume.js';

import {AskLine} from './askline.js';
import {hint, unhint} from './hint.js';
import {allModes} from './modes.js';

const DATA = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace']);
const LIVE = GLib.build_filenamev([DATA, 'app', 'system', 'live.py']);
const MODE_FILE = GLib.build_filenamev([DATA, 'mode.json']);
const quickSettings = () => Main.panel.statusArea.quickSettings;

// the pointer may be on one of them: GNOME's menu must let go of it first
function removeItems(section) {
    for (const item of section._getMenuItems()) item.active = false;
    section.removeAll();
}

// ------------------------------------------------------------------ the volume of each app, under the volume slider
export class AppVolume {
    constructor(ext) {
        this._ext = ext;
        this._rows = new Map();  // app name → {item, slider, streams}
        this._tries = 0;
        if (this._attach()) return;
        // GNOME makes its Control Center a moment after the desktop starts
        this._timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 500, () => {
            if (!this._attach() && ++this._tries < 40) return GLib.SOURCE_CONTINUE;
            this._timer = 0;
            return GLib.SOURCE_REMOVE;
        });
    }

    _attach() {
        const output = quickSettings()?._volumeOutput?._output;
        if (!output) return false;
        this._output = output;
        this._mixer = Volume.getMixerControl();
        this._section = new PopupMenu.PopupMenuSection();
        this._title = new PopupMenu.PopupSeparatorMenuItem('Apps');
        this._section.addMenuItem(this._title);
        output.menu.addMenuItem(this._section, 1);
        this._apps = new PopupMenu.PopupMenuSection();
        this._section.addMenuItem(this._apps);
        this._line = new AskLine(this._ext, {key: 'aimodes', task: 'sound', write: 'Music quieter, the film louder…', button: 'Tell Claude',
            words: 'Claude sets the volume of each app the way you say it',
            data: wish => ({wish, apps: [...this._rows].map(([name, {streams: [s]}]) => ({name,
                level: s.is_muted ? 0 : Math.round(s.volume / this._mixer.get_vol_max_norm() * 100)}))}),
            done: ({levels}) => levels.filter(({name, level}) => this.setLevel(name, level)).map(({name, level}) => `${name}: ${level}%`).join(', ') || 'Nothing changed.'});
        this._section.addMenuItem(this._line.item);
        this._openId = output.menu.connect('open-state-changed', (_m, open) => open || this._line.reset());
        // the arrow next to the slider: GNOME shows it only with more than one speaker
        const part = this;
        output._sync = function () {
            Object.getPrototypeOf(this)._sync.call(this);
            if (part._rows.size) this.menuEnabled = true;
        };
        hint(output._menuButton, 'Volume of each app, and where the sound goes');
        this._ids = ['stream-added', 'stream-removed'].map(signal => this._mixer.connect(signal, () => this._update()));
        this._update();
        return true;
    }

    _update() {
        const apps = new Map();
        for (const stream of this._mixer.get_sink_inputs()) {
            if (stream.is_event_stream) continue;
            const name = stream.get_name() || 'App';
            if (!apps.has(name)) apps.set(name, []);
            apps.get(name).push(stream);
        }
        for (const [name, row] of [...this._rows]) {
            const now = apps.get(name);
            if (now && now.length === row.streams.length && now.every((s, i) => s === row.streams[i])) continue;
            this._drop(name);
        }
        for (const [name, streams] of apps) {
            if (!this._rows.has(name)) this._add(name, streams);
        }
        this._section.actor.visible = this._rows.size > 0;
        this._output._sync();
    }

    _add(name, streams) {
        const item = new PopupMenu.PopupBaseMenuItem({activate: false, can_focus: false});
        const app = Shell.AppSystem.get_default().lookup_app(`${streams[0].get_application_id() ?? ''}.desktop`) ??
            Shell.AppSystem.get_default().get_running().find(a => a.get_name().toLowerCase() === name.toLowerCase());
        const icon = app ? app.create_icon_texture(22) : new St.Icon({icon_name: 'audio-x-generic-symbolic', icon_size: 20});
        const mute = new St.Button({style_class: 'aiw-app-mute', child: icon, can_focus: true, accessible_name: `Mute ${name}`});
        const box = new St.BoxLayout({vertical: true, x_expand: true});
        const label = new St.Label({text: name, style_class: 'aiw-app-name'});
        label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        const slider = new Slider(0);
        slider.accessible_name = `Volume of ${name}`;
        box.add_child(label);
        box.add_child(slider);
        item.add_child(mute);
        item.add_child(box);
        const max = this._mixer.get_vol_max_norm();
        const show = () => {
            const [first] = streams;
            slider.block_signal_handler(moved);
            slider.value = first.is_muted ? 0 : Math.min(1, first.volume / max);
            slider.unblock_signal_handler(moved);
            mute.opacity = first.is_muted ? 90 : 255;
        };
        const moved = slider.connect('notify::value', () => {
            for (const stream of streams) {
                stream.volume = Math.round(slider.value * max);
                stream.push_volume();
                if (stream.is_muted !== (slider.value === 0)) stream.change_is_muted(slider.value === 0);
            }
        });
        mute.connect('clicked', () => {
            const to = !streams[0].is_muted;
            for (const stream of streams) stream.change_is_muted(to);
        });
        hint(mute, () => (streams[0].is_muted ? `Sound of ${name} on` : `Mute ${name}`));
        const ids = [['notify::volume', show], ['notify::is-muted', show]].map(([signal, f]) => streams[0].connect(signal, f));
        this._apps.addMenuItem(item);
        this._rows.set(name, {item, streams, ids});
        show();
    }

    // for Claude (`aiw level app NAME 40` and the line under the apps); false when that app plays nothing now
    setLevel(name, level) {
        const row = this._rows.get(name) ?? [...this._rows].find(([n]) => n.toLowerCase().includes(name.toLowerCase()))?.[1];
        if (!row || !name) return false;
        for (const stream of row.streams) {
            stream.volume = Math.round(level / 100 * this._mixer.get_vol_max_norm());
            stream.push_volume();
            if (stream.is_muted !== (level === 0)) stream.change_is_muted(level === 0);
        }
        return true;
    }

    syncAI() { this._line?.sync(); }

    _drop(name) {
        const {item, streams, ids} = this._rows.get(name);
        this._rows.delete(name);
        for (const id of ids) streams[0].disconnect(id);
        item.active = false;
        item.destroy();
    }

    destroy() {
        if (this._timer) GLib.source_remove(this._timer);
        this._timer = 0;
        if (!this._output) return;
        for (const id of this._ids) this._mixer.disconnect(id);
        this._output.menu.disconnect(this._openId);
        for (const name of [...this._rows.keys()]) this._drop(name);
        this._section.destroy();
        unhint(this._output._menuButton);
        delete this._output._sync;
        this._output._sync();
        this._output = null;
    }
}

// ------------------------------------------------------------------ how the PC is doing, and what makes it slow
const GB = 1024 ** 3, MB = 1024 ** 2;
const size = bytes => (bytes >= GB ? `${(bytes / GB).toFixed(1)} GB` : `${Math.round(bytes / MB)} MB`);
const speed = bytes => (bytes >= MB ? `${(bytes / MB).toFixed(1)} MB/s` : `${Math.round(bytes / 1024)} KB/s`);
const APPS = 6, FORCE_AFTER_S = 6;

export class SystemMonitor {
    constructor(ext) {
        this._closing = new Map();  // app → when its Close was clicked
        const menu = quickSettings()?.menu;
        if (!menu) return;
        this._menu = menu;
        this._tile = new QuickSettings.QuickMenuToggle({title: 'System', subtitle: 'How this PC is doing',
            iconName: 'computer-symbolic', toggleMode: false});
        this._tile.connect('clicked', () => this._tile.menu.open());
        hint(this._tile, 'Processor, memory, heat, internet speed, and what uses the most');
        this._tile.menu.setHeader('computer-symbolic', 'System');
        this._facts = {};
        for (const [id, title] of [['cpu', 'Processor'], ['memory', 'Memory'], ['heat', 'Heat'], ['net', 'Internet']]) {
            const item = new PopupMenu.PopupBaseMenuItem({activate: false, hover: false, can_focus: false});
            const box = new St.BoxLayout({vertical: true, x_expand: true, style_class: 'aiw-fact'});
            const line = new St.BoxLayout();
            const value = new St.Label({text: '…'});
            line.add_child(new St.Label({text: title, x_expand: true}));
            line.add_child(value);
            box.add_child(line);
            let bar = null;
            if (id !== 'net') {
                const track = new St.Widget({style_class: 'aiw-bar', x_expand: true, layout_manager: new Clutter.BinLayout()});
                bar = new St.Widget({style_class: 'aiw-bar-fill', x_expand: true, x_align: Clutter.ActorAlign.START, y_expand: true});
                track.add_child(bar);
                bar._track = track;
                box.add_child(track);
            }
            item.add_child(box);
            this._tile.menu.addMenuItem(item);
            this._facts[id] = {item, value, bar};
        }
        this._line = new AskLine(ext, {key: 'aisystem', task: 'slow', button: 'What makes it slow?',
            words: 'Claude looks at these numbers and says in simple words what is going on',
            data: () => this._numbers(), done: ({text}) => text});
        this._tile.menu.addMenuItem(this._line.item);
        this._tile.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem('Open apps, the heaviest first'));
        this._apps = new PopupMenu.PopupMenuSection();
        this._tile.menu.addMenuItem(this._apps);
        this._tile.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this._tile.menu.addAction('Storage and startup apps', () => ext.openHome('health', 'storage'));
        menu.addItem(this._tile);
        // it looks only while the Control Center is open
        this._openId = menu.connect('open-state-changed', (_m, open) => (open ? this._start() : this._stop()));
        if (menu.isOpen) this._start();
    }

    _start() {
        if (this._proc) return;
        try {
            this._proc = Gio.Subprocess.new(['python3', LIVE], Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
        } catch (e) {
            console.error(`AI Workspace: system monitor: ${e.message}`);
            return;
        }
        this._cancel = new Gio.Cancellable();
        this._read(new Gio.DataInputStream({base_stream: this._proc.get_stdout_pipe()}), this._cancel);
    }

    _read(stream, cancel) {
        stream.read_line_async(GLib.PRIORITY_DEFAULT, cancel, (s, res) => {
            try {
                const [line] = s.read_line_finish_utf8(res);
                if (line === null || cancel.is_cancelled()) return;
                this._show(JSON.parse(line));
                this._read(stream, cancel);
            } catch (e) {
                if (!cancel.is_cancelled()) console.error(`AI Workspace: system monitor: ${e.message}`);
            }
        });
    }

    _numbers() {
        const now = this._now;
        if (!now) return null;
        return {cpu: now.cpu, memory: `${size(now.memory[0])} of ${size(now.memory[1])}`, heat: now.heat ? `${now.heat} °C` : '',
            apps: this._weigh(now.procs).slice(0, 8).map(({app, cpu, memory}) => ({name: app.get_name(), cpu: Math.round(cpu), memory: size(memory)}))};
    }

    syncAI() { this._line?.sync(); }

    _stop() {
        this._line?.reset();
        this._now = null;
        this._cancel?.cancel();
        this._proc?.force_exit();
        this._proc = null;
        this._closing.clear();
    }

    _set(id, text, part = null) {
        const {item, value, bar} = this._facts[id];
        item.visible = text !== null;
        if (text === null) return;
        if (value.text !== text) value.text = text;
        if (bar) {
            bar.width = Math.round(bar._track.width * Math.max(0, Math.min(1, part)));
            const high = part > 0.85;
            if (bar._high !== high) bar.set_style(high ? 'background-color: #ff6b5e;' : null);
            bar._high = high;
        }
    }

    _show(now) {
        this._now = now;
        this._tile.subtitle = now.heat ? `${now.cpu}%  ·  ${now.heat} °C` : `CPU ${now.cpu}%`;
        this._set('cpu', `${now.cpu}%`, now.cpu / 100);
        this._set('memory', `${size(now.memory[0])} of ${size(now.memory[1])}`, now.memory[0] / now.memory[1]);
        this._set('heat', now.heat ? `${now.heat} °C` : null, now.heat / 100);
        this._set('net', `↓ ${speed(now.net[0])}   ↑ ${speed(now.net[1])}`);
        if (this._tile.menu.isOpen) this._showApps(now.procs);
    }

    // an app and all the helper processes it started
    _weigh(procs) {
        const children = new Map();
        for (const [pid, [parent]] of Object.entries(procs)) {
            if (!children.has(parent)) children.set(parent, []);
            children.get(parent).push(Number(pid));
        }
        const apps = [];
        for (const app of Shell.AppSystem.get_default().get_running()) {
            const seen = new Set();
            const todo = app.get_pids();
            let cpu = 0, memory = 0;
            while (todo.length) {
                const pid = todo.pop();
                if (seen.has(pid) || !procs[pid]) continue;
                seen.add(pid);
                cpu += procs[pid][1];
                memory += procs[pid][2];
                todo.push(...children.get(pid) ?? []);
            }
            if (seen.size) apps.push({app, cpu, memory, pids: app.get_pids()});
        }
        // GNOME's own order of weight: memory, and the processor counts more
        return apps.sort((a, b) => b.memory / GB + b.cpu / 10 - a.memory / GB - a.cpu / 10);
    }

    _showApps(procs) {
        const shown = this._weigh(procs).slice(0, APPS);
        // the same apps as before: only the numbers change, so a click never lands on another app
        if (!this._list || this._list.length !== shown.length || shown.some(s => !this._list.some(r => r.app === s.app))) {
            removeItems(this._apps);
            this._list = shown.map(s => this._row(s));
        }
        const at = GLib.get_monotonic_time() / 1e6;
        for (const row of this._list) {
            const s = shown.find(x => x.app === row.app);
            row.pids = s.pids;
            const words = `${Math.round(s.cpu)}%  ·  ${size(s.memory)}`;
            if (row.value.text !== words) row.value.text = words;
            const asked = this._closing.get(row.app);
            const label = !asked ? 'Close' : at - asked > FORCE_AFTER_S ? 'Force close' : 'Closing…';
            if (row.button.label !== label) row.button.label = label;
        }
        if (!shown.length && !this._apps.numMenuItems) this._apps.addMenuItem(new PopupMenu.PopupMenuItem('No app is open', {reactive: false}));
    }

    _row({app, pids}) {
        const item = new PopupMenu.PopupBaseMenuItem({activate: false, can_focus: false});
        const row = {app, pids};
        const name = new St.Label({text: app.get_name(), x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        name.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        row.value = new St.Label({y_align: Clutter.ActorAlign.CENTER, style_class: 'aiw-app-uses'});
        row.button = new St.Button({label: 'Close', style_class: 'aiw-app-close', can_focus: true});
        hint(row.button, () => (row.button.label === 'Force close' ? 'Stops it now. What isn’t saved is lost.'
            : 'Asks the app to close, like its own × button'));
        row.button.connect('clicked', () => {
            if (row.button.label === 'Force close') {
                for (const pid of row.pids) Gio.Subprocess.new(['kill', '-KILL', `${pid}`], Gio.SubprocessFlags.STDERR_SILENCE);
            } else if (row.button.label === 'Close') {
                this._closing.set(app, GLib.get_monotonic_time() / 1e6);
                row.button.label = 'Closing…';
                app.request_quit();
            }
        });
        item.add_child(app.create_icon_texture(20));
        item.add_child(name);
        item.add_child(row.value);
        item.add_child(row.button);
        this._apps.addMenuItem(item);
        return row;
    }

    destroy() {
        if (!this._menu) return;
        this._menu.disconnect(this._openId);
        this._stop();
        this._tile.menu.destroy();  // GNOME leaves it behind with the tile gone
        this._tile.destroy();
        this._menu = null;
    }
}

// ------------------------------------------------------------------ modes: many things at once, and back again
const POWER = ['net.hadess.PowerProfiles', '/net/hadess/PowerProfiles', 'net.hadess.PowerProfiles', 'ActiveProfile'];
const SCREEN = ['org.gnome.SettingsDaemon.Power', '/org/gnome/SettingsDaemon/Power', 'org.gnome.SettingsDaemon.Power.Screen', 'Brightness'];

function getProperty(bus, [name, path, iface, property], done) {
    bus.call(name, path, 'org.freedesktop.DBus.Properties', 'Get', new GLib.Variant('(ss)', [iface, property]), null,
        Gio.DBusCallFlags.NONE, 3000, null, (b, res) => {
            let value = null;
            try {
                [value] = b.call_finish(res).recursiveUnpack();
            } catch {}  // this PC has no such thing (no power profiles, a desktop screen)
            done(value);
        });
}

function setProperty(bus, [name, path, iface, property], value) {
    bus.call(name, path, 'org.freedesktop.DBus.Properties', 'Set', new GLib.Variant('(ssv)', [iface, property, value]), null,
        Gio.DBusCallFlags.NONE, 3000, null, null);
}

export class Modes {
    constructor(ext) {
        this._ext = ext;
        this._awake = 0;
        this._levels = 0;
        // {id, old: [[schema, key, the value before, the value of the mode]], volume, brightness, power: [before, mode's]}
        this._state = this._load();
        const panel = quickSettings();
        if (!panel) return;
        this._indicator = new QuickSettings.SystemIndicator();
        this._icon = this._indicator._addIndicator();
        this._tile = new QuickSettings.QuickMenuToggle({title: 'Mode', iconName: 'emblem-default-symbolic', toggleMode: false});
        this._tile.menu.setHeader('emblem-default-symbolic', 'Mode', 'Everything goes back when you turn it off');
        this._tile.connect('clicked', () => (this._state ? this.set('off') : this._tile.menu.open()));
        hint(this._tile, () => (this._state ? 'Turn the mode off: everything goes back' : 'Work, Movie, Game or Sleep'));
        this._items = new Map();
        this._list = new PopupMenu.PopupMenuSection();
        this._tile.menu.addMenuItem(this._list);
        this._line = new AskLine(ext, {key: 'aimodes', task: 'mode', write: 'A mode for studying at night…', button: 'Make it',
            words: 'Claude makes a new mode from your words. Settings › Tools takes it away again.',
            data: wish => ({wish, save: true}),
            done: ({id, mode}) => {
                this._fill();
                this.set(id);
                return `${mode.name} is on. ${mode.about}`;
            }});
        this._tile.menu.addMenuItem(this._line.item);
        this._tile.menu.connect('open-state-changed', (_m, open) => (open ? this._fill() : this._line.reset()));
        this._fill();
        panel.menu.addItem(this._tile);
        panel._indicators.insert_child_at_index(this._indicator, 0);
        this._sync();
    }

    syncAI() { this._line?.sync(); }

    // Claude's own modes come and go
    _fill() {
        const modes = allModes(), now = JSON.stringify(modes);
        if (this._filled === now) return;
        this._filled = now;
        removeItems(this._list);
        this._items.clear();
        for (const mode of modes) {
            const item = new PopupMenu.PopupImageMenuItem(mode.name, mode.icon);
            item.connect('activate', () => this.set(this._state?.id === mode.id ? 'off' : mode.id));
            hint(item, mode.about);
            item.setOrnament(mode.id === this._state?.id ? PopupMenu.Ornament.CHECK : PopupMenu.Ornament.NONE);
            this._list.addMenuItem(item);
            this._items.set(mode.id, item);
        }
    }

    get id() { return this._state?.id ?? 'off'; }
    get calm() { return !!this._mode()?.calm; }

    _mode() { return allModes().find(m => m.id === this._state?.id) ?? null; }

    _load() {
        try {
            const state = JSON.parse(new TextDecoder().decode(GLib.file_get_contents(MODE_FILE)[1]));
            return typeof state.id === 'string' && Array.isArray(state.old) ? state : null;
        } catch {
            return null;
        }
    }

    _save() {
        try {
            if (this._state) GLib.file_set_contents(MODE_FILE, JSON.stringify(this._state));
            else GLib.unlink(MODE_FILE);
        } catch (e) {
            console.error(`AI Workspace: mode: ${e.message}`);
        }
    }

    set(id) {
        if (id === this.id) return;
        const mode = allModes().find(m => m.id === id);
        if (!mode && id !== 'off') return;
        this._leave();
        if (mode) this._enter(mode);
        this._save();
        this._sync();
    }

    _enter(mode) {
        const state = this._state = {id: mode.id, old: []};
        for (const [schema_id, key, value] of mode.settings) {
            if (!Gio.SettingsSchemaSource.get_default().lookup(schema_id, true)?.has_key(key)) continue;
            const settings = new Gio.Settings({schema_id});
            state.old.push([schema_id, key, settings.get_boolean(key), value]);
            settings.set_boolean(key, value);
        }
        const sink = Volume.getMixerControl().get_default_sink();
        if (mode.volume !== undefined && sink) {
            const max = Volume.getMixerControl().get_vol_max_norm(), now = Math.round(sink.volume / max * 100);
            if (now > mode.volume) {
                state.volume = [now, mode.volume];
                this._volume(mode.volume);
            }
        }
        const work = ++this._levels;  // another mode was chosen before the answer came: leave it
        const still = () => work === this._levels && this._state === state;
        if (mode.brightness) {
            getProperty(Gio.DBus.session, SCREEN, now => {
                if (now === null || now <= mode.brightness || !still()) return;
                state.brightness = [now, mode.brightness];
                setProperty(Gio.DBus.session, SCREEN, new GLib.Variant('i', mode.brightness));
                this._save();
            });
        }
        if (mode.power) {
            getProperty(Gio.DBus.system, POWER, now => {
                if (!now || now === mode.power || !still()) return;
                state.power = [now, mode.power];
                setProperty(Gio.DBus.system, POWER, new GLib.Variant('s', mode.power));
                this._save();
            });
        }
    }

    // back to how it was; what the person changed meanwhile stays
    _leave() {
        const state = this._state;
        this._state = null;
        this._levels++;
        if (!state) return;
        for (const [schema_id, key, before, during] of state.old) {
            if (!Gio.SettingsSchemaSource.get_default().lookup(schema_id, true)?.has_key(key)) continue;
            const settings = new Gio.Settings({schema_id});
            if (settings.get_boolean(key) === during) settings.set_boolean(key, before);
        }
        const mixer = Volume.getMixerControl(), sink = mixer.get_default_sink();
        if (state.volume && sink && Math.abs(sink.volume / mixer.get_vol_max_norm() * 100 - state.volume[1]) < 2) this._volume(state.volume[0]);
        for (const [bus, where, type, change] of [[Gio.DBus.session, SCREEN, 'i', state.brightness], [Gio.DBus.system, POWER, 's', state.power]]) {
            if (!change) continue;
            getProperty(bus, where, now => {
                const same = type === 'i' ? Math.abs(now - change[1]) < 3 : now === change[1];
                if (now !== null && same) setProperty(bus, where, new GLib.Variant(type, change[0]));
            });
        }
    }

    _volume(percent) {
        const mixer = Volume.getMixerControl(), sink = mixer.get_default_sink();
        sink.volume = Math.round(percent / 100 * mixer.get_vol_max_norm());
        sink.push_volume();
    }

    _sync() {
        const mode = this._mode();
        if (this._tile) {
            this._tile.checked = !!mode;
            this._tile.subtitle = mode?.name ?? 'Off';
            this._tile.iconName = mode?.icon ?? 'emblem-default-symbolic';
            this._icon.visible = !!mode;
            if (mode) this._icon.icon_name = mode.icon;
            for (const [id, item] of this._items) item.setOrnament(id === mode?.id ? PopupMenu.Ornament.CHECK : PopupMenu.Ornament.NONE);
        }
        this._keepAwake(!!mode?.awake);
    }

    // the screen stays on (8: don't call it idle), until the mode ends or the screen locks
    _keepAwake(on) {
        const work = ++this._awake;
        if (this._cookie) {
            this._session('Uninhibit', new GLib.Variant('(u)', [this._cookie]));
            this._cookie = 0;
        }
        if (!on) return;
        this._session('Inhibit', new GLib.Variant('(susu)', ['aiworkspace', 0, 'The mode keeps the screen on', 8]), ([cookie]) => {
            if (work === this._awake) this._cookie = cookie;
            else this._session('Uninhibit', new GLib.Variant('(u)', [cookie]));
        });
    }

    _session(method, args, done = null) {
        Gio.DBus.session.call('org.gnome.SessionManager', '/org/gnome/SessionManager', 'org.gnome.SessionManager', method, args, null,
            Gio.DBusCallFlags.NONE, 3000, null, (bus, res) => {
                try {
                    done?.(bus.call_finish(res).deepUnpack());
                } catch (e) {
                    console.log(`AI Workspace: mode: ${method}: ${e.message}`);
                }
            });
    }

    // locking the screen or logging out: the mode stays for when you are back. Turning Modes off ends it.
    destroy() {
        if (this._ext.conf.modes !== 'on') {
            this._leave();
            this._save();
        }
        this._keepAwake(false);
        this._levels++;
        this._tile?.menu.destroy();
        this._tile?.destroy();
        this._indicator?.destroy();
        this._tile = null;
    }
}
