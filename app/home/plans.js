// Settings › Plans: everything you planned, and your week: what got done, how long the screen was on, what comes. Claude helps with
// both when asked. The list is $DATA/plans.json (planfile.js), the same as in the clock menu.

import Adw from 'gi://Adw?version=1';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

import {MONTHS, noon, persian, plus} from '../shell/claude@aiworkspace/persian.js';
import {addPlans, dropPlan, readPlans, setPlan, watchPlans} from '../shell/claude@aiworkspace/planfile.js';
import {BEFORE, REPEATS, coming, dateOf, goodTime, key, late, onDay, read, tick, waiting} from '../shell/claude@aiworkspace/planlist.js';
import {ClaudeLine} from './askline.js';

const TIMES = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace', 'screentime.json']);
const escape = text => GLib.markup_escape_text(text, -1);
const long = s => (s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.round(s % 3600 / 60)} min` : `${Math.round(s / 60)} min`);
const stamp = date => date.toLocaleDateString('en-GB', {weekday: 'long', day: 'numeric', month: 'long'});
const both = date => `${stamp(date)}  ·  ${persian(date)[2]} ${MONTHS[persian(date)[1] - 1]}`;
const day = date => {
    const n = Math.round((noon(date) - noon(new Date())) / 864e5);
    return n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : both(date);
};
const appName = id => {
    try {
        return Gio.DesktopAppInfo.new(id).get_display_name();
    } catch {
        return id.replace(/(\.desktop)+$/, '').replace(/^.*\./, '');
    }
};
const button = (icon_name, tooltip_text, run) => {
    const b = new Gtk.Button({icon_name, tooltip_text, valign: Gtk.Align.CENTER, css_classes: ['flat']});
    b.connect('clicked', run);
    return b;
};

export class PlansPage {
    constructor() {
        this.stack = new Adw.ViewStack({vexpand: true});
        this._page = new Adw.PreferencesPage();
        this._week = new Adw.PreferencesPage();
        this.stack.add_titled_with_icon(this._page, 'plans', 'Plans', 'x-office-calendar-symbolic');
        this.stack.add_titled_with_icon(this._week, 'week', 'Your week', 'document-open-recent-symbolic');
        const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL});
        box.append(new Adw.ViewSwitcher({stack: this.stack, policy: Adw.ViewSwitcherPolicy.WIDE, halign: Gtk.Align.CENTER, margin_top: 10}));
        box.append(this.stack);
        this.widget = box;

        const fresh = new Adw.PreferencesGroup();
        this._new = new Adw.EntryRow({title: 'New: “Dentist tomorrow 16:30”, “Pay rent every month”, “milk”', show_apply_button: true});
        this._new.connect('apply', () => {
            const words = this._new.text.trim();
            if (!words) return;
            addPlans([read(words)]);
            this._new.text = '';
            this._fill();
        });
        fresh.add(this._new);
        this._page.add(fresh);
        const claude = new ClaudeLine({key: 'aiplans', title: 'Tell Claude: “plan my exam in two weeks”, “find a free evening”', task: 'planner', data: wish => ({wish, ...this._now(), plans: this._given()}),
            done: got => [got.answer, got.plans.length ? [[got.plans.length === 1 ? 'Add it' : `Add these ${got.plans.length}`, () => {
                addPlans(got.plans);
                this._fill();
            }]] : []]});
        if (claude.widget) this._page.add(claude.widget);
        this._groups = [];
        this._weeks = [];
        this._watch = watchPlans(() => this.widget.get_mapped() && this._fill());
        this.widget.connect('map', () => this._fill());
        this.stack.connect('notify::visible-child-name', () => this._fill());
    }

    open(tab) {
        if (tab === 'week' || tab === 'plans') {
            this.stack.visible_child_name = tab;
            return;
        }
        if (!tab) return;
        this.stack.visible_child_name = 'plans';
        this._chosen = tab;  // the id of one: it opens
        this._fill();
    }

    _now() {
        const now = new Date();
        return {now: `${key(now)} ${now.toTimeString().slice(0, 5)}, ${now.toLocaleDateString('en-GB', {weekday: 'long'})}`, persian: persian(now).join('/')};
    }

    // what Claude gets of the plans: words, days and times
    _given() {
        const now = new Date(), all = readPlans();
        return [...late(all, now), ...onDay(all, now), ...coming(all, now, 30, 40).flatMap(([date, here]) => here.map(p => ({...p, day: key(date)}))), ...waiting(all)].slice(0, 80)
            .map(p => `${p.day || 'no day'} ${p.time} ${p.text}`.replace(/\s+/g, ' '));
    }

    _fill() {
        if (this.stack.visible_child_name === 'week') {
            this._fillWeek();
            return;
        }
        for (const g of this._groups) this._page.remove(g);
        this._groups = [];
        const all = readPlans(), now = new Date();
        const group = (title, plans, description = '') => {
            if (!plans.length) return;
            const g = new Adw.PreferencesGroup({title, description});
            for (const p of plans) g.add(this._row(p));
            this._page.add(g);
            this._groups.push(g);
        };
        group('Late', late(all, now));
        group('Today', onDay(all, now), both(now));
        for (const [date, here] of coming(all, now)) group(day(date), here);
        group('Any day', waiting(all));
        const done = all.filter(p => p.done).sort((a, b) => b.done - a.done).slice(0, 8);
        group('Done', done);
        if (this._groups.length) return;
        const none = new Adw.PreferencesGroup({title: 'Nothing planned yet', description: 'Write it above, or in the clock menu at the top. You can also select a text anywhere and click “To-do”, or just tell Claude.'});
        this._page.add(none);
        this._groups.push(none);
    }

    _row(p) {
        const row = new Adw.ExpanderRow({title: escape(p.text), subtitle: [p.time, REPEATS.find(r => r[0] === p.repeat && r[0])?.[1]].filter(Boolean).join(', '), expanded: this._chosen === p.id});
        const check = new Gtk.CheckButton({active: !!p.done, valign: Gtk.Align.CENTER, tooltip_text: p.done ? 'Not done yet' : 'Done', css_classes: ['selection-mode']});
        check.connect('toggled', () => {
            setPlan(tick(p, new Date()));
            GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
                this._fill();
                return GLib.SOURCE_REMOVE;
            });
        });
        row.add_prefix(check);
        row.add_suffix(button('user-trash-symbolic', 'Delete it', () => {
            dropPlan(p.id);
            this._fill();
        }));
        const change = more => {
            this._chosen = p.id;
            Object.assign(p, more);
            setPlan(p);
        };
        const text = new Adw.EntryRow({title: 'What', text: p.text, show_apply_button: true});
        text.connect('apply', () => {
            if (!text.text.trim()) return;
            change({text: text.text.trim()});
            row.title = escape(p.text);
        });
        row.add_row(text);
        const when = new Adw.ActionRow({title: 'Day', subtitle: p.day ? both(dateOf(p.day)) : 'Any day'});
        const calendar = new Gtk.Calendar(), pop = new Gtk.Popover({child: calendar});
        if (p.day) {
            const [y, m, d] = p.day.split('-').map(Number);
            calendar.select_day(GLib.DateTime.new_local(y, m, d, 12, 0, 0));
        }
        calendar.connect('day-selected', () => {
            const d = calendar.get_date();
            change({day: d.format('%Y-%m-%d'), told: ''});
            when.subtitle = both(dateOf(p.day));
            pop.popdown();
            this._fill();
        });
        when.add_suffix(new Gtk.MenuButton({icon_name: 'x-office-calendar-symbolic', popover: pop, valign: Gtk.Align.CENTER, tooltip_text: 'Choose the day', css_classes: ['flat']}));
        if (p.day) {
            when.add_suffix(button('edit-clear-symbolic', 'Any day', () => {
                change({day: '', time: '', repeat: ''});
                this._fill();
            }));
        }
        row.add_row(when);
        if (p.day) {
            const time = new Adw.EntryRow({title: 'Time, like 16:30 (empty: the whole day)', text: p.time, show_apply_button: true});
            time.connect('apply', () => {
                const said = read(`x at ${time.text.trim()}`).time, good = !time.text.trim() ? '' : goodTime(said) ? said : p.time;
                change({time: good, told: ''});
                time.text = good;
                row.subtitle = good;
            });
            row.add_row(time);
            const combo = (title, options, now, set) => {
                const c = new Adw.ComboRow({title, model: Gtk.StringList.new(options.map(o => o[1])), selected: Math.max(0, options.findIndex(o => o[0] === now))});
                c.connect('notify::selected', () => set(options[c.selected][0]));
                row.add_row(c);
            };
            combo('Reminds', BEFORE, p.before, before => change({before, told: ''}));
            combo('How often', REPEATS, p.repeat, repeat => change({repeat}));
        }
        return row;
    }

    // ---- your week: the last seven days and the next seven
    _facts() {
        const now = new Date(), all = readPlans(), done = all.filter(p => Math.max(p.done, p.last ?? 0) > now - 7 * 864e5);
        let times = {};
        try {
            times = JSON.parse(new TextDecoder().decode(GLib.file_get_contents(TIMES)[1]));
        } catch {}
        const span = from => Array.from({length: 7}, (_x, i) => times[key(plus(now, from - i))] ?? {}), total = days => days.reduce((a, d) => a + Object.values(d).reduce((x, y) => x + y, 0), 0);
        const apps = {};
        for (const d of span(0)) for (const [app, s] of Object.entries(d)) apps[app] = (apps[app] ?? 0) + s;
        return {done, open: [...late(all, now), ...waiting(all)], next: [...onDay(all, now).map(p => [now, p]), ...coming(all, now, 7, 7).flatMap(([date, here]) => here.map(p => [date, p]))],
            screen: total(span(0)), before: total(span(-7)), apps: Object.entries(apps).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([id, s]) => [appName(id), s])};
    }

    _fillWeek() {
        for (const g of this._weeks) this._week.remove(g);
        this._weeks = [];
        const f = this._facts();
        const add = g => {
            this._week.add(g);
            this._weeks.push(g);
        };
        const line = (g, icon, title, subtitle = '') => {
            const row = new Adw.ActionRow({title: escape(title), subtitle: escape(subtitle)});
            row.add_prefix(new Gtk.Image({icon_name: icon}));
            g.add(row);
        };
        const last = new Adw.PreferencesGroup({title: 'The last seven days'});
        line(last, 'object-select-symbolic', f.done.length ? `${f.done.length} done` : 'Nothing was ticked off', f.done.slice(0, 6).map(p => p.text).join(', '));
        const more = f.before > 3600 && f.screen ? Math.round((f.screen / f.before - 1) * 100) : 0;
        line(last, 'video-display-symbolic', f.screen ? `${long(f.screen / 7)} a day at the screen` : 'No screen time yet', [f.apps.map(([a, s]) => `${a} ${long(s)}`).join(', '), more ? `${Math.abs(more)}% ${more > 0 ? 'more' : 'less'} than the week before` : ''].filter(Boolean).join('. '));
        if (f.open.length) line(last, 'content-loading-symbolic', `${f.open.length} still open`, f.open.slice(0, 6).map(p => p.text).join(', '));
        add(last);
        const next = new Adw.PreferencesGroup({title: 'The next seven days', description: f.next.length ? '' : 'Nothing planned yet.'});
        for (const [date, p] of f.next.slice(0, 20)) line(next, 'x-office-calendar-symbolic', p.text, `${day(date)}${p.time ? `, ${p.time}` : ''}`);
        add(next);
        if (!this._look) {
            this._look = new ClaudeLine({key: 'aiplans', title: 'Look back with Claude: write what matters next week, or just “go”', task: 'week',
                description: 'Claude gets your plans, the names of your most used apps and their times, only when you ask.',
                data: wish => {
                    const now = this._facts();
                    return {wish, ...this._now(), done: now.done.map(p => p.text).slice(0, 60), plans: this._given(), screen: long(now.screen / 7), before: now.before ? long(now.before / 7) : '', apps: now.apps.map(([a, s]) => `${a}: ${long(s)}`)};
                },
                done: got => [got.answer, got.plans.length ? [[`Add ${got.plans.length === 1 ? 'it' : `these ${got.plans.length}`} to my plans`, () => {
                    addPlans(got.plans);
                    this._fillWeek();
                }]] : []]});
        }
        if (this._look.widget) add(this._look.widget);
    }
}
