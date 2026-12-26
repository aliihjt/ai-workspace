// The first time Browser is opened: what it is, how big, and one button. browser.py does the work; then the browser opens.

import System from 'system';

import Adw from 'gi://Adw?version=1';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

const PY = GLib.build_filenamev([GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]), 'browser.py']);

function tool(what, done) {
    const p = Gio.Subprocess.new(['python3', '-I', PY, what], Gio.SubprocessFlags.STDOUT_PIPE);
    p.communicate_utf8_async(null, null, (_p, res) => {
        let got = {};
        try {
            got = JSON.parse(p.communicate_utf8_finish(res)[1]);
        } catch {}
        done(got);
    });
}

const app = new Adw.Application({application_id: 'io.github.ungoogled_software.ungoogled_chromium', flags: Gio.ApplicationFlags.NON_UNIQUE});
app.connect('activate', () => {
    Gtk.Window.set_default_icon_name('org.aiworkspace.Browser');
    const get = new Gtk.Button({label: 'Get it', css_classes: ['pill', 'suggested-action'], halign: Gtk.Align.CENTER});
    const all = new Adw.SwitchRow({title: 'Open all links here', subtitle: 'Links in other apps open in this browser'});
    const list = new Gtk.ListBox({css_classes: ['boxed-list'], selection_mode: Gtk.SelectionMode.NONE});
    list.append(all);
    const wait = new Gtk.ProgressBar({visible: false});
    const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 18});
    for (const part of [list, get, wait]) box.append(part);
    const page = new Adw.StatusPage({icon_name: 'org.aiworkspace.Browser', title: 'Browser', child: new Adw.Clamp({maximum_size: 380, child: box}),
        description: 'Chromium without Google’s parts, in the colour of your desktop. Ads are blocked, and Claude sits beside the page when you ask.\n\nAbout 450 MB the first time, for your user only.'});
    const view = new Adw.ToolbarView({content: page});
    view.add_top_bar(new Adw.HeaderBar({show_title: false}));
    const window = new Adw.ApplicationWindow({application: app, title: 'Browser', default_width: 520, default_height: 560, content: view});
    let pulse = 0;
    const working = on => {
        get.sensitive = !on;
        wait.visible = on;
        if (on && !pulse) {
            pulse = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 150, () => {
                wait.pulse();
                return GLib.SOURCE_CONTINUE;
            });
        } else if (!on && pulse) {
            GLib.source_remove(pulse);
            pulse = 0;
        }
    };
    const look = () => tool('state', now => {
        if (now.here && !now.busy) {
            if (all.active) tool('default', () => {});
            Gio.Subprocess.new(['python3', '-I', PY, 'open', ...ARGV], Gio.SubprocessFlags.NONE);
            GLib.timeout_add(GLib.PRIORITY_DEFAULT, 700, () => {
                window.close();
                return GLib.SOURCE_REMOVE;
            });
            return;
        }
        working(!!now.busy);
        get.label = now.busy ? 'Getting it…' : now.failed ? 'Try again' : 'Get it';
        if (now.failed) page.description = 'It could not be fetched. Is the internet on? Nothing was changed.';
        if (now.busy) {
            GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 2, () => {
                look();
                return GLib.SOURCE_REMOVE;
            });
        }
    });
    get.connect('clicked', () => {
        working(true);
        get.label = 'Getting it…';
        tool('get', got => {
            if (got.error) {
                working(false);
                page.description = got.error;
                get.label = 'Try again';
            } else {
                look();
            }
        });
    });
    look();
    window.present();
});
app.run([System.programInvocationName]);
