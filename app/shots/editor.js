// Draw on a screenshot: arrow, box, pen, text, hide a part, cut. `aiw shot FILE` (the picture that pops up after a
// screenshot opens it). The screenshot itself never changes: Save makes a new picture next to it.

import Cairo from 'cairo';
import System from 'system';

import Adw from 'gi://Adw?version=1';
import Gdk from 'gi://Gdk?version=4.0';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';
import Pango from 'gi://Pango';
import PangoCairo from 'gi://PangoCairo';

import {ask} from '../shell/claude@aiworkspace/ai.js';
import {readSettings} from '../shell/claude@aiworkspace/taste.js';

const COLORS = [['Red', '#ff3b30'], ['Orange', '#ff9500'], ['Green', '#34c759'], ['Blue', '#0a84ff'], ['Black', '#1c1c1e'], ['White', '#ffffff']];
const TOOLS = [
    ['arrow', 'Arrow', 'Drag to point at something'],
    ['box', 'Box', 'Drag a frame around something'],
    ['pen', 'Pen', 'Draw freely'],
    ['text', 'Text', 'Click where the words go'],
    ['hide', 'Hide', 'Drag over a name, a number or a face: it can’t be read anymore'],
    ['cut', 'Cut', 'Drag around the part to keep'],
];
const CSS = `
.shot-bar { padding: 8px 12px; }
.shot-color { min-width: 22px; min-height: 22px; padding: 0; border-radius: 999px; box-shadow: inset 0 0 0 1px alpha(black, 0.25); }
.shot-color:checked { box-shadow: 0 0 0 2px @window_bg_color, 0 0 0 4px @accent_bg_color; }
${COLORS.map(([name, hex]) => `.shot-${name.toLowerCase()} { background: ${hex}; }`).join('\n')}
`;
const FONT = 'Vazirmatn, Inter, Sans Bold';

const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);

class Editor {
    constructor(app, file) {
        this.app = app;
        this.file = file;
        this.picture = GdkPixbuf.Pixbuf.new_from_file(file.get_path());
        this.w = this.picture.get_width();
        this.h = this.picture.get_height();
        this.line = Math.max(3, Math.round(Math.min(this.w, this.h) / 220));  // thicker on a big picture
        this.marks = [];
        this.redo = [];
        this.tool = 'arrow';
        this.color = COLORS[0][1];
        this.saved = true;
        this._build();
    }

