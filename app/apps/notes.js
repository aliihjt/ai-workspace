// Notes: quick notes, and an editor for text files. Each note is a file (.md) in Documents/Notes: they belong to the person, in any app.
// A note saves itself while it is written; a file opened from elsewhere is saved with its button. Pins are in $DATA/notes-app.json.
// Claude (`ainotes`) gets the open note, or what is selected in it, after a click.  `aiw notes [FILE | --new WORDS]`

import Adw from 'gi://Adw?version=1';
import Gdk from 'gi://Gdk?version=4.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk?version=4.0';
import Pango from 'gi://Pango';

import {MONTHS, persian} from '../shell/claude@aiworkspace/persian.js';
import {addPlans} from '../shell/claude@aiworkspace/planfile.js';
import {key as dayKey} from '../shell/claude@aiworkspace/planlist.js';
import {ClaudePane, DATA, aiw, ask, box, button, clear, column, exists, label, later, menu, path, read, readJson, show, start, trash, words, write} from './kit.js';

const STATE = path(DATA, 'notes-app.json');
const DIR = path(GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DOCUMENTS) ?? GLib.get_home_dir(), 'Notes');
const MOST = 5_000_000;
const CSS = `
.notes-text { font-size: 16px; }
.notes-text.code { font-family: monospace; font-size: 14px; }
.notes-list row { border-radius: 12px; }
`;
const HINTS = /^(\s*)([-*] \[[ xX]\] |[-*] |(\d+)\. )/;
const first = text => (text.split('\n').find(l => l.trim()) ?? '').replace(/^\s*(#{1,6} |[-*] (\[[ xX]\] )?|\d+\. )/, '').trim().slice(0, 80);
const fileName = title => title.replace(/[/\\\0:*?"<>|]+/g, ' ').replace(/^\.+/, '').replace(/\s+/g, ' ').trim().slice(0, 60);
const when = s => {
    const d = new Date(s * 1000), now = new Date();
    return d.toDateString() === now.toDateString() ? d.toTimeString().slice(0, 5) : d.toLocaleDateString('en-GB', {day: 'numeric', month: 'short', ...d.getFullYear() === now.getFullYear() ? {} : {year: 'numeric'}});
};

class Notes {
    constructor(app) {
        this.app = app;
        this.state = {pinned: [], ...readJson(STATE, {})};
        this.now = null;  // {file, mine} : mine = one of the notes, saves itself
        GLib.mkdir_with_parents(DIR, 0o755);
        this._build();
        this._scan();
        this._watch = Gio.File.new_for_path(DIR).monitor_directory(Gio.FileMonitorFlags.WATCH_MOVES, null);
        this._watch.connect('changed', () => {
            if (this._soon) return;
            this._soon = later(600, () => {
                this._soon = 0;
                this._scan();
            });
        });
    }

    _build() {
        this.window = new Adw.ApplicationWindow({application: this.app, title: 'Notes', default_width: 1020, default_height: 700, width_request: 380, height_request: 400});
        // ---- the list
        this.search = new Gtk.SearchEntry({placeholder_text: 'Search in all notes', margin_start: 10, margin_end: 10, margin_bottom: 8});
        this.search.connect('search-changed', () => this._fill());
        this.list = new Gtk.ListBox({css_classes: ['navigation-sidebar', 'notes-list']});
        this.list.connect('row-activated', (_l, row) => {
            this.load(row._file);
            this.split.show_content = true;
        });
        const head = new Adw.HeaderBar({title_widget: new Adw.WindowTitle({title: 'Notes'})});
        head.pack_start(button('list-add-symbolic', 'A new note', () => this.fresh()));
        const side = new Adw.ToolbarView({content: new Gtk.ScrolledWindow({child: this.list, vexpand: true, hscrollbar_policy: Gtk.PolicyType.NEVER})});
        side.add_top_bar(head);
        side.add_top_bar(this.search);
        // ---- the paper
        this.buffer = new Gtk.TextBuffer({enable_undo: true});
        this.tags = {};
        for (const [name, how] of [['big', {scale: 1.45, weight: Pango.Weight.BOLD}], ['middle', {scale: 1.2, weight: Pango.Weight.BOLD}], ['done', {strikethrough: true}], ['strong', {weight: Pango.Weight.BOLD}], ['found', {background: 'rgba(255,170,40,0.45)'}]]) {
            this.tags[name] = new Gtk.TextTag({name, ...how});
            this.buffer.tag_table.add(this.tags[name]);
        }
        this.buffer.connect('changed', () => this._changed());
        this.buffer.connect('notify::has-selection', () => this._count());
        this.text = new Gtk.TextView({buffer: this.buffer, wrap_mode: Gtk.WrapMode.WORD_CHAR, top_margin: 26, bottom_margin: 60, left_margin: 34, right_margin: 34, pixels_below_lines: 4, css_classes: ['notes-text'], hexpand: true, vexpand: true});
        const keys = new Gtk.EventControllerKey({propagation_phase: Gtk.PropagationPhase.CAPTURE});
        keys.connect('key-pressed', (_k, key, _c, state) => this._key(key, state));
        this.window.add_controller(keys);
        const click = new Gtk.GestureClick();
        click.connect('released', (_g, n, x, y) => n === 1 && this._tick(x, y));
        this.text.add_controller(click);

        this.name = new Adw.WindowTitle({title: 'Notes'});
        const header = new Adw.HeaderBar({title_widget: this.name});
        this.save = words('Save', () => this._save(), ['suggested-action'], {visible: false});
        this.pin = button('view-pin-symbolic', 'Keep it at the top', () => this._pin());
        header.pack_start(this.pin);
        this.bin = button('user-trash-symbolic', 'Move it to the trash', () => this._trash());
        this.claudeButton = new Gtk.ToggleButton({icon_name: 'starred-symbolic', tooltip_text: 'Claude: fix, shorten, translate, go on'});
        header.pack_end(menu(this.window, [['Find in it', () => this._openFind()], ['Open a text file…', () => this._choose()], ['Put it on the desktop', () => this._desk()], ['Read it aloud', () => this._aloud()], ['Send to a phone or PC', () => this.now && (this._save(), aiw(['send', this.now.file]))],
            ['Show it in its folder', () => this.now && show(this.now.file)]]));
        header.pack_end(this.claudeButton);
        header.pack_end(this.bin);
        header.pack_end(this.save);
        const line = (icon, hint, start_) => button(icon, hint, () => this._line(start_));
        this.count = label('', ['dim-label', 'caption'], {hexpand: true, halign: Gtk.Align.END});
        const bar = box([words('H', () => this._line('# '), ['flat'], {tooltip_text: 'A heading'}), line('view-list-bullet-symbolic', 'A list', '- '), line('checkbox-checked-symbolic', 'Things to tick off', '- [ ] '), button('format-text-bold-symbolic', 'Bold', () => this._bold()),
            button('edit-undo-symbolic', 'Undo', () => this.buffer.undo()), button('edit-redo-symbolic', 'Redo', () => this.buffer.redo()), this.count], {margin_start: 14, margin_end: 14, margin_top: 4, margin_bottom: 4, spacing: 2});
        this.finder = new Gtk.SearchEntry({placeholder_text: 'Find', hexpand: true});
        this.finder.connect('search-changed', () => this._find(0));
        this.finder.connect('activate', () => this._find(1));
        this.findBar = new Gtk.SearchBar({child: new Adw.Clamp({maximum_size: 460, child: box([this.finder, button('go-up-symbolic', 'The one before', () => this._find(-1)), button('go-down-symbolic', 'The next one', () => this._find(1))])})});
        this.findBar.connect_entry(this.finder);
        this.findBar.connect('notify::search-mode-enabled', () => this.findBar.search_mode_enabled || this._unfind());

        this.pane = new ClaudePane({key: 'ainotes', hint: 'Or say what to do with it…', chips: [['Fix mistakes', 'fix'], ['Shorter', 'shorter'], ['Translate', 'translate'], ['Go on writing', 'Go on with this text: give two to four sentences that follow its end, without repeating what is there.'], ['Into a tidy list', 'Make a tidy list of the points in it, one line each, starting with "- ".'], ['Make plans of it', 'plans']],
            ask: wish => {
                const {text} = this._part();
                if (!text.trim()) {
                    this.pane.say('The note is empty.');
                    return null;
                }
                if (wish === 'plans') {
                    this._plans(text);
                    return null;
                }
                return ['write', ['fix', 'shorter', 'translate'].includes(wish) ? {text, do: wish} : {text, do: 'wish', wish}];
            }, buttons: (got, wish) => (wish.startsWith('Go on') ? [['Put it after', () => this._put(got.text, true)]] : [['Replace', () => this._put(got.text, false)]])});
        this.claudeButton.visible = this.pane.on;
        this.inner = new Adw.OverlaySplitView({content: column([this.findBar, new Gtk.ScrolledWindow({child: this.text, vexpand: true, hscrollbar_policy: Gtk.PolicyType.NEVER})], {spacing: 0}), sidebar: this.pane.widget, sidebar_position: Gtk.PackType.END, show_sidebar: false, min_sidebar_width: 280, max_sidebar_width: 330});
        this.claudeButton.bind_property('active', this.inner, 'show-sidebar', GObject.BindingFlags.BIDIRECTIONAL | GObject.BindingFlags.SYNC_CREATE);
        const main = new Adw.ToolbarView({content: this.inner});
        main.add_top_bar(header);
        main.add_bottom_bar(bar);

        this.split = new Adw.NavigationSplitView({min_sidebar_width: 230, max_sidebar_width: 290, sidebar: new Adw.NavigationPage({title: 'Notes', child: side}), content: new Adw.NavigationPage({title: 'Note', child: main}), show_content: true});
        const [medium, small] = [900, 620].map(w => new Adw.Breakpoint({condition: Adw.BreakpointCondition.parse(`max-width: ${w}sp`)}));
        medium.add_setter(this.inner, 'collapsed', true);
        small.add_setter(this.inner, 'collapsed', true);
        small.add_setter(this.split, 'collapsed', true);
        for (const b of [medium, small]) this.window.add_breakpoint(b);
        this.toasts = new Adw.ToastOverlay({child: this.split});
        this.window.content = this.toasts;
        this.window.connect('close-request', () => this._leave(() => this.window.destroy()));
    }

    toast(title, name = '', go = null) {
        const t = new Adw.Toast({title: GLib.markup_escape_text(title, -1), timeout: 4});
        if (go) {
            t.button_label = name;
            t.connect('button-clicked', go);
        }
        this.toasts.add_toast(t);
    }

    // ---------------------------------------------------------------- the list
    _scan() {
        this.notes = [];
        try {
            const all = Gio.File.new_for_path(DIR).enumerate_children('standard::name,standard::type,standard::size,time::modified', 0, null);
            for (let i = all.next_file(null); i; i = all.next_file(null)) {
                if (i.get_file_type() !== Gio.FileType.REGULAR || !/\.(md|txt)$/i.test(i.get_name()) || i.get_name().startsWith('.') || i.get_size() > MOST) continue;
                const file = path(DIR, i.get_name()), at = i.get_attribute_uint64('time::modified'), old = this._texts?.get(file);
                this.notes.push({file, at, text: old?.at === at && old.size === i.get_size() ? old.text : read(file), size: i.get_size()});
            }
        } catch {}
        this._texts = new Map(this.notes.map(n => [n.file, n]));
        this._fill();
    }

    _fill() {
        const word = this.search.text.trim().toLowerCase(), pinned = new Set(this.state.pinned);
        const list = this.notes.filter(n => n.text.toLowerCase().includes(word) || n.file.toLowerCase().slice(DIR.length).includes(word)).sort((a, b) => pinned.has(b.file) - pinned.has(a.file) || b.at - a.at);
        clear(this.list);
        for (const n of list) {
            const rest = n.text.split('\n').filter(l => l.trim()).slice(1).join(' ').replace(/- \[[ xX]\] |[#*]/g, '').slice(0, 90);
            const title = box([label(first(n.text) || 'Empty note', ['heading'], {hexpand: true, halign: Gtk.Align.FILL}), pinned.has(n.file) && new Gtk.Image({icon_name: 'view-pin-symbolic', pixel_size: 12, css_classes: ['kit-mark']})]);
            const row = new Gtk.ListBoxRow({child: column([title, label(`${when(n.at)}  ${rest}`, ['dim-label', 'caption'])], {spacing: 3, margin_top: 8, margin_bottom: 8, margin_start: 4, margin_end: 4})});
            row._file = n.file;
            this.list.append(row);
            if (n.file === this.now?.file) this.list.select_row(row);
        }
        if (!list.length) this.list.append(new Gtk.ListBoxRow({child: label(word ? 'Nothing found' : 'No notes yet', ['dim-label'], {margin_top: 10, margin_bottom: 10, halign: Gtk.Align.CENTER}), activatable: false, selectable: false}));
    }

    // ---------------------------------------------------------------- one note or file
    load(file) {
        if (file === this.now?.file) return;
        this._leave(() => {
            const mine = GLib.path_get_dirname(file) === DIR;
            let raw = '';
            if (exists(file)) {
                try {
                    if (Gio.File.new_for_path(file).query_info('standard::size', 0, null).get_size() > MOST) throw new Error('This file is too big for Notes.');
                    raw = new TextDecoder('utf-8', {fatal: true}).decode(GLib.file_get_contents(file)[1]);
                    if (raw.includes('\0')) throw new TypeError('binary');
                } catch (e) {
                    this.toast(e instanceof TypeError ? 'This is not a text file.' : e.message);
                    return;
                }
            }
            this.now = {file, mine, crlf: raw.includes('\r\n'), at: this._time(file)};
            this._set(raw.replace(/\r\n/g, '\n'));
        });
    }

    _time(file) {
        try {
            return Gio.File.new_for_path(file).query_info('time::modified,time::modified-usec', 0, null).get_modification_date_time().to_unix_usec?.() ?? 0;
        } catch {
            return 0;
        }
    }

    fresh(text = '') {
        this._leave(() => {
            this.now = {file: null, mine: true};
            this._set(text);
            if (text) this._changed();
            this.split.show_content = true;
            this.text.grab_focus();
        });
    }

    _set(text) {
        this._quiet = true;
        this.buffer.begin_irreversible_action();
        this.buffer.set_text(text, -1);
        this.buffer.end_irreversible_action();
        this._quiet = false;
        this.dirty = false;
        this.buffer.place_cursor(this.buffer.get_start_iter());
        this.pane.reset();
        this.findBar.search_mode_enabled = false;
        const plain_ = this.now.mine || /\.(md|txt)$/i.test(this.now.file ?? '');
        this.text[plain_ ? 'remove_css_class' : 'add_css_class']('code');
        this.pin.visible = this.now.mine;
        this._style();
        this._sync();
        this._count();
    }

    get all() {
        return this.buffer.get_text(this.buffer.get_start_iter(), this.buffer.get_end_iter(), true);
    }

    _sync() {
        const {file, mine} = this.now;
        this.name.title = mine ? first(this.all) || 'New note' : GLib.path_get_basename(file);
        this.name.subtitle = mine ? '' : `${GLib.path_get_dirname(file).replace(GLib.get_home_dir(), '~')}${this.dirty ? '  ·  not saved' : ''}`;
        this.save.visible = !mine;
        this.save.sensitive = this.dirty;
        this.pin.css_classes = this.state.pinned.includes(file) ? ['flat', 'accent'] : ['flat'];
        this.bin.sensitive = !!file;
        for (let row = this.list.get_first_child(); row; row = row.get_next_sibling()) if (row._file === file && file) this.list.select_row(row);
    }

    _changed() {
        if (this._quiet || !this.now) return;
        this.dirty = true;
        this._style();
        this._count();
        this._sync();
        if (!this.now.mine) return;
        if (this._saving) GLib.source_remove(this._saving);
        this._saving = later(900, () => {
            this._saving = 0;
            this._save();
        });
    }

    // a note's file has the name of its first line, given once
    _save() {
        if (this._saving) GLib.source_remove(this._saving);
        this._saving = 0;
        if (!this.now || !this.dirty) return true;
        const text = this.all;
        if (!this.now.file) {
            if (!text.trim()) return true;
            const name = fileName(first(text)) || `Note ${dayKey(new Date())}`;
            let n = 1;
            do this.now.file = path(DIR, `${name}${n > 1 ? ` ${n}` : ''}.md`); while (n++ < 999 && exists(this.now.file));
        } else if (this.now.at && exists(this.now.file) && this._time(this.now.file) !== this.now.at) {
            // someone else wrote it in the meantime (another PC, another app): keep both
            const other = this.now.file.replace(/(\.[^./]*)?$/, ` (mine ${new Date().toTimeString().slice(0, 5).replace(':', '.')})$1`);
            this.toast('This file was changed by another app. Yours is saved next to it.');
            this.now.file = other;
        }
        try {
            GLib.file_set_contents_full(this.now.file, this.now.crlf ? text.replace(/\n/g, '\r\n') : text, GLib.FileSetContentsFlags.CONSISTENT, 0o644);
        } catch (e) {
            printerr(e.message);
            this.toast('It could not be saved here.');
            return false;
        }
        this.now.at = this._time(this.now.file);
        this.dirty = false;
        this._sync();
        return true;
    }

    // before another note, or closing: true = wait for the answer
    _leave(then) {
        if (!this.now || !this.dirty || this.now.mine) {
            if (this.now && !this._save()) return true;
            then();
            return true;
        }
        const d = new Adw.AlertDialog({heading: 'Save the changes?', body: GLib.path_get_basename(this.now.file), default_response: 'save', close_response: 'stay'});
        d.add_response('stay', 'Stay here');
        d.add_response('drop', 'Don’t save');
        d.add_response('save', 'Save');
        d.set_response_appearance('drop', Adw.ResponseAppearance.DESTRUCTIVE);
        d.set_response_appearance('save', Adw.ResponseAppearance.SUGGESTED);
        d.connect('response', (_d, what) => {
            if (what === 'stay' || (what === 'save' && !this._save())) return;
            this.dirty = false;
            then();
        });
        d.present(this.window);
        return true;
    }

    _trash() {
        const {file} = this.now;
        if (!file || !trash(file)) return;
        this.dirty = false;
        this.now = null;
        this.toast('Moved to the trash', 'Open the trash', () => show('trash:///'));
        this._scan();
        if (this.notes[0]) this.load(this.notes.toSorted((a, b) => b.at - a.at)[0].file);
        else this.fresh();
    }

    _pin() {
        if (!this.now?.file && !this._save()) return;
        const {file} = this.now;
        if (!file) return;
        this.state.pinned = this.state.pinned.includes(file) ? this.state.pinned.filter(f => f !== file) : [...this.state.pinned, file];
        write(STATE, JSON.stringify(this.state));
        this._sync();
        this._fill();
    }

    // ---------------------------------------------------------------- how it looks
    _style() {
        const [a, z] = this.buffer.get_bounds();
        for (const t of ['big', 'middle', 'done', 'strong']) this.buffer.remove_tag(this.tags[t], a, z);
        if (this.now && !this.now.mine && !/\.md$/i.test(this.now.file)) return;
        const text = this.all;
        if (text.length > 100_000) return;
        const tag = (name, from, to) => this.buffer.apply_tag(this.tags[name], this.buffer.get_iter_at_offset(from), this.buffer.get_iter_at_offset(to));
        let at = 0;
        text.split('\n').forEach((l, i) => {
            const n = [...l].length;  // GTK counts letters, not halves of an emoji
            if (/^# /.test(l) || (i === 0 && this.now?.mine && n && !HINTS.test(l) && !/^#/.test(l))) tag('big', at, at + n);
            else if (/^#{2,6} /.test(l)) tag('middle', at, at + n);
            else if (/^\s*[-*] \[[xX]\] /.test(l)) tag('done', at + 6, at + n);
            for (const m of l.matchAll(/\*\*[^*]+\*\*/g)) {
                const from = at + [...l.slice(0, m.index)].length;
                tag('strong', from, from + [...m[0]].length);
            }
            at += n + 1;
        });
    }

    _count() {
        const {text, part} = this._part(), n = text.split(/\s+/).filter(Boolean).length;
        this.count.label = `${n} word${n === 1 ? '' : 's'}${part ? ' selected' : ''}`;
    }

    _part() {
        const [has, a, z] = this.buffer.get_selection_bounds();
        return has ? {text: this.buffer.get_text(a, z, true), part: true} : {text: this.all, part: false};
    }

    // ---------------------------------------------------------------- writing
    _lineAt(iter) {
        const [, a] = this.buffer.get_iter_at_line(iter.get_line()), z = a.copy();
        if (!z.ends_line()) z.forward_to_line_end();
        return [a, z, this.buffer.get_text(a, z, true)];
    }

    _line(mark) {
        const cursor = this.buffer.get_iter_at_mark(this.buffer.get_insert()), [a, , l] = this._lineAt(cursor), old = /^(#{1,6} |[-*] \[[ xX]\] |[-*] )/.exec(l)?.[0] ?? '';
        this.buffer.begin_user_action();
        if (old) {
            const z = a.copy();
            z.forward_chars(old.length);
            this.buffer.delete(a, z);
        }
        if (old !== mark) this.buffer.insert(this.buffer.get_iter_at_line(a.get_line())[1], mark, -1);
        this.buffer.end_user_action();
        this.text.grab_focus();
    }

    _bold() {
        const [has, a, z] = this.buffer.get_selection_bounds();
        this.buffer.begin_user_action();
        if (has) {
            const said = this.buffer.get_text(a, z, true), bold = /^\*\*[\s\S]+\*\*$/.test(said);
            this.buffer.delete(a, z);
            this.buffer.insert_at_cursor(bold ? said.slice(2, -2) : `**${said}**`, -1);
        } else {
            this.buffer.insert_at_cursor('****', -1);
            const i = this.buffer.get_iter_at_mark(this.buffer.get_insert());
            i.backward_chars(2);
            this.buffer.place_cursor(i);
        }
        this.buffer.end_user_action();
        this.text.grab_focus();
    }

    // a click on [ ] ticks it off
    _tick(x, y) {
        const [bx, by] = this.text.window_to_buffer_coords(Gtk.TextWindowType.WIDGET, x, y), [ok, i] = this.text.get_iter_at_location(bx, by);
        if (!ok) return;
        const [a, , l] = this._lineAt(i), m = /^(\s*[-*] \[)([ xX])\] /.exec(l);
        if (!m || i.get_line_offset() > m[1].length + 2) return;
        const from = a.copy(), to = a.copy();
        from.forward_chars(m[1].length);
        to.forward_chars(m[1].length + 1);
        this.buffer.begin_user_action();
        this.buffer.delete(from, to);
        this.buffer.insert(from, m[2] === ' ' ? 'x' : ' ', -1);
        this.buffer.end_user_action();
    }

    _key(key, state) {
        const ctrl = state & Gdk.ModifierType.CONTROL_MASK;
        if (ctrl && key === Gdk.KEY_s) return this._save() || true;
        if (ctrl && key === Gdk.KEY_f) return this._openFind() || true;
        if (ctrl && key === Gdk.KEY_n) return this.fresh() || true;
        if (ctrl && key === Gdk.KEY_b) return this._bold() || true;
        // Enter in a list goes on with the list; on an empty point it ends it
        if (key !== Gdk.KEY_Return || ctrl || (state & Gdk.ModifierType.SHIFT_MASK) || this.window.focus_widget !== this.text || this.buffer.has_selection) return false;
        const cursor = this.buffer.get_iter_at_mark(this.buffer.get_insert()), [a, z, l] = this._lineAt(cursor), m = HINTS.exec(l);
        if (!m || !cursor.equal(z)) return false;
        this.buffer.begin_user_action();
        if (l === m[0]) this.buffer.delete(a, z);
        else this.buffer.insert_at_cursor(`\n${m[1]}${m[3] ? `${Number(m[3]) + 1}. ` : m[2].replace(/[xX]/, ' ')}`, -1);
        this.buffer.end_user_action();
        this.text.scroll_mark_onscreen(this.buffer.get_insert());
        return true;
    }

    _openFind() {
        this.findBar.search_mode_enabled = true;
        this.finder.grab_focus();
    }

    _unfind() {
        this.buffer.remove_tag(this.tags.found, ...this.buffer.get_bounds());
    }

    _find(by) {
        this._unfind();
        const word = this.finder.text;
        if (!word) return;
        const hits = [], flags = Gtk.TextSearchFlags.CASE_INSENSITIVE;
        for (let i = this.buffer.get_start_iter(), [ok, a, z] = i.forward_search(word, flags, null); ok && hits.length < 2000; [ok, a, z] = z.forward_search(word, flags, null)) {
            hits.push([a.copy(), z.copy()]);
            this.buffer.apply_tag(this.tags.found, a, z);
        }
        if (!hits.length) return;
        this._hit = by ? ((this._hit ?? 0) + by + hits.length) % hits.length : 0;
        const [a, z] = hits[this._hit];
        this.buffer.select_range(a, z);
        this.text.scroll_to_iter(a, 0.1, false, 0, 0);
    }

    // ---------------------------------------------------------------- Claude, plans, the desktop
    _put(text, after) {
        const [has, a, z] = this.buffer.get_selection_bounds();
        this.buffer.begin_user_action();  // one step to undo
        if (after) {
            this.buffer.insert(has ? z : this.buffer.get_end_iter(), `${/\s$/.test(this._part().text) ? '' : '\n'}${text}`, -1);
        } else if (has) {
            this.buffer.delete(a, z);
            this.buffer.insert(a, text, -1);
        } else {
            const [s, e] = this.buffer.get_bounds();
            this.buffer.delete(s, e);
            this.buffer.insert(s, text, -1);
        }
        this.buffer.end_user_action();
        this.toast('Done', 'Undo', () => this.buffer.undo());
    }

    _plans(text) {
        const now = new Date(), [, m, d] = persian(now);
        this.pane.say('Claude is looking…');
        ask('plans', {text, now: `${dayKey(now)} ${now.toTimeString().slice(0, 5)}, ${now.toLocaleDateString('en-GB', {weekday: 'long'})}`, persian: `${persian(now).join('/')} (${d} ${MONTHS[m - 1]})`}, (got, error) => {
            if (!got) this.pane.say(error);
            else this.pane.say(got.plans.map(p => `• ${[p.text, p.day, p.time].filter(Boolean).join('  ·  ')}`).join('\n'), [['Add to Plans', b => {
                addPlans(got.plans);
                b.sensitive = false;
                this.toast('They are in Plans now', 'Open Plans', () => aiw(['home', 'plans']));
            }]]);
        });
    }

    _desk() {
        const file = path(DATA, 'note.txt'), before = read(file), text = this.all.trim().slice(0, 4000);
        if (!text) return;
        write(file, text);
        this.toast('It is the note on the desktop now', 'Undo', () => write(file, before));
    }

    _aloud() {
        const {text} = this._part();
        if (text.trim()) Gdk.Display.get_default().get_primary_clipboard().set(text);
        later(150, () => aiw(['do', 'readaloud']));
    }

    _choose() {
        new Gtk.FileDialog({title: 'A text file'}).open(this.window, null, (d, res) => {
            try {
                this.load(d.open_finish(res).get_path());
            } catch {}
        });
    }

    open(args, file) {
        if (args[0] === '--new') this.fresh(args.slice(1).join(' '));
        else if (args[0]) this.load(file(args[0]).get_path());
        else if (!this.now) {
            const last = this.notes.toSorted((a, b) => b.at - a.at)[0];
            if (last) this.load(last.file);
            else this.fresh();
        }
    }
}

start({id: 'org.aiworkspace.Notes', name: 'Notes', css: CSS, make: app => new Notes(app)});
