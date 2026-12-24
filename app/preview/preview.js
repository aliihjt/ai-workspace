// Quick preview: press Space on a file in Files and see it without opening it. Files (Nautilus) asks the D-Bus name
// org.gnome.NautilusPreviewer; the extension puts a service file for it in the user's folder (Taste › Desktop › Quick
// preview), so this app answers. Pictures, videos, music, PDF, text and code, folders; for the rest the file's facts.
// Under the file, Claude: a summary, a simple explanation, Persian, or a question (A). Asked only by a click.
// Space or Esc closes it, the arrows go to the next file, Enter opens the file. Started with `aiw preview-service`.

import System from 'system';

import Adw from 'gi://Adw?version=1';
import Gdk from 'gi://Gdk?version=4.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';
import Pango from 'gi://Pango';

import {ask} from '../shell/claude@aiworkspace/ai.js';
import {readSettings} from '../shell/claude@aiworkspace/taste.js';

let GdkWayland = null;  // teaches the window's surface to attach to another app's window
try {
    ({default: GdkWayland} = await import('gi://GdkWayland?version=4.0'));
} catch {}

const XML = `<node>
  <interface name="org.gnome.NautilusPreviewer2">
    <method name="ShowFile">
      <arg type="s" name="FileUri" direction="in"/>
      <arg type="s" name="WindowHandle" direction="in"/>
      <arg type="b" name="CloseIfShown" direction="in"/>
    </method>
    <method name="Close"/>
    <signal name="SelectionEvent"><arg type="u" name="Direction"/></signal>
    <property name="Visible" type="b" access="read"/>
    <property name="ParentHandle" type="s" access="read"/>
  </interface>
</node>`;
const TEXT_TYPES = /(json|xml|javascript|x-shellscript|yaml|toml|x-desktop)$/;
const TEXT_LIMIT = 256 * 1024;   // the first part of a long text is enough for a look
const PDF_PAGES = 12;
const QUIT_AFTER_S = 120;        // nobody asked for a while: free the memory (D-Bus starts it again)
const TMP = GLib.build_filenamev([GLib.get_user_cache_dir(), 'aiworkspace', 'preview']);
const CSS = `
.aiw-preview { border-radius: 18px; }
.aiw-preview textview { padding: 14px 20px; font-size: 11pt; }
.aiw-claude { padding: 10px 14px; }
.aiw-claude .answer { font-size: 11.5pt; padding: 4px 4px 8px 4px; }
.aiw-claude button { border-radius: 999px; padding: 4px 14px; }
.aiw-claude entry { border-radius: 999px; }
.aiw-preview .pdf-page { background: white; margin: 8px 20px; box-shadow: 0 2px 10px alpha(black, 0.3); }
`;

const label = (text, classes = []) => new Gtk.Label({label: text, css_classes: classes, wrap: true, justify: Gtk.Justification.CENTER,
    wrap_mode: Pango.WrapMode.WORD_CHAR, max_width_chars: 50});

function fact(name, value) {
    return value ? `${name}: ${value}` : null;
}

class Preview {
    constructor() {
        this.app = new Adw.Application({application_id: 'org.gnome.NautilusPreviewer', flags: Gio.ApplicationFlags.IS_SERVICE,
            inactivity_timeout: QUIT_AFTER_S * 1000});
        this.app.connect('startup', () => this._startup());
        this.app.connect('activate', () => {});
        this.app.connect('shutdown', () => this._cleanTmp());
        // before the app takes its name: otherwise the first Space that starts it finds nobody and is lost
        this._dbus = Gio.DBusExportedObject.wrapJSObject(XML, this);
        this._dbus.export(Gio.DBus.session, '/org/gnome/NautilusPreviewer');
        this._work = 0;  // a late answer (a PDF still being drawn) for an earlier file is dropped
    }

    get Visible() { return !!this._window; }
    get ParentHandle() { return this._handle ?? ''; }

    _startup() {
        const css = new Gtk.CssProvider();
        css.load_from_string(CSS);
        Gtk.StyleContext.add_provider_for_display(Gdk.Display.get_default(), css, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION);
    }

    ShowFile(uri, handle, closeIfShown) {
        if (closeIfShown && this._window && this._uri === uri) {
            this.Close();
            return;
        }
        const first = !this._window;
        if (first) this._build();
        this._uri = uri;
        this._file = Gio.File.new_for_uri(uri);
        this._load();
        this._window.present();
        this._setParent(handle);
        if (first) this._dbus.emit_property_changed('Visible', new GLib.Variant('b', true));
    }

    Close() {
        this._window?.close();
    }

