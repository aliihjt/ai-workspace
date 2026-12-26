// What our own apps (Photos, Documents, Notes, Calculator, Clock, Camera) share: the window, small parts, and Claude's pane.
// Colours come from the theme (gtk.css): never write one here.

import System from 'system';

import Adw from 'gi://Adw?version=1';
import Gdk from 'gi://Gdk?version=4.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';
import Pango from 'gi://Pango';

import {ask} from '../shell/claude@aiworkspace/ai.js';
import {readSettings} from '../shell/claude@aiworkspace/taste.js';

export const HERE = GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]);
export const APP = GLib.path_get_dirname(HERE);
export const DATA = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace']);
const CSS = `
.kit-answer { background: alpha(@accent_bg_color, 0.12); border-radius: 16px; padding: 12px 14px; }
.kit-soft { background: alpha(currentColor, 0.06); border-radius: 16px; }
.kit-mark { color: mix(@accent_bg_color, @window_fg_color, 0.4); }
.kit-round { min-width: 44px; min-height: 44px; border-radius: 999px; padding: 0; }
.kit-over { background: alpha(black, 0.62); color: white; border-radius: 999px; padding: 6px 10px; margin: 14px; }
.kit-over button, .kit-over label, .kit-over scale { color: white; }
`;

export const path = (...parts) => GLib.build_filenamev(parts);
export const exists = file => GLib.file_test(file, GLib.FileTest.EXISTS);
export const read = file => {
    try {
        return new TextDecoder().decode(GLib.file_get_contents(file)[1]);
    } catch {
        return '';
    }
};
export const readJson = (file, none) => {
    try {
        return JSON.parse(read(file)) ?? none;
    } catch {
        return none;
    }
};
export const write = (file, text) => {
    GLib.mkdir_with_parents(GLib.path_get_dirname(file), 0o700);
    GLib.file_set_contents_full(file, text, GLib.FileSetContentsFlags.CONSISTENT, 0o600);
};
export const later = (ms, run) => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
    run();
    return GLib.SOURCE_REMOVE;
});
export const clear = box => {
    for (let c = box.get_first_child(); c; c = box.get_first_child()) box.remove(c);
};
export const label = (text, css = [], more = {}) => new Gtk.Label({label: text, xalign: 0, halign: Gtk.Align.START, ellipsize: Pango.EllipsizeMode.END, css_classes: css, ...more});
export const box = (children, more = {}) => {
    const b = new Gtk.Box({spacing: 8, ...more});
    for (const c of children) if (c) b.append(c);
    return b;
};
export const column = (children, more = {}) => box(children, {orientation: Gtk.Orientation.VERTICAL, ...more});
export const button = (icon_name, tooltip_text, run, css = ['flat'], more = {}) => {
    const b = new Gtk.Button({icon_name, tooltip_text, valign: Gtk.Align.CENTER, css_classes: css, ...more});
    b.connect('clicked', () => run(b));
    return b;
};
export const words = (text, run, css = [], more = {}) => {
    const b = new Gtk.Button({label: text, css_classes: css, valign: Gtk.Align.CENTER, ...more});
    b.connect('clicked', () => run(b));
    return b;
};

// a menu button from [['Words', run], …]; the names are made into actions of the window
let menus = 0;
export function menu(window, rows, icon_name = 'open-menu-symbolic', tooltip_text = 'More') {
    const model = new Gio.Menu(), group = new Gio.SimpleActionGroup(), id = `menu${menus++}`;
    rows.filter(Boolean).forEach(([text, run], i) => {
        const action = new Gio.SimpleAction({name: `a${i}`});
        action.connect('activate', run);
        group.add_action(action);
        model.append(text, `${id}.a${i}`);
    });
    window.insert_action_group(id, group);
    return new Gtk.MenuButton({icon_name, menu_model: model, tooltip_text, valign: Gtk.Align.CENTER});
}

// a program of ours that answers in lines of JSON: line({…}) for each, then done(worked)
export function run(argv, line, done = () => {}, input = null) {
    let proc;
    try {
        proc = Gio.Subprocess.new(argv, Gio.SubprocessFlags.STDOUT_PIPE | (input === null ? 0 : Gio.SubprocessFlags.STDIN_PIPE));
    } catch (e) {
        printerr(`${argv[0]}: ${e.message}`);
        later(0, () => done(false));
        return {stop() {}};
    }
    if (input !== null) {
        const pipe = proc.get_stdin_pipe();
        pipe.write_all(new TextEncoder().encode(input), null);
        pipe.close(null);
    }
    let live = true;
    const out = new Gio.DataInputStream({base_stream: proc.get_stdout_pipe()});
    const next = () => out.read_line_async(GLib.PRIORITY_DEFAULT, null, (s, res) => {
        let text = null;
        try {
            [text] = s.read_line_finish_utf8(res);
        } catch {}
        if (text === null) {
            proc.wait_async(null, () => live && done(proc.get_successful()));
            return;
        }
        try {
            if (live && text) line(JSON.parse(text));
        } catch (e) {
            printerr(`${argv[1]}: ${e.message}`);
        }
        next();
    });
    next();
    return {
        stop() {
            live = false;
            proc.send_signal(15);
        },
    };
}
export const python = (script, args, line, done, input) => run(['/usr/bin/python3', '-I', path(APP, ...script.split('/')), ...args], line, done, input);
export const spawn = argv => {
    try {
        Gio.Subprocess.new(argv, Gio.SubprocessFlags.NONE);
        return true;
    } catch {
        return false;
    }
};
export const aiw = args => spawn([path(APP, 'aiw'), ...args]);
export const show = file => spawn(['nautilus', '--select', file.startsWith('file:') ? file : Gio.File.new_for_path(file).get_uri()]);
export const copy = text => Gdk.Display.get_default().get_clipboard().set(text);
export const trash = file => {
    try {
        return Gio.File.new_for_path(file).trash(null);
    } catch {
        return false;
    }
};
// guest mode of the desktop: nothing of the person, and no Claude
export const GUEST = GLib.getenv('AIW_GUEST') === '1';
export const canAI = key => {
    if (GUEST) return false;
    const conf = readSettings();
    return conf.enabled === 'on' && conf[key] === 'on';
};

