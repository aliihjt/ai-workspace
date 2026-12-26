// You, in a small circle on the screen, for a recording (the shell's recorder.js starts it and keeps it above the other windows).
// Drag it anywhere; the picture is the camera's own, like a mirror, and goes nowhere else.

import GLib from 'gi://GLib';
import Gdk from 'gi://Gdk?version=4.0';
import Gst from 'gi://Gst?version=1.0';
import 'gi://GstApp?version=1.0';
import Gtk from 'gi://Gtk?version=4.0';

const SIZE = 220, SIDE = 440;
Gst.init(null);
let pipeline;
try {
    pipeline = Gst.parse_launch(`${GLib.getenv('AIW_CAMERA') || 'v4l2src'} ! decodebin ! videoconvert ! aspectratiocrop aspect-ratio=1/1 ! videoscale ! videoflip method=horizontal-flip ! video/x-raw,format=RGBA,width=${SIDE},height=${SIDE} ! appsink name=out max-buffers=1 drop=true sync=false`);
} catch (e) {
    print(`The camera can’t be used here: ${e.message}`);
    imports.system.exit(1);
}
const app = new Gtk.Application({application_id: 'org.aiworkspace.CameraBubble', flags: 32});
app.connect('activate', () => {
    const css = new Gtk.CssProvider();
    css.load_from_string('window.aiw-camera { background: none; box-shadow: none; } .aiw-circle { border-radius: 999px; background: #202024; }');
    Gtk.StyleContext.add_provider_for_display(Gdk.Display.get_default(), css, Gtk.STYLE_PROVIDER_PRIORITY_USER + 5);
    const picture = new Gtk.Picture({content_fit: Gtk.ContentFit.COVER, width_request: SIZE, height_request: SIZE, css_classes: ['aiw-circle'], overflow: Gtk.Overflow.HIDDEN});
    const window = new Gtk.ApplicationWindow({application: app, title: 'You', decorated: false, resizable: false, default_width: SIZE, default_height: SIZE, css_classes: ['aiw-camera'],
        child: new Gtk.WindowHandle({child: picture, halign: Gtk.Align.CENTER, valign: Gtk.Align.CENTER})});
    const sink = pipeline.get_by_name('out');
    pipeline.set_state(Gst.State.PLAYING);
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, 40, () => {
        const sample = sink.try_pull_sample(0);
        if (sample) {
            const buffer = sample.get_buffer(), bytes = buffer.extract_dup(0, buffer.get_size());
            picture.set_paintable(Gdk.MemoryTexture.new(SIDE, SIDE, Gdk.MemoryFormat.R8G8B8A8, bytes, SIDE * 4));
        }
        const wrong = pipeline.get_bus().pop_filtered(Gst.MessageType.ERROR);
        if (wrong) {
            print('No camera was found, or another app is using it.');
            pipeline.set_state(Gst.State.NULL);
            app.quit();
            return GLib.SOURCE_REMOVE;
        }
        return GLib.SOURCE_CONTINUE;
    });
    window.present();
});
app.run([]);
