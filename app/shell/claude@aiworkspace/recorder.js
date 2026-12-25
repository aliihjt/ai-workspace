// Records the screen, as a small bar at the bottom: the whole screen, a part of it or one window; with your voice, the sound of the PC and
// you in a small circle. The picture comes from GNOME's own recorder, the sounds from PipeWire; media.py puts them together.
// Afterwards a card: cut it and add subtitles (app/files/studio.js), show it, send it, delete it. Works with Claude off.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';

import {AreaPicker} from './extras.js';
import {hint} from './hint.js';

const DATA = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace']);
const MEDIA = GLib.build_filenamev([DATA, 'app', 'files', 'media.py']), CAMERA = GLib.build_filenamev([DATA, 'app', 'files', 'camera.js']);
const KEEP = GLib.build_filenamev([DATA, 'recorder.json']), AIW = GLib.build_filenamev([GLib.get_home_dir(), '.local', 'bin', 'aiw']);
const CAST = ['org.gnome.Shell.Screencast', '/org/gnome/Shell/Screencast', 'org.gnome.Shell.Screencast'];
const STAY_S = 20, CIRCLE = /aiworkspace\.Camera/;
const clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s) % 60).padStart(2, '0')}`;

export class Recorder {
    constructor(ext) {
        this._ext = ext;
        this._want = {what: 'screen', mic: true, sound: true, camera: false};
        try {
            Object.assign(this._want, JSON.parse(new TextDecoder().decode(GLib.file_get_contents(KEEP)[1])));
        } catch {}
        this.since = 0;   // while it records: when it began
        this._window = null;
        this._windowId = global.display.connect('window-created', (_d, win) => this._place(win));
    }

    get on() { return !!this.since; }
    get words() { return clock(GLib.get_monotonic_time() / 1e6 - this.since); }

    toggle() {
        if (this.on) this.stop();
        else if (this._bar) this._close();
        else this.open();
    }

    // ---- before: what, and with what
    open() {
        this._close();
        const now = global.display.focus_window, w = this._want;
        if (!CIRCLE.test(now?.get_wm_class() ?? '')) this._window = now;
        const last = this._window;
        if (w.what === 'window' && !last) w.what = 'screen';
        const bar = this._bar = new St.BoxLayout({style_class: `aiw-shot aiw-recorder${this._ext.isLight() ? ' aiw-light' : ''}`, reactive: true});
        const add = (icon, words, run, on = false, label = null) => {
            const box = new St.BoxLayout();
            box.add_child(new St.Icon({icon_name: icon, icon_size: 18, y_align: Clutter.ActorAlign.CENTER}));
            if (label) box.add_child(new St.Label({text: label, y_align: Clutter.ActorAlign.CENTER, style_class: 'aiw-recorder-word'}));
            const b = new St.Button({style_class: `aiw-shot-button${label ? ' aiw-recorder-main' : ''}${on ? ' aiw-chosen' : ''}`, can_focus: true, accessible_name: words, child: box, toggle_mode: false});
            b.connect('clicked', run);
            bar.add_child(hint(b, words));
        };
        const gap = () => bar.add_child(new St.Widget({style_class: 'aiw-recorder-gap'}));
        const choose = change => () => {
            Object.assign(w, change);
            try {
                GLib.file_set_contents(KEEP, JSON.stringify(w));
            } catch {}
            this.open();
        };
        add('window-close-symbolic', 'Close', () => this._close());
        gap();
        add('video-display-symbolic', 'The whole screen', choose({what: 'screen'}), w.what === 'screen');
        add('zoom-fit-best-symbolic', 'A part of the screen: you draw a box', choose({what: 'area'}), w.what === 'area');
        if (last) add('window-symbolic', `Only “${(last.get_title() ?? 'this window').slice(0, 40)}”`, choose({what: 'window'}), w.what === 'window');
        gap();
        add('audio-input-microphone-symbolic', w.mic ? 'Your voice is recorded' : 'Your voice is not recorded', choose({mic: !w.mic}), w.mic);
        add('audio-speakers-symbolic', w.sound ? 'The sound of the PC is recorded' : 'The sound of the PC is not recorded', choose({sound: !w.sound}), w.sound);
        add('camera-web-symbolic', w.camera ? 'You are in a small circle, which you can move' : 'Without the camera', choose({camera: !w.camera}), w.camera);
        gap();
        add('media-record-symbolic', 'Start; the stop button is then in the top bar', () => this._begin(), false, 'Record');
        Main.layoutManager.addTopChrome(bar);
        this._middle(bar);
        if (w.camera) this._cameraOn();
        else this._cameraOff();
    }

    _middle(actor) {
        const m = Main.layoutManager.primaryMonitor, [, w] = actor.get_preferred_width(-1), [, h] = actor.get_preferred_height(-1);
        actor.set_position(Math.round(m.x + (m.width - w) / 2), Math.round(m.y + m.height - h - 100));
    }

    _close(all = true) {
        this._bar?.destroy();
        this._bar = null;
        if (all && !this.on) this._cameraOff();
    }

    _begin() {
        const w = this._want, win = this._window;
        this._close(false);
        if (w.what === 'area') {
            this._area = new AreaPicker(() => {}, 'Drag around what you want to record');
            this._area.box(r => {
                this._area = null;
                if (r) this._start(r);
                else this._cameraOff();
            });
        } else if (w.what === 'window' && win?.get_compositor_private()) {
            const {x, y, width, height} = win.get_frame_rect();
            win.activate(global.get_current_time());
            this._start({x, y, w: width, h: height});
        } else {
            const {x, y, width, height} = Main.layoutManager.monitors[win?.get_monitor() ?? Main.layoutManager.primaryIndex] ?? Main.layoutManager.primaryMonitor;
            this._start(Main.layoutManager.monitors.length > 1 ? {x, y, w: width, h: height} : null);
        }
    }

    // ---- while
    _start(r) {
        const time = GLib.DateTime.new_now_local().format('%Y-%m-%d %H-%M-%S');
        const folder = GLib.build_filenamev([GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_VIDEOS) ?? GLib.get_home_dir(), 'Screen recordings']);
        GLib.mkdir_with_parents(folder, 0o755);
        this._out = GLib.build_filenamev([folder, `Recording ${time}.mp4`]);
        const work = GLib.build_filenamev([GLib.get_user_cache_dir(), `aiw-record-${time.replace(' ', '-')}`]);
        // even sides: video needs them
        const even = v => Math.max(2, Math.floor(v / 2) * 2), options = {'draw-cursor': GLib.Variant.new_boolean(true), framerate: GLib.Variant.new_int32(30)};
        const [method, args] = r ? ['ScreencastArea', new GLib.Variant('(iiiisa{sv})', [Math.max(0, Math.round(r.x)), Math.max(0, Math.round(r.y)), even(r.w), even(r.h), `${work}.webm`, options])]
            : ['Screencast', new GLib.Variant('(sa{sv})', [`${work}.webm`, options])];
        this._sounds = ['-', '-'];
        Gio.DBus.session.call(...CAST, method, args, null, Gio.DBusCallFlags.NONE, -1, null, (bus, res) => {
            let ok = false, file = '';
            try {
                [ok, file] = bus.call_finish(res).deepUnpack();
            } catch (e) {
                console.error(`AI Workspace: recorder: ${e.message}`);
            }
            if (!ok) {
                this._cameraOff();
                Main.notify('Screen recording', 'It could not start on this PC.');
                return;
            }
            this._file = file;
            const record = (i, device) => {
                try {
                    const path = `${work}-${i}.raw`;
                    this._procs[i] = Gio.Subprocess.new(['parecord', '--raw', '--format=s16le', '--rate=48000', '--channels=2', '--latency-msec=40', '-d', device, path], Gio.SubprocessFlags.STDERR_SILENCE);
                    this._sounds[i] = path;
                } catch {}  // no sound system: a silent video
            };
            this._procs = [null, null];
            if (this._want.mic) record(0, '@DEFAULT_SOURCE@');
            if (this._want.sound) record(1, '@DEFAULT_MONITOR@');
            this.since = GLib.get_monotonic_time() / 1e6;
            this._button();
            if (this._gone) this.stop();
        });
    }

    // the time and a stop button in the top bar
    _button() {
        this._panel = new PanelMenu.Button(0.5, 'Stop the recording', true);
        const box = new St.BoxLayout({style_class: 'aiw-island', y_align: Clutter.ActorAlign.CENTER});
        const words = new St.Label({text: '0:00', y_align: Clutter.ActorAlign.CENTER, style_class: 'aiw-island-words'});
        box.add_child(new St.Icon({icon_name: 'media-playback-stop-symbolic', icon_size: 14, y_align: Clutter.ActorAlign.CENTER}));
        box.add_child(words);
        this._panel.add_child(box);
        this._panel.add_style_class_name('aiw-island-button');
        for (const signal of ['button-press-event', 'touch-event']) {
            this._panel.connect(signal, () => {
                this.stop();
                return Clutter.EVENT_STOP;
            });
        }
        Main.panel.addToStatusArea('aiw-recorder', this._panel, 0, 'right');
        this._tick = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => {
            words.text = this.words;
            return GLib.SOURCE_CONTINUE;
        });
        this._ext._cc?.sync?.();
    }

    stop() {
        if (!this.on) return;
        this.since = 0;
        if (this._tick) GLib.source_remove(this._tick);
        this._tick = 0;
        this._panel?.destroy();
        this._panel = null;
        this._procs.forEach(p => p?.send_signal(2));
        this._cameraOff();
        const file = this._file, sounds = this._sounds, out = this._out;
        Gio.DBus.session.call(...CAST, 'StopScreencast', null, null, Gio.DBusCallFlags.NONE, 20_000, null, () => {
            this._card('Saving the recording…');
            const proc = Gio.Subprocess.new(['/usr/bin/python3', MEDIA, 'join', file, out, ...sounds], Gio.SubprocessFlags.STDOUT_PIPE);
            proc.communicate_utf8_async(null, null, (p, res) => {
                let got = {};
                try {
                    got = JSON.parse(p.communicate_utf8_finish(res)[1].trim().split('\n').pop());
                } catch {}
                if (this._gone) return;
                if (got.ok) this._done(got.made[0], got.silent);
                else this._card(got.error ?? 'The recording could not be saved.', []);
            });
        });
    }

    // ---- after
    _done(path, silent) {
        const file = Gio.File.new_for_path(path), run = argv => () => Gio.Subprocess.new(argv, Gio.SubprocessFlags.NONE);
        this._path = path;
        this._card(silent ? 'Saved, still without sound' : 'The recording is saved', [
            ...silent ? [['folder-download-symbolic', 'Get the video tools (29 MB, once) and put the sound in', () => this._sound(path)]] : [],
            ['media-playback-start-symbolic', 'Play it', () => Gio.AppInfo.launch_default_for_uri(file.get_uri(), global.create_app_launch_context(0, -1))],
            ...this._ext.conf.studio === 'on' ? [['edit-cut-symbolic', 'Cut it, add subtitles, make it upright or smaller', run([AIW, 'studio', path])]] : [],
            ['folder-open-symbolic', 'Show the file', run(['nautilus', '--select', file.get_uri()])],
            ['send-to-symbolic', 'Send it to a phone or PC', run([AIW, 'send', path])],
            ['user-trash-symbolic', 'Delete it (goes to the Trash)', () => file.trash_async(GLib.PRIORITY_DEFAULT, null, null)],
        ]);
    }

    // the first time: the sound is put in when the video tools are here
    _sound(path) {
        this._card('Getting the video tools…');
        const end = GLib.path_get_basename(path).match(/\.\w+$/)[0], raws = this._sounds;
        const script = 'python3 "$1" setup video >/dev/null && python3 "$1" join "$2" "$3" "$4" "$5" | tail -1';
        const from = `${path.slice(0, -end.length)} without sound${end}`;
        GLib.rename(path, from);
        Gio.Subprocess.new(['bash', '-c', script, 'aiw', MEDIA, from, path, ...raws], Gio.SubprocessFlags.STDOUT_PIPE).communicate_utf8_async(null, null, (p, res) => {
            let got = {};
            try {
                got = JSON.parse(p.communicate_utf8_finish(res)[1]);
            } catch {}
            if (!got.ok) GLib.rename(from, path);
            if (this._gone) return;
            if (got.ok) this._done(got.made[0], false);
            else this._done(path, true);
        });
    }

    _card(words, buttons = null) {
        this._drop();
        const card = this._shown = new St.BoxLayout({style_class: `aiw-shot aiw-recorder${this._ext.isLight() ? ' aiw-light' : ''}`, reactive: true, track_hover: true});
        card.add_child(new St.Label({text: words, y_align: Clutter.ActorAlign.CENTER, style_class: 'aiw-recorder-word'}));
        for (const [icon_name, about, run] of buttons ? [...buttons, ['window-close-symbolic', 'Close', () => {}]] : []) {
            const b = new St.Button({style_class: 'aiw-shot-button', can_focus: true, accessible_name: about, child: new St.Icon({icon_name, icon_size: 16})});
            b.connect('clicked', () => {
                this._drop();
                run();
            });
            card.add_child(hint(b, about));
        }
        Main.layoutManager.addTopChrome(card);
        this._middle(card);
        if (!buttons) return;
        let left = STAY_S;
        this._stay = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => {
            if (card.hover) left = STAY_S;
            if (--left > 0) return GLib.SOURCE_CONTINUE;
            this._stay = 0;
            this._drop();
            return GLib.SOURCE_REMOVE;
        });
    }

    _drop() {
        if (this._stay) GLib.source_remove(this._stay);
        this._stay = 0;
        this._shown?.destroy();
        this._shown = null;
    }

    // ---- you, in a circle: a small window of its own that stays above the others
    _cameraOn() {
        if (this._camera) return;
        try {
            const mine = this._camera = Gio.Subprocess.new(['gjs', '-m', CAMERA], Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
            mine.communicate_utf8_async(null, null, (p, res) => {
                let words = '';
                try {
                    [, words] = p.communicate_utf8_finish(res);
                } catch {}
                if (this._camera !== mine) return;
                this._camera = null;
                this._want.camera = false;
                if (this._bar) this.open();
                if (words) Main.notify('Camera', words.trim());
            });
        } catch {
            this._camera = null;
        }
    }

    _cameraOff() {
        const camera = this._camera;
        this._camera = null;
        camera?.send_signal(15);
    }

    _place(win) {
        if (!this._camera) return;
        const id = win.connect('shown', () => {
            win.disconnect(id);
            if (!CIRCLE.test(`${win.get_wm_class()}${win.get_gtk_application_id?.() ?? ''}`)) return;
            const area = win.get_work_area_current_monitor(), f = win.get_frame_rect();
            win.make_above();
            win.stick();
            win.move_frame(true, area.x + 24, area.y + area.height - f.height - 24);
            this._window?.activate(global.get_current_time());
        });
    }

    destroy() {
        this._gone = true;
        this._close();
        this._area?._close(null);
        this.stop();
        this._cameraOff();
        this._drop();
        global.display.disconnect(this._windowId);
        this._window = null;
    }
}
