// Calculator: sums with the answer while you type, the functions of a school calculator, units and today's money, and what was counted before.
// calc.js counts. In words ("15% off 2,400,000"): Claude (`aicalc`) only writes the sum, the number is ours.  `aiw calculator [SUM]`

import Adw from 'gi://Adw?version=1';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

import {MONEY_NAMES, UNITS, convert} from '../shell/claude@aiworkspace/search.js';
import {count, plain, say} from './calc.js';
import {DATA, GUEST, ask, box, button, canAI, clear, column, copy, label, menu, path, python, readJson, start, words, write} from './kit.js';

const STATE = path(DATA, 'calculator.json');
const CSS = `
.calc-sum { font-size: 22px; min-height: 40px; background: none; border: none; box-shadow: none; outline: none; }
.calc-answer { font-size: 44px; font-weight: 300; font-feature-settings: "tnum"; }
.calc-keys button { font-size: 19px; min-height: 48px; min-width: 48px; border-radius: 16px; }
.calc-more button { font-size: 15px; min-height: 36px; }
.calc-old { font-feature-settings: "tnum"; }
`;
const KEYS = [['C', '( )', '%', '÷'], ['7', '8', '9', '×'], ['4', '5', '6', '−'], ['1', '2', '3', '+'], ['0', '.', '⌫', '=']];
const MORE = [['sin(', 'cos(', 'tan(', 'π', 'e'], ['ln(', 'log(', '√(', '^', '!']];
const HINTS = {C: 'Start again', '( )': 'Brackets', '⌫': 'Take the last one away', '=': 'Count it', '%': 'Percent', 'sin(': 'Sine', 'cos(': 'Cosine', 'tan(': 'Tangent', 'π': 'Pi', 'ln(': 'Natural logarithm', 'log(': 'Logarithm, base 10', '√(': 'Square root', '^': 'To the power of', '!': 'Factorial'};
const NAMES = {length: 'Length', weight: 'Weight', volume: 'Volume', time: 'Time', data: 'Files', speed: 'Speed', area: 'Area'};

class Calculator {
    constructor(app) {
        this.app = app;
        this.state = {deg: true, more: false, old: [], ...GUEST ? {} : readJson(STATE, {})};
        this.last = this.state.old[0]?.value ?? 0;
        this._build();
    }

    _build() {
        this.window = new Adw.ApplicationWindow({application: this.app, title: 'Calculator', default_width: 400, default_height: 640, width_request: 340, height_request: 520});
        this.pages = new Adw.ViewStack({vexpand: true});
        this.pages.add_titled_with_icon(this._sums(), 'sums', 'Calculator', 'accessories-calculator-symbolic');
        this.pages.add_titled_with_icon(this._units(), 'units', 'Convert', 'object-flip-vertical-symbolic');
        const header = new Adw.HeaderBar({title_widget: new Adw.ViewSwitcher({stack: this.pages, policy: Adw.ViewSwitcherPolicy.NARROW})});
        header.title_widget.policy = Adw.ViewSwitcherPolicy.WIDE;
        header.pack_end(menu(this.window, [['Copy the answer', () => copy(this.answer.label)], ['Forget what was counted before', () => {
            this.state.old = [];
            this._keep();
        }]]));
        const view = new Adw.ToolbarView({content: this.pages});
        view.add_top_bar(header);
        this.toasts = new Adw.ToastOverlay({child: view});
        this.window.content = this.toasts;
    }

