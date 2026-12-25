// The shelf: a narrow window at the edge of the screen that keeps files while you go to another folder or app. Drag them in and out.
// The shell's shelf.js opens it, puts it at the edge and adds to $DATA/shelf.json. The files stay where they are; only their places are kept.

import Gdk from 'gi://Gdk?version=4.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';
import Pango from 'gi://Pango';

const DATA = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace']), LIST = GLib.build_filenamev([DATA, 'shelf.json']);
const AIW = GLib.build_filenamev([GLib.get_home_dir(), '.local', 'bin', 'aiw']);
const read = () => {
    try {
        return JSON.parse(new TextDecoder().decode(GLib.file_get_contents(LIST)[1])).filter(p => typeof p === 'string' && GLib.file_test(p, GLib.FileTest.EXISTS));
    } catch {
        return [];
    }
};
const write = list => GLib.file_set_contents_full(LIST, JSON.stringify([...new Set(list)].slice(-200)), GLib.FileSetContentsFlags.CONSISTENT, 0o600);
const run = argv => Gio.Subprocess.new(argv, Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE);
const filesOf = paths => paths.map(p => Gio.File.new_for_path(p));

function picture(path) {
    try {
        const info = Gio.File.new_for_path(path).query_info('standard::icon,thumbnail::path,standard::content-type', Gio.FileQueryInfoFlags.NONE, null);
        const thumb = info.get_attribute_byte_string('thumbnail::path');
        if (thumb) return Gtk.Image.new_from_file(thumb);
        return Gtk.Image.new_from_gicon(info.get_icon());
    } catch {
        return new Gtk.Image({icon_name: 'text-x-generic'});
    }
}

