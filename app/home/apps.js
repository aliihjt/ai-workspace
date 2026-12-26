// Settings › Tools › Stock apps: what Zorin OS does not have yet, one click each (app/system/stockapps.py).

import Adw from 'gi://Adw?version=1';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

const AIW = GLib.build_filenamev([GLib.get_home_dir(), '.local', 'bin', 'aiw']);

function ask(args, done) {
    try {
        const proc = Gio.Subprocess.new([AIW, 'apps', ...args], Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
        proc.communicate_utf8_async(null, null, (p, res) => {
            let got = null;
            try {
                got = JSON.parse(p.communicate_utf8_finish(res)[1]);
            } catch {}
            done(got);
        });
    } catch {
        done(null);
    }
}

export function appsGroup() {
    const group = new Adw.PreferencesGroup({title: 'Stock apps', description: 'Picked for 4lii OS. Get only what you want: no password, for your user only.'});
    const rows = new Map();
    let timer = 0;
    const show = app => {
        let row = rows.get(app.id);
        if (!row) {
            row = new Adw.ActionRow({title: app.name});
            row.sign = new Gtk.Image({pixel_size: 32});
            row.add_prefix(row.sign);
            row.button = new Gtk.Button({valign: Gtk.Align.CENTER});
            row.button.connect('clicked', () => {
                if (row.here) return ask(['open', app.id], () => {});
                row.button.sensitive = false;
                row.button.label = 'Getting it…';
                ask(['get', app.id], got => {
                    if (got && !got.error) return fill();
                    row.button.sensitive = true;
                    row.button.label = 'Try again';
                    row.subtitle = got?.error ?? 'That didn’t work. Try again.';
                });
            });
            row.add_suffix(row.button);
            rows.set(app.id, row);
            group.add(row);
        }
        row.here = app.here;
        const known = Gtk.IconTheme.get_for_display(row.get_display()).has_icon(app.icon);  // its own picture comes with the app
        row.sign.icon_name = known ? app.icon : app.sign;
        row.subtitle = app.failed && !app.here ? 'It could not be downloaded. Check the internet and try again.' : [app.about, app.here ? '' : app.size].filter(Boolean).join(' · ');
        row.button.sensitive = !app.busy;
        row.button.label = app.busy ? 'Getting it…' : app.here ? 'Open' : app.failed ? 'Try again' : 'Get';
        row.button.tooltip_text = app.here ? `Open ${app.name}` : `Put ${app.name} on this PC`;
    };
    const fill = () => ask(['list'], list => {
        (list ?? []).forEach(show);
        // looks again only while something is loaded
        if (!timer && list?.some(app => app.busy)) {
            timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 3, () => {
                timer = 0;
                fill();
                return GLib.SOURCE_REMOVE;
            });
        }
    });
    group.connect('map', fill);
    return group;
}
