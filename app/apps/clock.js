// Clock: alarms, a timer, a stopwatch and the time in other cities. alarms.py keeps the alarms and lets systemd ring them, so they ring
// also when this window is closed (the PC has to be on).  `aiw clock [alarms|timer|stopwatch|world | --ring JSON]`

import Adw from 'gi://Adw?version=1';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

import {clean, days, next, understand, until, watch} from './clocklist.js';
import {DATA, box, button, clear, column, label, later, path, python, readJson, start, words} from './kit.js';

const CSS = `
.clock-big { font-size: 64px; font-weight: 200; font-feature-settings: "tnum"; }
.clock-row { font-size: 26px; font-weight: 300; font-feature-settings: "tnum"; }
.clock-ring { font-size: 84px; font-weight: 200; font-feature-settings: "tnum"; }
.clock-day { min-width: 38px; min-height: 38px; padding: 0; border-radius: 999px; }
`;
const FILE = path(DATA, 'clock.json');
const WEEK = [[6, 'Sa'], [0, 'Su'], [1, 'Mo'], [2, 'Tu'], [3, 'We'], [4, 'Th'], [5, 'Fr']];
const LONG = {6: 'Saturday', 0: 'Sunday', 1: 'Monday', 2: 'Tuesday', 3: 'Wednesday', 4: 'Thursday', 5: 'Friday'};
const SOUND = '/usr/share/sounds/freedesktop/stereo/alarm-clock-elapsed.oga';
const city = zone => zone.split('/').at(-1).replace(/_/g, ' ');

// a sound again and again, until it is stopped
function noise() {
    let live = true, proc = null;
    const go = () => {
        if (!live) return;
        try {
            proc = Gio.Subprocess.new([GLib.find_program_in_path('pw-play') ? 'pw-play' : 'paplay', SOUND], Gio.SubprocessFlags.STDERR_SILENCE);
            proc.wait_async(null, () => later(400, go));
        } catch {}
    };
    go();
    return () => {
        live = false;
        proc?.send_signal(15);
    };
}

class Clock {
    constructor(app) {
        this.app = app;
        this.data = {alarms: [], timers: [], cities: []};
        this.sw = {run: 0, kept: 0, laps: []};
    }

    _build() {
        this.window = new Adw.ApplicationWindow({application: this.app, title: 'Clock', default_width: 560, default_height: 640, width_request: 370, height_request: 420});
        this.pages = new Adw.ViewStack({vexpand: true});
        this.pages.add_titled_with_icon(this._alarms(), 'alarms', 'Alarms', 'alarm-symbolic');
        this.pages.add_titled_with_icon(this._timer(), 'timer', 'Timer', 'preferences-system-time-symbolic');
        this.pages.add_titled_with_icon(this._stopwatch(), 'stopwatch', 'Stopwatch', 'media-playback-start-symbolic');
        this.pages.add_titled_with_icon(this._world(), 'world', 'World', 'mark-location-symbolic');
        const header = new Adw.HeaderBar(), wide = new Adw.ViewSwitcher({stack: this.pages, policy: Adw.ViewSwitcherPolicy.WIDE}), bar = new Adw.ViewSwitcherBar({stack: this.pages});
        header.title_widget = wide;
        const view = new Adw.ToolbarView({content: this.pages});
        view.add_top_bar(header);
        view.add_bottom_bar(bar);
        this.toasts = new Adw.ToastOverlay({child: view});
        this.window.content = this.toasts;
        const small = new Adw.Breakpoint({condition: Adw.BreakpointCondition.parse('max-width: 540sp')});
        small.add_setter(bar, 'reveal', true);
        small.add_setter(header, 'title_widget', new Adw.WindowTitle({title: 'Clock'}));
        this.window.add_breakpoint(small);
        this.pages.connect('notify::visible-child-name', () => this._move());
        this.window.connect('notify::suspended', () => this._move());
        // written also by `aiw alarm` and when one rings
        this._file = Gio.File.new_for_path(FILE).monitor(Gio.FileMonitorFlags.WATCH_MOVES, null);
        this._file.connect('changed', () => {
            if (this._soon) return;
            this._soon = later(150, () => {
                this._soon = 0;
                this._read();
            });
        });
        this.window.connect('close-request', () => {
            if (this._tick) GLib.source_remove(this._tick);
            this._tick = 0;
            this._file.cancel();
            this.window = null;
            return false;
        });
        this._read();
    }