const app = new Gtk.Application({application_id: 'org.aiworkspace.Shelf', flags: Gio.ApplicationFlags.FLAGS_NONE});
app.connect('activate', () => {
    if (app.get_active_window() ?? app.get_windows()[0]) {
        app.get_windows()[0].present();
        return;
    }
    const css = new Gtk.CssProvider();
    css.load_from_string('window.aiw-shelf { background: none; box-shadow: none; } .aiw-shelf-box { background-color: @theme_bg_color; color: @theme_fg_color; border-radius: 22px; padding: 12px; } .aiw-shelf-row { padding: 6px 8px; border-radius: 12px; } .aiw-shelf-row:hover { background: alpha(currentColor, 0.08); } .aiw-shelf-in { outline: 2px dashed alpha(currentColor, 0.5); outline-offset: -8px; }');
    Gtk.StyleContext.add_provider_for_display(Gdk.Display.get_default(), css, Gtk.STYLE_PROVIDER_PRIORITY_USER + 5);
    const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 8, css_classes: ['aiw-shelf-box']});
    const window = new Gtk.ApplicationWindow({application: app, title: 'Shelf', decorated: false, resizable: false, default_width: 250, css_classes: ['aiw-shelf'], child: box});
    const head = new Gtk.Box({spacing: 4}), title = new Gtk.Label({css_classes: ['heading'], xalign: 0, hexpand: true});
    const tool = (icon_name, tooltip_text, f) => {
        const b = new Gtk.Button({icon_name, tooltip_text, css_classes: ['flat', 'circular']});
        b.connect('clicked', f);
        return b;
    };
    head.append(title);
    head.append(tool('window-close-symbolic', 'Close; the files stay on the shelf', () => window.close()));
    box.append(head);
    const list = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 2});
    box.append(new Gtk.ScrolledWindow({child: list, propagate_natural_height: true, max_content_height: 380, hscrollbar_policy: Gtk.PolicyType.NEVER, width_request: 226}));
    const about = new Gtk.Label({wrap: true, justify: Gtk.Justification.CENTER, css_classes: ['dim-label'], margin_top: 16, margin_bottom: 16, max_width_chars: 24});
    box.append(about);
    const tools = new Gtk.Box({spacing: 4, halign: Gtk.Align.CENTER});
    box.append(tools);
    let here = [];

    // out: the files go to where they are dropped, and leave the shelf
    const outOf = (widget, paths) => {
        const drag = new Gtk.DragSource({actions: Gdk.DragAction.COPY | Gdk.DragAction.MOVE});
        drag.connect('prepare', () => Gdk.ContentProvider.new_union([Gdk.ContentProvider.new_for_value(Gdk.FileList.new_from_list(filesOf(paths()))),
            Gdk.ContentProvider.new_for_bytes('text/uri-list', new TextEncoder().encode(`${filesOf(paths()).map(f => f.get_uri()).join('\r\n')}\r\n`))]));
        let failed = false, mine = [];
        drag.connect('drag-begin', (_d, d) => {
            failed = false;
            mine = [...paths()];
            drag.set_icon(new Gtk.WidgetPaintable({widget}), 20, 20);
            d.connect('cancel', () => (failed = true));
        });
        drag.connect('drag-end', () => {
            if (!failed) write(read().filter(p => !mine.includes(p)));
        });
        widget.add_controller(drag);
    };
    const all = new Gtk.Box({spacing: 8, css_classes: ['aiw-shelf-row'], tooltip_text: 'Drag this to take all of them'});
    all.append(new Gtk.Image({icon_name: 'edit-copy-symbolic'}));
    const allWords = new Gtk.Label({xalign: 0, hexpand: true});
    all.append(allWords);
    outOf(all, () => here);
    box.insert_child_after(all, head);

    const show = () => {
        here = read();
        title.label = here.length ? `Shelf (${here.length})` : 'Shelf';
        about.label = 'Drag files here. They wait until you drag them out somewhere else.';
        about.visible = !here.length;
        tools.visible = here.length > 0;
        all.visible = here.length > 1;
        allWords.label = `All ${here.length} together`;
        while (list.get_first_child()) list.remove(list.get_first_child());
        for (const path of here) {
            const name = GLib.path_get_basename(path), row = new Gtk.Box({spacing: 8, css_classes: ['aiw-shelf-row'], tooltip_text: `${name}: drag it out, or click twice to open it`});
            const image = picture(path);
            image.pixel_size = 32;
            row.append(image);
            row.append(new Gtk.Label({label: name, xalign: 0, hexpand: true, ellipsize: Pango.EllipsizeMode.MIDDLE}));
            const off = tool('list-remove-symbolic', 'Off the shelf; the file stays in its folder', () => write(read().filter(p => p !== path)));
            row.append(off);
            const twice = new Gtk.GestureClick();
            twice.connect('pressed', (_g, n) => n === 2 && Gio.AppInfo.launch_default_for_uri(Gio.File.new_for_path(path).get_uri(), null));
            row.add_controller(twice);
            outOf(row, () => [path]);
            list.append(row);
        }
    };
    const ask = tool('aiworkspace', 'Ask Claude about them', () => Gio.DBus.session.call('org.aiworkspace.Claude', '/org/aiworkspace/Claude', 'org.aiworkspace.Claude', 'AskAbout', new GLib.Variant('(as)', [here]), null, Gio.DBusCallFlags.NONE, 3000, null, null));
    if (!Gtk.IconTheme.get_for_display(Gdk.Display.get_default()).has_icon('aiworkspace')) ask.icon_name = 'starred-symbolic';
    if (!GLib.getenv('AIW_NO_CLAUDE')) tools.append(ask);
    tools.append(tool('send-to-symbolic', 'Send to a phone or PC', () => run([AIW, 'send', ...here])));
    tools.append(tool('image-x-generic-symbolic', 'Make ready to post: sizes, background, smaller', () => run([AIW, 'studio', ...here])));
    tools.append(tool('user-trash-symbolic', 'Clear the shelf; the files stay in their folders', () => write([])));

    const drop = Gtk.DropTarget.new(Gdk.FileList.$gtype, Gdk.DragAction.COPY);
    drop.connect('enter', () => {
        box.add_css_class('aiw-shelf-in');
        return Gdk.DragAction.COPY;
    });
    drop.connect('leave', () => box.remove_css_class('aiw-shelf-in'));
    drop.connect('drop', (_d, value) => {
        box.remove_css_class('aiw-shelf-in');
        write([...read(), ...value.get_files().map(f => f.get_path()).filter(Boolean)]);
        return true;
    });
    window.add_controller(drop);
    const watch = Gio.File.new_for_path(LIST).monitor_file(Gio.FileMonitorFlags.WATCH_MOVES, null);
    watch.connect('changed', () => show());
    window.watch = watch;
    show();
    window.present();
});
app.run([]);
