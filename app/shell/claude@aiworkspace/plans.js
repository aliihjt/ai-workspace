// Your plans and tasks in the clock menu, under the month: the chosen day's, a line to write a new one (“Dentist tomorrow 16:30”), a
// tick when it is done. They tell when it is time, and the next one is in the live capsule. All of them: Settings › Plans.
// Selected text becomes plans too (floating.js): Claude finds them (`aiplans`), or the words are read here. Works with Claude off.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';

import {ask} from './ai.js';
import {Popup, putWords} from './extras.js';
import {hint} from './hint.js';
import {addPlans, changePlans, readPlans, watchPlans} from './planfile.js';
import {dateOf, key, late, onDay, read, telling, tick} from './planlist.js';
import {noon} from './persian.js';

const SOON_MIN = 45, MOST = 6;
const dayWords = date => {
    const n = Math.round((noon(date) - noon(new Date())) / 864e5);
    return n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : date.toLocaleDateString('en-GB', {weekday: 'long', day: 'numeric', month: 'long'});
};
export const whenWords = p => (p.day ? `${dayWords(dateOf(p.day))}${p.time ? `, ${p.time}` : ''}${p.repeat ? ', repeats' : ''}` : 'No day');

export class Plans {
    constructor(ext) {
        this._ext = ext;
        this._all = readPlans();
        this._dm = Main.panel.statusArea.dateMenu;
        this._day = noon(new Date());
        const calendar = this._dm?._calendar, column = calendar?.get_parent();
        if (column) {
            this.actor = new St.BoxLayout({vertical: true, style_class: 'aiw-plans', x_expand: true});
            const head = new St.BoxLayout();
            this._title = new St.Label({style_class: 'aiw-popup-title', x_expand: true, y_align: Clutter.ActorAlign.CENTER});
            head.add_child(this._title);
            const all = new St.Button({style_class: 'aiw-month-key', can_focus: true, accessible_name: 'All your plans', child: new St.Icon({icon_name: 'view-list-symbolic', icon_size: 14})});
            all.connect('clicked', () => {
                this._dm.menu.close();
                ext.openHome('plans');
            });
            head.add_child(hint(all, 'All your plans, and your week'));
            this.actor.add_child(head);
            this._list = new St.BoxLayout({vertical: true, x_expand: true});
            this.actor.add_child(this._list);
            this._entry = new St.Entry({hint_text: 'Dentist 16:30, or milk…', style_class: 'aiw-plans-entry', can_focus: true, x_expand: true});
            this._entry.clutter_text.connect('activate', () => this._write());
            this.actor.add_child(this._entry);
            // GNOME's own list of events only when there are some (from online accounts)
            const theirs = this._theirs = this._dm._eventsItem, tidy = () => {
                const now = new Date(this._day), end = new Date(this._day);
                now.setHours(0, 0, 0, 0);
                end.setHours(23, 59, 59, 0);
                const some = !!theirs._eventSource?.getEvents?.(now, end).length;
                if (theirs.visible !== some) theirs.visible = some;
            };
            this._tidy = theirs ? tidy : null;
            column.insert_child_above(this.actor, this._ext._part_persiancal?._switch ?? calendar);
            this._ids = [...theirs ? [[theirs, theirs.connect('notify::visible', tidy)]] : [], [calendar, calendar.connect('selected-date-changed', (_c, d) => this._show(new Date(d.get_year(), d.get_month() - 1, d.get_day_of_month(), 12)))],
                [this._dm.menu, this._dm.menu.connect('open-state-changed', (_m, open) => {
                    if (!open) return;
                    this._show(noon(new Date()));
                    this._tidy?.();
                })]];
        }
        this._watch = watchPlans(() => this.sync());
        this.sync();
    }

    sync() {
        if (this._gone) return;
        this._all = readPlans();
        if (this.actor) this._show(this._day);
        this._ext._part_persiancal?.refresh?.();
        this._ext._part_widgets?.showPlans?.();
        this._wait();
    }

