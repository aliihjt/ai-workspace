// What the iPhone can do on this PC besides calls and notifications: its screen in a window (app/phone/screen.py), its new
// photos over the cable (app/phone/photos.py), the code of a message on the clipboard, and locking when it goes away.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';

import {phoneCall} from './phonecalls.js';

const HERE = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace', 'app', 'phone']);
const AWAY_S = 40, WARN_S = 15, SEEN_S = 60;  // gone this long › a warning › locked; only after it was here for a minute

export class PhoneTools {
    constructor(ext) {
        this._ext = ext;
        this._runs = {};
        this._timers = new Map();
    }

    // ---- one of our programs, for as long as it runs. It says what happens in JSON lines
    _start(name, heard) {
        let p;
        try {
            p = Gio.Subprocess.new(['/usr/bin/python3', '-I', GLib.build_filenamev([HERE, `${name}.py`]), 'run'], Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_PIPE);
        } catch (e) {
            this.say('iPhone', e.message);
            return;
        }
        const run = this._runs[name] = {p, words: 'Starting…'};
        const lines = new Gio.DataInputStream({base_stream: p.get_stdout_pipe()});
        const next = () => lines.read_line_async(GLib.PRIORITY_DEFAULT, null, (s, res) => {
            let line = null;
            try {
                [line] = s.read_line_finish_utf8(res);
            } catch {}
            if (line === null || this._runs[name] !== run) {
                if (this._runs[name] === run) {
                    delete this._runs[name];
                    if (!run.over) this.say('iPhone', 'That stopped by itself. Try it once more.');
                }
                this._told();
                return;
            }
            try {
                const got = JSON.parse(line);
                run.over = got.end;
                heard(run, got);
            } catch (e) {
                console.error(`AI Workspace: phone ${name}: ${e.message}`);
            }
            this._told();
            next();
        });
        next();
        this._told();
    }

    _stop(name) {
        this._runs[name]?.p.send_signal(15);
        delete this._runs[name];
        this._told();
    }

    _told() { if (!this._gone) this._ext._cc?.refresh(); }

    running(name) { return !!this._runs[name]; }
    words(name) { return this._runs[name]?.words ?? ''; }

    // ---- the screen
    screen() {
        if (this.running('screen')) {
            this._stop('screen');
            return;
        }
        this._start('screen', (run, {say, pin, name, end, error}) => {
            if (say) run.words = say;
            if (pin) {
                run.words = `Code ${pin}`;
                this.say('Now on the iPhone', `Open its Control Center › Screen Mirroring › “${name}”. If it asks for a code: ${pin}. Both must be on the same Wi-Fi.`, [['Stop', () => this.running('screen') && this.screen()]], true);
            } else if (say && !end) this.say('The iPhone’s screen', say);
            if (end && error) this.say('The iPhone’s screen', error);
        });
    }

    // ---- the photos
    photos() {
        if (this.running('photos')) {
            this._stop('photos');
            this.say('Photos of the iPhone', 'Stopped. The next time it goes on from here.');
            return;
        }
        this._start('photos', (run, {say, done, of, end, error, folder, new: came}) => {
            if (say) run.words = say;
            if (of) run.words = `${done} of ${of}`;
            if (!end) return;
            const words = [came ? `${came} new ${came === 1 ? 'one is' : 'ones are'} in Pictures › iPhone.` : error ? '' : 'Nothing new. All are here already.', error].filter(Boolean).join(' ');
            this.say('Photos of the iPhone', words, came ? [['Show them', () => Gio.AppInfo.launch_default_for_uri(GLib.filename_to_uri(folder, null), null)]] : []);
        });
    }

    // ---- its internet
    internet(on) {
        phoneCall('Internet', new GLib.Variant('(b)', [on]), (_got, error) => {
            if (this._gone) return;
            if (error) this.say('The iPhone’s internet', error);
            this._told();
        }, 60000);
    }

    // ---- the code of a message
    copy(code) {
        if (!/^\d{4,8}$/.test(code)) return;
        St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, code);
    }

    // ---- it went away with its owner: this PC locks. Not when only the Bluetooth of this PC is off
    seen(state) {
        const near = !!state.near, now = GLib.get_monotonic_time() / 1e6;
        if (near) {
            this._since ??= now;
            this._drop('away');
            this._drop('lock');
            this._warning?.destroy();
            return;
        }
        const long = this._since && now - this._since > SEEN_S;
        this._since = null;
        if (long && state.bluetooth === 'on' && this._ext.conf.phonelock === 'on') this._later('away', AWAY_S, () => this._warn());
    }

    _warn() {
        if (Main.sessionMode.isLocked || this._ext.conf.phonelock !== 'on') return;
        this._warning = this.say('Your iPhone went away', `This PC locks in ${WARN_S} seconds.`, [['Don’t lock', () => this._drop('lock')]], true);
        this._warning?.connect('destroy', () => (this._warning = null));
        this._later('lock', WARN_S, () => {
            this._warning?.destroy();
            if (!Main.sessionMode.isLocked) Main.screenShield?.lock(true);
        });
    }

    say(title, body, buttons = [], stays = false) {
        if (this._gone) return null;
        if (!this._source) {
            this._source = new MessageTray.Source({title: 'iPhone', iconName: 'phone-symbolic'});
            this._source.connect('destroy', () => (this._source = null));
            Main.messageTray.add(this._source);
        }
        this._note?.destroy();
        if (!this._source) return this.say(title, body, buttons, stays);  // the last one took its source with it
        const note = this._note = new MessageTray.Notification({source: this._source, title, body, isTransient: !stays, urgency: stays ? MessageTray.Urgency.CRITICAL : MessageTray.Urgency.NORMAL});
        for (const [label, run] of buttons) note.addAction(label, run);
        note.connect('destroy', () => this._note === note && (this._note = null));
        this._source.addNotification(note);
        return note;
    }

    _drop(name) {
        if (this._timers.get(name)) GLib.source_remove(this._timers.get(name));
        this._timers.delete(name);
    }

    _later(name, seconds, f) {
        this._drop(name);
        this._timers.set(name, GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, seconds, () => {
            this._timers.delete(name);
            f();
            return GLib.SOURCE_REMOVE;
        }));
    }

    destroy() {
        this._gone = true;
        for (const name of Object.keys(this._runs)) this._stop(name);
        for (const name of [...this._timers.keys()]) this._drop(name);
        this._source?.destroy();
    }
}
