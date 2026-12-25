// Show me how: you say what you want to do, Claude looks at the window once and puts a frame around the button to press. You press it
// yourself, then "What next?". Every picture is taken only at such a click; Claude never presses anything.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {ask} from './ai.js';
import {Popup, pictureOf, putWords} from './extras.js';
import {hint} from './hint.js';

const WIDTH = 330, MOST = 25;

export class Guide {
    constructor(ext) {
        this._ext = ext;
    }

    get on() { return !!this._card; }

    toggle() {
        if (this.on) this.stop();
        else this.open();
    }

    // "What do you want to do?"
    open(wish = '') {
        this.stop();
        if (!this._ext.canAI('aiguide')) return;
        if (wish.trim()) {
            this._begin(wish.trim());
            return;
        }
        const popup = this._popup = new Popup('aiw-writer', () => (this._popup = null));
        const head = new St.BoxLayout({style_class: 'aiw-clip-head'});
        head.add_child(new St.Icon({gicon: this._ext.claudeIcon(), icon_size: 18, y_align: Clutter.ActorAlign.CENTER}));
        head.add_child(new St.Label({text: 'Show me how', style_class: 'aiw-popup-title', x_expand: true, y_align: Clutter.ActorAlign.CENTER}));
        popup.card.add_child(head);
        const entry = new St.Entry({hint_text: 'What do you want to do in this window?', style_class: 'aiw-plans-entry', can_focus: true, x_expand: true});
        entry.clutter_text.connect('activate', () => {
            const text = entry.get_text().trim();
            if (!text) return;
            popup.close();
            this._begin(text);
        });
        popup.card.add_child(entry);
        const about = this._label('Claude gets one picture of this window at each step. You press the buttons yourself.', 'aiw-widget-small');
        popup.card.add_child(about);
        popup.place();
        entry.grab_key_focus();
    }

    _begin(wish) {
        this._wish = wish;
        this._steps = [];
        // the card is out of the way, and not in the pictures
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
            if (!this._gone) this._look();
            return GLib.SOURCE_REMOVE;
        });
    }

    _look() {
        const win = global.display.focus_window, m = Main.layoutManager.monitors[win?.get_monitor() ?? Main.layoutManager.primaryIndex] ?? Main.layoutManager.primaryMonitor;
        const f = win?.get_frame_rect() ?? m, x = Math.max(m.x, f.x), y = Math.max(m.y, f.y);
        const r = this._area = {x, y, w: Math.min(m.x + m.width, f.x + f.width) - x, h: Math.min(m.y + m.height, f.y + f.height) - y};
        this._clear();
        const mine = this._run = {};
        pictureOf(r, path => {
            if (this._gone || this._run !== mine) return;
            if (!path) {
                this._say('The picture could not be taken.', false);
                return;
            }
            this._say('Claude is looking…', null);
            this._asking = ask('guide', {path, wish: this._wish, steps: this._steps, window: win?.get_title() ?? 'the desktop'}, (got, error) => {
                this._asking = null;
                if (this._run !== mine) return;
                if (!got) {
                    this._say(error, false);
                    return;
                }
                this._steps.push(got.say);
                if (got.box) this._ring(got.box);
                this._say(got.say, got.finished || this._steps.length >= MOST);
            });
        });
    }

    _ring({x, y, w, h}) {
        const a = this._area, pad = 6;
        this._frame = new St.Widget({style_class: 'aiw-guide-ring', reactive: false,
            x: Math.round(a.x + x * a.w / 1000 - pad), y: Math.round(a.y + y * a.h / 1000 - pad), width: Math.round(w * a.w / 1000 + 2 * pad), height: Math.round(h * a.h / 1000 + 2 * pad)});
        Main.layoutManager.addTopChrome(this._frame, {affectsInputRegion: false});
    }

    _label(text, style_class) {
        const label = new St.Label({text, style_class, x_expand: true});
        label.clutter_text.set({line_wrap: true, line_wrap_mode: Pango.WrapMode.WORD_CHAR, ellipsize: Pango.EllipsizeMode.NONE});
        return label;
    }

    // finished: null = still looking, true = the last step, false = look again
    _say(text, finished) {
        this._card?.destroy();
        const card = this._card = new St.BoxLayout({vertical: true, style_class: `aiw-shot aiw-guide${this._ext.isLight() ? ' aiw-light' : ''}`, reactive: true, width: WIDTH, request_mode: Clutter.RequestMode.HEIGHT_FOR_WIDTH});
        const row = new St.BoxLayout({style_class: 'aiw-shot-row'});
        const words = this._label('', 'aiw-recorder-word');
        putWords(words, text);
        card.add_child(words);
        const add = (label, about, run, main) => {
            const b = new St.Button({label, style_class: `aiw-group-button${main ? ' aiw-writer-main' : ''}`, can_focus: true, accessible_name: about});
            b.connect('clicked', run);
            row.add_child(hint(b, about));
        };
        if (finished === false) add('What next?', 'When you did it: Claude looks again', () => this._look(), true);
        add(finished ? 'Done' : 'Stop', finished ? 'Close this' : 'End it', () => this.stop(), finished);
        card.add_child(row);
        Main.layoutManager.addTopChrome(card);
        this._place(card);
    }

    // next to the frame, never over it
    _place(card) {
        const m = Main.layoutManager.getWorkAreaForMonitor(Main.layoutManager.findIndexForActor?.(this._frame ?? card) ?? Main.layoutManager.primaryIndex);
        const [, h] = card.get_preferred_height(WIDTH), r = this._frame, gap = 14;
        let x = m.x + (m.width - WIDTH) / 2, y = m.y + m.height - h - 24;
        if (r) {
            x = Math.max(m.x + 8, Math.min(r.x + r.width / 2 - WIDTH / 2, m.x + m.width - WIDTH - 8));
            if (r.y + r.height + gap + h < m.y + m.height) y = r.y + r.height + gap;
            else if (r.y - gap - h > m.y) y = r.y - gap - h;
            else {
                y = m.y + (m.height - h) / 2;
                x = r.x + r.width + gap + WIDTH < m.x + m.width ? r.x + r.width + gap : Math.max(m.x + 8, r.x - gap - WIDTH);
            }
        }
        card.set_position(Math.round(x), Math.round(y));
    }

    _clear() {
        this._asking?.cancel();
        this._asking = null;
        this._frame?.destroy();
        this._card?.destroy();
        this._frame = this._card = null;
    }

    stop() {
        this._run = null;
        this._popup?.close();
        this._clear();
    }

    destroy() {
        this._gone = true;
        this.stop();
    }
}