    // ---- the clock menu
    _show(day) {
        this._day = day;
        const today = key(day) === key(new Date()), here = [...today ? late(this._all, new Date()) : [], ...onDay(this._all, day)];
        this._title.text = dayWords(day);
        this._list.destroy_all_children();
        for (const p of here.slice(0, MOST)) this._list.add_child(this.row(p, () => this._dm.menu.close()));
        if (here.length > MOST) this._list.add_child(new St.Label({text: `and ${here.length - MOST} more`, style_class: 'aiw-widget-small'}));
        if (!here.length) this._list.add_child(new St.Label({text: today ? 'Nothing planned for today.' : 'Nothing planned.', style_class: 'aiw-widget-small'}));
    }

    // one plan with its round button; also on the desktop (widgets.js)
    row(p, before = () => {}) {
        const row = new St.BoxLayout({style_class: 'aiw-plan', x_expand: true});
        const done = new St.Button({style_class: 'aiw-plan-tick', can_focus: true, y_align: Clutter.ActorAlign.CENTER, accessible_name: `Done: ${p.text}`});
        done.connect('clicked', () => {
            done.child = new St.Icon({icon_name: 'object-select-symbolic', icon_size: 12});
            GLib.timeout_add(GLib.PRIORITY_DEFAULT, 350, () => {
                this.tick(p.id);
                return GLib.SOURCE_REMOVE;
            });
        });
        const words = new St.Button({x_expand: true, can_focus: true, accessible_name: p.text, child: new St.Label({text: p.text, x_expand: true})});
        words.child.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        words.connect('clicked', () => {
            before();
            this._ext.openHome('plans', p.id);
        });
        row.add_child(hint(done, p.repeat ? 'Done; it comes again on its next day' : 'Done'));
        row.add_child(hint(words, 'Open or change it'));
        const when = p.time || (!p.repeat && p.day && p.day < key(new Date()) ? 'late' : '');
        if (when) row.add_child(new St.Label({text: when, style_class: 'aiw-widget-small', y_align: Clutter.ActorAlign.CENTER}));
        return row;
    }

    _write() {
        const words = this._entry.get_text().trim();
        if (!words) return;
        const plan = read(words);
        if (!plan.day || (plan.day === key(new Date()) && key(this._day) !== plan.day)) plan.day = key(this._day);  // the day that is open
        this._entry.set_text('');
        addPlans([plan]);
        this.sync();
    }

    tick(id) {
        changePlans(all => all.map(p => (p.id === id ? tick(p, new Date()) : p)));
        this.sync();
    }

