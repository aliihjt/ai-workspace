// Reading, understanding and remembering what is on the screen, each a setting of its own:
//  - readaloud: a selected text is read aloud, Persian and English, on this PC (say.py). Works with Claude off.
//  - aitranslate: a part of the screen, translated by Claude (Persian to English, all else to Persian)
//  - aierror: "What does it mean?" on error messages, or on a part of the screen
//  - recall: the screen memory (recall.py), only on this PC; off until the person turns it on

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {ask} from './ai.js';
import {button, head} from './everyday.js';
import {AreaPicker, Popup, putWords} from './extras.js';
import {hint} from './hint.js';

const DATA = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace']);
const program = (...path) => GLib.build_filenamev([DATA, 'app', ...path]);

// ------------------------------------------------------------------ read aloud
export class ReadAloud {
    constructor(ext) { this._ext = ext; }

    get reading() { return !!this._proc; }

    // the selected text; while it reads: stop
    toggle() {
        if (this._proc) {
            this.stop();
            return;
        }
        St.Clipboard.get_default().get_text(St.ClipboardType.PRIMARY, (_c, text) => {
            GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {  // not inside this callback: see pasteText()
                if (this._gone) return GLib.SOURCE_REMOVE;
                if (text?.trim()) this.read(text);
                else Main.notify('Read aloud', 'Select some text first, then click it again.');
                return GLib.SOURCE_REMOVE;
            });
        });
    }

    read(text) {
        this.stop();
        let proc;
        try {
            proc = this._proc = Gio.Subprocess.new(['python3', program('assistant', 'say.py')], Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE);
        } catch {
            return;
        }
        proc.communicate_utf8_async(text, null, (p, res) => {
            try {
                p.communicate_utf8_finish(res);
            } catch {}
            if (p.get_if_exited() && p.get_exit_status() === 3) Main.notify('Read aloud', 'There is no voice on this PC yet. Run Setup.sh again to add it.');
            if (this._proc !== proc) return;
            this._proc = null;
            this._ext._part_island?.sync();
        });
        this._ext._part_island?.sync();
    }

    stop() {
        this._proc?.send_signal(15);
        this._proc = null;
        this._ext._part_island?.sync();
    }

    destroy() {
        this._gone = true;
        this.stop();
    }
}

// ------------------------------------------------------------------ a card with what Claude says about something on the screen
function say(ext, title, task, data) {
    let asked = null;
    const popup = new Popup('aiw-writer', () => asked?.cancel());
    const name = head(popup, title);
    const text = new St.Label({style_class: 'aiw-writer-text', x_expand: true, text: 'Claude is looking…'});
    text.clutter_text.set({line_wrap: true, line_wrap_mode: Pango.WrapMode.WORD_CHAR, ellipsize: Pango.EllipsizeMode.NONE, selectable: true, reactive: true});
    const page = new St.BoxLayout({vertical: true});
    page.add_child(text);
    const scroll = new St.ScrollView({style_class: 'aiw-writer-page', hscrollbar_policy: St.PolicyType.NEVER, vscrollbar_policy: St.PolicyType.AUTOMATIC, overlay_scrollbars: true});
    scroll.set_child(page);
    popup.card.add_child(scroll);
    const foot = new St.BoxLayout({style_class: 'aiw-clip-head', visible: false});
    foot.add_child(new St.Widget({x_expand: true}));
    const more = (label, run, about) => foot.add_child(hint(button(label, () => {
        const said = text.text;
        popup.close();
        run(said);
    }), about));
    if (ext._part_readaloud) more('Read aloud', said => ext._part_readaloud?.read(said), 'In a voice of this PC');
    more('Copy', said => St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, said), 'Copy these words');
    if (task === 'error') more('Ask more', said => ext.askAbout('clip', `${data.text ? `The message: ${data.text}\n` : ''}What it means: ${said}`), 'Go on about it with Claude');
    popup.card.add_child(foot);
    ext.trackEdge(popup.card);
    const show = (words, good) => {
        putWords(text, words);
        const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor, [, width] = popup.card.get_preferred_width(-1);
        scroll.height = Math.min(340 * scale, Math.ceil(text.get_preferred_height(width - 40 * scale)[1]) + 4);
        foot.visible = good;
        popup.near(null);
    };
    show(text.text, false);
    asked = ask(task, data, (got, error) => {
        asked = null;
        name.text = title;
        show(got?.text ?? error, !!got);
    });
    return popup;
}

class FromScreen {
    constructor(ext, title, task, words) {
        Object.assign(this, {_ext: ext, _title: title, _task: task, _words: words});
    }

    pick() {
        this._area?._close(null);
        this._area = new AreaPicker(path => {
            this._area = null;
            if (path && !this._gone) this.about({path});
        }, this._words);
        this._area.open();
    }

    about(data) {
        this._popup?.close();
        this._popup = say(this._ext, this._title, this._task, data);
    }

    destroy() {
        this._gone = true;
        this._area?._close(null);
        this._popup?.close();
    }
}

export class TranslateScreen extends FromScreen {
    constructor(ext) { super(ext, 'Translated', 'translate', 'Drag around what you want in your language'); }
}

