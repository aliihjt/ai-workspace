// Documents: reads PDFs. Pages one under the other, contents by search, words can be selected, marked and copied, night colours, printing.
// The file never changes: marks are kept in $DATA/documents, and "Save a copy with the marks" puts them into a PDF of its own (pdf.py).
// Claude (`aidocuments`) gets the words of the pages, after a click.  `aiw documents [FILE]`

import Adw from 'gi://Adw?version=1';
import Gdk from 'gi://Gdk?version=4.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Graphene from 'gi://Graphene';
import Gtk from 'gi://Gtk?version=4.0';

import {ClaudePane, DATA, aiw, box, button, clear, column, copy, exists, label, later, menu, path, python, readJson, show, start, words, write} from './kit.js';

const HOME = path(DATA, 'documents'), STATE = path(HOME, 'state.json');
const CSS = `
.doc-page { background: white; box-shadow: 0 2px 10px alpha(black, 0.3); }
.doc-desk { background: alpha(black, 0.10); }
.doc-find { font-feature-settings: "tnum"; }
`;
const rgba = (red, green, blue, alpha) => new Gdk.RGBA({red, green, blue, alpha});
const MARK = rgba(1, 0.83, 0.16, 0.42), FOUND = rgba(1, 0.55, 0.1, 0.4), CHOSEN = rgba(0.2, 0.5, 1, 0.32);
const base = file => GLib.path_get_basename(file).replace(/\.pdf$/i, '');
const plain = text => text.toLowerCase().replace(/[يى]/g, 'ی').replace(/ك/g, 'ک').replace(/[\u200c\u200d\u00ad\u064b-\u0652]/g, '');

// one page: its picture (drawn when it comes near), and over it what is found, marked and selected
const Page = GObject.registerClass(class DocumentsPage extends Gtk.Widget {
    constructor(doc, number, [w, h]) {
        super({halign: Gtk.Align.CENTER, css_classes: ['doc-page'], overflow: Gtk.Overflow.HIDDEN, cursor: Gdk.Cursor.new_from_name('text', null)});
        Object.assign(this, {doc, number, w, h, chosen: [], found: []});
    }

    vfunc_measure(way) {
        const n = Math.round((way === Gtk.Orientation.HORIZONTAL ? this.w : this.h) * this.doc.zoom);
        return [n, n, -1, -1];
    }

    vfunc_snapshot(s) {
        const [w, h] = [this.get_width(), this.get_height()], rect = ([a, b, c, d]) => new Graphene.Rect().init(a * w, b * h, (c - a) * w, (d - b) * h);
        if (this.texture) {
            if (this.doc.night) {  // white paper turns dark, black words light
                const m = new Graphene.Matrix(), off = new Graphene.Vec4();
                m.init_from_float([-0.8, 0, 0, 0, 0, -0.8, 0, 0, 0, 0, -0.8, 0, 0, 0, 0, 1]);
                off.init(0.92, 0.92, 0.92, 0);
                s.push_color_matrix(m, off);
            }
            s.append_texture(this.texture, new Graphene.Rect().init(0, 0, w, h));
            if (this.doc.night) s.pop();
        }
        for (const mark of this.doc.marks) if (mark.page === this.number) for (const b of mark.boxes) s.append_color(MARK, rect(b));
        for (const b of this.found) s.append_color(b.now ? rgba(1, 0.4, 0, 0.65) : FOUND, rect(b));
        for (const b of this.chosen) s.append_color(CHOSEN, rect(b));
    }
});

class Documents {
    constructor(app) {
        this.app = app;
        this.state = {files: {}, night: false, ...readJson(STATE, {})};
        this.zoom = 1;
        this.marks = [];
        this.pages = [];
        this.night = this.state.night;
        this._build();
        this._recent();
    }

