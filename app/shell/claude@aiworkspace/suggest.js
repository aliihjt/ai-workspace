// Suggestions: nobody has to remember what the desktop can do. When a feature would help right now, one small line with its
// button comes at the bottom of the screen, and goes away by itself.
// Rules: one at a time, at most one in 10 minutes, each kind once a day; one that was ignored three times, or closed with ×, does
// not come back. Nothing is watched but what the desktop knows anyway: windows, the clipboard's kind, the sound, the free space.
// $DATA/suggestions.json remembers only days and counts.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Volume from 'resource:///org/gnome/shell/ui/status/volume.js';

import {hint} from './hint.js';
import {PHONE_SET} from './phonecalls.js';
import {inToman} from './search.js';

const DATA = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace']);
const FILE = GLib.build_filenamev([DATA, 'suggestions.json']);
const AIW = GLib.build_filenamev([GLib.get_home_dir(), '.local', 'bin', 'aiw']);
const STAY_S = 12, GAP_MIN = 10, IGNORED = 3, MANY_WINDOWS = 7, MANY_FILES = 40, CALL_S = 8;
const FILES = 'x-special/gnome-copied-files';
// names of papers that nobody else should see
const PRIVATE = /passport|pass ?word|\bid.?card|identity|bank|contract|salary|tax|medical|پاسپورت|گذرنامه|کارت.?ملی|شناسنامه|رمز|قرارداد|بانک|حقوق|مالیات|پزشک/i;
const MEDIA = /\.(jpe?g|png|heic|webp|gif|mp4|mov|mkv|webm)$/i;  // what goes to phones; one copied document is just a copy
const today = () => GLib.DateTime.new_now_local().format('%Y-%m-%d');

function run(argv) {
    try {
        Gio.Subprocess.new(argv, Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE);
    } catch (e) {
        console.error(`AI Workspace: suggestion: ${e.message}`);
    }
}

export class Suggestions {
    constructor(ext) {
        this._ext = ext;
        this._ids = [];
        this._timers = new Map();
        this._last = 0;
        try {
            this._known = JSON.parse(new TextDecoder().decode(GLib.file_get_contents(FILE)[1])) ?? {};
        } catch {
            this._known = {};
        }
        const on = (object, signal, f) => this._ids.push([object, object.connect(signal, f)]);
        const mixer = this._mixer = Volume.getMixerControl();
        on(global.display.get_selection(), 'owner-changed', (_s, type, source) => {
            if (type === Meta.SelectionType.SELECTION_CLIPBOARD && source?.get_mimetypes().includes(FILES)) this._later('files', 400, () => this._filesCopied());
        });
        on(global.display, 'notify::focus-window', () => this._focusChanged());
        on(global.display, 'window-created', () => this._later('windows', 2500, () => this._windows()));
        on(global.display, 'in-fullscreen-changed', () => this._drop());
        on(Main.overview, 'showing', () => this._drop());
        on(mixer, 'stream-added', () => this._later('sound', 3000, () => this._sound()));
        on(mixer, 'stream-changed', (_m, id) => id === mixer.get_default_sink()?.id && this._later('sound', 3000, () => this._sound()));
        on(Main.screenshotUI, 'screenshot-taken', () => {
            // several pictures one after another: most likely to show how something is done
            const now = GLib.get_monotonic_time() / 1e6;
            this._shots = [...(this._shots ?? []).filter(t => now - t < 120), now];
            if (this._shots.length >= 3 && this._ext._part_recorder) this._later('record', 9000, () => this._offer('record', 'Showing how something works?', [['Record a video', () => this._ext._part_recorder?.open()]]));
        });
        // many notifications while the person is at work
        const rings = [], ring = source => source.connectObject?.('notification-added', () => {
            const now = GLib.get_monotonic_time() / 6e7;
            rings.push(now);
            while (now - rings[0] > 5) rings.shift();
            if (rings.length >= 5 && this._ext._part_modes) this._later('rings', 3000, () => this._offer('rings', 'Many notifications', [['No pop-ups for now', () => this._ext._part_modes?.set('work')],
                this._ext.conf.notifications === 'on' && this._ext.conf.enabled === 'on' ? ['Sum them up', () => this._ext.whatDidIMiss()] : null]));
        }, this);
        Main.messageTray.getSources().forEach(ring);
        on(Main.messageTray, 'source-added', (_t, source) => ring(source));
        this._sat = Date.now();
        this._later('sit', 10 * 60 * 1000, () => this._sit());
        this._later('sets', 12 * 60 * 1000, () => {  // what was opened after the log-in
            const names = new Set(global.get_window_actors().map(a => a.meta_window).filter(w => w.get_window_type() === Meta.WindowType.NORMAL && !w.skip_taskbar).map(w => w.get_wm_class()));
            if (names.size >= 3 && this._ext._part_sets) this._offer('sets', `${names.size} apps are open`, [['Open them together next time', () => this._ext._part_sets?.save()]]);
        });
        this._volumes = Gio.VolumeMonitor.get();
        for (const signal of ['mount-added', 'volume-added']) on(this._volumes, signal, (_m, thing) => this._plugged(thing));
        this._later('disk', 90 * 1000, () => this._disk());
        this._later('tidy', 240 * 1000, () => this._tidy());
        this._evening();
        this._later('week', 20 * 60 * 1000, () => this._week());
        // the first window of an app that was installed while the desktop runs
        const apps = Shell.AppSystem.get_default(), ids = () => new Set(apps.get_installed().map(a => a.get_id()));
        this._apps = ids();
        on(apps, 'app-state-changed', (_s, app) => {
            const id = app.get_id();
            if (app.state !== Shell.AppState.RUNNING || this._apps.has(id) || /^ai(workspace|web-)/.test(id) || !app.get_app_info?.()) return;
            this._apps.add(id);
            if (this._ext.canAI('aiguide')) this._later('new', 6000, () => this._offer('guide', `First time in ${app.get_name()}?`, [['Show me how', () => this._ext._part_aiguide?.open()]]));
        });
    }

