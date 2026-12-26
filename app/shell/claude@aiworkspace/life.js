// Around the work, each a setting of its own and without Claude: the live capsule in the top bar (island), the big clock when
// nobody is there (standby), background sounds (sounds), the focus timer (focus) with eye breaks (eyebreaks), and how long
// each app is used (screentime). Nothing of it leaves this PC.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GnomeDesktop from 'gi://GnomeDesktop';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as QuickSettings from 'resource:///org/gnome/shell/ui/quickSettings.js';

import {lastWeather, persianDate} from './center.js';
import {hint} from './hint.js';
import {phoneCall} from './phonecalls.js';

const DATA = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace']);
const file = name => GLib.build_filenamev([DATA, name]);
const now = () => Date.now() / 1000;
const clock = s => `${s >= 3600 ? `${Math.floor(s / 3600)}:` : ''}${String(Math.floor(s / 60) % 60).padStart(s >= 3600 ? 2 : 1, '0')}:${String(Math.floor(s) % 60).padStart(2, '0')}`;

const readJson = (path, otherwise) => {
    try {
        return JSON.parse(new TextDecoder().decode(GLib.file_get_contents(path)[1])) ?? otherwise;
    } catch {
        return otherwise;
    }
};

const writeJson = (path, what) => {
    try {
        GLib.file_set_contents_full(path, JSON.stringify(what), GLib.FileSetContentsFlags.CONSISTENT, 0o600);
    } catch (e) {
        console.error(`AI Workspace: ${path}: ${e.message}`);
    }
};

const quick = () => Main.panel.statusArea.quickSettings;
const every = (seconds, run) => GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, seconds, () => (run() === false ? GLib.SOURCE_REMOVE : GLib.SOURCE_CONTINUE));
const fullscreen = () => Main.layoutManager.monitors.some((_m, i) => global.display.get_monitor_in_fullscreen(i));
const media = () => Main.panel.statusArea.dateMenu?._messageList?._mediaSection;
const players = () => [...media()?._players?.values() ?? []].filter(p => p._playerProxy && p.trackTitle);