    _build() {
        this.window = new Adw.ApplicationWindow({application: this.app, title: 'Documents', default_width: 1040, default_height: 780, width_request: 380, height_request: 420});
        this.nav = new Adw.NavigationView();
        this.nav.add(new Adw.NavigationPage({title: 'Documents', tag: 'list', child: this._list()}));
        this.nav.add(new Adw.NavigationPage({title: 'Document', tag: 'read', child: this._reader()}));
        this.toasts = new Adw.ToastOverlay({child: this.nav});
        this.window.content = this.toasts;
        this.nav.connect('popped', () => {
            this._remember();
            this._close();
            this._recent();
        });
        this.window.connect('close-request', () => {
            this._remember();
            this._close();
            return false;
        });
        const drop = Gtk.DropTarget.new(Gdk.FileList.$gtype, Gdk.DragAction.COPY);
        drop.connect('drop', (_d, list) => {
            const file = list.get_files()[0]?.get_path();
            if (file) this.load(file);
            return !!file;
        });
        this.window.add_controller(drop);
        const keys = new Gtk.EventControllerKey({propagation_phase: Gtk.PropagationPhase.CAPTURE});
        keys.connect('key-pressed', (_k, key, _c, state) => this._key(key, state));
        this.window.add_controller(keys);
    }

    toast(title, name = '', go = null) {
        const t = new Adw.Toast({title: GLib.markup_escape_text(title, -1), timeout: 4});
        if (go) {
            t.button_label = name;
            t.connect('button-clicked', go);
        }
        this.toasts.add_toast(t);
    }

    // ---------------------------------------------------------------- the PDFs of this PC
    _list() {
        const header = new Adw.HeaderBar();
        header.pack_start(button('document-open-symbolic', 'Open a PDF', () => this._choose()));
        this.search = new Gtk.SearchEntry({placeholder_text: 'Search by name', max_width_chars: 30});
        this.search.connect('search-changed', () => this._fillList());
        header.title_widget = this.search;
        this.files = new Gtk.ListBox({css_classes: ['boxed-list'], selection_mode: Gtk.SelectionMode.NONE, valign: Gtk.Align.START});
        this.files.connect('row-activated', (_l, row) => this.load(row._file));
        this.none = new Adw.StatusPage({icon_name: 'x-office-document-symbolic', title: 'No PDFs yet', description: 'PDFs in your folders Documents, Downloads and Desktop show up here. You can also drop one on this window.',
            child: words('Open a PDF', () => this._choose(), ['pill', 'suggested-action'], {halign: Gtk.Align.CENTER})});
        this.listPages = new Gtk.Stack();
        this.listPages.add_named(new Gtk.ScrolledWindow({child: new Adw.Clamp({child: this.files, maximum_size: 680, margin_top: 18, margin_bottom: 24, margin_start: 14, margin_end: 14}), hscrollbar_policy: Gtk.PolicyType.NEVER}), 'files');
        this.listPages.add_named(this.none, 'none');
        const view = new Adw.ToolbarView({content: this.listPages});
        view.add_top_bar(header);
        return view;
    }

    _recent() {
        python('apps/pdf.py', ['recent'], got => {
            // what was read last comes first
            this.known = got.files.map(([file, at]) => ({file, at: Math.max(at, this.state.files[file]?.at ?? 0)}));
            for (const [file, {at}] of Object.entries(this.state.files)) if (!this.known.some(k => k.file === file) && exists(file)) this.known.push({file, at});
            this.known.sort((a, b) => b.at - a.at);
            this._fillList();
        });
    }

    _fillList() {
        const word = plain(this.search.text.trim()), list = (this.known ?? []).filter(k => plain(k.file).includes(word)).slice(0, 80);
        clear(this.files);
        for (const {file} of list) {
            const was = this.state.files[file];
            const row = new Adw.ActionRow({title: GLib.markup_escape_text(base(file), -1), title_lines: 1, activatable: true,
                subtitle: GLib.markup_escape_text([GLib.path_get_dirname(file).replace(GLib.get_home_dir(), '~'), was?.page > 0 && `page ${was.page + 1} of ${was.of}`].filter(Boolean).join('  ·  '), -1)});
            row._file = file;
            row.add_prefix(new Gtk.Image({icon_name: 'x-office-document-symbolic', css_classes: ['kit-mark']}));
            row.add_suffix(new Gtk.Image({icon_name: 'go-next-symbolic', css_classes: ['dim-label']}));
            this.files.append(row);
        }
        this.none.title = word ? 'Nothing with this name' : 'No PDFs yet';
        this.listPages.visible_child_name = list.length ? 'files' : 'none';
    }

