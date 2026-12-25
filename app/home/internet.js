// Settings › Internet use: how much, day by day (counted by the desktop, net.js), the package you bought, low data and DNS.

import Adw from 'gi://Adw?version=1';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

import {bytes, period, used} from '../shell/claude@aiworkspace/netdays.js';

const DATA = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace']);
const NET = ['/usr/bin/python3', '-I', GLib.build_filenamev([DATA, 'app', 'system', 'net.py'])];
const LIMIT = GLib.build_filenamev([DATA, 'netlimit.json']);
const escape = text => GLib.markup_escape_text(text, -1);
const readJson = path => {
    try {
        return JSON.parse(new TextDecoder().decode(GLib.file_get_contents(path)[1])) ?? {};
    } catch {
        return {};
    }
};

export class InternetPage {
    constructor(run, taste) {
        this._run = run;
        this.widget = new Adw.PreferencesPage();
        const use = this._use = new Adw.PreferencesGroup({title: 'The last 30 days'});
        this._bars = new Gtk.Box({homogeneous: true, spacing: 2, css_classes: ['card'], height_request: 150});
        use.add(this._bars);
        this.widget.add(use);
        const now = new Adw.PreferencesGroup();
        this._today = new Adw.ActionRow({title: 'Today'});
        now.add(this._today);
        this.widget.add(now);

        const pack = new Adw.PreferencesGroup({title: 'Your package', description: 'With its size here, 4lii OS tells you at 80% and when it is used up. Only this PC is counted, not your phone.'});
        const limit = readJson(LIMIT);
        this._gb = Adw.SpinRow.new_with_range(0, 5000, 5);
        this._gb.set({title: 'Size in GB', subtitle: '0: no package', value: limit.gb ?? 0});
        this._days = Adw.SpinRow.new_with_range(1, 365, 1);
        this._days.set({title: 'Lasts for, in days', value: limit.days ?? 30});
        this._left = new Adw.ActionRow({title: 'Used'});
        this._level = new Gtk.LevelBar({valign: Gtk.Align.CENTER, width_request: 200});
        this._left.add_suffix(this._level);
        const fresh = new Adw.ActionRow({title: 'I bought it today', subtitle: 'Counts from 0 again', activatable: true});
        fresh.add_prefix(new Gtk.Image({icon_name: 'view-refresh-symbolic'}));
        fresh.connect('activated', () => this._save({from: this._day()}));
        for (const row of [this._gb, this._days]) row.connect('notify::value', () => !this._filling && this._save({}));
        for (const row of [this._gb, this._days, this._left, fresh]) pack.add(row);
        this.widget.add(pack);

        this._dns = new Adw.PreferencesGroup({title: 'DNS', description: 'Who finds the addresses of websites. Another one can open sites that do not load, or stop ads. It is set for the network you use now.'});
        this._other = new Adw.EntryRow({title: 'Another address, like 1.1.1.1', show_apply_button: true});
        this._other.connect('apply', () => this._net(['dns', this._other.text]));
        this._said = new Adw.ActionRow({visible: false});
        this._dns.add(this._said);
        this._rows = [];
        this.widget.add(this._dns);

        const more = new Adw.PreferencesGroup({title: 'On this page and in the Control Center'});
        for (const row of [taste.row('netuse', 'Count internet use', 'Each day, kept only on this PC'), taste.row('lowdata', 'Low data', 'A button that makes updates and cloud files wait'),
            taste.row('dns', 'DNS button', 'Another DNS server with one click')]) more.add(row);
        this.widget.add(more);
    }

    _day() { return GLib.DateTime.new_now_local().format('%Y-%m-%d'); }

    _save(what) {
        const limit = {from: this._day(), ...readJson(LIMIT), gb: this._gb.value, days: this._days.value, ...what};
        try {
            GLib.file_set_contents(LIMIT, JSON.stringify(limit));
        } catch {}
        this._fill();
    }

    open() {
        this._fill();
        this._net(['state']);
    }

    _fill() {
        const use = readJson(GLib.build_filenamev([DATA, 'netuse.json'])), limit = readJson(LIMIT), today = this._day();
        const now = GLib.DateTime.new_now_local(), days = Array.from({length: 30}, (_x, i) => now.add_days(i - 29));
        const sums = days.map(d => (use.days?.[d.format('%Y-%m-%d')] ?? [0, 0]).reduce((a, b) => a + b)), most = Math.max(...sums, 1e8);
        for (let child; (child = this._bars.get_first_child());) this._bars.remove(child);
        days.forEach((d, i) => {
            const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 4, valign: Gtk.Align.END, margin_top: 12, margin_bottom: 8, tooltip_text: `${d.format('%A, %-d %B')}: ${bytes(sums[i])}`,
                css_classes: i === 29 ? ['aiw-bar-chosen'] : []});
            box.append(new Gtk.Box({css_classes: ['aiw-bar'], height_request: Math.max(2, Math.round(sums[i] / most * 100)), halign: Gtk.Align.CENTER, width_request: 12}));
            box.append(new Gtk.Label({label: (29 - i) % 5 ? '' : d.format('%-d'), css_classes: ['caption', 'dim-label']}));
            this._bars.append(box);
        });
        this._use.description = `${bytes(sums.reduce((a, b) => a + b))} in all, ${bytes(sums.reduce((a, b) => a + b) / Math.max(1, sums.filter(Boolean).length))} on a usual day`;
        const [down, up] = use.days?.[today] ?? [0, 0];
        this._today.subtitle = `${bytes(down)} down, ${bytes(up)} up`;
        const {from, left} = period(limit, today), sum = used(use, from);
        this._left.visible = !!limit.gb;
        this._left.title = `${bytes(sum)} of ${limit.gb} GB`;
        this._left.subtitle = left === 1 ? 'The last day' : `${left} days to go`;
        this._level.value = limit.gb ? Math.min(1, sum / (limit.gb * 1e9)) : 0;
    }

    _net(args) {
        if (args[0] !== 'state') this._tell('Changing…');
        this._run([...NET, ...args], out => {
            let got = {};
            try {
                got = JSON.parse(out);
            } catch {}
            this._tell(got.error ?? '');
            if (got.servers) this._servers(got);
        });
    }

    _tell(words) {
        this._said.visible = !!words;
        this._said.title = escape(words);
    }

    _servers({servers, dns, network}) {
        for (const row of this._rows) this._dns.remove(row);
        let first = null;
        const known = ['auto', ...servers.map(s => s.id)];
        this._rows = [{id: 'auto', name: 'Automatic', about: 'The network’s own'}, ...servers].map(({id, name, about}) => {
            const row = new Adw.ActionRow({title: escape(name), subtitle: escape(about)}), pick = new Gtk.CheckButton({valign: Gtk.Align.CENTER, active: id === dns, sensitive: !!network});
            if (first) pick.group = first;
            else first = pick;
            pick.connect('toggled', () => pick.active && this._net(['dns', id]));
            row.add_prefix(pick);
            row.activatable_widget = pick;
            this._dns.add(row);
            return row;
        });
        this._other.text = known.includes(dns) ? '' : dns;
        this._dns.add(this._other);
        this._rows.push(this._other);
    }
}
