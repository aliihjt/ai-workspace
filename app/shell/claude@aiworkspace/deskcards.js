// More cards for the widgets on the desktop: today's plans, days until something, currency and gold, the music that plays, and your
// own photos. Each has its own setting (4lii's Taste › Desktop) and is only there when it has something to show.

import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {Popup} from './extras.js';
import {hint} from './hint.js';
import {noon, persian, plus} from './persian.js';
import {coming, dateOf, goodDay, key, late, onDay, read} from './planlist.js';

const DATA = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace']);
const PRICES = GLib.build_filenamev([DATA, 'app', 'system', 'prices.py']);
const SHOWN = ['usd', 'eur', 'gold', 'coin'], PRICE_MIN = 20, PHOTO_MIN = 10, MOST_PLANS = 4, PHOTO_W = 214, PHOTO_H = 160;
const PHOTOS = /\.(jpe?g|png|webp)$/i;

const label = (style_class, text = '', props = {}) => new St.Label({style_class, text, y_align: Clutter.ActorAlign.CENTER, ...props});
const cut = l => {
    l.clutter_text.ellipsize = Pango.EllipsizeMode.END;
    return l;
};
const icon = (icon_name, about, run) => {
    const b = new St.Button({style_class: 'aiw-desk-icon', can_focus: true, accessible_name: about, child: new St.Icon({icon_name, icon_size: 14}), y_align: Clutter.ActorAlign.CENTER});
    b.connect('clicked', run);
    return hint(b, about);
};

// 1 Farvardin, the next one
function nowruz() {
    let day = noon(new Date());
    do day = plus(day, 1); while (persian(day)[1] !== 1 || persian(day)[2] !== 1);
    return key(day);
}

export class DeskCards {
    constructor(desk, ext) {
        this._desk = desk;
        this._ext = ext;
        this._cancel = new Gio.Cancellable();
        this._buildPlans();
        this._buildCount();
        this._buildPrices();
        this._buildMusic();
        this._buildPhoto();
        this.sync();
    }

    _card(title, buttons = []) {
        const box = new St.BoxLayout({vertical: true, style_class: 'aiw-desk-note', x_expand: true, x_align: Clutter.ActorAlign.FILL});
        const head = new St.BoxLayout(), name = label('aiw-desk-small', title, {x_expand: true});
        head.add_child(name);
        buttons.forEach(b => head.add_child(b));
        box.add_child(head);
        const card = new St.Bin({style_class: 'aiw-desk-card', child: box, x_expand: true, reactive: true, visible: false});
        this._desk.addCard(card);
        return {card, box, name};
    }

    // a setting changed, or a minute is over
    sync() {
        const on = k => this._ext.conf[k] === 'on';
        this.showPlans();
        this._showCount();
        if (on('wprices')) this._loadPrices();
        else this._prices.card.hide();
        this._showMusic();
        if (!on('wphoto')) {
            this._photo.card.hide();
            this._files = null;
        } else if (!this._files || Date.now() - (this._photoAt ?? 0) > PHOTO_MIN * 60000) {
            this._nextPhoto();
        }
        this._desk.arrange();
    }

    // ---- today's plans (plans.js calls this when they change)
    _buildPlans() {
        this._plans = this._card('Today', [icon('view-list-symbolic', 'All your plans', () => this._ext.openHome('plans'))]);
        this._list = new St.BoxLayout({vertical: true, style_class: 'aiw-desk-plans'});
        this._plans.box.add_child(this._list);
    }

    showPlans() {
        const part = this._ext._part_plans, all = part?._all ?? [], now = new Date();
        let here = [...late(all, now), ...onDay(all, now)], title = 'Today';
        if (!here.length) {
            const next = coming(all, now, 7, 1)[0];
            if (next) [title, here] = [next[0].toLocaleDateString('en-GB', {weekday: 'long'}), next[1]];
        }
        const show = !!part && this._ext.conf.wplans === 'on' && here.length > 0, shape = show ? JSON.stringify([title, here.slice(0, MOST_PLANS)]) : '';
        if (shape !== this._planShape) {
            this._planShape = shape;
            this._plans.name.text = title;
            this._list.destroy_all_children();
            if (show) here.slice(0, MOST_PLANS).forEach(p => this._list.add_child(part.row(p)));
        }
        this._plans.card.visible = show;
        this._desk.arrange();
    }

    // ---- days until something: Nowruz, until you write another day
    _buildCount() {
        this._count = this._card('', [icon('document-edit-symbolic', 'Count to another day', () => this._chooseDay())]);
        this._days = label('aiw-desk-big');
        this._count.box.insert_child_at_index(this._days, 0);
    }