    _choose() {
        const filter = new Gtk.FileFilter({name: 'PDF'});
        filter.add_mime_type('application/pdf');
        new Gtk.FileDialog({title: 'A PDF', default_filter: filter}).open(this.window, null, (d, res) => {
            try {
                this.load(d.open_finish(res).get_path());
            } catch {}
        });
    }

    // ---------------------------------------------------------------- one document
    _reader() {
        this.name = new Adw.WindowTitle();
        const header = new Adw.HeaderBar({title_widget: this.name});
        const find = new Gtk.ToggleButton({icon_name: 'system-search-symbolic', tooltip_text: 'Find words in it'});
        this.claudeButton = new Gtk.ToggleButton({icon_name: 'starred-symbolic', tooltip_text: 'Ask Claude about this document'});
        header.pack_start(find);
        const night = new Gtk.ToggleButton({icon_name: 'weather-clear-night-symbolic', tooltip_text: 'Dark pages, easier at night', active: this.night});
        night.connect('toggled', () => {
            this.night = this.state.night = night.active;
            for (const p of this.pages) p.queue_draw();
        });
        header.pack_start(night);
        header.pack_end(menu(this.window, [['Print…', () => this._print()], ['Save a copy with the marks…', () => this._saveMarks()], ['Your marks', () => this._listMarks()], ['Make it smaller', () => aiw(['studio', this.file])],
            ['Send to a phone or PC', () => aiw(['send', this.file])], ['Copy all its words', () => {
                copy(this.text.map(w => w?.map(x => x[4]).join(' ') ?? '').join('\n\n'));
                this.toast('Copied');
            }], ['Show it in its folder', () => show(this.file)]]));
        header.pack_end(this.claudeButton);

        this.finder = new Gtk.SearchEntry({placeholder_text: 'Find', hexpand: true});
        this.finder.connect('search-changed', () => this._find());
        this.finder.connect('activate', () => this._nextFound(1));
        this.count = label('', ['dim-label', 'doc-find']);
        this.findBar = new Gtk.SearchBar({child: new Adw.Clamp({maximum_size: 520, child: box([this.finder, this.count, button('go-up-symbolic', 'The one before', () => this._nextFound(-1)), button('go-down-symbolic', 'The next one', () => this._nextFound(1))])})});
        this.findBar.connect_entry(this.finder);
        this.findBar.bind_property('search-mode-enabled', find, 'active', GObject.BindingFlags.BIDIRECTIONAL);

        this.desk = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 14, margin_top: 16, margin_bottom: 90, margin_start: 16, margin_end: 16, halign: Gtk.Align.CENTER});
        this.scroll = new Gtk.ScrolledWindow({child: this.desk, hexpand: true, vexpand: true, css_classes: ['doc-desk']});
        this.scroll.vadjustment.connect('value-changed', () => this._moved());
        this.scroll.vadjustment.connect('notify::page-size', () => this._moved());
        this.scroll.hadjustment.connect('notify::page-size', () => this.fit && later(0, () => this._fit()));
        const wheel = new Gtk.EventControllerScroll({flags: Gtk.EventControllerScrollFlags.VERTICAL, propagation_phase: Gtk.PropagationPhase.CAPTURE});
        wheel.connect('scroll', (w, _x, y) => {
            if (!(w.get_current_event_state() & Gdk.ModifierType.CONTROL_MASK)) return false;
            this._zoom(this.zoom * (y < 0 ? 1.12 : 1 / 1.12));
            return true;
        });
        this.scroll.add_controller(wheel);
        this._selecting();

        this.where = new Gtk.Button({css_classes: ['flat', 'doc-find'], tooltip_text: 'Go to a page'});
        this.where.connect('clicked', () => this._goTo());
        const bar = box([button('zoom-out-symbolic', 'Smaller', () => this._zoom(this.zoom / 1.2), ['flat', 'circular']), button('zoom-fit-best-symbolic', 'As wide as the window', () => {
            this.fit = true;
            this._fit();
        }, ['flat', 'circular']), button('zoom-in-symbolic', 'Larger', () => this._zoom(this.zoom * 1.2), ['flat', 'circular']), this.where], {css_classes: ['kit-over'], halign: Gtk.Align.CENTER, valign: Gtk.Align.END, spacing: 2});
        // what can be done with the selected words: next to them, when there are some
        this.tools = new Gtk.Popover({autohide: false, has_arrow: true, position: Gtk.PositionType.TOP, child: box([words('Mark', () => this._mark(), ['flat']), words('Copy', () => {
            copy(this.selected);
            this._unselect();
            this.toast('Copied');
        }, ['flat']), words('Ask Claude', () => {
            const said = this.selected;
            this._unselect();
            this.claudeButton.active = true;
            this.pane.ask(`Explain this part in simple words: ${said.slice(0, 900)}`);
        }, ['flat'])], {spacing: 0})});
        const over = new Gtk.Overlay({child: this.scroll});
        over.add_overlay(bar);
        this.tools.set_parent(over);
        this.over = over;

        this.pane = new ClaudePane({key: 'aidocuments', hint: 'Ask about this document', chips: [['Sum it up', 'summary'], ['Explain this page', 'page'], ['This page in Persian', 'persian']],
            ask: wish => {
                if (!this.done) {
                    this.pane.say('Its words are still being read. Try again in a moment.');
                    return null;
                }
                return ['paper', {pages: this.text.map(w => (w ?? []).map(x => x[4]).join(' ')), at: this.at, wish}];
            }});
        this.tools.child.get_last_child().visible = this.claudeButton.visible = this.pane.on;
        const split = new Adw.OverlaySplitView({content: over, sidebar: this.pane.widget, sidebar_position: Gtk.PackType.END, show_sidebar: false, min_sidebar_width: 290, max_sidebar_width: 360});
        this.claudeButton.bind_property('active', split, 'show-sidebar', GObject.BindingFlags.BIDIRECTIONAL | GObject.BindingFlags.SYNC_CREATE);
        const narrow = new Adw.Breakpoint({condition: Adw.BreakpointCondition.parse('max-width: 760sp')});
        narrow.add_setter(split, 'collapsed', true);
        this.window.add_breakpoint(narrow);
        const view = new Adw.ToolbarView({content: split});
        view.add_top_bar(header);
        view.add_top_bar(this.findBar);
        return view;
    }

    load(file, word = '') {
        python('apps/pdf.py', ['info', file], got => {
            if (got.locked) this._password(file, !!word);
            else if (got.error || !got.pages.length) this.toast(got.error ?? 'This file has no pages.');
            else this._show(file, got, word);
        }, () => {}, `${word}\n`);
    }

    _password(file, wrong) {
        const entry = new Gtk.PasswordEntry({show_peek_icon: true, activates_default: true});
        const ask = new Adw.AlertDialog({heading: wrong ? 'That was not the password' : 'This PDF has a password', body: base(file), extra_child: entry, default_response: 'open', close_response: 'no'});
        ask.add_response('no', 'Cancel');
        ask.add_response('open', 'Open');
        ask.set_response_appearance('open', Adw.ResponseAppearance.SUGGESTED);
        ask.connect('response', (_a, what) => what === 'open' && entry.text && this.load(file, entry.text));
        ask.present(this.window);
    }

    _marksFile(file) {
        return path(HOME, `${GLib.compute_checksum_for_string(GLib.ChecksumType.SHA256, file, -1).slice(0, 32)}.json`);
    }

    _show(file, {pages, title}, word) {
        this._close();
        this.file = file;
        this.key = word;
        this.marks = readJson(this._marksFile(file), []).filter(m => Array.isArray(m?.boxes));
        this.name.title = base(file);
        this.name.subtitle = title && title !== base(file) ? title : '';
        this.text = [];
        this.done = false;
        this.pages = pages.map((size, i) => new Page(this, i, size));
        for (const p of this.pages) this.desk.append(p);
        this.at = 0;
        this.fit = true;
        this.dir = GLib.Dir.make_tmp('aiw-pdf-XXXXXX');
        this._reading = python('apps/pdf.py', ['words', file], got => (this.text[got.page] = got.words), () => {
            this.done = true;
            if (this.finder.text) this._find();
        }, `${word}\n`);
        if (this.nav.visible_page.tag !== 'read') this.nav.push_by_tag('read');
        const was = this.state.files[file]?.page ?? 0;
        later(60, () => {
            this._fit();
            later(80, () => (was > 0 ? this._to(was) : this._moved()));
        });
    }

    _close() {
        this._reading?.stop();
        this._drawing?.force_exit();
        this._reading = this._drawing = null;
        this._unselect();
        this.pane.reset();
        this.finder.text = '';
        this.findBar.search_mode_enabled = false;
        clear(this.desk);
        this.pages = [];
        this.marks = [];
        this.hits = [];
        this.scroll.vadjustment.value = 0;
        if (this.dir) {
            for (const f of this._files ?? []) GLib.unlink(f);
            GLib.rmdir(this.dir);
        }
        this._files = [];
        this.dir = this.file = null;
    }

    _remember() {
        if (this.file) this.state.files[this.file] = {page: this.at, of: this.pages.length, at: Math.floor(Date.now() / 1000)};
        const list = Object.entries(this.state.files).sort((a, b) => b[1].at - a[1].at).slice(0, 200);
        write(STATE, JSON.stringify({night: this.night, files: Object.fromEntries(list)}));
    }

    _fit() {
        const wide = this.scroll.hadjustment.page_size - 40;
        if (!this.pages.length || wide < 100) return;
        this._zoom(Math.min(1.9, wide / Math.max(...this.pages.map(p => p.w))), true);
    }

    _zoom(zoom, fit = false) {
        const to = Math.max(0.3, Math.min(5, zoom)), v = this.scroll.vadjustment, page = this.pages[this.at];
        this.fit = fit;
        if (!page || Math.abs(to - this.zoom) < 0.001) return;
        const top = this._top(page), into = (v.value - top) / page.get_height();
        this._unselect();
        this.zoom = to;
        for (const p of this.pages) p.queue_resize();
        later(30, () => {
            v.value = this._top(page) + into * page.get_height();
            this._moved();
        });
    }

    _top(page) {
        const [ok, point] = page.compute_point(this.desk, new Graphene.Point({x: 0, y: 0}));
        return ok ? point.y + this.desk.margin_top : 0;
    }

    // which page is open now, and which pictures are needed
    _moved() {
        if (!this.pages.length) return;
        const v = this.scroll.vadjustment, middle = v.value + v.page_size * 0.4;
        let low = 0, high = this.pages.length - 1;
        while (low < high) {
            const mid = (low + high + 1) >> 1;
            if (this._top(this.pages[mid]) <= middle) low = mid;
            else high = mid - 1;
        }
        this.at = low;
        this.where.label = `${low + 1} / ${this.pages.length}`;
        this._draw();
    }

    // one picture after the other, the nearest first; those far away are let go
    _draw() {
        if (this._drawing || !this.file) return;
        const scale = this.window.scale_factor, dpi = Math.min(400, Math.ceil(72 * this.zoom * scale));
        const far = p => Math.abs(p.number - this.at);
        for (const p of this.pages) if (p.texture && far(p) > 6) p.texture = p.dpi = null;
        const next = this.pages.slice(Math.max(0, this.at - 1), this.at + 4).filter(p => p.dpi !== dpi).sort((a, b) => far(a) - far(b))[0];
        if (!next) return;
        const {file} = this, out = path(this.dir, `p${next.number}`);
        const proc = this._drawing = Gio.Subprocess.new(['pdftoppm', ...this.key ? ['-upw', this.key] : [], '-r', `${dpi}`, '-f', `${next.number + 1}`, '-l', `${next.number + 1}`, '-singlefile', '-png', file, out], Gio.SubprocessFlags.STDERR_SILENCE);
        this._files.push(`${out}.png`);
        proc.wait_async(null, () => {
            if (this._drawing !== proc) return;
            this._drawing = null;
            next.dpi = dpi;
            try {
                next.texture = Gdk.Texture.new_from_filename(`${out}.png`);
            } catch {}
            GLib.unlink(`${out}.png`);
            next.queue_draw();
            this._draw();
        });
    }

    _to(number, y = 0) {
        const page = this.pages[Math.max(0, Math.min(this.pages.length - 1, number))];
        if (page) this.scroll.vadjustment.value = this._top(page) + y * page.get_height() - (y ? this.scroll.vadjustment.page_size / 3 : 8);
    }

    _goTo() {
        const spin = Gtk.SpinButton.new_with_range(1, this.pages.length, 1);
        spin.value = this.at + 1;
        const pop = new Gtk.Popover({child: box([label('Page'), spin])});
        pop.set_parent(this.where);
        spin.connect('value-changed', () => this._to(spin.get_value_as_int() - 1));
        pop.connect('closed', () => later(0, () => pop.unparent()));
        pop.popup();
    }

    // ---------------------------------------------------------------- finding words
    _find() {
        const want = plain(this.finder.text).split(/\s+/).filter(Boolean);
        this.hits = [];
        for (const p of this.pages) p.found = [];
        if (want.length) {
            this.text.forEach((list, number) => list?.forEach((w, i) => {
                // all but the last word whole, the first may be the end of one: as a person types it
                if (!want.every((x, k) => {
                    const word = plain(list[i + k]?.[4] ?? '');
                    return want.length === 1 ? word.includes(x) : k === 0 ? word.endsWith(x) : k === want.length - 1 ? word.startsWith(x) : word === x;
                })) return;
                const boxes = want.map((_x, k) => list[i + k].slice(0, 4));
                this.hits.push({number, boxes});
                this.pages[number]?.found.push(...boxes);
            }));
        }
        for (const p of this.pages) p.queue_draw();
        this.hit = this.hits.findIndex(h => h.number >= this.at) - 1;
        if (this.hits.length) this._nextFound(1);
        else this.count.label = want.length ? (this.done ? 'Not found' : 'Reading…') : '';
    }

    _nextFound(by) {
        if (!this.hits?.length) return;
        for (const b of this.hits[this.hit]?.boxes ?? []) b.now = false;
        this.hit = (this.hit + by + this.hits.length) % this.hits.length;
        const {number, boxes} = this.hits[this.hit];
        for (const b of boxes) b.now = true;
        this.count.label = `${this.hit + 1} of ${this.hits.length}`;
        for (const p of this.pages) if (p.found.length) p.queue_draw();
        this._to(number, boxes[0][1]);
    }

    // ---------------------------------------------------------------- selecting and marking
    _selecting() {
        const drag = new Gtk.GestureDrag();
        const wordAt = (x, y, near) => {  // the word under a place of the desk
            const page = this.pages.find(p => {
                const top = this._top(p) - this.desk.margin_top;
                return y >= top - 8 && y <= top + p.get_height() + 8;
            });
            if (!page) return null;
            const [, o] = page.compute_point(this.desk, new Graphene.Point({x: 0, y: 0})), u = (x - o.x) / page.get_width(), v = (y - o.y) / page.get_height();
            let best = null, far = near;
            this.text[page.number]?.forEach(([a, b, c, d], i) => {
                const dx = Math.max(a - u, 0, u - c), dy = Math.max(b - v, 0, v - d) * 3;
                if (dx + dy < far) [far, best] = [dx + dy, i];
            });
            return best === null ? null : {page: page.number, i: best};
        };
        drag.connect('drag-begin', (_g, x, y) => {
            this._unselect();
            this._from = wordAt(x, y, 0.06);
            this._origin = [x, y];
        });
        drag.connect('drag-update', (_g, dx, dy) => {
            if (!this._from || Math.abs(dx) + Math.abs(dy) < 5) return;
            const to = wordAt(this._origin[0] + dx, this._origin[1] + dy, 2);
            if (to) this._choose_(this._from, to);
        });
        drag.connect('drag-end', (_g, dx, dy) => {
            if (this.selected) this._offer();
            else if (Math.abs(dx) + Math.abs(dy) < 5) this._clickMark(...this._origin);
        });
        this.desk.add_controller(drag);
        const twice = new Gtk.GestureClick();
        twice.connect('released', (_g, n, x, y) => {
            const at = n === 2 && wordAt(x, y, 0.02);
            if (!at) return;
            this._choose_(at, at);
            this._offer();
        });
        this.desk.add_controller(twice);
    }

    _choose_(a, b) {
        if (a.page > b.page || (a.page === b.page && a.i > b.i)) [a, b] = [b, a];
        const said = [];
        this.choice = [];
        for (const p of this.pages) {
            const inside = p.number >= a.page && p.number <= b.page, list = inside ? (this.text[p.number] ?? []).slice(p.number === a.page ? a.i : 0, p.number === b.page ? b.i + 1 : undefined) : [];
            if (!list.length && !p.chosen.length) continue;
            // words of one line become one box
            p.chosen = [];
            for (const [x0, y0, x1, y1, word] of list) {
                const last = p.chosen.at(-1), middle = (y0 + y1) / 2;
                if (last && middle > last[1] && middle < last[3] && Math.max(x0 - last[2], last[0] - x1) < 0.05) Object.assign(last, [Math.min(last[0], x0), Math.min(last[1], y0), Math.max(last[2], x1), Math.max(last[3], y1)]);
                else p.chosen.push([x0, y0, x1, y1]);
                said.push(word);
            }
            if (p.chosen.length) this.choice.push({page: p.number, boxes: p.chosen});
            p.queue_draw();
        }
        this.selected = said.join(' ');
    }

    _offer() {
        const page = this.pages[this.choice[0].page], [x0, y0, x1] = this.choice[0].boxes[0];
        const [ok, p] = page.compute_point(this.over, new Graphene.Point({x: (x0 + x1) / 2 * page.get_width(), y: y0 * page.get_height()}));
        if (!ok) return;
        this.tools.pointing_to = new Gdk.Rectangle({x: Math.round(p.x), y: Math.max(4, Math.round(p.y)), width: 1, height: 1});
        this.tools.popup();
    }

    _unselect() {
        this.tools?.popdown();
        this.selected = '';
        this.choice = [];
        for (const p of this.pages) {
            if (!p.chosen.length) continue;
            p.chosen = [];
            p.queue_draw();
        }
    }

    _mark() {
        const said = this.selected.slice(0, 400);
        this.choice.forEach(c => this.marks.push({...c, text: said}));
        this._keepMarks();
        this._unselect();
    }

    _keepMarks() {
        this.marks.sort((a, b) => a.page - b.page || a.boxes[0][1] - b.boxes[0][1]);
        write(this._marksFile(this.file), JSON.stringify(this.marks));
        for (const p of this.pages) p.queue_draw();
    }

    // a click on a mark: a note on it, or away with it
    _clickMark(x, y) {
        let hit = null;
        for (const m of this.marks) {
            const page = this.pages[m.page], [, o] = page.compute_point(this.desk, new Graphene.Point({x: 0, y: 0})), u = (x - o.x) / page.get_width(), v = (y - o.y) / page.get_height();
            if (m.boxes.some(([a, b, c, d]) => u >= a && u <= c && v >= b && v <= d)) hit = m;
        }
        if (!hit) return;
        const note = new Gtk.Entry({text: hit.note ?? '', placeholder_text: 'A note', width_chars: 26});
        const pop = new Gtk.Popover({pointing_to: new Gdk.Rectangle({x: Math.round(x), y: Math.round(y), width: 1, height: 1})});
        pop.child = box([note, button('user-trash-symbolic', 'Take the mark away', () => {
            this.marks = this.marks.filter(m => m !== hit);
            hit = null;
            pop.popdown();
        })]);
        note.connect('activate', () => pop.popdown());
        pop.connect('closed', () => {
            if (hit) hit.note = note.text.trim();
            this._keepMarks();
            later(0, () => pop.unparent());
        });
        pop.set_parent(this.desk);
        pop.popup();
    }

    _listMarks() {
        const group = new Adw.PreferencesGroup(), page = new Adw.PreferencesPage();
        let dialog = null;
        for (const m of this.marks) {
            const row = new Adw.ActionRow({title: GLib.markup_escape_text(m.text || 'Marked', -1), title_lines: 3, subtitle: GLib.markup_escape_text([`Page ${m.page + 1}`, m.note].filter(Boolean).join('  ·  '), -1), activatable: true});
            row.connect('activated', () => {
                dialog.close();
                this._to(m.page, m.boxes[0][1]);
            });
            group.add(row);
        }
        if (!this.marks.length) group.description = 'Nothing is marked yet. Select words with the mouse, then click “Mark”.';
        page.add(group);
        const view = new Adw.ToolbarView({content: page}), header = new Adw.HeaderBar();
        if (this.marks.length) header.pack_start(button('edit-copy-symbolic', 'Copy them all', () => {
            copy(this.marks.map(m => `${m.text} (p. ${m.page + 1})${m.note ? `\n  ${m.note}` : ''}`).join('\n\n'));
            this.toast('Copied');
        }));
        view.add_top_bar(header);
        dialog = new Adw.Dialog({title: 'Your marks', child: view, content_width: 460, content_height: 520});
        dialog.present(this.window);
    }

    _saveMarks() {
        if (!this.marks.length) {
            this.toast('Nothing is marked yet. Select words, then click “Mark”.');
            return;
        }
        if (this.key) {
            this.toast('A PDF with a password can’t be copied with its marks.');
            return;
        }
        new Gtk.FileDialog({title: 'A copy with the marks', initial_folder: Gio.File.new_for_path(GLib.path_get_dirname(this.file)), initial_name: `${base(this.file)} (marked).pdf`}).save(this.window, null, (d, res) => {
            let out;
            try {
                out = d.save_finish(res).get_path();
            } catch {
                return;
            }
            if (out === this.file) this.toast('Give the copy another name: the first file stays as it is.');
            else this._write(out);
        });
    }

    _write(out) {
        this.toast('Writing the copy…');
        python('apps/pdf.py', ['save', this.file, out], got => this.toast(got.ok ? 'Saved' : got.error, ...got.ok ? ['Show it', () => show(out)] : []), () => {}, JSON.stringify(this.marks));
    }

    _print() {
        new Gtk.PrintDialog({title: base(this.file)}).print_file(this.window, null, Gio.File.new_for_path(this.file), null, (d, res) => {
            try {
                d.print_file_finish(res);
                this.toast('Sent to the printer');
            } catch (e) {
                if (!/dismiss|cancel/i.test(e.message)) this.toast('It could not be printed.');
            }
        });
    }

    _key(key, state) {
        if (this.nav.visible_page.tag !== 'read' || this.window.visible_dialog) return false;
        const ctrl = state & Gdk.ModifierType.CONTROL_MASK, v = this.scroll.vadjustment, typing = this.window.focus_widget instanceof Gtk.Text;
        if (ctrl && (key === Gdk.KEY_f || key === Gdk.KEY_F)) this.findBar.search_mode_enabled = true;
        else if (typing) return false;
        else if (ctrl && key === Gdk.KEY_c && this.selected) copy(this.selected);
        else if (ctrl && (key === Gdk.KEY_plus || key === Gdk.KEY_equal)) this._zoom(this.zoom * 1.2);
        else if (ctrl && key === Gdk.KEY_minus) this._zoom(this.zoom / 1.2);
        else if (key === Gdk.KEY_Page_Down || key === Gdk.KEY_space) v.value += v.page_size * 0.9;
        else if (key === Gdk.KEY_Page_Up) v.value -= v.page_size * 0.9;
        else if (key === Gdk.KEY_Right) this._to(this.at + 1);
        else if (key === Gdk.KEY_Left) this._to(this.at - 1);
        else if (key === Gdk.KEY_Home) this._to(0);
        else if (key === Gdk.KEY_End) this._to(this.pages.length - 1);
        else if (key === Gdk.KEY_Escape && this.selected) this._unselect();
        else return false;
        return true;
    }

    open(args, file) {
        if (args[0]) this.load(file(args[0]).get_path());
    }
}

start({id: 'org.aiworkspace.Documents', name: 'Documents', css: CSS, make: app => new Documents(app)});