    _build() {
        const header = new Adw.HeaderBar({title_widget: new Adw.WindowTitle({title: 'Screenshot', subtitle: this.file.get_basename()})});
        const undo = new Gtk.Button({icon_name: 'edit-undo-symbolic', tooltip_text: 'Undo'});
        const again = new Gtk.Button({icon_name: 'edit-redo-symbolic', tooltip_text: 'Redo'});
        undo.connect('clicked', () => this._undo());
        again.connect('clicked', () => this._again());
        header.pack_start(undo);
        header.pack_start(again);
        const save = new Gtk.Button({label: 'Save', css_classes: ['suggested-action'], tooltip_text: 'A new picture next to the first one'});
        const copy = new Gtk.Button({label: 'Copy', tooltip_text: 'Then paste it in a chat or a letter'});
        save.connect('clicked', () => this._save());
        copy.connect('clicked', () => this._copy());
        header.pack_end(save);
        header.pack_end(copy);
        const conf = readSettings();
        if (conf.enabled === 'on' && conf.aishots === 'on') {
            const hide = new Gtk.Button({label: 'Hide private parts',
                tooltip_text: 'Claude looks for names, numbers, addresses and codes, and hides them. The picture is sent to Claude.'});
            hide.connect('clicked', () => this._hidePrivate(hide));
            header.pack_start(hide);
        }
        [this._undoButton, this._againButton] = [undo, again];

        this.area = new Gtk.DrawingArea({hexpand: true, vexpand: true, cursor: Gdk.Cursor.new_from_name('crosshair', null)});
        this.area.set_draw_func((_a, cr, w, h) => this._draw(cr, w, h));
        const drag = new Gtk.GestureDrag();
        drag.connect('drag-begin', (_g, x, y) => this._begin(x, y));
        drag.connect('drag-update', (_g, dx, dy) => this._move(dx, dy));
        drag.connect('drag-end', () => this._end());
        this.area.add_controller(drag);

        const bar = new Gtk.Box({spacing: 14, halign: Gtk.Align.CENTER, css_classes: ['shot-bar']});
        const tools = new Gtk.Box({css_classes: ['linked']});
        let first = null;
        for (const [id, name, about] of TOOLS) {
            const button = new Gtk.ToggleButton({label: name, tooltip_text: about, active: id === this.tool, group: first});
            first ??= button;
            button.connect('toggled', () => {
                if (button.active) this.tool = id;
            });
            tools.append(button);
        }
        const colors = new Gtk.Box({spacing: 10, valign: Gtk.Align.CENTER});
        first = null;
        for (const [name, hex] of COLORS) {
            const button = new Gtk.ToggleButton({tooltip_text: name, active: hex === this.color, group: first, valign: Gtk.Align.CENTER,
                css_classes: ['shot-color', `shot-${name.toLowerCase()}`]});
            first ??= button;
            button.connect('toggled', () => {
                if (button.active) this.color = hex;
            });
            colors.append(button);
        }
        bar.append(tools);
        bar.append(colors);

        const view = new Adw.ToolbarView();
        view.add_top_bar(header);
        view.add_bottom_bar(bar);
        this.toasts = new Adw.ToastOverlay({child: this.area});
        view.content = this.toasts;
        const scale = Math.min(1, 1100 / this.w, 640 / this.h);
        this.window = new Adw.ApplicationWindow({application: this.app, content: view, title: 'Screenshot',
            default_width: Math.round(Math.max(700, this.w * scale + 32)), default_height: Math.round(Math.max(420, this.h * scale + 130))});
        const keys = new Gtk.EventControllerKey();
        keys.connect('key-pressed', (_c, _key, code, state) => {
            if (!(state & Gdk.ModifierType.CONTROL_MASK)) return false;
            // by place on the keyboard, so they work with the Persian layout too: Z, Y, C, S
            const run = {52: () => (state & Gdk.ModifierType.SHIFT_MASK ? this._again() : this._undo()), 29: () => this._again(),
                54: () => this._copy(), 39: () => this._save()}[code];
            run?.();
            return !!run;
        });
        this.window.add_controller(keys);
        this.window.connect('close-request', () => this._closing());
        this._changed(true);
    }

    // the part of the picture that is kept (Cut), in the picture's own pixels
    get kept() {
        return this.marks.findLast(m => m.tool === 'cut') ?? {x: 0, y: 0, w: this.w, h: this.h};
    }

    _view(w, h) {
        const k = this.kept;
        const scale = Math.min((w - 24) / k.w, (h - 24) / k.h, 2);
        return {scale, x: (w - k.w * scale) / 2 - k.x * scale, y: (h - k.h * scale) / 2 - k.y * scale};
    }

    _draw(cr, w, h) {
        const v = this._view(w, h), k = this.kept;
        this._now = v;
        cr.translate(v.x, v.y);
        cr.scale(v.scale, v.scale);
        cr.rectangle(k.x, k.y, k.w, k.h);
        cr.clip();
        this._paint(cr, this.mark ? [...this.marks, this.mark] : this.marks);
        if (this.mark?.tool === 'cut') {  // while dragging: what goes is dark
            const m = this.mark;
            cr.setSourceRGBA(0, 0, 0, 0.55);
            cr.setFillRule(Cairo.FillRule.EVEN_ODD);
            cr.rectangle(0, 0, this.w, this.h);
            cr.rectangle(m.x, m.y, m.w, m.h);
            cr.fill();
        }
        cr.$dispose();
    }