    _build() {
        this._title = new Adw.WindowTitle();
        const header = new Adw.HeaderBar({title_widget: this._title});
        this._openButton = new Gtk.Button({label: 'Open', css_classes: ['suggested-action']});
        this._openButton.connect('clicked', () => this._open());
        header.pack_end(this._openButton);
        this._view = new Adw.ToolbarView();
        this._view.add_top_bar(header);
        this._view.add_bottom_bar(this._buildClaude());
        this._window = new Adw.Window({application: this.app, content: this._view, css_classes: ['background', 'aiw-preview'],
            title: 'Preview', default_width: 720, default_height: 520});
        const keys = new Gtk.EventControllerKey({propagation_phase: Gtk.PropagationPhase.CAPTURE});
        keys.connect('key-pressed', (_c, key) => {
            if (this._entry.get_delegate()?.has_focus) {  // typing a question: the keys are for the text
                if (key !== Gdk.KEY_Escape) return Gdk.EVENT_PROPAGATE;
                this._window.set_focus(null);
                return Gdk.EVENT_STOP;
            }
            if ([Gdk.KEY_a, Gdk.KEY_A, Gdk.KEY_Arabic_sheen].includes(key) && this._claude.visible) {
                this._entry.grab_focus();
                return Gdk.EVENT_STOP;
            }
            const direction = {[Gdk.KEY_Up]: Gtk.DirectionType.UP, [Gdk.KEY_Down]: Gtk.DirectionType.DOWN,
                [Gdk.KEY_Left]: Gtk.DirectionType.LEFT, [Gdk.KEY_Right]: Gtk.DirectionType.RIGHT}[key];
            if (key === Gdk.KEY_Escape || key === Gdk.KEY_space) this.Close();
            else if (key === Gdk.KEY_Return || key === Gdk.KEY_KP_Enter) this._open();
            else if (direction !== undefined) this._dbus.emit_signal('SelectionEvent', new GLib.Variant('(u)', [direction]));
            else return Gdk.EVENT_PROPAGATE;
            return Gdk.EVENT_STOP;
        });
        this._window.add_controller(keys);
        this._window.connect('close-request', () => {
            this._work++;
            this._stopMedia();
            this._asking?.cancel();
            this._asking = null;
            this._window = null;
            this._uri = this._file = null;
            this._cleanTmp();
            this._dbus.emit_property_changed('Visible', new GLib.Variant('b', false));
            return false;
        });
    }