// ------------------------------------------------------------------ error messages
const WRONG = /\b(error|errors|failed|failure|could(n[’']t| not)|cannot|can[’']t|unable|crashed|denied|corrupt(ed)?|not responding)\b|خطا|ناموفق|انجام نشد/i;
export const isError = text => WRONG.test(text ?? '');

export class ExplainErrors extends FromScreen {
    constructor(ext) {
        super(ext, 'What it means', 'error', 'Drag around the message you do not understand');
        this._ids = [];
        const on = (object, signal, f) => this._ids.push([object, object.connect(signal, f)]);
        const watch = source => {
            const id = source.connect('notification-added', (_s, n) => this._notified(source, n));
            source.connect('destroy', () => (this._ids = this._ids.filter(([, i, s]) => s !== source || i !== id)));
            this._ids.push([source, id, source]);
        };
        Main.messageTray.getSources().forEach(watch);
        on(Main.messageTray, 'source-added', (_t, source) => watch(source));
        on(global.display, 'window-created', (_d, win) => this._later(win));
    }

    _notified(source, n) {
        const text = [n.title, n.body ?? n.bannerBodyText].filter(Boolean).join('\n').replace(/<[^>]*>/g, '');
        if (!this._ext.canAI('aierror') || !isError(text)) return;
        try {
            n.addAction('What does it mean?', () => this.about({text, app: source.title}));
        } catch {}
    }

    // a message in a window of its own: a button comes above it
    _later(win) {
        this._wait ??= new Set();
        const id = GLib.timeout_add(GLib.PRIORITY_LOW, 700, () => {
            this._wait.delete(id);
            if (this._gone || !win.get_compositor_private() || global.display.focus_window !== win || !isError(win.get_title()) || !this._ext.canAI('aierror')) return GLib.SOURCE_REMOVE;
            const f = win.get_frame_rect();
            // big windows only have it in their name by chance (a page about errors)
            if (f.width < 900 && f.height < 600) this._ext._part_floating?.offer('error', 'What does it mean?', () => this._window(win), f);
            return GLib.SOURCE_REMOVE;
        });
        this._wait.add(id);
    }

    _window(win) {
        const path = GLib.build_filenamev([GLib.get_user_runtime_dir(), 'aiw-error.png']);
        pictureOfWindow(path, good => good && !this._gone && this.about({path, app: win.get_title()}));
    }

    destroy() {
        for (const [object, id] of this._ids) object.disconnect(id);
        this._ids = [];
        for (const id of this._wait ?? []) GLib.source_remove(id);
        super.destroy();
    }
}

// the window in front, alone, without what lies over it
function pictureOfWindow(path, done) {
    let stream;
    try {
        const file = Gio.File.new_for_path(path);
        stream = file.replace(null, false, Gio.FileCreateFlags.PRIVATE | Gio.FileCreateFlags.REPLACE_DESTINATION, null);
        new Shell.Screenshot().screenshot_window(false, false, stream, (shooter, res) => {
            let good = false;
            try {
                [good] = [shooter.screenshot_window_finish(res)].flat();
            } catch {}
            try {
                stream.close(null);
            } catch {}
            done(good);
        });
    } catch {
        done(false);
    }
}

// ------------------------------------------------------------------ the screen memory
const LOOK_S = 20, SAME_S = 180, REST_S = 60;
// never: private windows, passwords, and our own page of it
const SECRET = /private brows|incognito|inprivate|password|رمز|keepass|bitwarden|1password|screen memory/i;
const SECRET_APPS = /keepass|bitwarden|1password|secrets|seahorse|authenticator|proton-?pass/i;

export class Recall {
    constructor(ext) {
        this._ext = ext;
        this._last = {name: '', at: 0};
        this._timer = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, LOOK_S, () => {
            this.look();
            return GLib.SOURCE_CONTINUE;
        });
    }

    // a picture when another window or page is in front since the last look, or the same one for 3 minutes; the person must be there
    look() {
        const win = global.display.focus_window, now = Date.now() / 1000;
        if (this._busy || !win || this._ext._part_locked?.isOpen || Main.sessionMode.isLocked || Main.modalCount > 0 || global.backend.get_core_idle_monitor().get_idletime() > REST_S * 1000) return false;
        const app = Shell.WindowTracker.get_default().get_window_app(win), title = win.get_title() ?? '', id = app?.get_id() ?? '';
        if (win.is_fullscreen() || win.get_window_type() !== Meta.WindowType.NORMAL || SECRET.test(title) || SECRET_APPS.test(`${id} ${win.get_wm_class()}`)) return false;
        const name = `${id} ${title}`;
        if (name !== this._seen) {  // it has to stay: not each window on the way to another one
            this._seen = name;
            return false;
        }
        if (now - this._last.at < (name === this._last.name ? SAME_S : LOOK_S)) return false;
        this._last = {name, at: now};
        this._keep({app: app?.get_name() ?? '', id, title});
        return true;
    }

    _keep(what) {
        this._busy = true;
        const path = GLib.build_filenamev([GLib.get_user_runtime_dir(), 'aiw-recall.png']);
        pictureOfWindow(path, good => {
            if (!good || this._gone) {
                GLib.unlink(path);
                this._busy = false;
                return;
            }
            try {
                const proc = this._proc = Gio.Subprocess.new(['/usr/bin/python3', '-I', program('system', 'recall.py'), 'add'], Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE);
                proc.communicate_utf8_async(JSON.stringify({...what, path}), null, () => {
                    this._busy = false;
                    this._proc = null;
                });
            } catch {
                this._busy = false;
            }
        });
    }

    destroy() {
        this._gone = true;
        GLib.source_remove(this._timer);
        this._proc?.force_exit();
        GLib.unlink(GLib.build_filenamev([GLib.get_user_runtime_dir(), 'aiw-recall.png']));
    }
}