    _paint(cr, marks) {
        Gdk.cairo_set_source_pixbuf(cr, this.picture, 0, 0);
        cr.paint();
        // hidden parts first: an arrow drawn on one stays visible
        for (const m of marks.filter(x => x.tool === 'hide')) this._paintHidden(cr, m);
        cr.setLineCap(Cairo.LineCap.ROUND);
        cr.setLineJoin(Cairo.LineJoin.ROUND);
        for (const m of marks) {
            cr.setSourceRGB(...rgb(m.color));
            cr.setLineWidth(this.line);
            if (m.tool === 'box') {
                cr.rectangle(m.x, m.y, m.w, m.h);
                cr.stroke();
            } else if (m.tool === 'pen') {
                m.points.forEach(([x, y], i) => (i ? cr.lineTo(x, y) : cr.moveTo(x, y)));
                cr.stroke();
            } else if (m.tool === 'arrow') {
                this._paintArrow(cr, m);
            } else if (m.tool === 'text') {
                const layout = PangoCairo.create_layout(cr);
                const font = Pango.FontDescription.from_string(FONT);
                font.set_absolute_size(this.line * 9 * Pango.SCALE);
                layout.set_font_description(font);
                layout.set_text(m.text, -1);
                cr.moveTo(m.x, m.y);
                // a thin edge, so the words are clear on any background
                PangoCairo.layout_path(cr, layout);
                cr.setSourceRGBA(...m.color === '#ffffff' ? [0, 0, 0, 0.6] : [1, 1, 1, 0.85]);
                cr.setLineWidth(this.line * 0.8);
                cr.stroke();
                cr.moveTo(m.x, m.y);
                cr.setSourceRGB(...rgb(m.color));
                PangoCairo.show_layout(cr, layout);
            }
        }
    }

    _paintArrow(cr, {from: [x0, y0], to: [x1, y1]}) {
        const angle = Math.atan2(y1 - y0, x1 - x0), head = Math.min(this.line * 6, Math.hypot(x1 - x0, y1 - y0));
        cr.setLineWidth(this.line * 1.4);
        cr.moveTo(x0, y0);
        cr.lineTo(x1 - Math.cos(angle) * head * 0.7, y1 - Math.sin(angle) * head * 0.7);
        cr.stroke();
        cr.moveTo(x1, y1);
        for (const side of [-1, 1]) cr.lineTo(x1 - Math.cos(angle + side * 0.45) * head, y1 - Math.sin(angle + side * 0.45) * head);
        cr.closePath();
        cr.fill();
    }

    // big squares of the average colour: what was there is gone from the saved picture, not only covered
    _paintHidden(cr, m) {
        const r = this._inside(m);
        if (!r) return;
        if (m.key !== `${r.x},${r.y},${r.w},${r.h}`) {
            m.key = `${r.x},${r.y},${r.w},${r.h}`;
            const size = Math.max(12, this.line * 5);
            m.squares = this.picture.new_subpixbuf(r.x, r.y, r.w, r.h)
                .scale_simple(Math.max(1, Math.round(r.w / size)), Math.max(1, Math.round(r.h / size)), GdkPixbuf.InterpType.TILES)
                .scale_simple(r.w, r.h, GdkPixbuf.InterpType.NEAREST);
        }
        Gdk.cairo_set_source_pixbuf(cr, m.squares, r.x, r.y);
        cr.rectangle(r.x, r.y, r.w, r.h);
        cr.fill();
    }

    // whole pixels inside the picture; null when nothing is left
    _inside(m) {
        const x = Math.max(0, Math.floor(m.x)), y = Math.max(0, Math.floor(m.y));
        const w = Math.min(this.w, Math.ceil(m.x + m.w)) - x, h = Math.min(this.h, Math.ceil(m.y + m.h)) - y;
        return w > 0 && h > 0 ? {x, y, w, h} : null;
    }