    toast(title) {
        this.toasts.add_toast(new Adw.Toast({title: GLib.markup_escape_text(title, -1), timeout: 4}));
    }

    _py(args, done = () => {}, input = null) {
        python('apps/alarms.py', args, got => (args[0] === 'set' || args[0] === 'timer') && got.rings === false && this.toast('It could not be set: the system’s timers don’t answer.'), () => {
            this._read();
            done();
        }, input);
    }

    _read() {
        if (!this.window) return;
        const got = readJson(FILE, {});
        this.data = {alarms: (got.alarms ?? []).map(clean).filter(Boolean), timers: (got.timers ?? []).filter(t => t.end * 1000 > Date.now()), cities: got.cities ?? []};
        this._fillAlarms();
        this._fillTimers();
        this._fillWorld();
        this._move();
    }

    // the clock runs only where something moves, and only while it can be seen
    _move() {
        const page = this.pages.visible_child_name, want = !this.window || this.window.suspended ? 0 : page === 'stopwatch' && this.sw.run ? 100 : (page === 'timer' && this.data.timers.length) ? 250 : ['world', 'alarms'].includes(page) ? 5000 : 0;
        if (want === this._pace && this._tick) {
            this._now();
            return;
        }
        if (this._tick) GLib.source_remove(this._tick);
        this._pace = want;
        this._tick = want ? GLib.timeout_add(GLib.PRIORITY_DEFAULT, want, () => {
            this._now();
            return GLib.SOURCE_CONTINUE;
        }) : 0;
        this._now();
    }

    _now() {
        const page = this.pages.visible_child_name;
        if (page === 'stopwatch') this.swTime.label = watch(this._elapsed(), true);
        if (page === 'timer') {
            for (const [t, l] of this.timerLabels ?? []) l.label = watch(Math.max(0, Math.ceil(t.end - Date.now() / 1000)) * 1000);
        }
        if (page === 'world') this._cityTimes();
        if (page === 'alarms') this._nextLine();
    }

    // ---------------------------------------------------------------- alarms
    _alarms() {
        this.nextLine = label('', ['dim-label'], {halign: Gtk.Align.CENTER, wrap: true});
        this.quick = new Adw.EntryRow({title: '“7:30 every day”, “8 pm call Sara”, “25 minutes”', show_apply_button: true});
        this.quick.connect('apply', () => {
            const got = understand(this.quick.text, new Date());
            if (!got) {
                this.toast('Write a time, for example: 7:30 every day');
                return;
            }
            this.quick.text = '';
            if (got.timer) {
                this._py(['timer', String(got.timer), got.name]);
                this.pages.visible_child_name = 'timer';
            } else {
                this._set({...got.alarm, id: undefined});
            }
        });
        const fresh = new Gtk.ListBox({css_classes: ['boxed-list'], selection_mode: Gtk.SelectionMode.NONE});
        fresh.append(this.quick);
        this.alarmList = new Gtk.ListBox({css_classes: ['boxed-list'], selection_mode: Gtk.SelectionMode.NONE});
        this.alarmList.connect('row-activated', (_l, row) => this._edit(row._alarm));
        const add = words('New alarm', () => this._edit(null), ['pill', 'suggested-action'], {halign: Gtk.Align.CENTER});
        return this._paper([this.nextLine, fresh, this.alarmList, add, label('This PC has to be on. If it sleeps, the alarm rings when it wakes up.', ['dim-label', 'caption'], {wrap: true, halign: Gtk.Align.CENTER, justify: Gtk.Justification.CENTER, ellipsize: 0})]);
    }

    _paper(parts) {
        return new Gtk.ScrolledWindow({hscrollbar_policy: Gtk.PolicyType.NEVER, child: new Adw.Clamp({maximum_size: 520, child: column(parts, {spacing: 16, margin_top: 18, margin_bottom: 24, margin_start: 14, margin_end: 14})})});
    }

    _set(alarm, done) {
        this._py(['set'], done, JSON.stringify(alarm));
    }

    _nextLine() {
        const now = new Date(), first = this.data.alarms.filter(a => a.on).map(a => next(a, now)).filter(Boolean).sort((a, b) => a - b)[0];
        const text = first ? `Rings ${until(first, now)}` : 'No alarm is on';
        if (this.nextLine.label !== text) this.nextLine.label = text;
    }