    // ---- telling: one timer to the next moment; looked at again every ten minutes, as the PC may have slept
    _wait() {
        if (this._timer) GLib.source_remove(this._timer);
        this._timer = 0;
        const now = new Date();
        let next = 600e3;
        for (const p of this._all) {
            const t = telling(p, now);
            if (!t) continue;
            if (t.at <= now) this._tell(p, t);
            else next = Math.min(next, t.at - now);
        }
        this._ext._part_island?.sync();
        this._timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, Math.max(1000, next + 200), () => {
            this._timer = 0;
            this._wait();
            return GLib.SOURCE_REMOVE;
        });
    }

    _tell(p, {mark, date}) {
        this._all = this._all.map(o => (o.id === p.id ? {...o, told: mark} : o));
        changePlans(all => all.map(o => (o.id === p.id ? {...o, told: mark} : o)));
        const source = new MessageTray.Source({title: 'Your plans', iconName: 'x-office-calendar-symbolic'});
        Main.messageTray.add(source);
        const n = new MessageTray.Notification({source, title: p.text, body: `${dayWords(date)}${p.time ? `, ${p.time}` : ''}`, urgency: p.time ? MessageTray.Urgency.CRITICAL : MessageTray.Urgency.NORMAL});
        n.addAction('Done', () => this.tick(p.id));
        n.addAction('In one hour', () => {
            const at = new Date(Date.now() + 36e5);
            addPlans([{text: p.text, day: key(at), time: `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`}]);
            if (!p.repeat) this.drop(p.id);
            this.sync();
        });
        n.connect('activated', () => this._ext.openHome('plans', p.id));
        source.addNotification(n);
    }

    drop(id) {
        changePlans(all => all.filter(p => p.id !== id));
        this.sync();
    }

    // the live capsule (life.js): what is next, in the last minutes before it
    get next() {
        const now = new Date();
        for (const p of onDay(this._all, now)) {
            if (!p.time) continue;
            const [h, m] = p.time.split(':').map(Number), left = Math.ceil((new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m) - now) / 6e4);
            if (left > 0 && left <= SOON_MIN) return {...p, left};
        }
        return null;
    }

    // ---- selected text › plans
    fromText(text, at) {
        this._popup?.close();
        const popup = this._popup = new Popup('aiw-writer', () => {
            this._popup = null;
            this._asking?.cancel();
            this._asking = null;
        });
        const {card} = popup, head = new St.BoxLayout({style_class: 'aiw-clip-head'}), claude = this._ext.canAI('aiplans');
        if (claude) head.add_child(new St.Icon({gicon: this._ext.claudeIcon(), icon_size: 18, y_align: Clutter.ActorAlign.CENTER}));
        head.add_child(new St.Label({text: 'Your plans', style_class: 'aiw-popup-title', x_expand: true, y_align: Clutter.ActorAlign.CENTER}));
        const close = new St.Button({style_class: 'aiw-popup-link', can_focus: true, accessible_name: 'Close', child: new St.Icon({icon_name: 'window-close-symbolic', icon_size: 14})});
        close.connect('clicked', () => popup.close());
        head.add_child(hint(close, 'Close'));
        card.add_child(head);
        const said = new St.Label({text: 'Claude looks for what is to do…', style_class: 'aiw-writer-text'});
        said.clutter_text.set({line_wrap: true, line_wrap_mode: Pango.WrapMode.WORD_CHAR, ellipsize: Pango.EllipsizeMode.NONE});
        card.add_child(said);
        const offer = plans => {
            said.text = plans.length === 1 ? 'Shall this go in your plans?' : 'Click the ones you want to leave out.';
            const wanted = new Set(plans);
            for (const p of plans) {
                const words = new St.Label({style_class: 'aiw-writer-text', x_expand: true});
                words.clutter_text.set({line_wrap: true, line_wrap_mode: Pango.WrapMode.WORD_CHAR, ellipsize: Pango.EllipsizeMode.NONE});
                putWords(words, p.text);
                const box = new St.BoxLayout({vertical: true, x_expand: true});
                box.add_child(words);
                box.add_child(new St.Label({text: whenWords(p), style_class: 'aiw-widget-small aiw-plan-when'}));
                const b = new St.Button({style_class: 'aiw-reply', can_focus: true, x_expand: true, child: box, accessible_name: `${p.text}, ${whenWords(p)}`});
                b.connect('clicked', () => {
                    if (!wanted.delete(p)) wanted.add(p);
                    b.opacity = wanted.has(p) ? 255 : 110;
                });
                card.add_child(b);
            }
            const add = new St.Button({label: 'Add', style_class: 'aiw-group-button aiw-writer-main', can_focus: true, x_align: Clutter.ActorAlign.END});
            add.connect('clicked', () => {
                popup.close();
                if (!wanted.size) return;
                addPlans([...wanted]);
                this.sync();
            });
            card.add_child(add);
            popup.near(at);
            add.grab_key_focus();
        };
        this._ext.trackEdge?.(card);
        popup.near(at);
        if (!claude) {
            offer([read(text.replace(/\s+/g, ' ').slice(0, 200))]);
            return;
        }
        const now = new Date();
        this._asking = ask('plans', {text, now: `${key(now)} ${now.toTimeString().slice(0, 5)}, ${now.toLocaleDateString('en-GB', {weekday: 'long'})}`, persian: now.toLocaleDateString('fa-IR-u-nu-latn')}, (got, error) => {
            this._asking = null;
            if (!this._popup) return;
            if (got) {
                offer(got.plans);
                return;
            }
            said.text = error;
            popup.near(at);
        });
    }

    destroy() {
        this._gone = true;
        this._popup?.close();
        if (this._timer) GLib.source_remove(this._timer);
        this._watch.cancel();
        for (const [object, id] of this._ids ?? []) object.disconnect(id);
        this.actor?.destroy();
        this.actor = null;
        if (this._theirs) this._theirs.visible = true;
        this._ext._part_persiancal?.refresh?.(true);
    }
}