    _at(x, y) { return [(x - this._now.x) / this._now.scale, (y - this._now.y) / this._now.scale]; }

    _begin(x, y) {
        const [px, py] = this._at(x, y);
        this._from = [x, y];
        const {tool, color} = this;
        if (tool === 'text') this._askText(x, y, px, py);
        else if (tool === 'pen') this.mark = {tool, color, points: [[px, py]]};
        else if (tool === 'arrow') this.mark = {tool, color, from: [px, py], to: [px, py]};
        else this.mark = {tool, color, x: px, y: py, w: 0, h: 0};
    }

    _move(dx, dy) {
        const m = this.mark;
        if (!m) return;
        const [x0, y0] = this._at(...this._from), [x, y] = this._at(this._from[0] + dx, this._from[1] + dy);
        if (m.tool === 'pen') m.points.push([x, y]);
        else if (m.tool === 'arrow') m.to = [x, y];
        else Object.assign(m, {x: Math.min(x0, x), y: Math.min(y0, y), w: Math.abs(x - x0), h: Math.abs(y - y0)});
        this.area.queue_draw();
    }

    _end() {
        const m = this.mark;
        this.mark = null;
        if (!m) return;
        const big = m.tool === 'pen' ? m.points.length > 1 : m.tool === 'arrow'
            ? Math.hypot(m.to[0] - m.from[0], m.to[1] - m.from[1]) > this.line * 2 : m.w > 4 && m.h > 4;
        if (m.tool === 'cut' && big) {
            const k = this.kept, r = this._inside(m);
            const x = Math.max(k.x, r?.x ?? 0), y = Math.max(k.y, r?.y ?? 0);
            const w = Math.min(k.x + k.w, (r?.x ?? 0) + (r?.w ?? 0)) - x, h = Math.min(k.y + k.h, (r?.y ?? 0) + (r?.h ?? 0)) - y;
            if (w > 4 && h > 4) this._add({tool: 'cut', x, y, w, h, color: m.color});
        } else if (big) {
            this._add(m);
        }
        this.area.queue_draw();
    }

    _hidePrivate(button) {
        button.sensitive = false;
        button.label = 'Claude is looking…';
        this._asking = ask('private', {path: this.file.get_path(), w: this.w, h: this.h}, (got, error) => {
            this._asking = null;
            button.sensitive = true;
            button.label = 'Hide private parts';
            const parts = got?.parts ?? [];
            const more = this.line * 3;  // a little around it: Claude's boxes are not exact to the pixel
            for (const p of parts) {
                this._add({tool: 'hide', x: p.x * this.w - more, y: p.y * this.h - more, w: p.w * this.w + 2 * more,
                    h: p.h * this.h + 2 * more, color: COLORS[4][1]});
            }
            const names = [...new Set(parts.map(p => p.what.toLowerCase()))].join(', ');
            this.toasts.add_toast(new Adw.Toast({timeout: 8, title: GLib.markup_escape_text(error ??
                (parts.length ? `Hidden: ${names}. Look it over before you share it.` : 'Claude found nothing private. Look it over yourself too.'), -1)}));
        });
    }