    _fillAlarms() {
        clear(this.alarmList);
        this.alarmList.visible = this.data.alarms.length > 0;
        for (const a of this.data.alarms) {
            const on = new Gtk.Switch({active: a.on, valign: Gtk.Align.CENTER, tooltip_text: 'On or off'});
            on.connect('notify::active', () => this._py([on.active ? 'on' : 'off', a.id]));
            const line = box([column([label(a.time, ['clock-row']), label([a.name, days(a.days)].filter(Boolean).join('  ·  '), ['dim-label', 'caption'])], {spacing: 0, hexpand: true, opacity: a.on ? 1 : 0.55}), on], {margin_top: 8, margin_bottom: 8, margin_start: 16, margin_end: 14});
            const row = new Gtk.ListBoxRow({child: line, activatable: true, tooltip_text: 'Change it'});
            row._alarm = a;
            this.alarmList.append(row);
        }
    }

    _edit(alarm) {
        const soon = new Date(Date.now() + 36e5), [h, m] = (alarm?.time ?? `${soon.getHours()}:00`).split(':').map(Number);
        const spin = (max, value) => {
            const s = new Gtk.SpinButton({adjustment: new Gtk.Adjustment({lower: 0, upper: max, step_increment: 1, page_increment: 5}), orientation: Gtk.Orientation.VERTICAL, wrap: true, numeric: true, css_classes: ['clock-row'], width_chars: 2});
            s.connect('output', () => {
                s.text = String(s.get_value_as_int()).padStart(2, '0');
                return true;
            });
            s.value = value;
            return s;
        };
        const [hour, minute] = [spin(23, h), spin(59, m)], chosen = new Set(alarm?.days ?? []);
        const week = box(WEEK.map(([d, name]) => {
            const b = new Gtk.ToggleButton({label: name, active: chosen.has(d), css_classes: ['clock-day'], tooltip_text: LONG[d]});
            b.connect('toggled', () => (b.active ? chosen.add(d) : chosen.delete(d)));
            return b;
        }), {halign: Gtk.Align.CENTER, spacing: 6});
        const name = new Gtk.Entry({text: alarm?.name ?? '', placeholder_text: 'Name', max_length: 80});
        const d = new Adw.AlertDialog({heading: alarm ? 'Alarm' : 'New alarm', default_response: 'set', close_response: 'no',
            extra_child: column([box([hour, label(':', ['clock-row']), minute], {halign: Gtk.Align.CENTER}), week, label('No day chosen: it rings once.', ['dim-label', 'caption'], {halign: Gtk.Align.CENTER}), name], {spacing: 14})});
        if (alarm) {
            d.add_response('drop', 'Delete');
            d.set_response_appearance('drop', Adw.ResponseAppearance.DESTRUCTIVE);
        }
        d.add_response('no', 'Cancel');
        d.add_response('set', 'Set it');
        d.set_response_appearance('set', Adw.ResponseAppearance.SUGGESTED);
        d.connect('response', (_d, what) => {
            if (what === 'drop') this._py(['remove', alarm.id]);
            if (what !== 'set') return;
            hour.update();
            minute.update();
            const two = s => String(s.get_value_as_int()).padStart(2, '0');
            this._set({id: alarm?.id, time: `${two(hour)}:${two(minute)}`, days: [...chosen], name: name.text, on: true});
        });
        d.present(this.window);
    }

    // ---------------------------------------------------------------- timer
    _timer() {
        this.timerLeft = column([], {spacing: 14});
        const quick = new Gtk.FlowBox({selection_mode: Gtk.SelectionMode.NONE, max_children_per_line: 4, min_children_per_line: 3, column_spacing: 6, row_spacing: 6, homogeneous: true});
        for (const min of [1, 3, 5, 10, 15, 25, 45, 60]) quick.append(words(min === 60 ? '1 hour' : `${min} min`, () => this._py(['timer', String(min * 60)]), ['pill']));
        const own = new Adw.EntryRow({title: 'Another time: “12 minutes tea”, “1h 30m”', show_apply_button: true});
        own.connect('apply', () => {
            const got = understand(/^\s*[\d۰-۹]+\s*$/.test(own.text) ? `${own.text} minutes` : own.text, new Date());
            if (got?.timer) {
                this._py(['timer', String(got.timer), got.name]);
                own.text = '';
            } else {
                this.toast('Write how long, for example: 12 minutes');
            }
        });
        const list = new Gtk.ListBox({css_classes: ['boxed-list'], selection_mode: Gtk.SelectionMode.NONE});
        list.append(own);
        return this._paper([this.timerLeft, quick, list, label('It rings also when this window is closed.', ['dim-label', 'caption'], {halign: Gtk.Align.CENTER})]);
    }

