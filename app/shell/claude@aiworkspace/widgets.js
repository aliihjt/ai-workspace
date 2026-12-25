// Widgets on the desktop, behind the windows: the time and both dates, the weather, a note and a timer. One column that
// can be dragged anywhere. Everything here works without Claude.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';

import {ask} from './ai.js';
import {lastWeather, persianDate} from './center.js';
import {DeskCards} from './deskcards.js';
import {Popup} from './extras.js';
import {hint} from './hint.js';

const DATA = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace']);
const AIW = GLib.build_filenamev([GLib.get_home_dir(), '.local', 'bin', 'aiw']);
const NOTE = GLib.build_filenamev([DATA, 'note.txt']);
const NOTES = GLib.build_filenamev([DATA, 'notes.json']);  // the other notes: [{text, x, y: the middle of it, 0..1 of the screen}]
const STATE = GLib.build_filenamev([DATA, 'widgets.json']);  // {x, y: the place, 0..1 of the free space; timer: {end, id}}
const WIDTH = 250, EDGE = 24, NOTE_LENGTH = 220;
const MINUTES = [5, 15, 25, 45], MOST_NOTES = 12;

const readText = path => {
    try {
        return new TextDecoder().decode(GLib.file_get_contents(path)[1]);
    } catch {
        return '';
    }
};
const now = () => Date.now() / 1000;

const noteWords = text => (text.length > NOTE_LENGTH ? `${text.slice(0, NOTE_LENGTH)}…` : text || 'Click here and write something.');