// Claude beside what is open: buttons for the usual things, a line to write in, the answer under it. Asks only after a click.
//   key: its setting; chips: [[words, wish], …]; ask(wish) → [task of quick.py, data] or null; answer(got) → text to show
export class ClaudePane {
    constructor({key, title = 'Claude', chips = [], hint = 'Ask about it…', ask: given, answer = got => got.text, buttons = () => []}) {
        this.on = canAI(key);
        this._given = given;
        this._answer = answer;
        this._more = buttons;
        this._entry = new Gtk.Entry({placeholder_text: hint, hexpand: true, secondary_icon_name: 'go-next-symbolic', secondary_icon_tooltip_text: 'Ask'});
        this._entry.connect('activate', () => this.ask(this._entry.text.trim()));
        this._entry.connect('icon-press', () => this.ask(this._entry.text.trim()));
        this._chips = new Gtk.FlowBox({selection_mode: Gtk.SelectionMode.NONE, column_spacing: 4, row_spacing: 4, max_children_per_line: 4, homogeneous: false});
        for (const [text, wish] of chips) this._chips.append(words(text, () => this.ask(wish ?? text), ['pill-small']));
        this._said = new Gtk.Label({wrap: true, wrap_mode: Pango.WrapMode.WORD_CHAR, selectable: true, xalign: 0, valign: Gtk.Align.START, hexpand: true});
        this._buttons = new Gtk.Box({spacing: 6, halign: Gtk.Align.END});
        this._card = column([this._said, this._buttons], {css_classes: ['kit-answer'], visible: false, spacing: 10});
        const scroll = new Gtk.ScrolledWindow({child: this._card, vexpand: true, hscrollbar_policy: Gtk.PolicyType.NEVER});
        this.widget = column([box([new Gtk.Image({icon_name: 'starred-symbolic', css_classes: ['kit-mark']}), label(title, ['heading'])]), this._chips, scroll, this._entry],
            {spacing: 12, margin_top: 14, margin_bottom: 14, margin_start: 14, margin_end: 14, width_request: 260, visible: this.on});
    }

    reset() {
        this._now?.cancel();
        this._now = null;
        this._busy(false);
        this._card.visible = false;
        this._entry.text = '';
    }

    _busy(busy) {
        this._entry.sensitive = this._chips.sensitive = !busy;
    }

    say(text, buttons = []) {
        this._card.visible = !!text;
        this._said.label = text ?? '';
        clear(this._buttons);
        this._buttons.visible = buttons.length > 0;
        for (const [name, go] of buttons) this._buttons.append(words(name, go));
    }

    ask(wish) {
        const given = wish && this.on && this._given(wish);
        if (!given) return;
        this._now?.cancel();
        this._busy(true);
        this.say('Claude is looking…');
        this._now = ask(given[0], given[1], (got, error) => {
            this._now = null;
            this._busy(false);
            if (!got) {
                this.say(error);
                return;
            }
            const text = this._answer(got, wish);
            if (text) this.say(text, [['Copy', () => copy(text)], ...this._more(got, wish)]);
            else this.say('');
        });
    }
}
export {ask};

// one window for each app; asked again with other files, the same window takes them
export function start({id, name, make, css = ''}) {
    const app = new Adw.Application({application_id: id, flags: Gio.ApplicationFlags.HANDLES_COMMAND_LINE | (GUEST ? Gio.ApplicationFlags.NON_UNIQUE : 0)});
    let main = null;
    app.connect('startup', () => {
        const style = new Gtk.CssProvider();
        style.load_from_string(CSS + css);
        Gtk.StyleContext.add_provider_for_display(Gdk.Display.get_default(), style, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION);
        Gtk.Window.set_default_icon_name(id);
        GLib.set_application_name(name);
    });
    app.connect('command-line', (_a, line) => {
        const args = line.get_arguments().slice(1).filter(a => a);
        main ??= make(app);
        main.open?.(args, name => line.create_file_for_arg(name));
        main.window?.present();
        return 0;
    });
    app.run([System.programInvocationName, ...System.programArgs]);
}