    // ---------------------------------------------------------------- sums
    _sums() {
        this.old = new Gtk.ListBox({css_classes: ['navigation-sidebar', 'calc-old'], selection_mode: Gtk.SelectionMode.NONE, valign: Gtk.Align.END});
        this.old.connect('row-activated', (_l, row) => this._put(row._text));
        this.oldScroll = new Gtk.ScrolledWindow({child: this.old, vexpand: true, hscrollbar_policy: Gtk.PolicyType.NEVER, min_content_height: 40});
        this.entry = new Gtk.Entry({xalign: 1, css_classes: ['calc-sum'], placeholder_text: '0', enable_emoji_completion: false, has_frame: false});
        this.entry.connect('changed', () => this._live());
        this.entry.connect('activate', () => this._equals());
        this.answer = new Gtk.Label({xalign: 1, css_classes: ['calc-answer'], selectable: true, ellipsize: 1, label: '0', hexpand: true});
        this.said = new Gtk.Label({wrap: true, xalign: 1, css_classes: ['dim-label'], visible: false, margin_end: 4});
        const keys = new Gtk.Grid({row_spacing: 7, column_spacing: 7, column_homogeneous: true, css_classes: ['calc-keys']});
        KEYS.forEach((row, y) => row.forEach((k, x) => keys.attach(this._button(k, k === '=' ? ['suggested-action'] : /[÷×−+]/.test(k) ? ['accent'] : []), x, y, 1, 1)));
        const more = new Gtk.Grid({row_spacing: 7, column_spacing: 7, column_homogeneous: true, css_classes: ['calc-keys', 'calc-more']});
        MORE.forEach((row, y) => row.forEach((k, x) => more.attach(this._button(k), x, y, 1, 1)));
        const deg = words(this.state.deg ? 'Degrees' : 'Radians', b => {
            this.state.deg = !this.state.deg;
            b.label = this.state.deg ? 'Degrees' : 'Radians';
            this._keep();
            this._live();
        }, ['flat'], {tooltip_text: 'How angles are written'});
        const reveal = new Gtk.Revealer({child: column([more, deg], {spacing: 2}), reveal_child: this.state.more});
        const open = new Gtk.ToggleButton({icon_name: 'view-more-horizontal-symbolic', tooltip_text: 'More keys', active: this.state.more, css_classes: ['flat'], halign: Gtk.Align.START});
        open.connect('toggled', () => {
            this.state.more = reveal.reveal_child = open.active;
            this._keep();
        });
        this.wish = new Gtk.Entry({placeholder_text: 'In words: “15% off 2,400,000 plus 9% tax”', primary_icon_name: 'starred-symbolic', visible: canAI('aicalc'), tooltip_text: 'Claude writes the sum, the calculator counts it'});
        this.wish.connect('activate', () => this._words());
        this._fillOld();
        return column([this.oldScroll, this.said, this.entry, box([open, this.answer]), reveal, keys, this.wish], {spacing: 8, margin_start: 14, margin_end: 14, margin_bottom: 14});
    }