// ------------------------------------------------------------------ the live capsule
const PARTIAL = /\.(part|crdownload|download|opdownload)$/i, DONE_S = 12;
const size = b => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b >= 1e6 ? `${Math.round(b / 1e6)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);

export class Island {
    constructor(ext) {
        this._ext = ext;
        this._button = new PanelMenu.Button(0.5, 'Now', false);
        this._button.add_style_class_name('aiw-island-button');
        const box = new St.BoxLayout({style_class: 'aiw-island', y_align: Clutter.ActorAlign.CENTER});
        this._icon = new St.Icon({icon_size: 14, y_align: Clutter.ActorAlign.CENTER});
        this._words = new St.Label({y_align: Clutter.ActorAlign.CENTER, style_class: 'aiw-island-words'});
        this._words.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        this._second = new St.Icon({icon_size: 12, y_align: Clutter.ActorAlign.CENTER, opacity: 170});
        for (const actor of [this._icon, this._words, this._second]) box.add_child(actor);
        this._button.add_child(box);
        this._button.hide();
        Main.panel.addToStatusArea('aiw-island', this._button, 1, 'center');
        this._players = new Map();
        const list = media()?._list;
        this._listIds = list ? ['child-added', 'child-removed'].map(s => list.connect(s, () => this._look())) : [];
        this._list = list;
        // downloads: what browsers write while they load
        const folder = GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DOWNLOAD);
        this._loads = new Map();   // path → {bytes, name}
        if (folder && folder !== GLib.get_home_dir()) {
            this._folder = Gio.File.new_for_path(folder);
            try {
                this._watch = this._folder.monitor_directory(Gio.FileMonitorFlags.WATCH_MOVES, null);
                this._watch.connect('changed', (_w, f, other, event) => this._file(f, other, event));
            } catch {}  // no such folder yet
        }
        // the timers of Clock
        this._clockFile = Gio.File.new_for_path(GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace', 'clock.json']));
        this._timers = [];
        this._clockWatch = this._clockFile.monitor_file(Gio.FileMonitorFlags.WATCH_MOVES, null);
        this._clockWatch.connect('changed', () => this._readClock());
        this._readClock(true);
        this._timer = 0;
        this._look();
    }

    _file(f, other, event) {
        const {RENAMED, DELETED, MOVED_OUT, MOVED_IN, CREATED, CHANGED} = Gio.FileMonitorEvent, path = f.get_path();
        if (PARTIAL.test(path)) {
            if (event === RENAMED) {
                this._loads.delete(path);
                if (other && !PARTIAL.test(other.get_path())) this._done(other);
            } else if (event === DELETED || event === MOVED_OUT) {
                this._loads.delete(path);
            } else if ([CREATED, CHANGED, MOVED_IN].includes(event) && !this._loads.has(path)) {
                this._loads.set(path, {bytes: 0, name: f.get_basename().replace(PARTIAL, '')});
                this._measure();
            }
            this.sync();
        } else if (event === RENAMED && other && PARTIAL.test(path)) {
            this._done(other);
        }
    }

    _done(f) {
        this._ready = {file: f, name: f.get_basename(), until: now() + DONE_S};
        this.sync();
    }

    _measure() {
        for (const [path, load] of this._loads) {
            Gio.File.new_for_path(path).query_info_async('standard::size', Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_LOW, null, (g, res) => {
                try {
                    load.bytes = g.query_info_finish(res).get_size();
                } catch {
                    this._loads.delete(path);
                }
            });
        }
    }

    _look() {
        const here = new Set(media()?._players?.values() ?? []);
        for (const [p, ids] of this._players) {
            if (here.has(p)) continue;
            ids.forEach(id => p.disconnect(id));
            this._players.delete(p);
        }
        for (const p of here) if (!this._players.has(p)) this._players.set(p, ['changed', 'closed'].map(s => p.connect(s, () => (s === 'closed' ? this._look() : this.sync()))));
        this.sync();
    }

    // what goes on, the most important first: {icon, words, about, keys: [[icon, words, run]]}
    _readClock(first = false) {
        this._clockFile.load_contents_async(null, (f, res) => {
            if (this._gone) return;
            try {
                this._timers = JSON.parse(new TextDecoder().decode(f.load_contents_finish(res)[1])).timers ?? [];
            } catch {
                this._timers = [];
            }
            if (!first || this._timers.length) this.sync();
        });
    }

    _items() {
        const ext = this._ext, list = [];
        const call = ext._part_phone?._state?.call;
        if (call && !['incoming', 'waiting'].includes(call.state)) list.push({icon: 'call-start-symbolic', words: call.since ? clock(Math.max(0, now() - call.since)) : 'Calling…', about: call.name || call.number || 'A call', moves: true,
            keys: [['call-stop-symbolic', 'Hang up', () => phoneCall('HangUp')]]});
        if (this._ready?.until > now()) list.push({icon: 'emblem-ok-symbolic', words: 'Downloaded', about: this._ready.name, moves: true,
            keys: [['x-office-document-symbolic', 'Open it', () => Gio.AppInfo.launch_default_for_uri(this._ready.file.get_uri(), global.create_app_launch_context(0, -1))],
                ['folder-open-symbolic', 'Show it in its folder', () => ext.spawn(['nautilus', '--select', this._ready.file.get_uri()])]]});
        const focus = ext._part_focus?.state;
        if (focus) list.push({icon: focus.phase === 'work' ? 'preferences-system-time-symbolic' : 'weather-clear-symbolic', words: clock(Math.max(0, Math.ceil(focus.end - now()))), about: focus.phase === 'work' ? 'Focus' : 'Break', moves: true,
            keys: [['media-skip-forward-symbolic', focus.phase === 'work' ? 'Break now' : 'Back to work now', () => ext._part_focus?.next()], ['media-playback-stop-symbolic', 'Stop', () => ext._part_focus?.stop()]]});
        const timer = ext._part_widgets?._state?.timer;
        if (timer && timer.end > now()) list.push({icon: 'alarm-symbolic', words: clock(Math.ceil(timer.end - now())), about: 'Timer', moves: true,
            keys: [['media-playback-stop-symbolic', 'Stop the timer', () => ext._part_widgets?._stopTimer()]]});
        for (const t of this._timers.filter(x => x.end > now())) list.push({icon: 'alarm-symbolic', words: clock(Math.ceil(t.end - now())), about: t.name || 'Timer', moves: true,
            keys: [['media-playback-stop-symbolic', 'Stop the timer', () => ext.runAiw(['alarm', 'remove', t.id])]]});
        const next = ext._part_plans?.next;
        if (next) list.push({icon: 'x-office-calendar-symbolic', words: next.text.length > 24 ? `${next.text.slice(0, 23)}…` : next.text, about: `${next.time}, in ${next.left} min`, slow: true,
            keys: [['object-select-symbolic', 'Done', () => ext._part_plans?.tick(next.id)]]});
        for (const load of this._loads.values()) list.push({icon: 'folder-download-symbolic', words: size(load.bytes), about: load.name, moves: true, keys: []});
        for (const p of players().filter(x => x.status === 'Playing')) list.push({icon: 'audio-x-generic-symbolic', words: p.trackTitle, about: p.trackArtists?.join(', ') || 'Playing',
            keys: [['media-skip-backward-symbolic', 'Back', () => p.previous()], ['media-playback-pause-symbolic', 'Pause', () => p.playPause()], ['media-skip-forward-symbolic', 'Next', () => p.next()]]});
        const sound = ext._part_sounds?.playing;
        if (sound) list.push({icon: 'weather-showers-symbolic', words: sound, about: 'Background sound', keys: [['media-playback-stop-symbolic', 'Stop', () => ext._part_sounds?.stop()]]});
        if (ext._part_locked?.isOpen) list.push({icon: 'changes-allow-symbolic', words: 'Locked folder open', about: 'Anyone here can read it now', keys: [['system-lock-screen-symbolic', 'Lock it', () => ext._part_locked?.lock()]]});
        if (ext._part_readaloud?.reading) list.push({icon: 'audio-speakers-symbolic', words: 'Reading', about: 'Read aloud', keys: [['media-playback-stop-symbolic', 'Stop', () => ext._part_readaloud?.stop()]]});
        for (const {what, app} of ext._part_sensors?.using ?? []) list.push({icon: what === 'camera' ? 'camera-web-symbolic' : 'audio-input-microphone-symbolic', words: app, about: `Uses the ${what}`,
            keys: [['security-high-symbolic', 'Who used it, and when', () => ext.openHome('privacy')]]});
        return list;
    }

    sync() {
        if (this._gone) return;
        const list = this._items(), first = list[0];
        this._button.visible = !!first;
        if (!first) {
            this._button.menu.close();
        } else {
            if (this._icon.icon_name !== first.icon) this._icon.icon_name = first.icon;
            if (this._words.text !== first.words) this._words.text = first.words;
            this._second.visible = list.length > 1;
            if (list.length > 1 && this._second.icon_name !== list[1].icon) this._second.icon_name = list[1].icon;
            this._button.accessible_name = `${first.about}: ${first.words}`;
        }
        if (first) this._refill(list);  // also while it is closed: GNOME does not open an empty menu
        // a clock runs only while something in it moves
        const moves = list.some(i => i.moves);
        if (moves && !this._timer) this._timer = every(1, () => this._second_());
        else if (!moves && this._timer) this._timer = GLib.source_remove(this._timer) && 0;
    }

    _second_() {
        if (this._loads.size) this._measure();
        const id = this._timer;
        this._timer = 0;
        this.sync();
        if (this._timer) {  // sync() started another one: this one goes on in its place
            GLib.source_remove(this._timer);
            this._timer = id;
            return true;
        }
        return false;
    }

    _refill(list) {
        const shape = list.map(i => i.about + i.keys.length + i.icon).join('|');
        if (shape === this._shape) {
            this._rows.forEach((row, i) => (row.text !== list[i].words) && (row.text = list[i].words));
            return;
        }
        this._shape = shape;
        this._button.menu.removeAll();
        this._rows = list.map(({icon, words, about, keys}, i) => {
            const item = new PopupMenu.PopupBaseMenuItem({reactive: false, style_class: 'aiw-island-row'});
            item.add_child(new St.Icon({icon_name: icon, icon_size: 22, y_align: Clutter.ActorAlign.CENTER}));
            const text = new St.BoxLayout({vertical: true, x_expand: true, y_align: Clutter.ActorAlign.CENTER, style_class: 'aiw-island-text'});
            const big = new St.Label({text: words, style_class: 'aiw-widget-big'}), small = new St.Label({text: about, style_class: 'aiw-widget-small'});
            for (const l of [big, small]) {
                l.clutter_text.ellipsize = Pango.EllipsizeMode.END;
                text.add_child(l);
            }
            item.add_child(text);
            keys.forEach(([icon_name, name], n) => {
                const b = new St.Button({style_class: 'aiw-round', can_focus: true, accessible_name: name, child: new St.Icon({icon_name, icon_size: 16}), y_align: Clutter.ActorAlign.CENTER});
                b.connect('clicked', () => {
                    this._items()[i]?.keys[n]?.[2]();
                    this.sync();
                });
                item.add_child(hint(b, name));
            });
            this._button.menu.addMenuItem(item);
            item.remove_style_pseudo_class('insensitive');  // nothing in it is off, only the row itself is no button
            return big;
        });
    }

    destroy() {
        this._gone = true;
        if (this._timer) GLib.source_remove(this._timer);
        this._watch?.cancel();
        this._clockWatch.cancel();
        this._listIds.forEach(id => this._list.disconnect(id));
        for (const [p, ids] of this._players) ids.forEach(id => p.disconnect(id));
        this._button.destroy();
    }
}

// ------------------------------------------------------------------ the big clock when nobody is there
const AWAY_MS = 3 * 60 * 1000;

export class Standby {
    constructor(ext) {
        this._ext = ext;
        this._monitor = global.backend.get_core_idle_monitor();
        this._id = this._monitor.add_idle_watch(AWAY_MS, () => this._away());
    }

    // not while a film runs, or anything else keeps the screen on by itself
    _away() {
        if (fullscreen() || Main.sessionMode.isLocked || Main.overview.visible) return;
        if (this._ext._part_awake?.on || players().some(p => p.status === 'Playing' && !/firefox|chrom|brave|edge|vlc|mpv|totem|aiworkspace_player|celluloid|video/i.test(p._busName ?? ''))) {
            this.show();
            return;
        }
        Gio.DBus.session.call('org.gnome.SessionManager', '/org/gnome/SessionManager', 'org.gnome.SessionManager', 'IsInhibited', new GLib.Variant('(u)', [8]), null,
            Gio.DBusCallFlags.NONE, 2000, null, (bus, res) => {
                let kept = false;
                try {
                    [kept] = bus.call_finish(res).deepUnpack();
                } catch {}
                if (!kept && !this._gone && this._monitor.get_idletime() >= AWAY_MS - 1000) this.show();
            });
    }

    show() {
        if (this._cover || this._gone) return;
        const cover = this._cover = new St.Widget({style_class: 'aiw-standby', reactive: true, x: 0, y: 0, width: global.stage.width, height: global.stage.height, opacity: 0,
            layout_manager: new Clutter.FixedLayout()});
        const card = this._card = new St.BoxLayout({vertical: true, style_class: 'aiw-standby-card'});
        const line = style => {
            const l = new St.Label({style_class: style, x_align: Clutter.ActorAlign.CENTER});
            card.add_child(l);
            return l;
        };
        this._time = line('aiw-standby-time');
        this._date = line('aiw-standby-date');
        this._persian = line('aiw-standby-small');
        this._rest = line('aiw-standby-small');
        this._music = line('aiw-standby-music');
        this._music.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        cover.add_child(card);
        Main.layoutManager.addTopChrome(cover);
        this._wall = new GnomeDesktop.WallClock();
        this._wallId = this._wall.connect('notify::clock', () => this._sync());
        this._sync();
        // the first touch only wakes it; by then the pointer may still move from the click that asked for it
        this._start = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 700, () => {
            this._start = 0;
            this._backId = this._monitor.add_user_active_watch(() => {
                this._backId = 0;
                this.hide();
            });
            return GLib.SOURCE_REMOVE;
        });
        for (const signal of ['button-press-event', 'key-press-event', 'touch-event']) cover.connect(signal, () => {
            this.hide();
            return Clutter.EVENT_STOP;
        });
        cover.ease({opacity: 255, duration: 600, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
    }

    _sync() {
        const t = GLib.DateTime.new_now_local(), twelve = this._ext._interface?.get_string('clock-format') === '12h', w = lastWeather();
        this._time.text = t.format(twelve ? '%-I:%M' : '%H:%M');
        this._date.text = t.format('%A, %-d %B');
        this._persian.text = persianDate();
        this._rest.text = w ? `${Math.round(w.temp)}°  ${w.city}   ${w.words}` : '';
        this._rest.visible = !!w;
        const p = players().find(x => x.status === 'Playing');
        this._music.text = p ? [p.trackTitle, p.trackArtists?.join(', ')].filter(Boolean).join('  ·  ') : '';
        this._music.visible = !!p;
        // a little to the side each minute: nothing stays burned into the screen
        const m = Main.layoutManager.primaryMonitor, [, cw] = this._card.get_preferred_width(-1), [, ch] = this._card.get_preferred_height(-1), n = t.get_minute();
        this._card.set_position(Math.round(m.x + (m.width - cw) / 2 + Math.sin(n) * 24), Math.round(m.y + (m.height - ch) / 2 + Math.cos(n * 1.7) * 18));
    }

    hide(at_once = false) {
        const cover = this._cover;
        this._cover = null;
        if (this._start) GLib.source_remove(this._start);
        if (this._backId) this._monitor.remove_watch(this._backId);
        this._start = this._backId = 0;
        if (!cover) return;
        this._wall.disconnect(this._wallId);
        this._wall = null;
        cover.reactive = false;
        if (at_once) cover.destroy();
        else cover.ease({opacity: 0, duration: 250, onStopped: () => cover.destroy()});
    }

    destroy() {
        this._gone = true;
        this.hide(true);
        this._monitor.remove_watch(this._id);
    }
}

// ------------------------------------------------------------------ background sounds
const SOUNDS = [['rain', 'Rain', 'weather-showers-symbolic'], ['sea', 'Sea', 'weather-windy-symbolic'], ['wind', 'Wind', 'weather-windy-symbolic'], ['fire', 'Fire', 'weather-clear-symbolic'], ['cafe', 'Café', 'user-available-symbolic']];

export class Sounds {
    constructor(ext) {
        this._ext = ext;
        const tile = this._tile = new QuickSettings.QuickMenuToggle({title: 'Background sound', iconName: 'weather-showers-symbolic', toggleMode: false});
        tile.menu.setHeader('weather-showers-symbolic', 'Background sound', 'Made on this PC. Its loudness: Volume › Apps');
        this._items = new Map(SOUNDS.map(([id, name]) => {
            const item = new PopupMenu.PopupMenuItem(name);
            item.connect('activate', () => (this._id === id ? this.stop() : this.play(id)));
            tile.menu.addMenuItem(item);
            return [id, item];
        }));
        tile.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this._later = new PopupMenu.PopupMenuItem('Stop in an hour');
        this._later.connect('activate', () => {
            if (this._timer) this._timer = GLib.source_remove(this._timer) && 0;
            else this._timer = every(3600, () => {
                this._timer = 0;
                this.stop();
                return false;
            });
            this._sync();
        });
        tile.menu.addMenuItem(this._later);
        tile.connect('clicked', () => (this._id ? this.stop() : this.play(readJson(file('sound.json'), {}).last ?? 'rain')));
        hint(tile, () => (this._id ? 'Click to stop' : 'Rain, sea, wind, fire or a café, to work or sleep'));
        quick().menu.addItem(tile);
        this._sync();
    }

    get playing() { return SOUNDS.find(([id]) => id === this._id)?.[1] ?? null; }

    play(id) {
        if (!this._items.has(id)) return;
        this._kill();
        try {
            this._proc = Gio.Subprocess.new(['/usr/bin/python3', '-I', GLib.build_filenamev([DATA, 'app', 'system', 'sounds.py']), id],
                Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE);
        } catch (e) {
            Main.notify('Background sound', e.message);
            return;
        }
        const proc = this._proc;
        proc.wait_async(null, () => {
            if (this._proc !== proc) return;
            this._proc = this._id = null;
            this._sync();
        });
        this._id = id;
        writeJson(file('sound.json'), {last: id});
        this._sync();
    }

    stop() {
        this._kill();
        if (this._timer) this._timer = GLib.source_remove(this._timer) && 0;
        this._sync();
    }

    _kill() {
        const proc = this._proc;
        this._proc = this._id = null;
        proc?.force_exit();
    }

    _sync() {
        if (this._gone) return;
        this._tile.checked = !!this._id;
        this._tile.subtitle = this.playing;
        for (const [id, item] of this._items) item.setOrnament(id === this._id ? PopupMenu.Ornament.CHECK : PopupMenu.Ornament.NONE);
        this._later.setOrnament(this._timer ? PopupMenu.Ornament.CHECK : PopupMenu.Ornament.NONE);
        this._later.sensitive = !!this._id;
        this._ext._part_island?.sync();
        this._ext._cc?.refresh();
    }

    destroy() {
        this.stop();
        this._gone = true;
        this._tile.menu.destroy();
        this._tile.destroy();
    }
}

// ------------------------------------------------------------------ a small card at the top that goes by itself
class Card {
    constructor(ext, {icon, title, words, seconds, button, done}) {
        this._done = done;
        const card = this.actor = new St.BoxLayout({style_class: `aiw-popup aiw-phone aiw-break${ext.isLight() ? ' aiw-light' : ''}`, reactive: true, opacity: 0});
        card.add_child(new St.Icon({icon_name: icon, icon_size: 28, y_align: Clutter.ActorAlign.CENTER}));
        const text = new St.BoxLayout({vertical: true, x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        text.add_child(new St.Label({text: title, style_class: 'aiw-phone-who'}));
        const small = new St.Label({text: words, style_class: 'aiw-phone-about'});
        text.add_child(small);
        card.add_child(text);
        const left = new St.Label({style_class: 'aiw-break-left', y_align: Clutter.ActorAlign.CENTER, text: seconds < 100 ? `${seconds}` : ''});
        card.add_child(left);
        const b = new St.Button({label: button, style_class: 'aiw-group-button', can_focus: true, y_align: Clutter.ActorAlign.CENTER});
        b.connect('clicked', () => this.close());
        card.add_child(b);
        Main.layoutManager.addTopChrome(card);
        const area = Main.layoutManager.getWorkAreaForMonitor(Main.layoutManager.primaryIndex), [, w] = card.get_preferred_width(-1);
        card.set_position(Math.round(area.x + (area.width - w) / 2), area.y + 14);
        card.ease({opacity: 255, duration: 200});
        const end = now() + seconds;
        this._timer = every(1, () => {
            const s = Math.ceil(end - now());
            if (s <= 0) {
                this._timer = 0;
                this.close();
                return false;
            }
            if (seconds < 100) left.text = `${s}`;
            return true;
        });
    }

    close(quiet = false) {
        if (!this.actor) return;
        if (this._timer) GLib.source_remove(this._timer);
        const card = this.actor;
        this.actor = null;
        card.reactive = false;
        if (quiet) card.destroy();
        else card.ease({opacity: 0, duration: 200, onStopped: () => card.destroy()});
        if (!quiet) this._done?.();
    }
}

// ------------------------------------------------------------------ focus: work, a break, work…
const FOCUS = file('focus.json'), PLANS = [[25, 5], [50, 10], [90, 15]];

export class Focus {
    constructor(ext) {
        this._ext = ext;
        this._notify = new Gio.Settings({schema_id: 'org.gnome.desktop.notifications'});
        const tile = this._tile = new QuickSettings.QuickMenuToggle({title: 'Focus timer', iconName: 'preferences-system-time-symbolic', toggleMode: false});
        tile.menu.setHeader('preferences-system-time-symbolic', 'Focus timer', 'No pop-ups while you work, then a break');
        for (const [work, rest] of PLANS) tile.menu.addAction(`${work} minutes, then ${rest} of rest`, () => this.start(work, rest));
        tile.connect('clicked', () => (this.state ? this.stop() : this.start(...readJson(file('focus-plan.json'), PLANS[0]))));
        hint(tile, () => (this.state ? 'Click to stop' : 'Work for a while without pop-ups, then a break'));
        quick().menu.addItem(tile);
        // it goes on over the lock screen; after a log-out, only what it changed goes back
        const kept = readJson(FOCUS, null);
        this.state = null;
        if (kept) {
            this.state = kept;
            if (now() - kept.end > 60) this.stop();
            else this._run();
        }
        this._sync();
    }

    start(work, rest) {
        writeJson(file('focus-plan.json'), [work, rest]);
        const popups = this.state ? this.state.popups : this._notify.get_boolean('show-banners');
        this.state = {work, rest, popups, round: 1, phase: 'work', end: now() + work * 60};
        this._begin();
    }

    // the next part now: a break, or work again
    next() {
        const s = this.state;
        if (!s) return;
        if (s.phase === 'work') Object.assign(s, {phase: 'rest', end: now() + s.rest * 60});
        else Object.assign(s, {phase: 'work', end: now() + s.work * 60, round: s.round + 1});
        this._begin();
    }

    _begin() {
        const s = this.state;
        this._notify.set_boolean('show-banners', s.phase === 'work' ? false : s.popups);
        this._card?.close(true);
        this._card = s.phase === 'rest' ? new Card(this._ext, {icon: 'weather-clear-symbolic', title: 'Time for a break', words: `${s.rest} minutes. Stand up, drink some water.`, seconds: 15, button: 'OK'}) : s.round > 1
            ? new Card(this._ext, {icon: 'preferences-system-time-symbolic', title: 'Back to work', words: `Round ${s.round}, ${s.work} minutes`, seconds: 8, button: 'OK'}) : null;
        if (s.phase === 'rest' || s.round > 1) global.display.get_sound_player().play_from_theme('complete', 'Focus timer', null);
        writeJson(FOCUS, s);
        this._run();
        this._sync();
    }

    _run() {
        if (this._timer) GLib.source_remove(this._timer);
        this._timer = every(Math.max(1, Math.ceil(this.state.end - now())), () => {
            this._timer = 0;
            this.next();
            return false;
        });
    }

    stop() {
        if (!this.state) return;
        this._notify.set_boolean('show-banners', this.state.popups);
        this.state = null;
        this._card?.close(true);
        GLib.unlink(FOCUS);
        if (this._timer) this._timer = GLib.source_remove(this._timer) && 0;
        this._sync();
    }

    _sync() {
        if (this._gone) return;
        const s = this.state;
        this._tile.checked = !!s;
        this._tile.subtitle = !s ? null : `${s.phase === 'work' ? 'Work' : 'Break'} until ${GLib.DateTime.new_from_unix_local(s.end).format('%H:%M')}`;
        this._ext._part_island?.sync();
        this._ext._cc?.refresh();
    }

    destroy() {
        if (!Main.sessionMode.isLocked) this.stop();
        this._gone = true;
        if (this._timer) GLib.source_remove(this._timer);
        this._card?.close(true);
        this._tile.menu.destroy();
        this._tile.destroy();
    }
}

// every 20 minutes of work at the screen: 20 seconds for the eyes
export class EyeBreaks {
    constructor(ext) {
        this._ext = ext;
        this._used = 0;
        this._timer = every(60, () => {
            const idle = global.backend.get_core_idle_monitor().get_idletime();
            if (idle > 3 * 60e3) this._used = 0;  // that was a break
            else this._used++;
            if (this._used >= 20 && !fullscreen()) this.show();
            return true;
        });
    }

    show() {
        this._used = 0;
        this._card?.close(true);
        this._card = new Card(this._ext, {icon: 'view-reveal-symbolic', title: 'Rest your eyes', words: 'Look at something far away, about 6 metres', seconds: 20, button: 'Skip'});
    }

    destroy() {
        GLib.source_remove(this._timer);
        this._card?.close(true);
    }
}

// ------------------------------------------------------------------ how long each app is used
const TIMES = file('screentime.json'), KEEP_DAYS = 60, IDLE_MS = 2 * 60e3;
const today = () => GLib.DateTime.new_now_local().format('%Y-%m-%d');

export class ScreenTime {
    constructor() {
        this._monitor = global.backend.get_core_idle_monitor();
        this._tracker = Shell.WindowTracker.get_default();
        this._id = this._tracker.connect('notify::focus-app', () => this._count());
        this._since = now();
        this._app = this._tracker.focus_app;
        this._new = new Map();
        this._timer = every(60, () => {
            this._count();
            this._save();
            return true;
        });
    }

    _count() {
        // nobody was there: only the time before that counts (a film in full screen is watched)
        const idle = this._monitor.get_idletime() / 1000, away = idle > IDLE_MS / 1000 && !fullscreen() ? idle : 0;
        const s = Math.min(90, Math.max(0, now() - this._since - away)), id = this._app?.get_id();
        if (id && s > 0) this._new.set(id, (this._new.get(id) ?? 0) + s);
        this._since = now();
        this._app = this._tracker.focus_app;
    }

    _save() {
        if (![...this._new.values()].some(s => s >= 1)) return;
        const all = readJson(TIMES, {}), day = all[today()] ??= {};
        for (const [id, s] of this._new) day[id] = Math.round((day[id] ?? 0) + s);
        this._new.clear();
        for (const old of Object.keys(all).sort().slice(0, -KEEP_DAYS)) delete all[old];
        writeJson(TIMES, all);
    }

    destroy() {
        this._count();
        this._save();
        this._tracker.disconnect(this._id);
        GLib.source_remove(this._timer);
    }
}