    // two hours at the screen, without a break of five minutes
    _sit() {
        const now = Date.now();
        if (global.backend.get_core_idle_monitor().get_idletime() > 5 * 60 * 1000 || now - (this._looked ?? now) > 20 * 60 * 1000) this._sat = now;
        this._looked = now;
        if (now - this._sat > 2 * 3600 * 1000 && this._ext.conf.eyebreaks !== 'on' &&
            this._offer('rest', 'Two hours at the screen', [['Remind me to rest my eyes', () => this._ext.Set('eyebreaks', 'on')]])) this._sat = now;
        this._later('sit', 5 * 60 * 1000, () => this._sit());
    }

    // a text was copied (extras.js): a price, or the same words again and again
    copied(text) {
        const short = text.trim();
        if (short.length <= 40) {
            const worth = this._ext.conf.wprices === 'on' ? inToman(short) : null;
            if (worth) this._later('money', 600, () => this._offer('money', `${short} = ${worth}`, [['Copy that', () => St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, worth.replace(/ {2}\(.*$/, ''))]]));
        }
        // one word alone may be a password: never offered
        if (!this._ext._part_snippets || short.length < 12 || short.length > 2000 || !/\s|@/.test(short)) return;
        this._texts ??= new Map();
        const n = (this._texts.get(short) ?? 0) + 1;
        this._texts.set(short, n);
        if (this._texts.size > 40) this._texts.delete(this._texts.keys().next().value);
        if (n >= 3) this._later('snippet', 600, () => this._offer('snippet', 'You copy this often', [['Make it a short word', () => this._ext.openHome('tools')]]));
    }

    // Thursday evening and Friday, the end of the week in Iran
    _week() {
        const now = GLib.DateTime.new_now_local(), day = now.get_day_of_week(), hour = now.get_hour();
        if (this._ext._part_plans && ((day === 4 && hour >= 17) || (day === 5 && hour >= 10 && hour < 23)) && this._known.week?.day !== now.add_days(-1).format('%Y-%m-%d'))
            this._offer('week', 'The week is over', [['See how it went', () => this._ext.openHome('plans', 'week')]]);
        this._later('week', 3600 * 1000, () => this._week());
    }

