// A small window with the things that use the accent colour, to see the theme's colour in apps.
// gjs -m tools/gtk-test.js 4   (GTK 4)   |   gjs -m tools/gtk-test.js 3   (GTK 3)
import System from 'system';

const version = (ARGV[0] || '4') === '3' ? '3.0' : '4.0';
const {default: Gtk} = await import(`gi://Gtk?version=${version}`);
const {default: GLib} = await import('gi://GLib');

const gtk4 = version === '4.0';
if (gtk4) Gtk.init();
else Gtk.init(null);

const win = new Gtk.Window({title: `Colours in apps (GTK ${version[0]})`, default_width: 420, default_height: 360});
const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 14,
    margin_top: 24, margin_bottom: 24, margin_start: 24, margin_end: 24});
const add = w => (gtk4 ? box.append(w) : box.pack_start(w, false, false, 0));

const sw = new Gtk.Switch({active: true, halign: Gtk.Align.START});
add(sw);
const check = new Gtk.CheckButton({label: 'A ticked box', active: true});
add(check);
const scale = new Gtk.Scale({orientation: Gtk.Orientation.HORIZONTAL,
    adjustment: new Gtk.Adjustment({lower: 0, upper: 100, value: 65})});
add(scale);
const progress = new Gtk.ProgressBar({fraction: 0.7});
add(progress);
const button = new Gtk.Button({label: 'Main button', halign: Gtk.Align.START});
button.get_style_context().add_class('suggested-action');
add(button);

if (gtk4) {
    win.set_child(box);
    win.present();
} else {
    win.add(box);
    win.show_all();
}
const loop = new GLib.MainLoop(null, false);
GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 30, () => {
    loop.quit();
    return GLib.SOURCE_REMOVE;
});
win.connect(gtk4 ? 'close-request' : 'delete-event', () => {
    loop.quit();
    return false;
});
loop.run();
System.exit(0);