    _fillTimers() {
        clear(this.timerLeft);
        this.timerLabels = [];
        this.timerLeft.visible = this.data.timers.length > 0;
        for (const t of this.data.timers) {
            const left = label('', ['clock-big'], {halign: Gtk.Align.CENTER});
            this.timerLabels.push([t, left]);
            this.timerLeft.append(column([t.name && label(t.name, ['heading'], {halign: Gtk.Align.CENTER}), left, box([words('One more minute', () => this._py(['remove', t.id], () => this._py(['timer', String(Math.max(1, Math.round(t.end - Date.now() / 1000)) + 60), t.name]))), words('Stop', () => this._py(['remove', t.id]), ['destructive-action'])], {halign: Gtk.Align.CENTER})], {spacing: 6}));
        }
    }

    // ---------------------------------------------------------------- stopwatch
    _elapsed() {
        return this.sw.kept + (this.sw.run ? (GLib.get_monotonic_time() - this.sw.run) / 1000 : 0);
    }

    _stopwatch() {
        this.swTime = label('0:00.0', ['clock-big'], {halign: Gtk.Align.CENTER});
        this.laps = new Gtk.ListBox({css_classes: ['boxed-list'], selection_mode: Gtk.SelectionMode.NONE, visible: false});
        const lap = words('Lap', () => {
            if (this.sw.run) {
                const at = this._elapsed(), n = this.sw.laps.push(at), row = new Adw.ActionRow({title: `Lap ${n}`, subtitle: watch(at, true)});
                row.add_suffix(label(watch(at - (this.sw.laps[n - 2] ?? 0), true)));
                this.laps.prepend(row);
                this.laps.visible = true;
            } else {
                this.sw = {run: 0, kept: 0, laps: []};
                clear(this.laps);
                this.laps.visible = false;
                sync();
            }
        }, ['pill']);
        const go = words('Start', () => {
            this.sw.kept = this._elapsed();
            this.sw.run = this.sw.run ? 0 : GLib.get_monotonic_time();
            sync();
        }, ['pill', 'suggested-action']);
        const sync = () => {
            go.label = this.sw.run ? 'Stop' : this.sw.kept ? 'Go on' : 'Start';
            lap.label = this.sw.run || !this.sw.kept ? 'Lap' : 'Back to 0';
            lap.sensitive = !!(this.sw.run || this.sw.kept);
            this._move();
        };
        lap.sensitive = false;
        return this._paper([this.swTime, box([lap, go], {halign: Gtk.Align.CENTER}), this.laps]);
    }

    // ---------------------------------------------------------------- the world
    _world() {
        this.worldList = new Gtk.ListBox({css_classes: ['boxed-list'], selection_mode: Gtk.SelectionMode.NONE});
        const add = words('Add a city', () => this._addCity(), ['pill', 'suggested-action'], {halign: Gtk.Align.CENTER});
        this.here = label('', ['clock-big'], {halign: Gtk.Align.CENTER});
        return this._paper([this.here, this.worldList, add]);
    }

    _fillWorld() {
        clear(this.worldList);
        this.cityLabels = [];
        this.worldList.visible = this.data.cities.length > 0;
        for (const zone of this.data.cities) {
            const time = label('', ['clock-row']), row = new Adw.ActionRow({title: city(zone)});
            row.add_suffix(time);
            row.add_suffix(button('user-trash-symbolic', 'Take it away', () => this._cities(this.data.cities.filter(c => c !== zone))));
            this.cityLabels.push([zone, time, row]);
            this.worldList.append(row);
        }
    }

    _cityTimes() {
        const now = GLib.DateTime.new_now_local();
        this.here.label = now.format('%H:%M');
        for (const [zone, time, row] of this.cityLabels ?? []) {
            const tz = GLib.TimeZone.new_identifier(zone), there = tz && now.to_timezone(tz);
            if (!there) continue;
            const by = (there.get_utc_offset() - now.get_utc_offset()) / 36e8, day = there.get_day_of_month() - now.get_day_of_month();
            time.label = there.format('%H:%M');
            row.subtitle = [!day ? 'Today' : day === 1 || day < -1 ? 'Tomorrow' : 'Yesterday', by ? `${Math.abs(by)} h ${by > 0 ? 'ahead' : 'behind'}` : 'the same time'].join(', ');
        }
    }