    _showCount() {
        const mine = this._desk.state.count, day = goodDay(mine?.day) && mine.day >= key(new Date()) ? mine.day : nowruz(), text = day === mine?.day ? mine.text : 'Nowruz';
        const left = Math.round((dateOf(day) - noon(new Date())) / 864e5);
        this._days.text = left === 0 ? 'Today' : left === 1 ? '1 day' : `${left} days`;
        this._count.name.text = left === 0 ? text : `until ${text}`;
        this._count.card.visible = this._ext.conf.wcountdown === 'on';
    }

    _chooseDay() {
        const popup = new Popup('aiw-writer', () => {});
        popup.card.add_child(label('aiw-popup-title', 'Count the days until'));
        const entry = new St.Entry({hint_text: 'Exam 20 January, or تولد سارا ۱۵ بهمن', style_class: 'aiw-plans-entry', can_focus: true}), say = label('aiw-widget-small', 'Write what it is and its day. Empty: Nowruz.');
        entry.clutter_text.connect('activate', () => {
            const words = entry.get_text().trim(), p = words ? read(words) : null;
            if (p && !p.day) {
                say.text = 'Which day? For example: 20 January, or ۱۵ بهمن.';
                return;
            }
            if (p) this._desk.state.count = {text: p.text || 'that day', day: p.day};
            else delete this._desk.state.count;
            this._desk._save();
            popup.close();
            this._showCount();
        });
        popup.card.add_child(entry);
        popup.card.add_child(say);
        popup.place();
        entry.grab_key_focus();
    }

    // ---- currency and gold (prices.py: tgju.org)
    _buildPrices() {
        this._prices = this._card('Prices in toman', [icon('view-refresh-symbolic', 'Ask for the newest', () => this._loadPrices(true))]);
        this._rows = new St.BoxLayout({vertical: true, style_class: 'aiw-desk-plans'});
        this._prices.box.add_child(this._rows);
    }

    _loadPrices(now = false) {
        if (this._loading || (!now && Date.now() - (this._priceAt ?? 0) < PRICE_MIN * 60000)) return;
        this._loading = true;
        this._priceAt = Date.now();
        try {
            const calm = !now && this._ext._part_lowdata?.on, proc = Gio.Subprocess.new(['python3', PRICES, '--json', ...calm ? ['--saved'] : []], Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
            proc.communicate_utf8_async(null, this._cancel, (p, res) => {
                try {
                    const got = JSON.parse(p.communicate_utf8_finish(res)[1]);
                    this._loading = false;
                    this._showPrices(got);
                } catch (e) {
                    if (e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED)) return;
                    this._loading = false;
                    this._priceAt = Date.now() - (PRICE_MIN - 3) * 60000;  // no internet: again in 3 minutes
                }
            });
        } catch (e) {
            this._loading = false;
            console.error(`AI Workspace: prices: ${e.message}`);
        }
    }

    _showPrices({at, items}) {
        this._rows.destroy_all_children();
        for (const k of SHOWN) {
            const p = items[k];
            if (!p) continue;
            const row = new St.BoxLayout({style_class: 'aiw-desk-row'});
            row.add_child(label('', p.name, {x_expand: true}));
            if (p.percent) row.add_child(label('aiw-desk-small', `${p.percent > 0 ? '▲' : '▼'} ${Math.abs(p.percent)}%`));
            row.add_child(label('aiw-desk-price', p.toman.toLocaleString('en-US')));
            this._rows.add_child(row);
        }
        const time = new Date(at * 1000).toLocaleTimeString('en-GB', {hour: '2-digit', minute: '2-digit'}), old = Date.now() / 1000 - at > 86400;
        this._rows.add_child(label('aiw-desk-small', `tgju.org, ${old ? new Date(at * 1000).toLocaleDateString('en-GB', {day: 'numeric', month: 'long'}) : time}`));
        this._prices.card.visible = this._ext.conf.wprices === 'on';
        this._desk.arrange();
    }

    // ---- the music that plays
    _buildMusic() {
        this._music = this._card('');
        this._song = cut(label('aiw-desk-song'));
        this._music.box.insert_child_at_index(this._song, 0);
        const keys = new St.BoxLayout({style_class: 'aiw-desk-buttons'});
        const press = (name, about, run) => keys.add_child(icon(name, about, () => {
            if (this._player) run(this._player);
        }));
        press('media-skip-backward-symbolic', 'Back', p => p.previous());
        press('media-playback-pause-symbolic', 'Pause or play', p => p.playPause());
        press('media-skip-forward-symbolic', 'Next', p => p.next());
        this._play = keys.get_child_at_index(1).child;
        this._music.box.add_child(keys);
        cut(this._music.name);
    }

