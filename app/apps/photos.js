// Photos: all pictures of this PC by month, favourites and albums (the folders), one picture large, and simple editing. `aiw photos [FILES]`.
// A picture is never changed: editing saves a copy next to it. Favourites are in $DATA/gallery/state.json.
// Claude (`aiphotos`) sees one picture, after a click.

import Adw from 'gi://Adw?version=1';
import Gdk from 'gi://Gdk?version=4.0';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Graphene from 'gi://Graphene';
import Gsk from 'gi://Gsk?version=4.0';
import Gtk from 'gi://Gtk?version=4.0';

import {APP, ClaudePane, DATA, aiw, box, button, column, exists, label, later, menu, path, python, readJson, show, start, trash, words, write} from './kit.js';

const STATE = path(DATA, 'gallery', 'state.json');
const KINDS = ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/bmp', 'image/tiff', 'image/svg+xml', 'image/heic', 'image/heif', 'image/avif'];
const TILE = 168, GAP = 6;
const CSS = `
.photo-tile { padding: 0; border-radius: 12px; min-width: 60px; }
.photo-tile picture { border-radius: 12px; }
.photo-heart { color: white; margin: 8px; -gtk-icon-shadow: 0 1px 3px black; }
.photo-view { background: alpha(black, 0.12); }
.photo-crop { background: none; }
`;
const NEUTRAL = {light: 0, contrast: 0, colour: 0, warmth: 0};
const LOOKS = [['Original', {}], ['Vivid', {contrast: 0.12, colour: 0.3}], ['Warm', {warmth: 0.3, light: 0.04}], ['Cool', {warmth: -0.3}], ['Soft', {contrast: -0.18, light: 0.08, colour: -0.1}],
    ['Black and white', {colour: -1, contrast: 0.12}]];