    // ---- Claude, under the file
    _buildClaude() {
        this._answer = new Gtk.Label({wrap: true, wrap_mode: Pango.WrapMode.WORD_CHAR, xalign: 0, css_classes: ['answer'], hexpand: true});
        this._answerBox = new Gtk.ScrolledWindow({child: this._answer, propagate_natural_height: true, max_content_height: 240,
            hscrollbar_policy: Gtk.PolicyType.NEVER, visible: false});
        const row = new Gtk.Box({spacing: 8});
        this._askButtons = [['summary', 'Summarize', 'What this file is, and its main points'],
            ['simple', 'Explain simply', 'The same in very simple words'],
            ['persian', 'In Persian', 'What this file says, in Persian']].map(([kind, words, about]) => {
            const button = new Gtk.Button({label: words, tooltip_text: about, focusable: false});
            button.connect('clicked', () => this._ask({kind}));
            row.append(button);
            return button;
        });
        this._entry = new Gtk.Entry({placeholder_text: 'Ask Claude about it…', hexpand: true});
        const go = () => {
            const question = this._entry.text.trim();
            if (question) this._ask({question});
            else this._entry.grab_focus();
        };
        this._entry.connect('activate', go);
        row.append(this._entry);
        const send = new Gtk.Button({label: 'Ask', focusable: false, tooltip_text: 'Send your question about this file to Claude'});
        send.connect('clicked', go);
        row.append(send);
        this._askButtons.push(send);
        this._claude = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 4, css_classes: ['aiw-claude']});
        this._claude.append(this._answerBox);
        this._claude.append(row);
        return this._claude;
    }

    // another file: the answer about the last one goes
    _resetClaude(readable) {
        this._asking?.cancel();
        this._asking = null;
        const conf = readSettings();
        this._claude.visible = readable && conf.enabled === 'on' && conf.aipreview === 'on';
        this._answerBox.visible = false;
        this._entry.text = '';
        for (const button of this._askButtons) button.sensitive = true;
    }

    _ask(what) {
        this._asking?.cancel();
        const say = text => {
            this._answer.label = text;
            this._answerBox.visible = true;
        };
        for (const button of this._askButtons) button.sensitive = false;
        say('Reading…');
        this._asking = ask('file', {path: this._file.get_path(), type: this._type, ...what}, (answer, error) => {
            this._asking = null;
            for (const button of this._askButtons) button.sensitive = true;
            say(answer?.text ?? error);
        });
    }

    // on top of the Files window it came from
    _setParent(handle) {
        this._handle = handle;
        this._dbus.emit_property_changed('ParentHandle', new GLib.Variant('s', handle));
        if (!GdkWayland || !handle.startsWith('wayland:')) return;
        try {
            this._window.get_surface().set_transient_for_exported(handle.slice('wayland:'.length));
        } catch (e) {
            console.log(`preview: no parent window: ${e.message}`);
        }
    }

    _open() {
        const uri = this._uri;
        this.Close();
        Gio.AppInfo.launch_default_for_uri_async(uri, null, null, (_s, res) => {
            try {
                Gio.AppInfo.launch_default_for_uri_finish(res);
            } catch (e) {
                console.log(`preview: ${e.message}`);
            }
        });
    }

    _stopMedia() {
        this._media?.set_playing?.(false);
        this._media = null;
    }

    _show(widget, w = 720, h = 520) {
        this._view.content = widget;
        this._window.set_default_size(Math.round(w), Math.round(h));
    }

    _load() {
        const work = ++this._work;
        this._stopMedia();
        const file = this._file;
        this._resetClaude(false);
        let info;
        try {
            info = file.query_info('standard::*,time::modified,thumbnail::path', Gio.FileQueryInfoFlags.NONE, null);
        } catch (e) {
            this._title.title = file.get_basename() ?? '';
            this._title.subtitle = '';
            this._show(new Adw.StatusPage({icon_name: 'dialog-warning-symbolic', title: 'Can’t show this file', description: GLib.markup_escape_text(e.message, -1)}));
            return;
        }
        const type = info.get_content_type() ?? '';
        const size = GLib.format_size(info.get_size());
        const folder = info.get_file_type() === Gio.FileType.DIRECTORY;
        this._title.title = info.get_display_name();
        this._title.subtitle = folder ? 'Folder' : `${Gio.content_type_get_description(type)}, ${size}`;
        const path = file.get_path();
        this._type = type;
        // what Claude can read here: words, pictures, PDF, office files, the names in a folder
        const words = Gio.content_type_is_a(type, 'text/plain') || TEXT_TYPES.test(type);
        this._resetClaude(!!path && (folder || words || /^image\/(png|jpeg|gif|webp)$/.test(type) || type === 'application/pdf' ||
            /officedocument\.(wordprocessingml\.document|presentationml\.presentation|spreadsheetml\.sheet)$|opendocument\.(text|presentation|spreadsheet)$/.test(type)));
        try {
            if (folder) this._folder(file);
            else if (/^image\//.test(type) && path) this._picture(path);
            else if (/^(video|audio)\//.test(type)) this._play(file, type);
            else if (type === 'application/pdf' && path) this._pdf(path, info, work);
            else if (words) this._text(file);
            else this._facts(info);
        } catch (e) {
            console.log(`preview: ${e.message}`);
            this._facts(info);
        }
    }

    _picture(path) {
        const texture = Gdk.Texture.new_from_filename(path);
        const w = texture.get_width(), h = texture.get_height();
        const scale = Math.min(1, 1000 / w, 660 / h);
        this._title.subtitle += `, ${w} × ${h}`;
        this._show(new Gtk.Picture({paintable: texture, content_fit: Gtk.ContentFit.SCALE_DOWN, vexpand: true, hexpand: true}),
            Math.max(420, w * scale), Math.max(300, h * scale + 47));
    }

    _play(file, type) {
        const media = Gtk.MediaFile.new_for_file(file);
        this._media = media;
        media.play();
        if (type.startsWith('audio/')) {
            const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 24, valign: Gtk.Align.CENTER, margin_start: 40, margin_end: 40});
            box.append(new Gtk.Image({icon_name: 'audio-x-generic-symbolic', pixel_size: 96}));
            box.append(new Gtk.MediaControls({media_stream: media}));
            this._show(box, 520, 320);
        } else {
            this._show(new Gtk.Video({media_stream: media, autoplay: true, hexpand: true, vexpand: true}), 900, 560);
        }
        media.connect('notify::error', () => {
            if (this._media !== media || !media.error) return;
            this._show(new Adw.StatusPage({icon_name: 'video-x-generic-symbolic', title: 'No player for this file here',
                description: 'Press Enter to open it in its own app.'}));
        });
    }

    // the first pages as pictures, with pdftoppm (part of Zorin)
    _pdf(path, info, work) {
        if (!GLib.find_program_in_path('pdftoppm')) {
            this._facts(info);
            return;
        }
        this._cleanTmp();
        GLib.mkdir_with_parents(TMP, 0o700);
        this._show(new Gtk.Spinner({spinning: true, halign: Gtk.Align.CENTER, valign: Gtk.Align.CENTER, width_request: 40, height_request: 40}), 760, 820);
        const proc = Gio.Subprocess.new(['pdftoppm', '-r', '96', '-l', `${PDF_PAGES}`, '-png', path, GLib.build_filenamev([TMP, 'page'])],
            Gio.SubprocessFlags.STDERR_SILENCE);
        proc.wait_async(null, () => {
            if (work !== this._work || !this._window) return;
            const pages = [];
            const list = Gio.File.new_for_path(TMP).enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
            for (let page = list.next_file(null); page; page = list.next_file(null)) pages.push(page.get_name());
            if (!pages.length) {
                this._facts(info);
                return;
            }
            const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, margin_top: 8, margin_bottom: 8});
            for (const name of pages.sort()) {
                const texture = Gdk.Texture.new_from_filename(GLib.build_filenamev([TMP, name]));
                box.append(new Gtk.Picture({paintable: texture, css_classes: ['pdf-page'], halign: Gtk.Align.CENTER,
                    width_request: 780, height_request: Math.round(780 * texture.get_height() / texture.get_width())}));
            }
            this._show(new Gtk.ScrolledWindow({child: box, vexpand: true}), 860, 820);
        });
    }

    _text(file) {
        const stream = file.read(null);
        const bytes = stream.read_bytes(TEXT_LIMIT, null);
        stream.close(null);
        const text = new TextDecoder().decode(bytes.get_data() ?? new Uint8Array()).replace(/\0/g, '');
        const view = new Gtk.TextView({editable: false, cursor_visible: false, wrap_mode: Gtk.WrapMode.WORD_CHAR, monospace: true});
        view.buffer.text = bytes.get_size() >= TEXT_LIMIT ? `${text}\n\n…` : text;
        this._show(new Gtk.ScrolledWindow({child: view, vexpand: true}), 760, 620);
    }

    _folder(file) {
        const names = [];
        const list = file.enumerate_children('standard::display-name,standard::icon,standard::is-hidden,standard::type',
            Gio.FileQueryInfoFlags.NONE, null);
        for (let info = list.next_file(null); info && names.length < 500; info = list.next_file(null)) {
            if (!info.get_is_hidden()) names.push([info.get_display_name(), info.get_icon(), info.get_file_type() === Gio.FileType.DIRECTORY]);
        }
        this._title.subtitle = names.length === 0 ? 'Empty folder' : `Folder, ${names.length === 500 ? '500 or more' : names.length} item${names.length === 1 ? '' : 's'}`;
        const box = new Gtk.ListBox({selection_mode: Gtk.SelectionMode.NONE, css_classes: ['boxed-list'], valign: Gtk.Align.START,
            margin_top: 14, margin_bottom: 14, margin_start: 18, margin_end: 18});
        names.sort((a, b) => b[2] - a[2] || a[0].localeCompare(b[0]));
        for (const [name, icon] of names) {
            const row = new Gtk.Box({spacing: 12, margin_top: 8, margin_bottom: 8, margin_start: 12, margin_end: 12});
            row.append(new Gtk.Image({gicon: icon, pixel_size: 24}));
            row.append(new Gtk.Label({label: name, ellipsize: Pango.EllipsizeMode.MIDDLE, xalign: 0}));
            box.append(row);
        }
        this._show(names.length ? new Gtk.ScrolledWindow({child: box, vexpand: true})
            : new Adw.StatusPage({icon_name: 'folder-symbolic', title: 'Empty folder'}), 520, 520);
    }

    _facts(info) {
        const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 14, valign: Gtk.Align.CENTER, margin_start: 30, margin_end: 30});
        const thumb = info.get_attribute_byte_string('thumbnail::path');
        if (thumb) box.append(new Gtk.Picture({file: Gio.File.new_for_path(thumb), content_fit: Gtk.ContentFit.SCALE_DOWN, height_request: 256}));
        else box.append(new Gtk.Image({gicon: info.get_icon(), pixel_size: 128}));
        box.append(label(info.get_display_name(), ['title-2']));
        const changed = info.get_modification_date_time()?.to_local().format('%-d %B %Y, %H:%M');
        box.append(label([Gio.content_type_get_description(info.get_content_type() ?? ''), fact('Size', GLib.format_size(info.get_size())),
            fact('Changed', changed)].filter(Boolean).join('\n'), ['dim-label']));
        this._show(box, 520, 420);
    }

    _cleanTmp() {  // the pages of the last PDF
        const dir = Gio.File.new_for_path(TMP);
        try {
            const list = dir.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
            for (let f = list.next_file(null); f; f = list.next_file(null)) dir.get_child(f.get_name()).delete(null);
        } catch {}
    }
}

const preview = new Preview();
System.exit(preview.app.run([System.programInvocationName]));