    _button(k, css = []) {
        const b = words(k.replace(/\($/, ''), () => this._press(k), css, {tooltip_text: HINTS[k] ?? null, focus_on_click: false, valign: Gtk.Align.FILL});
        return b;
    }

    _press(k) {
        if (k === '=') {
            this._equals();
            return;
        }
        if (k === 'C') {
            this._put('');
            return;
        }
        let at = this.entry.get_position();
        const text = this.entry.text;
        if (k === '⌫') {
            const [has, from, to] = this.entry.get_selection_bounds();
            if (has) this.entry.delete_text(from, to);
            else if (at > 0) this.entry.delete_text(at - 1, at);
            return;
        }
        if (this.fresh && /[\d.(π]|\($/.test(k)) {  // a number after an answer starts a new sum, a sign goes on with it
            this._put('');
            at = 0;
        }
        this.fresh = false;
        const open = (text.slice(0, at).match(/\(/g) ?? []).length - (text.slice(0, at).match(/\)/g) ?? []).length;
        const put = k === '( )' ? (open > 0 && /[\d)%!πe]$/.test(text.slice(0, at)) ? ')' : '(') : k;
        this.entry.insert_text(put, -1, at);
        this.entry.set_position(at + [...put].length);
    }

    _put(text) {
        this.fresh = false;
        this.said.visible = false;
        this.entry.text = text;
        this.entry.grab_focus_without_selecting();
        this.entry.set_position(-1);
    }

    _live() {
        const text = this.entry.text.trim();
        const n = count(text, {deg: this.state.deg, last: this.last}), other = n === null && text ? convert(plain(text)) : null;
        this.value = n;
        this.answer.label = !text ? '0' : n !== null ? say(n) : other ?? '…';
        this.answer.opacity = text && n === null && !other ? 0.4 : 1;
    }

    _equals() {
        const text = this.entry.text.trim();
        if (!text) return;
        if (this.value === null) {
            if (this.answer.label === '…') this.toasts.add_toast(new Adw.Toast({title: 'This can’t be counted. Look at the sum again.', timeout: 2}));
            return;
        }
        const answer = say(this.value);
        this.last = this.value;
        if (text !== answer) {
            this.state.old = [{text, answer, value: this.value}, ...this.state.old.filter(o => o.text !== text)].slice(0, 60);
            this._keep();
        }
        const said = this.said.label, show = this.said.visible;
        this._put(answer.replace(/,/g, ''));
        [this.said.label, this.said.visible] = [said, show];
        this.fresh = true;
    }

    _keep() {
        if (!GUEST) write(STATE, JSON.stringify(this.state));
        this._fillOld();
    }

    _fillOld() {
        clear(this.old);
        for (const o of this.state.old.slice(0, 30).reverse()) {
            const row = new Gtk.ListBoxRow({child: column([label(o.text, ['dim-label', 'caption'], {halign: Gtk.Align.END}), label(o.answer, [], {halign: Gtk.Align.END})], {spacing: 1, margin_top: 4, margin_bottom: 4}), tooltip_text: 'Use it again'});
            row._text = o.answer.replace(/,/g, '');
            this.old.append(row);
        }
        GLib.idle_add(GLib.PRIORITY_LOW, () => {
            const v = this.oldScroll.vadjustment;
            v.value = v.upper;
            return GLib.SOURCE_REMOVE;
        });
    }

    _words() {
        const wish = this.wish.text.trim();
        if (!wish) return;
        this.wish.sensitive = false;
        this.said.visible = true;
        this.said.label = 'Claude is writing the sum…';
        ask('sums', {wish}, (got, error) => {
            this.wish.sensitive = true;
            const good = got?.sum && count(got.sum, {deg: true}) !== null;
            if (good) {
                this.wish.text = '';
                this._put(got.sum.replace(/\*/g, '×').replace(/\//g, '÷'));
                this._live();
            }
            this.said.visible = true;
            this.said.label = error ?? (good || !got.sum ? got.text : 'Claude’s sum could not be counted. Say it another way.');
        });
    }

    // ---------------------------------------------------------------- units and money
    _units() {
        const kinds = [...Object.keys(UNITS), 'heat', 'money'];
        this.kind = new Gtk.DropDown({model: Gtk.StringList.new(kinds.map(k => NAMES[k] ?? {heat: 'Temperature', money: 'Money'}[k])), tooltip_text: 'What to convert'});
        this.from = new Gtk.DropDown({hexpand: true});
        this.to = new Gtk.DropDown({hexpand: true});
        this.amount = new Gtk.Entry({text: '1', xalign: 1, css_classes: ['calc-sum'], has_frame: false});
        this.result = new Gtk.Label({xalign: 1, css_classes: ['calc-answer'], selectable: true, ellipsize: 3});
        this.note = label('', ['dim-label', 'caption'], {halign: Gtk.Align.END, wrap: true});
        const units = () => {
            const k = kinds[this.kind.selected];
            this.list = k === 'heat' ? [['c', '°C'], ['f', '°F'], ['k', 'Kelvin']] : k === 'money' ? MONEY_NAMES : UNITS[k].map(u => [u[1], u[2] ?? u[1]]);
            this._setting = true;
            for (const d of [this.from, this.to]) d.model = Gtk.StringList.new(this.list.map(u => u[1]));
            this.to.selected = Math.min(1, this.list.length - 1);
            this._setting = false;
            if (k === 'money') python('system/prices.py', ['--json'], () => {}, () => this._convert());
            this._convert();
        };
        this.kind.connect('notify::selected', units);
        for (const d of [this.from, this.to]) d.connect('notify::selected', () => this._setting || this._convert());
        this.amount.connect('changed', () => this._convert());
        const swap = button('object-flip-vertical-symbolic', 'The other way round', () => {
            const [a, b] = [this.from.selected, this.to.selected];
            this.from.selected = b;
            this.to.selected = a;
        }, ['circular'], {halign: Gtk.Align.CENTER});
        const card = parts => column(parts, {css_classes: ['kit-soft'], spacing: 6});
        const page = column([this.kind, card([this.from, this.amount]), swap, card([this.to, this.result]), this.note], {spacing: 12, margin_top: 10, margin_start: 16, margin_end: 16, margin_bottom: 16});
        for (const c of [this.from, this.amount, this.to, this.result]) c.set({margin_start: 12, margin_end: 12, margin_top: 8, margin_bottom: 8});
        units();
        return new Gtk.ScrolledWindow({child: page, hscrollbar_policy: Gtk.PolicyType.NEVER});
    }

    _convert() {
        const n = count(this.amount.text), [a, b] = [this.list[this.from.selected], this.list[this.to.selected]];
        if (n === null || !a || !b) {
            this.result.label = '';
            return;
        }
        const got = a === b ? say(n) : convert(`${n.toFixed(10).replace(/\.?0+$/, '')} ${a[0]} in ${b[0]}`) ?? '';
        const [, value, day] = /^(.*?)(?:\s+\((.*)\))?$/.exec(got);
        this.result.label = value.replace(/ [^ ]+$/, a === b ? '$&' : '');
        this.note.label = day ? `Free market, ${day}, from tgju.org` : this.list === MONEY_NAMES && !got ? 'No prices yet: they need the internet once.' : '';
    }

    open(args) {
        if (args.length) this._put(args.join(' '));
        this.entry.grab_focus_without_selecting();
    }
}

const app = {id: 'org.aiworkspace.Calculator', name: 'Calculator', css: CSS, make: a => new Calculator(a)};
start(app);