// one more note, anywhere on the desktop: drag it, click it to write, the bin deletes it (once more to be sure)
class StickyNote {
    constructor(desk, data) {
        this._desk = desk;
        this.data = data;
        const box = new St.BoxLayout({vertical: true, style_class: 'aiw-desk-note', x_expand: true, x_align: Clutter.ActorAlign.FILL});
        const head = new St.BoxLayout();
        this._title = new St.Label({text: 'Note', style_class: 'aiw-desk-small', x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        head.add_child(this._title);
        const drop = new St.Button({style_class: 'aiw-desk-icon', child: new St.Icon({icon_name: 'user-trash-symbolic', icon_size: 14}), can_focus: true, accessible_name: 'Delete this note'});
        drop.connect('clicked', () => {
            if (this.data.text.trim() && !this._sure) {
                this._sure = true;
                this._title.text = 'Click again to delete';
                return;
            }
            GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {  // after this click is over
                desk.dropNote(this);
                return GLib.SOURCE_REMOVE;
            });
        });
        head.add_child(hint(drop, 'Delete this note'));
        this._label = new St.Label();
        this._label.clutter_text.set({line_wrap: true, line_wrap_mode: Pango.WrapMode.WORD_CHAR, ellipsize: Pango.EllipsizeMode.NONE});
        box.add_child(head);
        box.add_child(this._label);
        // the outer box is only for the light look, which the cards take from what is around them
        this.actor = new St.Bin({style_class: 'aiw-desk', width: WIDTH});
        this.card = new St.Widget({style_class: 'aiw-desk-card', reactive: true, track_hover: true, x_expand: true, layout_manager: new Clutter.BinLayout(), accessible_name: 'Note'});
        this.card.add_child(box);
        this.actor.set_child(this.card);
        this.card.connect('button-press-event', (_a, event) => {
            if (event.get_button() !== Clutter.BUTTON_PRIMARY) return Clutter.EVENT_PROPAGATE;
            const [x, y] = event.get_coords();
            this._from = {x, y, dx: x - this.actor.x, dy: y - this.actor.y, moved: false};
            this._grab = global.stage.grab(this.card);
            return Clutter.EVENT_STOP;
        });
        this.card.connect('motion-event', (_a, event) => {
            if (!this._grab) return Clutter.EVENT_PROPAGATE;
            const [x, y] = event.get_coords(), from = this._from;
            if (Math.abs(x - from.x) + Math.abs(y - from.y) > 6) from.moved = true;
            if (from.moved) this._moveTo(x - from.dx, y - from.dy);
            return Clutter.EVENT_STOP;
        });
        this.card.connect('button-release-event', () => {
            if (!this._grab) return Clutter.EVENT_PROPAGATE;
            this.endDrag();
            if (this._from.moved) desk.saveNotes();
            else this.edit();
            return Clutter.EVENT_STOP;
        });
        this.card.connect('notify::hover', () => {
            if (this.card.hover || !this._sure) return;
            this._sure = false;
            this._title.text = 'Note';
        });
        this.show();
    }

    show() {
        const text = this.data.text.trim();
        this._label.text = noteWords(text);
        this._label.opacity = text ? 255 : 150;
        this.place();
    }

    edit() {
        this._desk.editNote(() => this.data.text, text => {
            this.data.text = text;
            this._desk.saveNotes();
            this.show();
        });
    }

    _room() {
        const area = Main.layoutManager.getWorkAreaForMonitor(Main.layoutManager.primaryIndex);
        const [, h] = this.actor.get_preferred_height(WIDTH);
        return {x: area.x + 8, y: area.y + 8, w: Math.max(1, area.width - WIDTH - 16), h: Math.max(1, area.height - h - 16)};
    }

    _moveTo(x, y) {
        const r = this._room();
        this.data.x = Math.max(0, Math.min(1, (x - r.x) / r.w));
        this.data.y = Math.max(0, Math.min(1, (y - r.y) / r.h));
        this.place();
    }

    place() {
        if (Main.layoutManager.primaryIndex < 0 || !this.actor.get_stage()) return;
        const r = this._room();
        this.actor.set_position(Math.round(r.x + (this.data.x ?? 0.5) * r.w), Math.round(r.y + (this.data.y ?? 0.4) * r.h));
    }

    endDrag() {
        this._grab?.dismiss();
        this._grab = null;
    }

    destroy() {
        this.endDrag();
        this.actor.destroy();
    }
}

export class DesktopWidgets {
    constructor(ext) {
        this._ext = ext;
        try {
            this._state = JSON.parse(readText(STATE)) ?? {};
        } catch {
            this._state = {};
        }
        this._column = new St.BoxLayout({style_class: 'aiw-desk'});  // of one or more columns, as many as the cards need
        this._columns = [this._newColumn()];
        this._cards = [];
        this._buildClock();
        this._buildWeather();
        this._buildNote();
        this._buildTimer();
        this._more = new DeskCards(this, ext);
        global.window_group.add_child(this._column);
        this._notes = [];
        this._tracked = new Set();  // (Xorg) the ones that get clicks now
        try {
            for (const note of JSON.parse(readText(NOTES)).slice(0, MOST_NOTES)) if (typeof note?.text === 'string') this._addNote(note);
        } catch {}
        this._ids = [
            [global.display, global.display.connect('restacked', () => this._stack())],
            [Main.layoutManager, Main.layoutManager.connect('monitors-changed', () => this._place())],
            [global.display, global.display.connect('workareas-changed', () => this.arrange())],
        ];
        this._tick();
        this._stack();
        this._place();
        this._timerId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => {
            this._tick();
            return GLib.SOURCE_CONTINUE;
        });
        // on Xorg only marked places of the desktop get clicks; the ones under a window must not be marked
        if (!Meta.is_wayland_compositor()) {
            this._xorg = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => {
                this._syncClicks();
                return GLib.SOURCE_CONTINUE;
            });
        }
    }

    _card(child, props = {}) {
        const card = new St.Button({style_class: 'aiw-desk-card', child, x_expand: true, ...props});
        this.addCard(card);
        return card;
    }

    _newColumn() {
        const column = new St.BoxLayout({vertical: true, style_class: 'aiw-desk', width: WIDTH, y_align: Clutter.ActorAlign.START});
        this._column.add_child(column);
        return column;
    }

    addCard(card) {
        this._cards.push(card);
        this._columns.at(-1).add_child(card);
    }

    get state() { return this._state; }

    showPlans() { this._more?.showPlans(); }
    syncCards() { this._more?.sync(); }

    // the cards fill the height of the screen, then go on in the next column
    arrange() {
        if (this._arranging || Main.layoutManager.primaryIndex < 0) return;
        this._arranging = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._arranging = 0;
            const most = Main.layoutManager.getWorkAreaForMonitor(Main.layoutManager.primaryIndex).height - 2 * EDGE;
            let at = 0, used = 0;
            for (const card of this._cards) {
                const h = card.visible ? card.get_preferred_height(WIDTH)[1] + 12 : 0;
                if (used && h && used + h - 12 > most) [at, used] = [at + 1, 0];
                used += h;
                const column = this._columns[at] ??= this._newColumn();
                if (card.get_parent() === column) continue;
                card.get_parent().remove_child(card);
                column.add_child(card);
            }
            for (const column of this._columns) {  // in their order, and no empty columns
                const mine = this._cards.filter(c => c.get_parent() === column);
                mine.forEach((c, i) => column.get_child_at_index(i) !== c && column.set_child_at_index(c, i));
                column.visible = mine.some(c => c.visible);
            }
            this._place();
            return GLib.SOURCE_REMOVE;
        });
    }

    // ---- the time; dragging it moves all of them
    _buildClock() {
        const box = new St.BoxLayout({vertical: true});
        this._time = new St.Label({style_class: 'aiw-desk-time'});
        this._date = new St.Label({style_class: 'aiw-desk-date'});
        this._persian = new St.Label({style_class: 'aiw-desk-small'});
        for (const label of [this._time, this._date, this._persian]) box.add_child(label);
        const card = this._card(box, {reactive: true});
        hint(card, 'Drag to move the widgets');
        card.connect('button-press-event', (_a, event) => {
            if (event.get_button() !== Clutter.BUTTON_PRIMARY) return Clutter.EVENT_PROPAGATE;
            const [x, y] = event.get_coords();
            this._from = [x - this._column.x, y - this._column.y];
            this._grab = global.stage.grab(card);
            return Clutter.EVENT_STOP;
        });
        card.connect('motion-event', (_a, event) => {
            if (!this._grab) return Clutter.EVENT_PROPAGATE;
            const [x, y] = event.get_coords();
            this._moveTo(x - this._from[0], y - this._from[1]);
            return Clutter.EVENT_STOP;
        });
        card.connect('button-release-event', () => {
            if (!this._grab) return Clutter.EVENT_PROPAGATE;
            this._endDrag();
            this._save();
            return Clutter.EVENT_STOP;
        });
    }

    _endDrag() {
        this._grab?.dismiss();
        this._grab = null;
    }

    _room() {
        const area = Main.layoutManager.getWorkAreaForMonitor(Main.layoutManager.primaryIndex);
        const [, w] = this._column.get_preferred_width(-1), [, h] = this._column.get_preferred_height(w);
        return {x: area.x + EDGE, y: area.y + EDGE, w: Math.max(1, area.width - w - 2 * EDGE), h: Math.max(1, area.height - h - 2 * EDGE)};
    }

    _moveTo(x, y) {
        const r = this._room();
        this._state.x = Math.max(0, Math.min(1, (x - r.x) / r.w));
        this._state.y = Math.max(0, Math.min(1, (y - r.y) / r.h));
        this._place();
    }

    _place() {
        if (Main.layoutManager.primaryIndex < 0) return;
        for (const note of this._notes) note.place();
        const r = this._room();
        this._column.set_position(Math.round(r.x + (this._state.x ?? 1) * r.w), Math.round(r.y + (this._state.y ?? 0) * r.h));
    }

    _save() {
        try {
            GLib.file_set_contents(STATE, JSON.stringify(this._state));
        } catch (e) {
            console.error(`AI Workspace: widgets: ${e.message}`);
        }
    }

    // just above the wallpaper and the desktop's icons (a window of their own), under every other window
    _stack() {
        const group = global.window_group;
        let below = Main.layoutManager._backgroundGroup;
        for (const actor of global.get_window_actors()) {
            const win = actor.meta_window;
            if (win && actor.get_parent() === group && (win.get_window_type() === Meta.WindowType.DESKTOP ||
                /^@!|Desktop Icons|^gjs-?ding|zorin-desktop-icons/i.test(`${win.get_title() ?? ''}`))) below = actor;
        }
        if (below?.get_parent() !== group) return;
        for (const actor of [this._column, ...this._notes.map(n => n.actor)]) {
            if (actor.get_previous_sibling() !== below) group.set_child_above_sibling(actor, below);
            below = actor;
        }
    }

    _syncClicks() {
        for (const actor of [this._column, ...this._notes.map(n => n.actor)]) this._syncClick(actor);
    }

    _syncClick(part) {
        const [x, y] = part.get_transformed_position(), [w, h] = part.get_transformed_size();
        const workspace = global.workspace_manager.get_active_workspace();
        const covered = Main.overview.visible || global.get_window_actors().some(({meta_window: win}) => {
            if (!win || win.minimized || win.get_window_type() === Meta.WindowType.DESKTOP || !win.located_on_workspace(workspace) ||
                /^@!|Desktop Icons/i.test(win.get_title() ?? '')) return false;
            const r = win.get_frame_rect();
            return r.x < x + w && r.x + r.width > x && r.y < y + h && r.y + r.height > y;
        });
        if (covered === !this._tracked.has(part)) return;
        if (covered) {
            Main.layoutManager.untrackChrome(part);
            this._tracked.delete(part);
        } else {
            Main.layoutManager.trackChrome(part, {affectsInputRegion: true});
            this._tracked.add(part);
        }
    }

    // ---- the weather (from the clock menu's; the city is in 4lii's Taste › Desktop)
    _buildWeather() {
        const box = new St.BoxLayout({style_class: 'aiw-desk-row', x_expand: true, x_align: Clutter.ActorAlign.FILL});
        this._weatherIcon = new St.Icon({icon_size: 32, y_align: Clutter.ActorAlign.CENTER});
        const words = new St.BoxLayout({vertical: true, y_align: Clutter.ActorAlign.CENTER});
        this._degrees = new St.Label({style_class: 'aiw-desk-big'});
        this._words = new St.Label({style_class: 'aiw-desk-small'});
        words.add_child(this._degrees);
        words.add_child(this._words);
        box.add_child(this._weatherIcon);
        box.add_child(words);
        this._weather = this._card(box, {reactive: true});
        this._weather.connect('clicked', () => this._ext.openHome('taste', 'desktop'));
        hint(this._weather, 'Choose the city');
    }

    // ---- the note: a click opens it
    _buildNote() {
        const box = new St.BoxLayout({vertical: true, style_class: 'aiw-desk-note', x_expand: true, x_align: Clutter.ActorAlign.FILL});
        const head = new St.BoxLayout();
        head.add_child(new St.Label({text: 'Note', style_class: 'aiw-desk-small', x_expand: true, y_align: Clutter.ActorAlign.CENTER}));
        const more = new St.Button({style_class: 'aiw-desk-icon', child: new St.Icon({icon_name: 'list-add-symbolic', icon_size: 14}), can_focus: true, accessible_name: 'New note'});
        more.connect('clicked', () => this.newNote());
        head.add_child(hint(more, 'One more note, anywhere on the desktop'));
        box.add_child(head);
        this._note = new St.Label();
        this._note.clutter_text.set({line_wrap: true, line_wrap_mode: Pango.WrapMode.WORD_CHAR, ellipsize: Pango.EllipsizeMode.NONE});
        box.add_child(this._note);
        const card = this._card(box, {reactive: true});
        card.connect('clicked', () => this._editNote());
        hint(card, 'Click to write');
        this._showNote();
    }

    _showNote() {
        const text = readText(NOTE).trim();
        this._note.text = noteWords(text);
        this._note.opacity = text ? 255 : 150;
    }

    _editNote() {
        this.editNote(() => readText(NOTE), text => {
            try {
                GLib.file_set_contents(NOTE, text);
            } catch (e) {
                console.error(`AI Workspace: note: ${e.message}`);
            }
            this._showNote();
            this.arrange();
        });
    }

    // ---- the other notes
    _addNote(data) {
        const note = new StickyNote(this, data);
        this._notes.push(note);
        global.window_group.add_child(note.actor);
        note.place();
        return note;
    }

    newNote() {
        if (this._notes.length >= MOST_NOTES) {
            Main.notify('Notes', `${MOST_NOTES} notes are on the desktop. Delete one first.`);
            return;
        }
        const n = this._notes.length;
        const note = this._addNote({text: '', x: 0.06 + (n % 4) * 0.21, y: 0.08 + Math.floor(n / 4) * 0.28});
        this._look(note.actor);
        this._stack();
        this.saveNotes();
        note.edit();
    }

    dropNote(note) {
        this._notes = this._notes.filter(n => n !== note);
        if (this._tracked.delete(note.actor)) Main.layoutManager.untrackChrome(note.actor);
        note.destroy();
        this.saveNotes();
    }

    saveNotes() {
        try {
            GLib.file_set_contents(NOTES, JSON.stringify(this._notes.map(n => n.data)));
        } catch (e) {
            console.error(`AI Workspace: notes: ${e.message}`);
        }
    }

    editNote(read, write) {
        this._popup?.close();
        const save = () => write(entry.get_text());
        const popup = this._popup = new Popup('aiw-note', () => {
            this._popup = null;
            this._asking?.cancel();
            this._asking = null;
        });
        const head = new St.BoxLayout({style_class: 'aiw-clip-head'});
        head.add_child(new St.Label({text: 'Note', style_class: 'aiw-popup-title', x_expand: true, y_align: Clutter.ActorAlign.CENTER}));
        const say = new St.Label({style_class: 'aiw-popup-help', visible: false});
        say.clutter_text.set({line_wrap: true, line_wrap_mode: Pango.WrapMode.WORD_CHAR, ellipsize: Pango.EllipsizeMode.NONE});
        const tell = text => {
            say.text = text;
            say.visible = !!text;
        };
        const offer = new St.Button({style_class: 'aiw-group-button', can_focus: true, visible: false, x_align: Clutter.ActorAlign.START});
        let offered = null;
        offer.connect('clicked', () => {
            offer.hide();
            offered?.();
        });
        const show = (label, run) => {
            offer.label = label;
            offered = run;
            offer.show();
        };
        const claude = (label, words, task, data, then) => {
            const button = new St.Button({label, style_class: 'aiw-group-button', can_focus: true});
            button.connect('clicked', () => {
                offer.hide();
                if (!entry.get_text().trim()) {
                    tell('Write something first.');
                    return;
                }
                tell('Claude is reading your note…');
                this._asking?.cancel();
                this._asking = ask(task, {text: entry.get_text(), ...data()}, (got, error) => {
                    this._asking = null;
                    if (got) then(got);
                    else tell(error);
                });
            });
            head.add_child(hint(button, words));
        };
        if (this._ext.canAI('ainote')) {
            claude('Tidy up', 'Claude puts it in order. Nothing is left out, and you can go back.', 'note', () => ({}), ({text}) => {
                const before = entry.get_text();
                entry.set_text(text);
                tell('Tidied up.');
                show('Back to how it was', () => {
                    entry.set_text(before);
                    tell('');
                });
            });
            claude('Remind me', 'Claude finds the times and days in it', 'reminders', () => {
                const local = GLib.DateTime.new_now_local();
                return {now: local.format('%Y-%m-%d %H:%M %A'),
                    persian: new Date().toLocaleDateString('en-US-u-ca-persian', {year: 'numeric', month: 'long', day: 'numeric'})};
            }, ({reminders}) => {
                tell(reminders.map(r => `${r.when}   ${r.text}`).join('\n'));
                show(reminders.length > 1 ? `Set these ${reminders.length} reminders` : 'Set this reminder', () => {
                    for (const r of reminders)
                        Gio.Subprocess.new([AIW, 'remind', '--at', r.when, r.text], Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE);
                    tell(reminders.length > 1 ? 'They are set. The bell rings on time.' : 'It is set. The bell rings on time.');
                });
            });
        }
        const done = new St.Button({label: 'Done', style_class: 'aiw-popup-link', can_focus: true});
        done.connect('clicked', () => popup.close());
        head.add_child(done);
        const entry = new St.Entry({hint_text: 'Write here. It is saved by itself.', style_class: 'aiw-note-entry', x_expand: true, can_focus: true, text: read()});
        entry.clutter_text.set({single_line_mode: false, activatable: false, line_wrap: true, line_wrap_mode: Pango.WrapMode.WORD_CHAR});
        entry.clutter_text.connect('text-changed', save);
        popup.card.add_child(head);
        const page = new St.BoxLayout({vertical: true});
        page.add_child(entry);
        const scroll = new St.ScrollView({style_class: 'aiw-popup-entry aiw-note-page', hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC, overlay_scrollbars: true, reactive: true});
        scroll.set_child(page);
        scroll.connect('button-press-event', () => {
            entry.grab_key_focus();
            return Clutter.EVENT_STOP;
        });
        entry.clutter_text.connect('cursor-changed', () => {  // keep the line you write on in view
            const [ok, , y, height] = entry.clutter_text.position_to_coords(entry.clutter_text.cursor_position);
            const v = scroll.vadjustment;
            if (ok && y + height + 12 > v.value + v.page_size) v.value = y + height + 12 - v.page_size;
            else if (ok && y < v.value) v.value = y;
        });
        popup.card.add_child(scroll);
        popup.card.add_child(say);
        popup.card.add_child(offer);
        this._ext.trackEdge(popup.card);
        popup.place();
        entry.grab_key_focus();
    }

    // ---- the timer. `aiw remind` rings (it also rings while the screen is locked); without it, this does
    _buildTimer() {
        const box = new St.BoxLayout({vertical: true, style_class: 'aiw-desk-note', x_expand: true, x_align: Clutter.ActorAlign.FILL});
        this._timerTitle = new St.Label({text: 'Timer, minutes', style_class: 'aiw-desk-small'});
        box.add_child(this._timerTitle);
        this._choices = new St.BoxLayout({style_class: 'aiw-desk-buttons'});
        for (const minutes of MINUTES) {
            const button = new St.Button({label: `${minutes}`, style_class: 'aiw-desk-button', x_expand: true, can_focus: true, accessible_name: `${minutes} minutes`});
            button.connect('clicked', () => this._startTimer(minutes));
            this._choices.add_child(hint(button, `Ring in ${minutes} minutes`));
        }
        this._running = new St.BoxLayout({style_class: 'aiw-desk-buttons', visible: false});
        this._left = new St.Label({style_class: 'aiw-desk-big', x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        const stop = new St.Button({label: 'Stop', style_class: 'aiw-desk-button', can_focus: true});
        stop.connect('clicked', () => this._stopTimer());
        this._running.add_child(this._left);
        this._running.add_child(hint(stop, 'Stop the timer'));
        box.add_child(this._choices);
        box.add_child(this._running);
        this.addCard(new St.Bin({style_class: 'aiw-desk-card', child: box, x_expand: true, reactive: true}));
    }

    _startTimer(minutes) {
        const timer = this._state.timer = {end: now() + minutes * 60, minutes, id: ''};
        this._save();
        this._tick();
        try {
            const proc = Gio.Subprocess.new([AIW, 'remind', '--in', `${minutes}m`, `Timer: ${minutes} minutes are over`],
                Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
            proc.communicate_utf8_async(null, null, (p, res) => {
                const id = /Reminder (\S+) at/.exec(p.communicate_utf8_finish(res)[1] ?? '')?.[1];
                if (!id) return;
                if (this._state.timer === timer) {
                    timer.id = id;
                    this._save();
                } else {
                    this._cancel(id);  // stopped meanwhile
                }
            });
        } catch (e) {
            console.log(`AI Workspace: timer: ${e.message}`);
        }
    }

    _cancel(id) {
        Gio.Subprocess.new([AIW, 'remind', '--cancel', id], Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE);
    }

    _stopTimer() {
        if (this._state.timer?.id) this._cancel(this._state.timer.id);
        delete this._state.timer;
        this._save();
        this._tick();
    }

    _ring({minutes}) {
        const source = new MessageTray.Source({title: 'Timer', iconName: 'alarm-symbolic'});
        Main.messageTray.add(source);
        source.addNotification(new MessageTray.Notification({source, title: 'Timer', body: `${minutes} minutes are over`,
            urgency: MessageTray.Urgency.CRITICAL}));
        global.display.get_sound_player().play_from_theme('complete', 'Timer', null);
    }

    // ---- once a second; only what changed is touched, so the desktop stays still
    _tick() {
        const set = (label, text) => {
            if (label.text !== text) label.text = text;
        };
        const t = GLib.DateTime.new_now_local();
        const twelve = this._ext._interface?.get_string('clock-format') === '12h';
        const time = t.format(twelve ? '%-I:%M' : '%H:%M');
        if (this._time.text !== time) {
            set(this._time, time);
            set(this._date, t.format('%A, %-d %B'));
            set(this._persian, persianDate());
            const w = lastWeather();
            this._weather.visible = !!w;
            if (w) {
                this._weatherIcon.icon_name = w.icon;
                set(this._degrees, `${Math.round(w.temp)}°  ${w.city}`);
                set(this._words, `${w.words}, ${Math.round(w.low)}° to ${Math.round(w.high)}°`);
            }
            this._more?.sync();
        }
        this._more?.second();
        for (const actor of [this._column, ...this._notes.map(n => n.actor)]) this._look(actor);
        const timer = this._state.timer;
        const left = timer ? Math.ceil(timer.end - now()) : 0;
        if (timer && left <= 0) {
            if (!timer.id) this._ring(timer);
            delete this._state.timer;
            this._save();
        }
        const on = left > 0;
        if (this._running.visible !== on) {
            this._running.visible = on;
            this._choices.visible = !on;
            this._timerTitle.text = on ? 'Timer' : 'Timer, minutes';
        }
        if (on) set(this._left, `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`);
    }

    // (changes nothing when nothing changed)
    _look(actor) {
        if (this._ext.isLight()) actor.add_style_class_name('aiw-light');
        else actor.remove_style_class_name('aiw-light');
    }

    destroy() {
        this._more.destroy();
        for (const id of [this._timerId, this._xorg, this._arranging]) if (id) GLib.source_remove(id);
        for (const [object, id] of this._ids) object.disconnect(id);
        this._endDrag();
        this._popup?.close();
        for (const actor of this._tracked) Main.layoutManager.untrackChrome(actor);
        for (const note of this._notes) note.destroy();
        this._notes = [];
        this._column.destroy();
    }
}