    _showMusic() {
        const all = [...Main.panel.statusArea.dateMenu?._messageList?._mediaSection?._players?.values() ?? []].filter(p => p._playerProxy && p.trackTitle);
        const p = this._player = this._ext.conf.wmusic === 'on' ? all.find(x => x.status === 'Playing') ?? all[0] ?? null : null;
        if (this._music.card.visible !== !!p) {
            this._music.card.visible = !!p;
            this._desk.arrange();
        }
        if (!p) return;
        const set = (l, text) => l.text !== text && (l.text = text);
        set(this._song, p.trackTitle);
        set(this._music.name, p.trackArtists?.join(', ') || 'Playing');
        const face = p.status === 'Playing' ? 'media-playback-pause-symbolic' : 'media-playback-start-symbolic';
        if (this._play.icon_name !== face) this._play.icon_name = face;
    }

    // every second, with the clock; only what changed is drawn
    second() {
        this._showMusic();
    }

    // ---- your own photos, from the Pictures folder; a click shows the next one
    _buildPhoto() {
        const button = new St.Button({can_focus: true, accessible_name: 'The next photo'});
        this._picture = new St.Widget({style_class: 'aiw-desk-photo', width: PHOTO_W, height: PHOTO_H});
        button.child = this._picture;
        button.connect('clicked', () => this._nextPhoto());
        this._photo = {card: new St.Bin({style_class: 'aiw-desk-card', child: hint(button, 'The next photo, from your Pictures folder'), x_expand: true, reactive: true, visible: false})};
        this._desk.addCard(this._photo.card);
    }

    _nextPhoto() {
        this._photoAt = Date.now();
        if (this._files?.length) {
            this._loadPhoto(this._files[Math.floor(Math.random() * this._files.length)]);
            return;
        }
        const top = GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_PICTURES) ?? GLib.build_filenamev([GLib.get_home_dir(), 'Pictures']);
        this._files = [];
        if (top === GLib.get_home_dir()) return;
        const look = (dir, deep) => dir.enumerate_children_async('standard::name,standard::type,standard::is-hidden', Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, GLib.PRIORITY_LOW, this._cancel, (d, res) => {
            let all;
            try {
                all = d.enumerate_children_finish(res);
            } catch {
                return;
            }
            all.next_files_async(1000, GLib.PRIORITY_LOW, this._cancel, (_a, got) => {
                try {
                    const first = !this._files?.length;
                    for (const i of all.next_files_finish(got)) {
                        if (i.get_is_hidden() || /^screenshots?$/i.test(i.get_name())) continue;
                        if (i.get_file_type() === Gio.FileType.DIRECTORY && deep) look(d.get_child(i.get_name()), deep - 1);
                        else if (PHOTOS.test(i.get_name())) this._files?.push(d.get_child(i.get_name()));
                    }
                    if (first && this._files?.length) this._nextPhoto();
                } catch {}
            });
        });
        look(Gio.File.new_for_path(top), 2);
    }

    _loadPhoto(file) {
        const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor, side = 640 * scale;
        file.read_async(GLib.PRIORITY_LOW, this._cancel, (f, res) => {
            try {
                GdkPixbuf.Pixbuf.new_from_stream_at_scale_async(f.read_finish(res), side, side, true, this._cancel, (_p, got) => {
                    try {
                        let p = GdkPixbuf.Pixbuf.new_from_stream_finish(got);
                        p = p.apply_embedded_orientation() ?? p;
                        // the middle of it, in the card's shape
                        const w = p.get_width(), h = p.get_height(), want = PHOTO_W / PHOTO_H, cw = Math.min(w, Math.floor(h * want)), ch = Math.min(h, Math.floor(w / want));
                        p = p.new_subpixbuf(Math.floor((w - cw) / 2), Math.floor((h - ch) / 3), cw, ch).copy();
                        const content = St.ImageContent.new_with_preferred_size(cw, ch);
                        content.set_bytes(p.read_pixel_bytes(), p.get_has_alpha() ? Cogl.PixelFormat.RGBA_8888 : Cogl.PixelFormat.RGB_888, cw, ch, p.get_rowstride());
                        this._picture.content = content;
                        this._photo.card.visible = this._ext.conf.wphoto === 'on';
                        this._desk.arrange();
                    } catch {
                        this._files = this._files?.filter(o => o !== file);
                    }
                });
            } catch {
                this._files = this._files?.filter(o => o !== file);
            }
        });
    }

    destroy() {
        this._cancel.cancel();
    }
}
