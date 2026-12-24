// Live captions: what the PC plays (a video, a call), as text near the bottom of the screen. app/assistant/captions.py
// hears it on this PC; nothing is sent or kept. A tile in the Control Center and a row in Settings › Tools turn it on.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as QuickSettings from 'resource:///org/gnome/shell/ui/quickSettings.js';

import {hint} from './hint.js';

const HELPER = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace', 'app', 'assistant', 'captions.py']);
const LINES = 2, FADE_S = 12;

export class Captions {
    constructor(ext) {
        this._ext = ext;
        this._english = false;
        const panel = Main.panel.statusArea.quickSettings;
        if (!panel) return;
        this._tile = new QuickSettings.QuickToggle({title: 'Captions', iconName: 'media-view-subtitles-symbolic', toggleMode: false});
        this._tile.connect('clicked', () => this.toggle());
        hint(this._tile, 'What the PC plays, as text on the screen. Heard on this PC only.');
        panel.menu.addItem(this._tile);
    }

    get on() { return !!this._bar; }

    toggle() {
        if (this._bar) this.stop();
        else this.start();
    }

    start() {
        if (this._bar) return;
        this._build();
        this._run();
        if (this._tile) this._tile.checked = true;
    }

    stop() {
        this._end();
        if (this._fade) GLib.source_remove(this._fade);
        this._fade = 0;
        this._drag?.dismiss();
        this._drag = null;
        this._bar?.destroy();
        this._bar = null;
        if (this._tile) this._tile.checked = false;
    }

    _run() {
        this._end();
        this._lines = [];
        this._say('Play something: its words come here.', true);
        try {
            const proc = this._proc = Gio.Subprocess.new(['python3', HELPER, ...this._english ? ['--english'] : []],
                Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
            const out = new Gio.DataInputStream({base_stream: proc.get_stdout_pipe()});
            const next = () => out.read_line_async(GLib.PRIORITY_DEFAULT, null, (_o, res) => {
                let line = null;
                try {
                    [line] = out.read_line_finish_utf8(res);
                } catch {}
                if (this._proc !== proc) return;  // turned off, or started again
                if (line === null) {
                    if (!this._failed) this._say('The captions stopped. Turn them off and on again.', true);
                    return;
                }
                try {
                    this._got(JSON.parse(line));
                } catch {}
                next();
            });
            this._failed = false;
            next();
        } catch (e) {
            this._say(`Captions: ${e.message}`, true);
        }
    }

    _end() {
        const proc = this._proc;
        this._proc = null;
        if (!proc) return;
        try {
            proc.get_stdin_pipe().close(null);  // it ends with its input, and its recorder too
        } catch {}
    }

    _got({text, error}) {
        if (error) {
            this._failed = true;
            this._say(error, true);
        }
        if (!text) return;
        this._lines = [...this._lines, text].slice(-LINES);
        this._say(this._lines.join('\n'));
    }

    _say(text, quiet = false) {
        if (!this._bar) return;
        this._words.text = text;
        this._words.opacity = quiet ? 170 : 255;
        this._place();
        if (this._fade) GLib.source_remove(this._fade);
        this._fade = quiet ? 0 : GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, FADE_S, () => {
            this._fade = 0;
            this._lines = [];
            this._words.text = '…';
            this._place();
            return GLib.SOURCE_REMOVE;
        });
    }

    _build() {
        const bar = this._bar = new St.BoxLayout({style_class: 'aiw-captions', reactive: true, track_hover: true});
        if (this._ext.isLight()) bar.add_style_class_name('aiw-light');
        this._words = new St.Label({style_class: 'aiw-captions-text', x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        this._words.clutter_text.set({line_wrap: true, line_wrap_mode: Pango.WrapMode.WORD_CHAR, ellipsize: Pango.EllipsizeMode.NONE});
        const button = (icon, words, run) => {
            const b = new St.Button({style_class: 'aiw-dictation-close', child: new St.Icon({icon_name: icon, icon_size: 14}), accessible_name: words, y_align: Clutter.ActorAlign.CENTER});
            b.connect('clicked', run);
            bar.add_child(hint(b, words));
            return b;
        };
        bar.add_child(this._words);
        const lang = new St.Button({style_class: 'aiw-captions-lang', label: 'To English', toggle_mode: true, checked: this._english, y_align: Clutter.ActorAlign.CENTER});
        lang.connect('clicked', () => {
            this._english = lang.checked;
            this._run();
        });
        bar.add_child(hint(lang, 'Other languages are written in English'));
        button('window-close-symbolic', 'Turn the captions off', () => {
            GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {  // after this click is over
                this.stop();
                return GLib.SOURCE_REMOVE;
            });
        });
        bar.connect('button-press-event', (_a, event) => {
            const [x, y] = event.get_coords();
            this._from = [x - bar.x, y - bar.y];
            this._drag = global.stage.grab(bar);
            return Clutter.EVENT_STOP;
        });
        bar.connect('motion-event', (_a, event) => {
            if (!this._drag) return Clutter.EVENT_PROPAGATE;
            const [x, y] = event.get_coords();
            this._at = [x - this._from[0] + bar.width / 2, y - this._from[1] + bar.height];
            this._place();
            return Clutter.EVENT_STOP;
        });
        bar.connect('button-release-event', () => {
            this._drag?.dismiss();
            this._drag = null;
            return Clutter.EVENT_STOP;
        });
        Main.layoutManager.addTopChrome(bar);  // over full-screen videos too
        this._place();
    }

    // its bottom edge stays where it is while the text grows
    _place() {
        const m = Main.layoutManager.primaryMonitor, bar = this._bar;
        if (!m || !bar) return;
        bar.width = Math.min(860, m.width - 80);
        const [, h] = bar.get_preferred_height(bar.width);
        const [cx, bottom] = this._at ?? [m.x + m.width / 2, m.y + m.height - 100];
        bar.set_position(Math.round(Math.max(m.x, Math.min(cx - bar.width / 2, m.x + m.width - bar.width))),
            Math.round(Math.max(m.y, Math.min(bottom - h, m.y + m.height - h))));
    }

    destroy() {
        this.stop();
        this._tile?.destroy();
        this._tile = null;
    }
}