const month = s => new Date(s * 1000).toLocaleDateString('en-GB', {month: 'long', year: 'numeric'});
const day = s => new Date(s * 1000).toLocaleString('en-GB', {weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit'});
const base = file => GLib.path_get_basename(file);
const size = b => (b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);

const Row = GObject.registerClass(class PhotosRow extends GObject.Object {
    constructor(what) {
        super();
        Object.assign(this, what);  // {title, count} or {photos}
    }
});

// light, contrast, colour, warmth › the matrix GTK paints with. On the screen and in the saved copy it is the same one
export function matrix({light, contrast, colour, warmth}) {
    const c = 1 + contrast, s = 1 + colour, [r, g, b] = [0.2126, 0.7152, 0.0722].map(w => w * (1 - s));
    const gain = [1 + warmth * 0.3, 1 + warmth * 0.05, 1 - warmth * 0.3];
    const rows = [[r + s, g, b], [r, g + s, b], [r, g, b + s]].map((row, i) => row.map(v => v * c * gain[i]));
    const m = new Graphene.Matrix();
    // graphene multiplies from the left: one row for each colour that goes in
    m.init_from_float([...[0, 1, 2].flatMap(i => [rows[0][i], rows[1][i], rows[2][i], 0]), 0, 0, 0, 1]);
    const off = new Graphene.Vec4(), o = 0.5 * (1 - c) + light * 0.5;
    off.init(o, o, o, 0);
    return [m, off];
}
const changed = v => Object.values(v).some(x => Math.abs(x) > 0.004);

// the picture itself: fits, zooms with the wheel, moves with the mouse, shows the changes at once and has the frame for cropping
const View = GObject.registerClass(class PhotosView extends Gtk.Widget {
    constructor() {
        super({hexpand: true, vexpand: true, overflow: Gtk.Overflow.HIDDEN, css_classes: ['photo-view'], focusable: true});
        this.look = {...NEUTRAL};
        this._fit();
        this.at = [0, 0];
        const wheel = new Gtk.EventControllerScroll({flags: Gtk.EventControllerScrollFlags.VERTICAL});
        wheel.connect('scroll', (_w, _x, y) => {
            if (this.crop) return true;
            this.zoomTo(this.zoom * (y < 0 ? 1.18 : 1 / 1.18), this._mouse);
            return true;
        });
        this.add_controller(wheel);
        const move = new Gtk.EventControllerMotion();
        move.connect('motion', (_m, x, y) => (this._mouse = [x, y]));
        this.add_controller(move);
        const twice = new Gtk.GestureClick();
        twice.connect('pressed', (_g, n, x, y) => {
            this.grab_focus();
            if (n === 2 && !this.crop) this.zoomTo(this.zoom > 1 ? 1 : 3, [x, y]);
        });
        this.add_controller(twice);
        const pinch = new Gtk.GestureZoom();
        pinch.connect('begin', () => (this._from = this.zoom));
        pinch.connect('scale-changed', (_g, by) => !this.crop && this.zoomTo(this._from * by, this._mouse));
        this.add_controller(pinch);
        const drag = new Gtk.GestureDrag();
        drag.connect('drag-begin', (_g, x, y) => {
            this._start = [...this.at];
            this._grip = this.crop ? this._gripAt(x, y) : null;
            this._was = this.crop && [...this.crop];
        });
        drag.connect('drag-update', (_g, dx, dy) => {
            if (this.crop) this._dragCrop(dx, dy);
            else if (this.zoom > 1) this.at = [this._start[0] + dx, this._start[1] + dy];
            this.queue_draw();
        });
        this.add_controller(drag);
    }

    _fit() {
        this.zoom = 1;
        this.at = [0, 0];
    }

    set(texture) {
        this.texture = texture;
        this.look = {...NEUTRAL};
        this.crop = null;
        this._fit();
        this.queue_draw();
    }

    zoomTo(zoom, mouse = null) {
        const to = Math.max(1, Math.min(20, zoom)), k = to / this.zoom, [w, h] = [this.get_width() / 2, this.get_height() / 2], [mx, my] = mouse ?? [w, h];
        this.at = to === 1 ? [0, 0] : [(this.at[0] - (mx - w)) * k + mx - w, (this.at[1] - (my - h)) * k + my - h];
        this.zoom = to;
        this.queue_draw();
    }

    // where the picture is now: x, y, width, height
    place() {
        const [w, h] = [this.get_width(), this.get_height()], [tw, th] = [this.texture.get_width(), this.texture.get_height()], pad = this.crop ? 24 : 0;
        const k = Math.min((w - pad * 2) / tw, (h - pad * 2) / th, this.crop ? Infinity : 4) * this.zoom;
        const mx = Math.max(0, (tw * k - w) / 2), my = Math.max(0, (th * k - h) / 2);
        this.at = [Math.max(-mx, Math.min(mx, this.at[0])), Math.max(-my, Math.min(my, this.at[1]))];
        return [(w - tw * k) / 2 + this.at[0], (h - th * k) / 2 + this.at[1], tw * k, th * k];
    }

    _gripAt(x, y) {
        const [px, py, pw, ph] = this.place(), [l, t, r, b] = this.crop, near = (v, line) => Math.abs(v - line) < 22;
        const g = [near(x, px + l * pw), near(y, py + t * ph), near(x, px + r * pw), near(y, py + b * ph)];
        return g.some(Boolean) ? g : null;
    }

    _dragCrop(dx, dy) {
        const [, , pw, ph] = this.place(), [x, y] = [dx / pw, dy / ph], min = 0.05;
        let [l, t, r, b] = this._was;
        if (!this._grip) {  // the whole frame moves
            const mx = Math.max(-l, Math.min(1 - r, x)), my = Math.max(-t, Math.min(1 - b, y));
            this.crop = [l + mx, t + my, r + mx, b + my];
            return;
        }
        if (this._grip[0]) l = Math.max(0, Math.min(r - min, l + x));
        else if (this._grip[2]) r = Math.min(1, Math.max(l + min, r + x));
        if (this._grip[1]) t = Math.max(0, Math.min(b - min, t + y));
        else if (this._grip[3]) b = Math.min(1, Math.max(t + min, b + y));
        if (this.shape) {  // keeps the chosen shape: the height follows
            const h = (r - l) * this.texture.get_width() / this.texture.get_height() / this.shape;
            if (this._grip[1] && !this._grip[3]) t = b - h;
            else b = t + h;
            if (t < 0 || b > 1) return;
        }
        this.crop = [l, t, r, b];
    }

    setShape(shape) {
        this.shape = shape;
        const wide = this.texture.get_width() / this.texture.get_height();
        if (!shape) this.crop = [0, 0, 1, 1];
        else if (shape > wide) this.crop = [0, 0.5 - wide / shape / 2, 1, 0.5 + wide / shape / 2];
        else this.crop = [0.5 - shape / wide / 2, 0, 0.5 + shape / wide / 2, 1];
        this.queue_draw();
    }

    vfunc_measure() {
        return [0, 0, -1, -1];
    }

    vfunc_snapshot(snapshot) {
        if (!this.texture || this.get_width() < 1) return;
        const [x, y, w, h] = this.place(), rect = (a, b, c, d) => new Graphene.Rect().init(a, b, c, d);
        if (changed(this.look)) snapshot.push_color_matrix(...matrix(this.look));
        snapshot.append_scaled_texture(this.texture, w > this.texture.get_width() * 3 ? Gsk.ScalingFilter.NEAREST : Gsk.ScalingFilter.TRILINEAR, rect(x, y, w, h));
        if (changed(this.look)) snapshot.pop();
        if (!this.crop) return;
        const [l, t, r, b] = this.crop, dark = new Gdk.RGBA({red: 0, green: 0, blue: 0, alpha: 0.6}), white = new Gdk.RGBA({red: 1, green: 1, blue: 1, alpha: 0.95});
        for (const part of [[x, y, w, t * h], [x, y + b * h, w, (1 - b) * h], [x, y + t * h, l * w, (b - t) * h], [x + r * w, y + t * h, (1 - r) * w, (b - t) * h]]) snapshot.append_color(dark, rect(...part));
        const [cx, cy, cw, ch] = [x + l * w, y + t * h, (r - l) * w, (b - t) * h];
        for (const line of [[cx, cy, cw, 2], [cx, cy + ch - 2, cw, 2], [cx, cy, 2, ch], [cx + cw - 2, cy, 2, ch]]) snapshot.append_color(white, rect(...line));
        for (const [gx, gy] of [[cx, cy], [cx + cw, cy], [cx, cy + ch], [cx + cw, cy + ch]]) snapshot.append_color(white, rect(gx - 6, gy - 6, 12, 12));
    }
});

const load = file => Gdk.Texture.new_for_pixbuf(GdkPixbuf.Pixbuf.new_from_file(file).apply_embedded_orientation());

class Photos {
    constructor(app) {
        this.app = app;
        this.all = [];
        this.shown = [];
        this.page = 'all';
        this.state = {liked: [], ...readJson(STATE, {})};
        this.liked = new Set(this.state.liked);
        this._thumbs = new Map();   // path › texture, or null while it is made
        this._waiting = new Map();  // path › the pictures on the screen that wait for it
        this._build();
        this.scan();
    }

    _build() {
        this.window = new Adw.ApplicationWindow({application: this.app, title: 'Photos', default_width: 1080, default_height: 720, width_request: 380, height_request: 420});
        this.nav = new Adw.NavigationView();
        this.nav.add(new Adw.NavigationPage({title: 'Photos', tag: 'library', child: this._library()}));
        this.nav.add(new Adw.NavigationPage({title: 'Photo', tag: 'photo', child: this._viewer()}));
        this.toasts = new Adw.ToastOverlay({child: this.nav});
        this.window.content = this.toasts;
        this.nav.connect('popped', () => {
            this._stopEdit();
            this.view.set(null);
            this.pane.reset();
            this._fill();
        });
        const keys = new Gtk.EventControllerKey({propagation_phase: Gtk.PropagationPhase.CAPTURE});
        keys.connect('key-pressed', (_k, key) => this._key(key));
        this.window.add_controller(keys);
        this.window.connect('close-request', () => {
            this._worker?.kill();
            return false;
        });
    }

    toast(title, name = '', go = null) {
        const t = new Adw.Toast({title: GLib.markup_escape_text(title, -1), timeout: 4});
        if (go) {
            t.button_label = name;
            t.connect('button-clicked', go);
        }
        this.toasts.add_toast(t);
    }

    // ---------------------------------------------------------------- all pictures
    _library() {
        this.search = new Gtk.SearchEntry({placeholder_text: 'Search by name', hexpand: true});
        this.search.connect('search-changed', () => {
            this.found = null;
            this._fill();
        });
        this.search.connect('activate', () => this._inside());
        this.tabs = new Gtk.Box({css_classes: ['linked'], halign: Gtk.Align.CENTER});
        let first = null;
        this._tabs = {};
        for (const [id, name] of [['all', 'All'], ['liked', 'Favourites'], ['albums', 'Albums']]) {
            const b = new Gtk.ToggleButton({label: name, active: id === 'all', group: first});
            first ??= b;
            b.connect('toggled', () => {
                if (!b.active) return;
                this.page = id;
                this.album = null;
                this._fill();
            });
            this._tabs[id] = b;
            this.tabs.append(b);
        }
        const header = new Adw.HeaderBar({title_widget: this.tabs});
        this.back = button('go-previous-symbolic', 'Back to the albums', () => {
            this.album = null;
            this._fill();
        });
        this.back.visible = false;
        header.pack_start(this.back);
        const find = new Gtk.ToggleButton({icon_name: 'system-search-symbolic', tooltip_text: 'Search'});
        const bar = new Gtk.SearchBar({child: new Adw.Clamp({maximum_size: 460, child: this.search})});
        bar.connect_entry(this.search);
        bar.bind_property('search-mode-enabled', find, 'active', GObject.BindingFlags.BIDIRECTIONAL);
        header.pack_start(find);
        header.pack_end(menu(this.window, [['Open a picture…', () => this._choose()], ['Look for new pictures', () => this.scan()], ['Take a photo', () => aiw(['camera'])], ['Bring the photos of the iPhone', () => aiw(['do', 'phonephotos'])]]));

        this.rows = new Gio.ListStore({item_type: Row.$gtype});
        const factory = new Gtk.SignalListItemFactory();
        factory.connect('setup', (_f, item) => {
            item.activatable = item.selectable = item.focusable = false;
            const stack = new Gtk.Stack({hhomogeneous: false, vhomogeneous: false});
            stack.add_named(label('', ['title-3'], {margin_top: 18, margin_bottom: 8, margin_start: 4}), 'title');
            stack.add_named(new Gtk.Box({spacing: GAP, margin_bottom: GAP}), 'photos');
            item.child = stack;
        });
        factory.connect('bind', (_f, item) => this._bind(item.child, item.item));
        factory.connect('unbind', (_f, item) => {
            for (let tile = item.child.get_child_by_name('photos').get_first_child(); tile; tile = tile.get_next_sibling()) this._waiting.get(tile._file)?.delete(tile);
        });
        this.list = new Gtk.ListView({model: new Gtk.NoSelection({model: this.rows}), factory, css_classes: ['background'], margin_start: 14, margin_end: 14});
        this.scroll = new Gtk.ScrolledWindow({child: this.list, vexpand: true, hscrollbar_policy: Gtk.PolicyType.NEVER});
        this.scroll.hadjustment.connect('notify::page-size', () => later(0, () => this._columns() !== this._across && this._fill()));
        this.empty = new Adw.StatusPage({icon_name: 'image-x-generic-symbolic', title: 'No pictures yet', description: 'Pictures in your folders Pictures, Downloads and Desktop show up here.'});
        this.pages = new Gtk.Stack({vexpand: true});
        this.pages.add_named(this.scroll, 'grid');
        this.pages.add_named(this.empty, 'empty');
        this.inside = words('Search inside the pictures too', () => this._inside(), ['flat'], {visible: false, halign: Gtk.Align.CENTER, margin_top: 6});
        const main = new Adw.ToolbarView({content: column([this.inside, this.pages], {spacing: 0})});
        main.add_top_bar(header);
        main.add_top_bar(bar);
        return main;
    }

    _columns() {
        const wide = this.scroll.hadjustment.page_size - 28;
        return Math.max(2, Math.floor((wide + GAP) / (TILE + GAP)));
    }

    scan() {
        python('apps/photolib.py', ['scan'], got => {
            this.all = got.photos.map(([file, at, bytes]) => ({file, at, bytes}));
            this._fill();
        }, ok => ok || this.toast('The pictures could not be read.'));
    }

    // what is on this page now
    _pick() {
        const word = this.search.text.trim().toLowerCase();
        let list = this.all;
        if (this.found) {
            const by = new Map(this.all.map(p => [p.file, p]));
            return this.found.map(f => by.get(f)).filter(Boolean);
        }
        if (this.page === 'liked') list = list.filter(p => this.liked.has(p.file));
        if (this.album) list = list.filter(p => GLib.path_get_dirname(p.file) === this.album);
        return word ? list.filter(p => p.file.slice(GLib.get_home_dir().length).toLowerCase().includes(word)) : list;
    }

    _fill() {
        this._across = this._columns();
        const word = this.search.text.trim(), rows = [], albums = this.page === 'albums' && !this.album && !word;
        this.shown = this._pick();
        this.back.visible = !!this.album;
        this.inside.visible = !!word && !this.found && exists(path(DATA, 'photos', 'pictures.onnx'));
        const lines = list => {
            for (let i = 0; i < list.length; i += this._across) rows.push(new Row({photos: list.slice(i, i + this._across)}));
        };
        if (albums) {
            const folders = new Map();
            for (const p of this.all) {
                const dir = GLib.path_get_dirname(p.file);
                folders.set(dir, [...folders.get(dir) ?? [], p]);
            }
            lines([...folders].map(([dir, list]) => ({...list[0], album: dir, count: list.length})));
        } else if (this.found) {
            lines(this.shown);
        } else {
            let from = 0;
            this.shown.forEach((p, i) => {
                if (i + 1 < this.shown.length && month(this.shown[i + 1].at) === month(p.at)) return;
                rows.push(new Row({title: month(p.at)}));
                lines(this.shown.slice(from, i + 1));
                from = i + 1;
            });
        }
        if (this.album) rows.unshift(new Row({title: base(this.album)}));
        this.rows.splice(0, this.rows.get_n_items(), rows);
        this.empty.title = word ? 'Nothing with this name' : this.page === 'liked' ? 'No favourites yet' : 'No pictures yet';
        this.empty.description = this.page === 'liked' && !word ? 'Click the heart on a picture to keep it here.' : word ? '' : 'Pictures in your folders Pictures, Downloads and Desktop show up here.';
        this.pages.visible_child_name = rows.length ? 'grid' : 'empty';
    }

    _bind(stack, row) {
        if (row.title) {
            stack.visible_child_name = 'title';
            stack.get_child_by_name('title').label = row.title;
            return;
        }
        const line = stack.get_child_by_name('photos'), side = Math.floor((this.scroll.hadjustment.page_size - 28 - GAP * (this._across - 1)) / this._across);
        stack.visible_child_name = 'photos';
        while (line.get_first_child()) line.remove(line.get_first_child());
        for (const p of row.photos) line.append(this._tile(p, side));
    }

    _tile(p, side) {
        const picture = new Gtk.Picture({content_fit: Gtk.ContentFit.COVER, can_shrink: true, overflow: Gtk.Overflow.HIDDEN});
        const over = new Gtk.Overlay({child: new Gtk.Box({width_request: side, height_request: side})});  // the tile's size, not the picture's
        over.add_overlay(picture);
        if (this.liked.has(p.file) && !p.album) over.add_overlay(new Gtk.Image({icon_name: 'emote-love-symbolic', css_classes: ['photo-heart'], halign: Gtk.Align.END, valign: Gtk.Align.END}));
        const tile = new Gtk.Button({child: p.album ? column([over, label(base(p.album), ['heading'], {margin_start: 6, max_width_chars: 1, hexpand: true, halign: Gtk.Align.FILL}), label(String(p.count), ['dim-label', 'caption'], {margin_start: 6, margin_bottom: 6})], {spacing: 3}) : over,
            css_classes: ['flat', 'photo-tile'], tooltip_text: p.album ? base(p.album) : base(p.file), overflow: Gtk.Overflow.HIDDEN});
        tile._file = p.file;
        tile._picture = picture;
        tile.connect('clicked', () => {
            if (p.album) {
                this.album = p.album;
                this._fill();
            } else {
                this.see(p.file);
            }
        });
        this._thumb(tile);
        return tile;
    }

    // small pictures come from photolib.py, one after the other, only for what is on the screen
    _thumb(tile) {
        const have = this._thumbs.get(tile._file);
        if (have) {
            tile._picture.paintable = have;
            return;
        }
        if (!this._waiting.has(tile._file)) this._waiting.set(tile._file, new Set());
        this._waiting.get(tile._file).add(tile);
        if (this._thumbs.has(tile._file)) return;
        this._thumbs.set(tile._file, null);
        this._worker ??= this._startWorker();
        this._worker.ask(tile._file);
    }

    _startWorker() {
        const proc = Gio.Subprocess.new(['/usr/bin/python3', '-I', path(APP, 'apps', 'photolib.py'), 'thumbs'], Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_PIPE);
        const pipe = proc.get_stdin_pipe(), out = new Gio.DataInputStream({base_stream: proc.get_stdout_pipe()}), queue = [];
        let busy = 0;
        const more = () => {
            while (busy < 4 && queue.length) {
                const file = queue.pop();  // the last asked is what is on the screen now
                if (!this._waiting.get(file)?.size) {
                    this._thumbs.delete(file);
                    continue;
                }
                busy++;
                pipe.write_all(new TextEncoder().encode(`${file}\n`), null);
            }
        };
        const next = () => out.read_line_async(GLib.PRIORITY_DEFAULT_IDLE, null, (s, res) => {
            let text = null;
            try {
                [text] = s.read_line_finish_utf8(res);
            } catch {}
            if (text === null) return;
            busy--;
            const {path: file, thumb} = JSON.parse(text);
            let texture = null;
            try {
                if (thumb) texture = Gdk.Texture.new_from_filename(thumb);
            } catch {}
            this._thumbs.set(file, texture ?? this._broken());
            if (this._thumbs.size > 3000) this._thumbs.delete(this._thumbs.keys().next().value);
            for (const tile of this._waiting.get(file) ?? []) tile._picture.paintable = this._thumbs.get(file);
            this._waiting.delete(file);
            more();
            next();
        });
        next();
        return {
            ask(file) {
                if (!file.includes('\n')) queue.push(file);
                more();
            },
            kill: () => proc.force_exit(),
        };
    }

    _broken() {
        return Gtk.IconTheme.get_for_display(Gdk.Display.get_default()).lookup_icon('image-missing-symbolic', null, 64, 1, Gtk.TextDirection.NONE, 0);
    }

    // by what is in the pictures, with the search of Settings › Files (it works on this PC)
    _inside() {
        const word = this.search.text.trim();
        if (!word || !exists(path(DATA, 'photos', 'pictures.onnx'))) return;
        this.inside.sensitive = false;
        this.inside.label = 'Looking…';
        let found = null;
        python('files/photos.py', ['find', word], got => {
            if (got.say) this.inside.label = got.say;
            if (got.found) ({found} = got);
        }, () => {
            this.inside.sensitive = true;
            this.inside.label = 'Search inside the pictures too';
            if (this.search.text.trim() !== word) return;
            if (!found?.length) this.toast('No picture looks like that.');
            else this.found = found;
            this._fill();
        });
    }

    _choose() {
        const filter = new Gtk.FileFilter({name: 'Pictures'});
        for (const k of KINDS) filter.add_mime_type(k);
        new Gtk.FileDialog({title: 'A picture', default_filter: filter}).open(this.window, null, (d, res) => {
            try {
                this.open([d.open_finish(res).get_path()], f => Gio.File.new_for_path(f));
            } catch {}
        });
    }

    // ---------------------------------------------------------------- one picture
    _viewer() {
        this.view = new View();
        this.name = new Adw.WindowTitle();
        const header = new Adw.HeaderBar({title_widget: this.name});
        this.heart = button('emote-love-symbolic', 'Keep it in Favourites', () => this._like());
        this.editButton = button('document-edit-symbolic', 'Crop, turn, light and colour', () => this._edit());
        this.claudeButton = new Gtk.ToggleButton({icon_name: 'starred-symbolic', tooltip_text: 'Ask Claude about this picture'});
        header.pack_start(this.heart);
        header.pack_start(this.editButton);
        header.pack_end(menu(this.window, [
            ['Make it the wallpaper', () => this._wallpaper()], ['Send to a phone or PC', () => aiw(['send', this.now.file])], ['Make it ready to post', () => aiw(['studio', this.now.file])],
            ['Draw and write on it', () => aiw(['shot', this.now.file])], ['Copy the picture', () => {
                Gdk.Display.get_default().get_clipboard().set_texture(this.view.texture);
                this.toast('Copied');
            }], ['Show it in its folder', () => show(this.now.file)], ['About this picture', () => this._about()]]));
        header.pack_end(button('user-trash-symbolic', 'Move it to the trash', () => this._trash()));
        header.pack_end(this.claudeButton);

        this.pane = new ClaudePane({key: 'aiphotos', hint: 'Ask, or “make it warmer”', chips: [['What is this?'], ['Make it look better'], ['Words for a post', 'Write a short, natural text for a post with this picture, in Persian.'], ['What does it say?', 'Read the words in this picture. If they are not Persian, say in Persian what they mean.']],
            ask: wish => ['photo', {path: this._forClaude(), wish}],
            answer: got => {
                if (!got.change) return got.text;
                this._edit();
                this._apply(got);
                return got.text;
            }, buttons: got => (got.change ? [['Undo', b => {
                this._apply(NEUTRAL);
                b.sensitive = false;
            }]] : [])});
        this.claudeButton.visible = this.pane.on;
        const over = new Gtk.Overlay({child: this.view, hexpand: true});
        const [back, on] = [['go-previous-symbolic', 'The one before', -1, Gtk.Align.START], ['go-next-symbolic', 'The next one', 1, Gtk.Align.END]].map(([icon, hint, by, halign]) =>
            button(icon, hint, () => this._step(by), ['circular', 'osd'], {halign, margin_start: 12, margin_end: 12}));
        this.arrows = [back, on];
        over.add_overlay(back);
        over.add_overlay(on);
        const split = new Adw.OverlaySplitView({content: over, sidebar: this.pane.widget, sidebar_position: Gtk.PackType.END, show_sidebar: false, min_sidebar_width: 290, max_sidebar_width: 340});
        this.claudeButton.bind_property('active', split, 'show-sidebar', GObject.BindingFlags.BIDIRECTIONAL | GObject.BindingFlags.SYNC_CREATE);
        const narrow = new Adw.Breakpoint({condition: Adw.BreakpointCondition.parse('max-width: 720sp')});
        narrow.add_setter(split, 'collapsed', true);
        this.window.add_breakpoint(narrow);
        const main = new Adw.ToolbarView({content: split});
        main.add_top_bar(header);
        this.tools = this._tools();
        main.add_bottom_bar(this.tools);
        return main;
    }

    see(file) {
        const known = this.all.find(p => p.file === file);
        let texture;
        try {
            texture = load(file);
        } catch (e) {
            printerr(e.message);
            this.toast('This picture could not be opened.');
            return;
        }
        this._stopEdit();
        this.now = known ?? {file, at: Gio.File.new_for_path(file).query_info('time::modified', 0, null).get_attribute_uint64('time::modified'), bytes: 0};
        this.view.set(texture);
        this.pane.reset();
        this.name.title = base(file);
        this.name.subtitle = day(this.now.at);
        this._sync();
        if (this.nav.visible_page.tag !== 'photo') this.nav.push_by_tag('photo');
        this.view.grab_focus();
    }

    _sync() {
        const i = this.shown.findIndex(p => p.file === this.now.file);
        this.arrows[0].visible = i > 0 && !this._editing;
        this.arrows[1].visible = i >= 0 && i < this.shown.length - 1 && !this._editing;
        this.heart.css_classes = this.liked.has(this.now.file) ? ['flat', 'accent'] : ['flat'];
        this.heart.tooltip_text = this.liked.has(this.now.file) ? 'Take it out of Favourites' : 'Keep it in Favourites';
    }

    _step(by) {
        const next = this.shown[this.shown.findIndex(p => p.file === this.now.file) + by];
        if (next && !this._editing) this.see(next.file);
    }

    _like() {
        const {file} = this.now;
        if (!this.liked.delete(file)) this.liked.add(file);
        write(STATE, JSON.stringify({liked: [...this.liked]}));
        this._sync();
    }

    _trash() {
        const {file} = this.now, i = this.shown.findIndex(p => p.file === file);
        if (!trash(file)) {
            this.toast('It could not go to the trash.');
            return;
        }
        this.all = this.all.filter(p => p.file !== file);
        this.shown = this.shown.filter(p => p.file !== file);
        const next = this.shown[i] ?? this.shown[i - 1];
        if (next && i >= 0) this.see(next.file);
        else this.nav.pop();
        this.toast('Moved to the trash', 'Open the trash', () => show('trash:///'));
    }

    _wallpaper() {
        const s = new Gio.Settings({schema_id: 'org.gnome.desktop.background'}), uri = Gio.File.new_for_path(this.now.file).get_uri(), was = [s.get_string('picture-uri'), s.get_string('picture-uri-dark')];
        const set = (a, b) => {
            s.set_string('picture-uri', a);
            s.set_string('picture-uri-dark', b);
            Gio.Settings.sync();
        };
        set(uri, uri);
        this.toast('It is the wallpaper now', 'Undo', () => set(...was));
    }

    _about() {
        python('apps/photolib.py', ['about', this.now.file], got => {
            const page = new Adw.PreferencesPage(), group = new Adw.PreferencesGroup();
            const row = (title, subtitle, end = null) => {
                if (!subtitle) return;
                const r = new Adw.ActionRow({title, subtitle: GLib.markup_escape_text(String(subtitle), -1), css_classes: ['property'], subtitle_selectable: true});
                if (end) r.add_suffix(end);
                group.add(r);
            };
            row('Name', base(this.now.file));
            row('Taken', day(this.now.at));
            row('Size', `${this.view.texture.get_width()} × ${this.view.texture.get_height()}, ${size(got.bytes)}`);
            row('Camera', got.camera);
            row('How', [got.shutter && (got.shutter < 1 ? `1/${Math.round(1 / got.shutter)} s` : `${got.shutter} s`), got.aperture && `f/${got.aperture.toFixed(1)}`, got.iso && `ISO ${got.iso}`].filter(Boolean).join(', '));
            row('Place', got.place && got.place.join(', '), got.place && words('Map', () => Gio.AppInfo.launch_default_for_uri(`https://www.openstreetmap.org/?mlat=${got.place[0]}&mlon=${got.place[1]}#map=15/${got.place.join('/')}`, null)));
            row('Folder', GLib.path_get_dirname(this.now.file).replace(GLib.get_home_dir(), '~'));
            page.add(group);
            const view = new Adw.ToolbarView({content: page});
            view.add_top_bar(new Adw.HeaderBar());
            new Adw.Dialog({title: 'About this picture', child: view, content_width: 420, content_height: 480}).present(this.window);
        });
    }

    // a smaller PNG is enough for Claude, and any kind of picture becomes one he can read
    _forClaude() {
        const file = path(GLib.get_user_runtime_dir(), 'aiw-photo.png');
        const [w, h] = [this.view.texture.get_width(), this.view.texture.get_height()], k = Math.min(1, 1400 / Math.max(w, h));
        this._paint({...NEUTRAL}, [0, 0, 1, 1], k).save_to_png(file);
        return file;
    }

    // ---------------------------------------------------------------- editing
    _tools() {
        this.sliders = {};
        const group = new Gtk.Box({spacing: 14, homogeneous: true});
        for (const [key, name] of [['light', 'Light'], ['contrast', 'Contrast'], ['colour', 'Colour'], ['warmth', 'Warmth']]) {
            const s = new Gtk.Scale({adjustment: new Gtk.Adjustment({lower: -1, upper: 1, step_increment: 0.02}), hexpand: true, width_request: 70});
            s.add_mark(0, Gtk.PositionType.BOTTOM, null);
            s.connect('value-changed', () => {
                this.view.look[key] = s.get_value();
                this.view.queue_draw();
            });
            this.sliders[key] = s;
            group.append(column([label(name, ['caption'], {halign: Gtk.Align.CENTER}), s], {spacing: 0}));
        }
        const looks = new Gtk.Box({css_classes: ['linked'], halign: Gtk.Align.CENTER});
        for (const [name, look] of LOOKS) looks.append(words(name, () => this._apply({...NEUTRAL, ...look})));
        const shapes = new Gtk.DropDown({model: Gtk.StringList.new(['Any shape', 'Square', '4:5 post', '9:16 story', '16:9', '3:2']), tooltip_text: 'The shape of the cut'});
        shapes.connect('notify::selected', () => this.view.crop && this.view.setShape([0, 1, 4 / 5, 9 / 16, 16 / 9, 3 / 2][shapes.selected]));
        this.cropButton = new Gtk.ToggleButton({icon_name: 'edit-cut-symbolic', tooltip_text: 'Cut: drag the corners'});
        this.cropButton.connect('toggled', () => {
            this.view.shape = 0;
            this.view.crop = this.cropButton.active ? this.view.crop ?? [0, 0, 1, 1] : null;
            shapes.visible = this.cropButton.active;
            shapes.selected = 0;
            this.view.zoomTo(1);
        });
        shapes.visible = false;
        const row = box([this.cropButton, shapes, button('object-rotate-left-symbolic', 'Turn left', () => this._turn(GdkPixbuf.PixbufRotation.COUNTERCLOCKWISE)), button('object-rotate-right-symbolic', 'Turn right', () => this._turn(GdkPixbuf.PixbufRotation.CLOCKWISE)),
            button('object-flip-horizontal-symbolic', 'Mirror', () => this._turn(null)), new Gtk.Box({hexpand: true}), words('Cancel', () => {
                const {file} = this.now;
                this._stopEdit();
                this.see(file);
            }), words('Save a copy', () => this._save(), ['suggested-action'])]);
        const scroll = new Gtk.ScrolledWindow({child: looks, vscrollbar_policy: Gtk.PolicyType.NEVER, propagate_natural_height: true});
        return new Gtk.Revealer({child: column([scroll, group, row], {spacing: 10, margin_top: 10, margin_bottom: 12, margin_start: 14, margin_end: 14}), reveal_child: false, transition_type: Gtk.RevealerTransitionType.SLIDE_UP});
    }

    _edit() {
        this._editing = true;
        this.tools.reveal_child = true;
        this.editButton.sensitive = false;
        this._sync();
    }

    _stopEdit() {
        if (!this._editing) return;
        this._editing = false;
        this.cropButton.active = false;
        this.tools.reveal_child = false;
        this.editButton.sensitive = true;
        this._apply(NEUTRAL);
        this.view.crop = null;
    }

    _apply(look) {
        for (const key of Object.keys(NEUTRAL)) this.sliders[key].set_value(look[key] ?? 0);
    }

    _turn(how) {
        const pixels = Gdk.pixbuf_get_from_texture(this.view.texture), look = {...this.view.look}, crop = !!this.view.crop;
        this.view.set(Gdk.Texture.new_for_pixbuf(how === null ? pixels.flip(true) : pixels.rotate_simple(how)));
        this.view.look = look;
        if (crop) this.view.setShape(0);
        this._turned = true;
    }

    // the picture with its changes, in its full size
    _paint(look, [l, t, r, b], scale = 1) {
        const {texture} = this.view, w = texture.get_width() * scale, h = texture.get_height() * scale, snapshot = new Gtk.Snapshot();
        if (changed(look)) snapshot.push_color_matrix(...matrix(look));
        snapshot.append_scaled_texture(texture, Gsk.ScalingFilter.TRILINEAR, new Graphene.Rect().init(0, 0, w, h));
        if (changed(look)) snapshot.pop();
        const renderer = new Gsk.CairoRenderer();
        renderer.realize(null);
        const out = renderer.render_texture(snapshot.to_node(), new Graphene.Rect().init(Math.round(l * w), Math.round(t * h), Math.max(1, Math.round((r - l) * w)), Math.max(1, Math.round((b - t) * h))));
        renderer.unrealize();
        return out;
    }

    _save() {
        const {file} = this.now, dot = file.lastIndexOf('.'), png = /\.(png|gif|webp|svg)$/i.test(file), made = this._paint(this.view.look, this.view.crop ?? [0, 0, 1, 1]);
        let out, n = 1;
        do out = `${file.slice(0, dot)} (edited${n > 1 ? ` ${n}` : ''}).${png ? 'png' : 'jpg'}`; while (n++ < 999 && exists(out));
        try {
            if (png) {
                if (!made.save_to_png(out)) throw new Error('png');
            } else {
                Gdk.pixbuf_get_from_texture(made).savev(out, 'jpeg', ['quality'], ['93']);
            }
        } catch (e) {
            printerr(e.message);
            this.toast('The copy could not be saved in this folder.');
            return;
        }
        const now = Math.floor(Date.now() / 1000), i = this.shown.findIndex(p => p.file === file), copy_ = {file: out, at: this.now.at || now, bytes: 0};
        this.all.splice(Math.max(0, this.all.findIndex(p => p.file === file)), 0, copy_);
        if (i >= 0) this.shown.splice(i, 0, copy_);
        this._stopEdit();
        this.see(out);
        this.toast('Saved as a copy. The first picture is unchanged.', 'Show it', () => show(out));
    }

    _key(key) {
        if (this.nav.visible_page.tag !== 'photo' || this.window.focus_widget instanceof Gtk.Text || this.window.visible_dialog) return false;
        if (key === Gdk.KEY_Left) this._step(-1);
        else if (key === Gdk.KEY_Right) this._step(1);
        else if (key === Gdk.KEY_Escape) this._editing ? this.see(this.now.file) : this.nav.pop();
        else if (key === Gdk.KEY_Delete && !this._editing) this._trash();
        else if (key === Gdk.KEY_plus || key === Gdk.KEY_equal) this.view.zoomTo(this.view.zoom * 1.25);
        else if (key === Gdk.KEY_minus) this.view.zoomTo(this.view.zoom / 1.25);
        else return false;
        return true;
    }

    open(args, file) {
        const paths = args.map(a => file(a).get_path()).filter(Boolean);
        if (!paths.length) return;
        // the arrows go through its folder
        const dir = GLib.path_get_dirname(paths[0]), list = [];
        if (paths.length > 1) {
            list.push(...paths);
        } else {
            try {
                const all = Gio.File.new_for_path(dir).enumerate_children('standard::name,standard::content-type,standard::is-hidden', 0, null);
                for (let i = all.next_file(null); i; i = all.next_file(null)) if (!i.get_is_hidden() && i.get_content_type()?.startsWith('image/')) list.push(path(dir, i.get_name()));
            } catch {}
            list.sort((a, b) => base(a).localeCompare(base(b), undefined, {numeric: true}));
        }
        this.shown = list.map(f => ({file: f}));
        this.see(paths[0]);
    }
}

start({id: 'org.aiworkspace.Photos', name: 'Photos', css: CSS, make: app => new Photos(app)});