    _askText(x, y, px, py) {
        const entry = new Gtk.Entry({placeholder_text: 'Write, then Enter', width_chars: 26});
        const add = new Gtk.Button({label: 'Add', css_classes: ['suggested-action']});
        const box = new Gtk.Box({spacing: 6});
        box.append(entry);
        box.append(add);
        const pop = new Gtk.Popover({child: box, pointing_to: new Gdk.Rectangle({x: Math.round(x), y: Math.round(y), width: 1, height: 1})});
        pop.set_parent(this.area);
        const color = this.color;
        const done = () => {
            const text = entry.text.trim();
            pop.popdown();
            if (text) this._add({tool: 'text', text, x: px, y: py, color});
        };
        entry.connect('activate', done);
        add.connect('clicked', done);
        pop.connect('closed', () => GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            pop.unparent();
            return GLib.SOURCE_REMOVE;
        }));
        pop.popup();
        entry.grab_focus();
    }

    _add(mark) {
        this.marks.push(mark);
        this.redo = [];
        this._changed();
    }

    _undo() {
        if (this.marks.length) this.redo.push(this.marks.pop());
        this._changed();
    }

    _again() {
        if (this.redo.length) this.marks.push(this.redo.pop());
        this._changed();
    }

    _changed(saved = false) {
        this.saved = saved || !this.marks.length;
        this._undoButton.sensitive = this.marks.length > 0;
        this._againButton.sensitive = this.redo.length > 0;
        this.area.queue_draw();
    }

    _result() {
        const surface = new Cairo.ImageSurface(Cairo.Format.ARGB32, this.w, this.h);
        const cr = new Cairo.Context(surface);
        this._paint(cr, this.marks);
        cr.$dispose();
        surface.flush();
        const k = this.kept;
        return Gdk.pixbuf_get_from_surface(surface, k.x, k.y, k.w, k.h);
    }

    _copy() {
        this.window.get_clipboard().set_content(Gdk.ContentProvider.new_for_value(Gdk.Texture.new_for_pixbuf(this._result())));
        this.toasts.add_toast(new Adw.Toast({title: 'Copied. Paste it anywhere.', timeout: 3}));
    }

    _save() {
        const name = this.file.get_basename().replace(/\.\w+$/, '');
        let to = null;
        for (let i = 1; !to; i++) {
            const file = this.file.get_parent().get_child(`${name} (edited${i > 1 ? ` ${i}` : ''}).png`);
            if (!file.query_exists(null)) to = file;
        }
        try {
            this._result().savev(to.get_path(), 'png', [], []);
        } catch (e) {
            this.toasts.add_toast(new Adw.Toast({title: `It could not be saved: ${GLib.markup_escape_text(e.message, -1)}`}));
            return;
        }
        this.saved = true;
        const toast = new Adw.Toast({title: 'Saved next to the screenshot', button_label: 'Show', timeout: 5});
        toast.connect('button-clicked', () => Gio.DBus.session.call('org.freedesktop.FileManager1', '/org/freedesktop/FileManager1',
            'org.freedesktop.FileManager1', 'ShowItems', new GLib.Variant('(ass)', [[to.get_uri()], '']), null, Gio.DBusCallFlags.NONE, -1, null, null));
        this.toasts.add_toast(toast);
    }

    _closing() {
        this._asking?.cancel();
        if (this.saved) return false;
        const ask = new Adw.MessageDialog({transient_for: this.window, heading: 'Save your drawing?', body: 'The screenshot itself is already saved.'});
        ask.add_response('no', 'Don’t save');
        ask.add_response('save', 'Save');
        ask.set_response_appearance('save', Adw.ResponseAppearance.SUGGESTED);
        ask.default_response = 'save';
        ask.connect('response', (_d, answer) => {
            if (answer === 'save') this._save();
            if (answer === 'no' || this.saved) {
                this.saved = true;
                this.window.close();
            }
        });
        ask.present();
        return true;
    }
}

const app = new Adw.Application({application_id: 'org.aiworkspace.Shots', flags: Gio.ApplicationFlags.HANDLES_OPEN | Gio.ApplicationFlags.NON_UNIQUE});
app.connect('startup', () => {
    const css = new Gtk.CssProvider();
    css.load_from_string(CSS);
    Gtk.StyleContext.add_provider_for_display(Gdk.Display.get_default(), css, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION);
});
app.connect('open', (_a, [file]) => {
    try {
        const editor = new Editor(app, file);
        app.editor = editor;
        editor.window.present();
    } catch (e) {
        printerr(`This picture can’t be opened: ${e.message}`);
    }
});
app.connect('activate', () => printerr('Usage: aiw shot PICTURE'));
app.run([System.programInvocationName, ...ARGV]);
