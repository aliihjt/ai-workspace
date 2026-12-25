// Settings › This PC › Screen time: how long each app was used today and in the last week. Counted by the desktop
// (life.js), kept only in $DATA/screentime.json.

import Adw from 'gi://Adw?version=1';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

const TIMES = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace', 'screentime.json']);
const MOST = 12;
const long = s => (s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.round(s % 3600 / 60)} min` : s >= 60 ? `${Math.round(s / 60)} min` : 'less than a minute');
const sum = day => Object.values(day ?? {}).reduce((a, b) => a + b, 0);

export class ScreenTimePage {
    constructor(row) {
        this._row = row;
        this.widget = new Gtk.ScrolledWindow({vexpand: true});
        this._ago = 0;
    }

    open() {
        let all = {};
        try {
            all = JSON.parse(new TextDecoder().decode(GLib.file_get_contents(TIMES)[1]));
        } catch {}
        const page = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 18, margin_top: 18, margin_bottom: 22, margin_start: 28, margin_end: 28});
        const now = GLib.DateTime.new_now_local(), days = Array.from({length: 7}, (_x, i) => now.add_days(i - 6));
        const totals = days.map(d => sum(all[d.format('%Y-%m-%d')])), most = Math.max(...totals, 3600);

        const week = new Adw.PreferencesGroup({title: 'The last week', description: `${long(sum(totals) / 7)} a day. Click a day to see its apps.`});
        const bars = new Gtk.Box({homogeneous: true, spacing: 10, css_classes: ['card'], height_request: 170});
        days.forEach((day, i) => {
            const ago = 6 - i, b = new Gtk.Button({css_classes: ['flat', 'aiw-bar-day', ...ago === this._ago ? ['aiw-bar-chosen'] : []], tooltip_text: `${day.format('%A')}: ${long(totals[i])}`});
            const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 4, valign: Gtk.Align.END});
            box.append(new Gtk.Label({label: totals[i] < 60 ? '' : totals[i] < 3600 ? `${Math.round(totals[i] / 60)}m` : `${(totals[i] / 3600).toFixed(1)}h`, css_classes: ['caption', 'dim-label']}));
            box.append(new Gtk.Box({css_classes: ['aiw-bar'], height_request: Math.max(3, Math.round(totals[i] / most * 92)), halign: Gtk.Align.CENTER, width_request: 26}));
            box.append(new Gtk.Label({label: ago ? day.format('%a') : 'Today', css_classes: ['caption']}));
            b.child = box;
            b.connect('clicked', () => {
                this._ago = ago;
                this.open();
            });
            bars.append(b);
        });
        week.add(bars);
        page.append(week);

        const day = days[6 - this._ago], used = Object.entries(all[day.format('%Y-%m-%d')] ?? {}).filter(([, s]) => s >= 60).sort((a, b) => b[1] - a[1]);
        const apps = new Adw.PreferencesGroup({title: this._ago ? day.format('%A') : 'Today', description: used.length ? long(sum(all[day.format('%Y-%m-%d')])) : 'Nothing to show yet. Each app shows up after a minute of use.'});
        for (const [id, s] of used.slice(0, MOST)) {
            let app = null;
            try {
                app = Gio.DesktopAppInfo.new(id);
            } catch {}
            const row = new Adw.ActionRow({title: GLib.markup_escape_text(app?.get_display_name() ?? id.replace(/\.desktop$/, ''), -1), subtitle: long(s)});
            row.add_prefix(new Gtk.Image({gicon: app?.get_icon() ?? new Gio.ThemedIcon({name: 'application-x-executable'}), pixel_size: 32}));
            row.add_suffix(new Gtk.LevelBar({value: s / used[0][1], valign: Gtk.Align.CENTER, width_request: 150}));
            apps.add(row);
        }
        page.append(apps);

        const more = new Adw.PreferencesGroup({description: 'Only this PC knows it. 60 days are kept.'});
        for (const row of this._row) row.get_parent()?.remove?.(row);
        for (const row of this._row) more.add(row);
        const forget = new Adw.ActionRow({title: 'Forget all of it', activatable: true});
        forget.add_prefix(new Gtk.Image({icon_name: 'user-trash-symbolic'}));
        forget.connect('activated', () => {
            GLib.unlink(TIMES);
            this.open();
        });
        more.add(forget);
        page.append(more);
        this.widget.child = new Adw.Clamp({child: page, maximum_size: 760});
    }
}
