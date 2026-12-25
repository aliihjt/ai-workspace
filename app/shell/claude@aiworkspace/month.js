// The Persian month in GNOME's clock menu, in place of GNOME's own calendar (one button changes between the two; `persiancal`).
// A click on a day also chooses it in GNOME's calendar, so its events show as always.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {hint} from './hint.js';
import {readPlans} from './planfile.js';
import {onDay} from './planlist.js';
import {MONTHS, WEEK, coming, isOff, monthOf, moon, noon, occasions, persian} from './persian.js';

const VIEW = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace', 'calendar-view']);
const MOONS = ['Muharram', 'Safar', 'Rabi I', 'Rabi II', 'Jumada I', 'Jumada II', 'Rajab', 'Sha’ban', 'Ramadan', 'Shawwal', 'Dhu al-Qa’da', 'Dhu al-Hijja'];
const same = (a, b) => a.toDateString() === b.toDateString();
const short = date => date.toLocaleDateString('en-GB', {day: 'numeric', month: 'short'});

export class PersianMonth {
    constructor(ext) {
        this._ext = ext;
        this._dm = Main.panel.statusArea.dateMenu;
        this._calendar = this._dm?._calendar;
        const column = this._calendar?.get_parent();
        if (!column) return;
        this._day = noon(new Date());
        this._shown = this._day;
        this.actor = new St.BoxLayout({vertical: true, style_class: 'aiw-month', x_expand: true, reactive: true});
        const head = new St.BoxLayout({style_class: 'aiw-month-head'});
        const key = (icon_name, words, run) => {
            const b = new St.Button({style_class: 'aiw-month-key', can_focus: true, accessible_name: words, child: new St.Icon({icon_name, icon_size: 14}), y_align: Clutter.ActorAlign.CENTER});
            b.connect('clicked', run);
            return hint(b, words);
        };
        this._title = new St.Button({style_class: 'aiw-month-title', can_focus: true, x_expand: true});
        this._title.connect('clicked', () => this._choose(noon(new Date())));
        hint(this._title, 'Go to today');
        head.add_child(key('go-previous-symbolic', 'The month before', () => this._turn(-1)));
        head.add_child(this._title);
        head.add_child(key('go-next-symbolic', 'The next month', () => this._turn(1)));
        this.actor.add_child(head);
        this._grid = new St.Widget({layout_manager: new Clutter.GridLayout({column_homogeneous: true, row_spacing: 2, column_spacing: 2}), x_expand: true});
        this.actor.add_child(this._grid);
        this._about = new St.Label({style_class: 'aiw-month-about', x_expand: true});
        this._about.clutter_text.set({line_wrap: true, line_wrap_mode: Pango.WrapMode.WORD_CHAR, ellipsize: Pango.EllipsizeMode.NONE});
        this.actor.add_child(this._about);
        this.actor.connect('scroll-event', (_a, event) => {
            const by = {[Clutter.ScrollDirection.UP]: -1, [Clutter.ScrollDirection.DOWN]: 1}[event.get_scroll_direction()];
            if (by) this._turn(by);
            return Clutter.EVENT_STOP;
        });
        column.insert_child_above(this.actor, this._calendar);
        this._switch = new St.Button({style_class: 'aiw-group-button aiw-month-switch', can_focus: true, x_align: Clutter.ActorAlign.START});
        this._switch.connect('clicked', () => {
            this._other = !this._other;
            try {
                GLib.file_set_contents(VIEW, this._other ? 'gregorian\n' : 'persian\n');
            } catch {}
            this._sync();
        });
        column.insert_child_above(this._switch, this.actor);
        this._other = GLib.file_test(VIEW, GLib.FileTest.EXISTS) && new TextDecoder().decode(GLib.file_get_contents(VIEW)[1]).trim() === 'gregorian';
        this._openId = this._dm.menu.connect('open-state-changed', (_m, open) => open && this._choose(noon(new Date()), false));
        this._sync();
    }

    _sync() {
        this.actor.visible = !this._other;
        this._calendar.visible = !!this._other;
        this._switch.label = this._other ? 'Persian calendar' : 'Gregorian calendar';
        if (!this._other) this._fill();
    }

    // the plans changed (plans.js)
    refresh() {
        if (this.actor && !this._other) this._fill();
    }

    _turn(by) {
        this._shown = monthOf(this._shown, by).days[0];
        this._fill();
    }

    _choose(day, tell = true) {
        this._day = this._shown = day;
        if (tell) this._calendar.setDate?.(new Date(day));
        if (!this._other) this._fill();
    }

    _fill() {
        const {year, month, days} = monthOf(this._shown), today = noon(new Date()), layout = this._grid.layout_manager;
        this._title.label = `${MONTHS[month - 1]} ${year}`;
        this._grid.destroy_all_children();
        WEEK.forEach((name, i) => layout.attach(new St.Label({text: name, style_class: 'aiw-month-week', x_align: Clutter.ActorAlign.CENTER}), i, 0, 1, 1));
        const plans = this._ext.conf.plans === 'on' ? readPlans() : [];
        const start = (days[0].getDay() + 1) % 7;  // Saturday first
        days.forEach((day, i) => {
            const found = occasions(day), off = isOff(day), planned = onDay(plans, day).filter(p => p.repeat !== 'day');
            const b = new St.Button({style_class: `aiw-month-day${off ? ' aiw-month-off' : ''}${same(day, this._day) ? ' aiw-month-chosen' : ''}${same(day, today) ? ' aiw-accent' : ''}`, can_focus: true, x_expand: true,
                accessible_name: `${i + 1} ${MONTHS[month - 1]}, ${short(day)}${found.map(o => `, ${o.name}`).join('')}`});
            const box = new St.BoxLayout({vertical: true, x_align: Clutter.ActorAlign.CENTER});
            box.add_child(new St.Label({text: `${i + 1}`, x_align: Clutter.ActorAlign.CENTER}));
            box.add_child(new St.Label({text: `${day.getDate()}`, style_class: 'aiw-month-small', x_align: Clutter.ActorAlign.CENTER}));
            if (planned.length) box.add_child(new St.Widget({style_class: 'aiw-month-dot', x_align: Clutter.ActorAlign.CENTER}));
            b.set_child(box);
            b.connect('clicked', () => this._choose(day));
            if (found.length || planned.length) hint(b, [...found.map(o => o.name), ...planned.slice(0, 3).map(p => p.text)].join(', '));
            layout.attach(b, (start + i) % 7, 1 + Math.floor((start + i) / 7), 1, 1);
        });
        const [, m, d] = persian(this._day), [my, mm, md] = moon(this._day), found = occasions(this._day);
        const lines = [`${d} ${MONTHS[m - 1]}  ·  ${short(this._day)} ${this._day.getFullYear()}`, `${md} ${MOONS[mm - 1]} ${my}`];
        for (const o of found) lines.push(`${o.name}${o.off ? ', a holiday' : ''}${o.moon ? ' (can move by a day)' : ''}`);
        if (!found.length) {
            const [next] = coming(this._day, 1);
            if (next) lines.push(`Next holiday: ${next[1].name}, ${this._ahead(next[0])}`);
        }
        this._about.text = lines.join('\n');
    }

    _ahead(day) {
        const n = Math.round((day - this._day) / 864e5), [, m, d] = persian(day);
        return n === 1 ? 'the day after' : `${d} ${MONTHS[m - 1]}, in ${n} days`;
    }

    destroy() {
        if (!this.actor) return;
        this._dm.menu.disconnect(this._openId);
        this.actor.destroy();
        this._switch.destroy();
        this._calendar.show();
    }
}