    _cities(list) {
        this._py(['cities'], () => {}, JSON.stringify(list));
    }

    _addCity() {
        const zones = ['/usr/share/zoneinfo/zone1970.tab', '/usr/share/zoneinfo/zone.tab'].map(f => {
            try {
                return new TextDecoder().decode(GLib.file_get_contents(f)[1]).split('\n').filter(l => /^[A-Z,]+\t/.test(l)).map(l => l.split('\t')[2]);
            } catch {
                return [];
            }
        }).flat();
        const all = [...new Set(zones)].filter(z => /\//.test(z)).sort((a, b) => city(a).localeCompare(city(b)));
        const search = new Gtk.SearchEntry({placeholder_text: 'A city: Berlin, Dubai, Toronto…', margin_start: 12, margin_end: 12, margin_bottom: 8}), list = new Gtk.ListBox({css_classes: ['navigation-sidebar']});
        const fill = () => {
            clear(list);
            const word = search.text.trim().toLowerCase().replace(/ /g, '_');
            for (const z of all.filter(x => x.toLowerCase().includes(word)).slice(0, 60)) {
                const row = new Gtk.ListBoxRow({child: box([label(city(z), [], {hexpand: true}), label(z.split('/')[0], ['dim-label', 'caption'])], {margin_top: 8, margin_bottom: 8})});
                row._zone = z;
                list.append(row);
            }
        };
        search.connect('search-changed', fill);
        fill();
        const view = new Adw.ToolbarView({content: new Gtk.ScrolledWindow({child: list, vexpand: true})});
        view.add_top_bar(new Adw.HeaderBar());
        view.add_top_bar(search);
        const d = new Adw.Dialog({title: 'Add a city', child: view, content_width: 380, content_height: 480});
        list.connect('row-activated', (_l, row) => {
            d.close();
            if (!this.data.cities.includes(row._zone)) this._cities([...this.data.cities, row._zone]);
        });
        d.present(this.window);
    }

    // ---------------------------------------------------------------- it rings
    ring({id, kind, name, time}) {
        const title = name || (kind === 'timer' ? 'The time is up' : 'Alarm'), stop = noise();
        const w = new Adw.ApplicationWindow({application: this.app, title: 'Clock', default_width: 420, default_height: 380, resizable: false});
        let over = 0;
        const end = () => {
            stop();
            if (over) GLib.source_remove(over);
            over = 0;
            this.app.withdraw_notification(`ring-${id}`);
            w.destroy();
        };
        const again = min => {
            this._py(['timer', String(min * 60), name]);
            end();
        };
        const clock = label(time || GLib.DateTime.new_now_local().format('%H:%M'), ['clock-ring'], {halign: Gtk.Align.CENTER});
        w.content = new Gtk.WindowHandle({child: column([new Gtk.Image({icon_name: 'alarm-symbolic', pixel_size: 40, css_classes: ['kit-mark']}), clock, label(title, ['title-2'], {halign: Gtk.Align.CENTER, wrap: true}),
            box([words(kind === 'timer' ? 'One more minute' : 'In 9 minutes again', () => again(kind === 'timer' ? 1 : 9), ['pill']), words('Stop', end, ['pill', 'suggested-action'])], {halign: Gtk.Align.CENTER, margin_top: 14})], {spacing: 12, valign: Gtk.Align.CENTER, margin_top: 24, margin_bottom: 24, margin_start: 24, margin_end: 24})});
        w.connect('close-request', () => {
            end();
            return true;
        });
        const n = new Gio.Notification();
        n.set_title(title);
        n.set_body(time ? `It is ${time}.` : 'Timer');
        n.set_priority(Gio.NotificationPriority.URGENT);
        this.app.send_notification(`ring-${id}`, n);
        over = later(5 * 60000, () => {  // nobody is there
            over = 0;
            end();
        });
        w.present();
    }

    open(args) {
        if (args[0] === '--ring') {
            try {
                this.ring(JSON.parse(args[1]));
            } catch (e) {
                printerr(e.message);
            }
            if (!this.window) return;
        }
        if (!this.window) this._build();
        if (['alarms', 'timer', 'stopwatch', 'world'].includes(args[0])) this.pages.visible_child_name = args[0];
    }
}

start({id: 'org.aiworkspace.Clock', name: 'Clock', css: CSS, make: app => new Clock(app)});