    _later(name, ms, f) {
        if (this._timers.get(name)) GLib.source_remove(this._timers.get(name));
        this._timers.set(name, GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
            this._timers.set(name, 0);
            f();
            return GLib.SOURCE_REMOVE;
        }));
    }

    // ---- when
    // files were copied in Files: many › rename them together; some › send them
    _filesCopied() {
        const mine = this._copied = {}, selection = global.display.get_selection(), out = Gio.MemoryOutputStream.new_resizable();
        // not St.Clipboard.get_content: its bytes are freed too early, and that ends the whole desktop
        selection.transfer_async(Meta.SelectionType.SELECTION_CLIPBOARD, FILES, 256 * 1024, out, null, (_s, res) => {
            let text = '';
            try {
                selection.transfer_finish(res);
                out.close(null);
                text = new TextDecoder().decode(out.steal_as_bytes().toArray());
            } catch {}
            if (this._gone || this._copied !== mine) return;
            const files = text.split('\n').slice(1).filter(u => u.startsWith('file://')).map(u => Gio.File.new_for_uri(u.trim()).get_path()).filter(Boolean);
            if (!files.length || this._ext.conf.filetools !== 'on') return;
            const send = ['Send to a phone or PC', () => run([AIW, 'send', ...files])];
            const keep = this._ext._part_shelf ? [['Put on the shelf', () => this._ext._part_shelf?.keep(files)]] : [];
            if (this._ext._part_locked && files.some(p => PRIVATE.test(GLib.path_get_basename(p))) &&
                this._offer('locked', 'This looks private', [['Lock it away', () => this._ext._part_locked?.put(files)]])) return;
            const pictures = files.every(p => /\.(jpe?g|png|heic|webp)$/i.test(p)), videos = files.length === 1 && /\.(mp4|mov|mkv|webm)$/i.test(files[0]);
            if (this._ext.conf.studio === 'on' && (pictures || videos) &&
                this._offer(pictures ? 'studio' : 'video', pictures ? `You copied ${files.length === 1 ? 'a picture' : `${files.length} pictures`}` : 'You copied a video',
                    [[pictures ? 'Make ready to post' : 'Cut, subtitles, smaller', () => run([AIW, 'studio', ...files])], send])) return;
            if (files.length >= 3) this._offer('rename', `You copied ${files.length} files`, [['Rename them together', () => run([AIW, 'rename', ...files])], ...keep, send]);
            else if (files.every(p => MEDIA.test(p))) this._offer('send', files.length === 1 ? 'You copied a picture or video' : 'You copied 2 pictures or videos', [send, ...keep]);
            else if (keep.length) this._offer('shelf', files.length === 1 ? 'You copied a file' : `You copied ${files.length} files`, keep);
        });
    }

    // the game is behind another window now
    _focusChanged() {
        const win = global.display.focus_window, games = this._ext._part_gametile;
        // asked now, not when it came to the front: a game is known a moment after its window opens
        const left = win && this._front && this._front !== win && games?.isGameWindow(this._front) && !games.isGameWindow(win);
        if (win) this._front = win;
        if (!left) return;
        this._later('game', 2500, () => {
            const now = global.display.focus_window;
            if (!games.game || games.paused || !now || games.isGameWindow(now)) return;
            this._offer('pause', 'Your game is still running', [['Pause it', () => games.pause()], ['Pause and sleep', () => games.sleep()]]);
        });
    }

    // an iPhone on the cable: its calls and notifications can come here too, without it
    _plugged(thing) {
        if (!/iphone/i.test(thing.get_name() ?? '') || this._ext.conf.phone !== 'on') return;
        if (GLib.file_test(PHONE_SET, GLib.FileTest.EXISTS)) {
            this._later('iphone', 4000, () => this._offer('photos', 'Your iPhone is plugged in', [['Bring its new photos', () => this._ext._part_phone?.tools.photos()]]));
            return;
        }
        this._later('iphone', 4000, () => this._offer('iphone', 'Your iPhone can show its calls and notifications here', [['Connect it', () => this._ext.openHome('phone')]]));
    }

    _windows() {
        const here = global.workspace_manager.get_active_workspace().list_windows()
            .filter(w => w.get_window_type() === Meta.WindowType.NORMAL && !w.minimized && !w.is_skip_taskbar());
        if (here.length < MANY_WINDOWS) return;
        this._offer('windows', `${here.length} windows are open`, [
            this._ext.canAI('aiwindows') && this._ext._part_snap && ['Put them in order', () => this._ext._part_snap?.arrange()],
            !this._ext._part_stage && ['One at a time', () => this._ext.Action('stage')]]);
    }

    _sound() {
        // something plays and nobody can hear it
        const out = this._mixer.get_default_sink();
        const plays = this._mixer.get_sink_inputs().some(s => !s.is_event_stream);
        if (plays && out && (out.is_muted || out.volume === 0) && this._ext._part_captions && !this._ext._part_captions.on)
            this._offer('captions', 'The sound is off', [['Show it as text', () => this._ext._part_captions?.start()]]);
        // an app has been listening to the microphone for a while: most likely a call
        const calls = () => this._mixer.get_source_outputs().filter(s => !/^(org\.gnome\.|org\.PulseAudio|parec|pw-record)/i.test(`${s.get_application_id() ?? ''}${s.get_name() ?? ''}`));
        if (calls().length && this._ext._part_modes?.id === 'off') {
            this._later('call', CALL_S * 1000, () => {
                if (calls().length && this._ext._part_modes?.id === 'off')
                    this._offer('call', 'In a call?', [['No pop-ups until I say so', () => this._ext._part_modes?.set('work')]]);
            });
        }
    }

    _tidy() {
        const folder = GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DOWNLOAD);
        if (this._ext.conf.tidy !== 'on' || !folder || folder === GLib.get_home_dir()) return;
        Gio.File.new_for_path(folder).enumerate_children_async('standard::type', Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, GLib.PRIORITY_LOW, null, (f, res) => {
            try {
                const all = f.enumerate_children_finish(res);
                all.next_files_async(500, GLib.PRIORITY_LOW, null, (_a, got) => {
                    const n = all.next_files_finish(got).filter(i => i.get_file_type() === Gio.FileType.REGULAR).length;
                    all.close_async(GLib.PRIORITY_LOW, null, null);
                    if (!this._gone && n >= MANY_FILES) this._offer('tidy', `${n} files are in Downloads`, [['Tidy up', () => this._ext.openHome('files', 'tidy')]]);
                });
            } catch {}
        });
    }

    _disk() {
        Gio.File.new_for_path(GLib.get_home_dir()).query_filesystem_info_async('filesystem::free,filesystem::size', GLib.PRIORITY_LOW, null, (f, res) => {
            let free = 1, size = 1;
            try {
                const info = f.query_filesystem_info_finish(res);
                free = info.get_attribute_uint64('filesystem::free');
                size = info.get_attribute_uint64('filesystem::size');
            } catch {}
            if (this._gone || !size) return;
            if (free / size < 0.08) this._offer('disk', `The disk is almost full: ${(free / 1e9).toFixed(0)} GB left`, [['See what fills it', () => this._ext.openHome('health', 'storage')]]);
            this._later('disk', 3 * 3600 * 1000, () => this._disk());
        });
    }

    // half an hour before midnight
    _evening() {
        const now = GLib.DateTime.new_now_local();
        let at = GLib.DateTime.new_local(now.get_year(), now.get_month(), now.get_day_of_month(), 23, 30, 0);
        if (at.compare(now) <= 0) at = at.add_days(1);
        this._later('evening', Math.min(at.difference(now) / 1000, 6 * 3600 * 1000) + 1000, () => {
            const time = GLib.DateTime.new_now_local();
            if (time.get_hour() === 23 && time.get_minute() >= 30 && this._ext._part_modes?.id === 'off')
                this._offer('evening', 'It is late', [['Warm colours, low sound', () => this._ext._part_modes?.set('sleep')]]);
            this._evening();
        });
    }

    // ---- may it come now?
    _offer(kind, words, buttons) {
        buttons = buttons.filter(Boolean);
        const known = this._known[kind] ?? {}, now = GLib.get_monotonic_time() / 6e7;
        if (this._gone || this._pill || !buttons.length || known.never || known.day === today() || (this._last && now - this._last < GAP_MIN)) return false;
        const win = global.display.focus_window;
        if (Main.modalCount > 0 || Main.overview.visible || Main.sessionMode.isLocked || (win?.is_fullscreen() && kind !== 'call') ||
            this._ext._visible || this._ext._part_modes?.calm) return false;
        this._last = now;
        this._known[kind] = {...known, day: today()};
        this._show(kind, words, buttons);
        return true;
    }

    _save() {
        try {
            GLib.file_set_contents(FILE, JSON.stringify(this._known));
        } catch (e) {
            console.error(`AI Workspace: suggestions: ${e.message}`);
        }
    }

    _answer(kind, how) {
        const known = this._known[kind] ??= {};
        if (how === 'used') known.ignored = 0;
        if (how === 'ignored') known.ignored = (known.ignored ?? 0) + 1;
        if (how === 'never' || known.ignored >= IGNORED) known.never = true;
        this._save();
    }

    _show(kind, words, buttons) {
        const pill = this._pill = new St.BoxLayout({style_class: `aiw-float aiw-suggest${this._ext.isLight() ? ' aiw-light' : ''}`, reactive: true, track_hover: true, opacity: 0});
        pill.add_child(new St.Label({style_class: 'aiw-suggest-words', text: words, y_align: Clutter.ActorAlign.CENTER}));
        for (const [label, go] of buttons) {
            const button = new St.Button({style_class: 'aiw-float-button aiw-suggest-do', child: new St.Label({text: label, y_align: Clutter.ActorAlign.CENTER}), accessible_name: label});
            button.connect('clicked', () => {
                this._answer(kind, 'used');
                this._drop();
                go();
            });
            pill.add_child(button);
        }
        const never = new St.Button({style_class: 'aiw-float-button aiw-float-close', accessible_name: 'Don’t suggest this again', child: new St.Icon({icon_name: 'window-close-symbolic', icon_size: 11})});
        never.connect('clicked', () => {
            this._answer(kind, 'never');
            this._drop();
        });
        pill.add_child(hint(never, 'Don’t suggest this again'));
        Main.layoutManager.addTopChrome(pill);
        const area = Main.layoutManager.getWorkAreaForMonitor(Main.layoutManager.primaryIndex);
        const [, w] = pill.get_preferred_width(-1), [, h] = pill.get_preferred_height(-1);
        pill.set_position(Math.round(area.x + (area.width - w) / 2), Math.round(area.y + area.height - h - 18));
        pill.ease({opacity: 255, duration: 160});
        const wait = () => this._later('stay', STAY_S * 1000, () => {
            if (!this._pill) return;
            if (this._pill.hover) {
                wait();
                return;
            }
            this._answer(kind, 'ignored');
            this._drop();
        });
        wait();
    }

    _drop() {
        const pill = this._pill;
        this._pill = null;
        if (this._timers.get('stay')) GLib.source_remove(this._timers.get('stay'));
        this._timers.set('stay', 0);
        if (!pill) return;
        pill.reactive = false;
        pill.get_children().forEach(child => (child.reactive = false));
        pill.ease({opacity: 0, duration: 100, onStopped: () => pill.destroy()});
    }

    // turned off and on again in Settings: all of them may come back
    destroy() {
        this._gone = true;
        Main.messageTray.getSources().forEach(s => s.disconnectObject?.(this));
        this._texts = null;
        const pill = this._pill;
        this._pill = null;
        pill?.destroy();
        for (const [object, id] of this._ids) object.disconnect(id);
        for (const id of this._timers.values()) if (id) GLib.source_remove(id);
        this._timers.clear();
        if (this._ext.conf.suggest !== 'on') GLib.unlink(FILE);
    }
}
