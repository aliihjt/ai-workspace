// Player: the music and videos on this PC, in the look of 4lii OS. `aiw play [FILES]`, icon "Player".
// library.py finds the songs and reads their names and covers; GTK plays them. Shows itself to the desktop as a media
// player (MPRIS), so the media keys, the clock menu, the music widget and the lock screen work with it.
// What it remembers is in $DATA/player/state.json. Claude (`aiplayer`) only gets names of songs, after a click.

import System from 'system';

import Adw from 'gi://Adw?version=1';
import Gdk from 'gi://Gdk?version=4.0';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GioUnix from 'gi://GioUnix';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk?version=4.0';
import Pango from 'gi://Pango';

import {ask} from '../shell/claude@aiworkspace/ai.js';
import {readSettings} from '../shell/claude@aiworkspace/taste.js';
import {SpotifyPage} from './spotify.js';
import {long, parseSubs, parseWords, wordsAt} from './subs.js';

const HERE = GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]);
const DATA = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace', 'player']);
const CODECS = GLib.build_filenamev([DATA, 'codecs', 'libraries']);
const STATE = GLib.build_filenamev([DATA, 'state.json']);
const MUSIC = ['audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'audio/aac', 'audio/flac', 'audio/ogg', 'audio/x-vorbis+ogg', 'audio/x-opus+ogg', 'audio/opus', 'audio/x-wav', 'audio/vnd.wave'];
const FILMS = ['video/mp4', 'video/x-matroska', 'video/webm', 'video/quicktime', 'video/x-msvideo', 'video/mpeg', 'video/ogg', 'video/3gpp'];
const PAGES = [['songs', 'Songs', 'audio-x-generic-symbolic'], ['albums', 'Albums', 'media-optical-symbolic'],
    ['liked', 'Liked', 'emote-love-symbolic'], ['videos', 'Videos', 'video-x-generic-symbolic'], ['spotify', 'Spotify', 'audio-speakers-symbolic']];
const CSS = `
.player-bar { padding: 8px 14px; border-top: 1px solid alpha(currentColor, 0.08); }
.player-cover { border-radius: 10px; }
.player-cover-none { border-radius: 10px; background: alpha(@accent_bg_color, 0.22); color: mix(@accent_bg_color, @window_fg_color, 0.4); }
.player-big { border-radius: 22px; }
.player-now { color: mix(@accent_bg_color, @window_fg_color, 0.4); font-weight: bold; }
.player-play { min-width: 44px; min-height: 44px; border-radius: 999px; padding: 0; }
.player-film { background: black; }
.player-over { background: alpha(black, 0.62); color: white; border-radius: 18px; padding: 8px 14px; margin: 14px; }
.player-over button, .player-over scale, .player-over label, .player-over menubutton { color: white; }
.player-subs { background: alpha(black, 0.55); color: white; border-radius: 10px; padding: 6px 14px; font-size: 21px; font-weight: 600; }
.player-line { font-size: 19px; font-weight: 600; }
.player-grid > child { border-radius: 16px; padding: 10px; }
`;

const read = path => {
    try {
        return new TextDecoder().decode(GLib.file_get_contents(path)[1]);
    } catch {
        return '';
    }
};
const clear = box => {
    for (let c = box.get_first_child(); c; c = box.get_first_child()) box.remove(c);
};
const label = (text, css = [], more = {}) => new Gtk.Label({label: text, xalign: 0, halign: more.xalign === 0.5 ? Gtk.Align.CENTER : Gtk.Align.START, ellipsize: Pango.EllipsizeMode.END, css_classes: css, ...more});

const Item = GObject.registerClass(class PlayerItem extends GObject.Object {
    constructor(info) {
        super();
        this.info = info;
    }
});

// covers are read once in the size they are shown in
const covers = new Map();
function cover(path, size) {
    const key = `${path}\n${size}`;
    if (path && !covers.has(key)) {
        try {
            covers.set(key, Gdk.Texture.new_for_pixbuf(GdkPixbuf.Pixbuf.new_from_file_at_scale(path, size * 2, size * 2, true)));  // sharp on a HiDPI screen
        } catch {
            covers.set(key, null);
        }
        if (covers.size > 600) covers.delete(covers.keys().next().value);
    }
    return covers.get(key) ?? null;
}

// a picture of a song, or a note on a tile in the theme's colour
class Cover {
    constructor(size, big = false) {
        this.size = size;
        this.widget = new Gtk.Stack({width_request: size, height_request: size, valign: Gtk.Align.CENTER, halign: Gtk.Align.CENTER, overflow: Gtk.Overflow.HIDDEN,
            css_classes: [big ? 'player-big' : 'player-cover']});
        this._picture = new Gtk.Image({pixel_size: size});  // a Gtk.Picture would ask for the size of the file
        this._none = new Gtk.Image({icon_name: 'audio-x-generic-symbolic', pixel_size: Math.round(size * 0.42), css_classes: ['player-cover-none']});
        this.widget.add_child(this._none);
        this.widget.add_child(this._picture);
    }

    set(path) {
        this.texture(cover(path, this.size));
    }

    texture(texture) {
        this._picture.set_from_paintable(texture);
        this.widget.visible_child = texture ? this._picture : this._none;
    }
}

const MPRIS = `<node><interface name="org.mpris.MediaPlayer2"><method name="Raise"/><method name="Quit"/>
<property name="CanQuit" type="b" access="read"/><property name="CanRaise" type="b" access="read"/><property name="HasTrackList" type="b" access="read"/>
<property name="Identity" type="s" access="read"/><property name="DesktopEntry" type="s" access="read"/>
<property name="SupportedUriSchemes" type="as" access="read"/><property name="SupportedMimeTypes" type="as" access="read"/></interface>
<interface name="org.mpris.MediaPlayer2.Player"><method name="Next"/><method name="Previous"/><method name="Pause"/><method name="PlayPause"/><method name="Stop"/><method name="Play"/>
<method name="Seek"><arg direction="in" name="Offset" type="x"/></method><method name="SetPosition"><arg direction="in" name="TrackId" type="o"/><arg direction="in" name="Position" type="x"/></method>
<method name="OpenUri"><arg direction="in" name="Uri" type="s"/></method><signal name="Seeked"><arg name="Position" type="x"/></signal>
<property name="PlaybackStatus" type="s" access="read"/><property name="LoopStatus" type="s" access="readwrite"/><property name="Rate" type="d" access="readwrite"/><property name="Shuffle" type="b" access="readwrite"/>
<property name="Metadata" type="a{sv}" access="read"/><property name="Volume" type="d" access="readwrite"/><property name="Position" type="x" access="read"/>
<property name="MinimumRate" type="d" access="read"/><property name="MaximumRate" type="d" access="read"/><property name="CanGoNext" type="b" access="read"/><property name="CanGoPrevious" type="b" access="read"/>
<property name="CanPlay" type="b" access="read"/><property name="CanPause" type="b" access="read"/><property name="CanSeek" type="b" access="read"/><property name="CanControl" type="b" access="read"/></interface></node>`;

class Player {
    constructor(app) {
        this.app = app;
        this.songs = [];
        this.videos = [];
        this.queue = [];
        this.at = -1;
        this.now = null;
        this.media = null;
        this.page = 'songs';
        this.state = {liked: [], shuffle: false, repeat: 'no', volume: 1, places: {}, last: null};
        try {
            const old = JSON.parse(read(STATE));
            for (const key of Object.keys(this.state)) if (typeof old[key] === typeof this.state[key] || key === 'last') this.state[key] = old[key];
        } catch {}
        this.liked = new Set(this.state.liked);
        this._build();
        this._remote();
        this.scan();
    }

    // ---------------------------------------------------------------- the window
    _build() {
        this.window = new Adw.ApplicationWindow({application: this.app, title: 'Player', default_width: 1040, default_height: 700, width_request: 410, height_request: 420});
        this.stack = new Gtk.Stack({transition_type: Gtk.StackTransitionType.CROSSFADE});
        this.stack.add_named(this._library(), 'library');
        this.stack.add_named(this._big(), 'now');
        this.stack.add_named(this._film(), 'film');
        this.toasts = new Adw.ToastOverlay({child: this.stack});
        this.window.content = this.toasts;
        const keys = new Gtk.EventControllerKey({propagation_phase: Gtk.PropagationPhase.CAPTURE});
        keys.connect('key-pressed', (_k, key) => this._key(key));
        this.window.add_controller(keys);
        const drop = Gtk.DropTarget.new(Gdk.FileList.$gtype, Gdk.DragAction.COPY);
        drop.connect('drop', (_d, list) => {
            this.open(list.get_files());
            return true;
        });
        this.window.add_controller(drop);
        this.window.connect('close-request', () => {
            this._remember();
            this.media?.pause();
            return false;
        });
    }

    _library() {
        const list = new Gtk.ListBox({css_classes: ['navigation-sidebar']});
        for (const [, title, icon] of PAGES) {
            const box = new Gtk.Box({spacing: 12, margin_top: 6, margin_bottom: 6});
            box.append(new Gtk.Image({icon_name: icon}));
            box.append(label(title));
            list.append(new Gtk.ListBoxRow({child: box}));
        }
        const side = new Adw.ToolbarView({content: list});
        side.add_top_bar(new Adw.HeaderBar({title_widget: new Adw.WindowTitle({title: 'Player'})}));

        this.search = new Gtk.SearchEntry({placeholder_text: 'Search', hexpand: true, max_width_chars: 28});
        this.search.connect('search-changed', () => this._fill());
        const header = new Adw.HeaderBar({title_widget: new Adw.Clamp({maximum_size: 380, child: this.search})});
        const menu = new Gio.Menu();
        menu.append('Open a file…', 'app.open-file');
        menu.append('Look for new songs and videos', 'app.scan');
        menu.append('Always open music and videos here', 'app.default');
        for (const [name, run] of [['open-file', () => this._choose()], ['scan', () => this.scan(true)], ['default', () => this._default()]]) {
            const action = new Gio.SimpleAction({name});
            action.connect('activate', run);
            this.app.add_action(action);
        }
        header.pack_end(new Gtk.MenuButton({icon_name: 'open-menu-symbolic', menu_model: menu, tooltip_text: 'More'}));
        this.shuffleAll = new Gtk.Button({icon_name: 'media-playlist-shuffle-symbolic', tooltip_text: 'Play these in a mixed order'});
        this.shuffleAll.connect('clicked', () => {
            this._setShuffle(true);
            this.play(this._shown, Math.floor(Math.random() * this._shown.length));
        });
        header.pack_start(this.shuffleAll);

        this.pages = new Gtk.Stack();
        this.pages.add_named(this._songList(), 'songs');
        this.pages.add_named(this._grid(170, true), 'albums');
        this.pages.add_named(this._grid(210, false), 'videos');
        this.spotify = new SpotifyPage({cover: new Cover(230, true), label, button: (...a) => this._button(...a), toast: t => this.toast(t), pause: () => this.toggle(false)});
        this.pages.add_named(this.spotify.widget, 'spotify');
        this.search.connect('activate', () => this.page === 'spotify' && this.search.text.trim() && this.spotify.search(this.search.text.trim()));
        this.empty = new Adw.StatusPage();
        this.pages.add_named(this.empty, 'empty');

        // words for Claude: shown while there is something in the search field
        this.claude = new Gtk.Button({visible: false, css_classes: ['flat'], margin_start: 12, margin_end: 12, margin_top: 6});
        const inside = new Gtk.Box({spacing: 10, halign: Gtk.Align.CENTER});
        inside.append(new Gtk.Image({icon_name: 'starred-symbolic'}));
        this.claudeWords = label('');
        inside.append(this.claudeWords);
        this.claude.child = inside;
        this.claude.connect('clicked', () => this._askClaude());

        this.said = new Adw.Banner({revealed: false, button_label: 'Show all'});
        this.said.connect('button-clicked', () => {
            this.picked = this.album = null;
            this.said.revealed = false;
            this._fill();
        });
        const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL});
        box.append(this.said);
        box.append(this.claude);
        this.pages.vexpand = true;
        box.append(this.pages);
        const main = new Adw.ToolbarView({content: box});
        main.add_top_bar(header);
        main.add_bottom_bar(this._bar());

        const split = new Adw.NavigationSplitView({min_sidebar_width: 170, max_sidebar_width: 210,
            sidebar: new Adw.NavigationPage({title: 'Player', child: side}), content: new Adw.NavigationPage({title: 'Songs', child: main})});
        const [medium, small] = [840, 620].map(w => new Adw.Breakpoint({condition: Adw.BreakpointCondition.parse(`max-width: ${w}sp`)}));
        medium.add_setter(this.extras, 'visible', false);
        small.add_setter(split, 'collapsed', true);
        small.add_setter(this.extras, 'visible', false);
        small.add_setter(this.barSeek, 'visible', false);  // it is in the big view, one click on the song away
        for (const b of [medium, small]) this.window.add_breakpoint(b);
        split.show_content = true;  // a small window starts with the songs, not with the list of pages
        list.connect('row-activated', (_l, row) => {
            this.show(PAGES[row.get_index()][0]);
            split.show_content = true;
        });
        this.list = list;
        return split;
    }

    _songList() {
        this.model = new Gio.ListStore({item_type: Item.$gtype});
        const factory = new Gtk.SignalListItemFactory();
        factory.connect('setup', (_f, item) => {
            const row = new Gtk.Box({spacing: 12, margin_top: 4, margin_bottom: 4});
            row.art = new Cover(42);
            row.append(row.art.widget);
            const words = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, valign: Gtk.Align.CENTER, hexpand: true});
            row.titleLabel = label('');
            row.aboutLabel = label('', ['caption', 'dim-label']);
            words.append(row.titleLabel);
            words.append(row.aboutLabel);
            row.append(words);
            row.heart = new Gtk.Button({css_classes: ['flat', 'circular'], valign: Gtk.Align.CENTER});
            row.heart.connect('clicked', () => this._like(row.song));
            row.append(row.heart);
            row.timeLabel = label('', ['numeric', 'dim-label'], {width_chars: 5, xalign: 1});
            row.append(row.timeLabel);
            item.child = row;
        });
        factory.connect('bind', (_f, item) => {
            const row = item.child, song = item.item.info;
            row.song = song;
            row.art.set(song.cover);
            row.titleLabel.label = song.title;
            row.aboutLabel.label = [song.artist, song.album].filter(Boolean).join(' · ') || 'No name in the file';
            row.timeLabel.label = song.seconds ? long(song.seconds) : '';
            this._mark(row);
            this.rows.add(row);
        });
        factory.connect('unbind', (_f, item) => this.rows.delete(item.child));
        this.rows = new Set();
        this.view = new Gtk.ListView({model: new Gtk.NoSelection({model: this.model}), factory, single_click_activate: true, css_classes: ['navigation-sidebar']});
        this.view.connect('activate', (_v, i) => this.play(this._shown, i));
        return new Gtk.ScrolledWindow({child: this.view, hscrollbar_policy: Gtk.PolicyType.NEVER});
    }

    _mark(row) {
        const song = row.song, playing = this.now?.path === song.path, liked = this.liked.has(song.path);
        row.titleLabel.css_classes = playing ? ['player-now'] : [];
        row.heart.icon_name = 'emote-love-symbolic';
        row.heart.opacity = liked ? 1 : 0.28;
        row.heart.css_classes = liked ? ['flat', 'circular', 'accent'] : ['flat', 'circular'];
        row.heart.tooltip_text = liked ? 'Not in Liked anymore' : 'Put it in Liked';
    }

    _grid(size, square) {
        const flow = new Gtk.FlowBox({css_classes: ['player-grid'], selection_mode: Gtk.SelectionMode.NONE, homogeneous: true, max_children_per_line: 8, min_children_per_line: 2,
            column_spacing: 6, row_spacing: 6, margin_start: 14, margin_end: 14, margin_top: 8, margin_bottom: 14, valign: Gtk.Align.START});
        flow.connect('child-activated', (_f, child) => child.run());
        flow.size = size;
        flow.square = square;
        this[square ? 'albumGrid' : 'videoGrid'] = flow;
        return new Gtk.ScrolledWindow({child: flow, hscrollbar_policy: Gtk.PolicyType.NEVER});
    }

    _tile(flow, picture, title, about, run) {
        const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 8, width_request: flow.size});
        box.append(picture);
        box.append(label(title, ['heading'], {max_width_chars: 16}));
        box.append(label(about, ['caption', 'dim-label'], {max_width_chars: 16}));
        const child = new Gtk.FlowBoxChild({child: box, tooltip_text: title});
        child.run = run;
        flow.append(child);
        return child;
    }

    _button(icon, hint, run, css = ['flat', 'circular']) {
        const button = new Gtk.Button({icon_name: icon, tooltip_text: hint, valign: Gtk.Align.CENTER, css_classes: css});
        button.connect('clicked', run);
        return button;
    }

    // previous, play, next; the same in the bar, the big view and over a video
    _controls() {
        const box = new Gtk.Box({spacing: 6, valign: Gtk.Align.CENTER, halign: Gtk.Align.CENTER});
        box.append(this._button('media-skip-backward-symbolic', 'The one before', () => this.previous()));
        const play = this._button('media-playback-start-symbolic', 'Play', () => this.toggle(), ['suggested-action', 'player-play']);
        this.plays.push(play);
        box.append(play);
        box.append(this._button('media-skip-forward-symbolic', 'The next one', () => this.next(true)));
        return box;
    }

    _seek() {
        const box = new Gtk.Box({spacing: 8, hexpand: true, valign: Gtk.Align.CENTER});
        const from = label('0:00', ['caption', 'numeric']), to = label('0:00', ['caption', 'numeric']);
        const scale = new Gtk.Scale({hexpand: true, adjustment: new Gtk.Adjustment({lower: 0, upper: 1, step_increment: 5, page_increment: 30})});
        scale.connect('change-value', (_s, _t, value) => {
            this.seek(value);
            return false;
        });
        box.append(from);
        box.append(scale);
        box.append(to);
        this.seeks.push({from, to, scale});
        return box;
    }

    _bar() {
        this.plays = [];
        this.seeks = [];
        this.bar = new Gtk.Box({spacing: 14, css_classes: ['player-bar'], visible: false});
        const song = new Gtk.Box({spacing: 10});
        this.barCover = new Cover(48);
        song.append(this.barCover.widget);
        const words = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, valign: Gtk.Align.CENTER});
        this.barTitle = label('', ['heading'], {width_chars: 14, max_width_chars: 20});
        this.barArtist = label('', ['caption', 'dim-label'], {width_chars: 14, max_width_chars: 20});
        words.append(this.barTitle);
        words.append(this.barArtist);
        song.append(words);
        const open = new Gtk.Button({child: song, css_classes: ['flat'], tooltip_text: 'Show it big'});
        open.connect('clicked', () => this.stack.set_visible_child_name(this.now?.video ? 'film' : 'now'));
        this.bar.append(open);
        this.bar.append(this._controls());
        this.barSeek = this._seek();
        this.bar.append(this.barSeek);
        this.extras = new Gtk.Box({valign: Gtk.Align.CENTER});
        this.shuffle = new Gtk.ToggleButton({icon_name: 'media-playlist-shuffle-symbolic', tooltip_text: 'Mixed order', css_classes: ['flat', 'circular'], active: this.state.shuffle});
        this.shuffle.connect('toggled', () => this._setShuffle(this.shuffle.active));
        this.repeat = this._button('media-playlist-repeat-symbolic', '', () => this._setRepeat({no: 'all', all: 'one', one: 'no'}[this.state.repeat]));
        this.volume = new Gtk.VolumeButton({value: this.state.volume, tooltip_text: 'How loud', valign: Gtk.Align.CENTER});
        this.volume.connect('value-changed', (_v, value) => {
            this.state.volume = value;
            if (this.media) this.media.volume = value ** 3;
            this._tell('Volume');
        });
        for (const part of [this.shuffle, this.repeat, this.volume]) this.extras.append(part);
        this.bar.append(this.extras);
        this._setRepeat(this.state.repeat);
        return this.bar;
    }

    _back() {
        return this._button('go-previous-symbolic', 'Back to the list', () => this._leave());
    }

    _big() {
        const header = new Adw.HeaderBar({title_widget: new Adw.WindowTitle({title: 'Playing now'})});
        header.pack_start(this._back());
        this.bigHeart = this._button('emote-love-symbolic', 'Put it in Liked', () => this.now && this._like(this.now));
        header.pack_end(this.bigHeart);
        const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 18, valign: Gtk.Align.CENTER, margin_start: 24, margin_end: 24, margin_top: 12, margin_bottom: 24});
        this.bigCover = new Cover(320, true);
        this.bigTitle = label('', ['title-1'], {xalign: 0.5});
        this.bigArtist = label('', ['dim-label'], {xalign: 0.5});
        this.bigLine = label('', ['player-line', 'accent'], {xalign: 0.5, wrap: true, lines: 2, justify: Gtk.Justification.CENTER, visible: false});
        for (const part of [this.bigCover.widget, this.bigTitle, this.bigArtist, this.bigLine, new Adw.Clamp({maximum_size: 520, child: this._seek()}), this._controls()]) box.append(part);
        const view = new Adw.ToolbarView({content: new Gtk.ScrolledWindow({child: box, hscrollbar_policy: Gtk.PolicyType.NEVER})});
        view.add_top_bar(header);
        return view;
    }

    _film() {
        this.screen = new Gtk.Picture({content_fit: Gtk.ContentFit.CONTAIN, hexpand: true, vexpand: true, css_classes: ['player-film']});
        const over = new Gtk.Overlay({child: this.screen, css_classes: ['player-film']});
        this.subs = label('', ['player-subs'], {xalign: 0.5, justify: Gtk.Justification.CENTER, wrap: true, ellipsize: Pango.EllipsizeMode.NONE, halign: Gtk.Align.CENTER, valign: Gtk.Align.END,
            margin_bottom: 92, visible: false, can_target: false});
        over.add_overlay(this.subs);
        const top = new Gtk.Box({spacing: 10, css_classes: ['player-over'], valign: Gtk.Align.START});
        top.append(this._back());
        this.filmTitle = label('', ['heading'], {hexpand: true});
        top.append(this.filmTitle);
        this.subsButton = this._button('media-view-subtitles-symbolic', 'Choose subtitles', () => this._subsMenu());
        top.append(this.subsButton);
        this.full = this._button('view-fullscreen-symbolic', 'Whole screen', () => this._fullscreen());
        top.append(this.full);
        top.append(new Gtk.WindowControls({side: Gtk.PackType.END, valign: Gtk.Align.CENTER}));
        const bottom = new Gtk.Box({spacing: 12, css_classes: ['player-over'], valign: Gtk.Align.END});
        bottom.append(this._controls());
        bottom.append(this._seek());
        this.over = [top, bottom].map(child => new Gtk.Revealer({child, reveal_child: true, transition_type: Gtk.RevealerTransitionType.CROSSFADE,
            valign: child.valign}));
        this.over.forEach(r => over.add_overlay(r));
        const motion = new Gtk.EventControllerMotion();
        motion.connect('motion', (_m, x, y) => {
            if (Math.abs(x - (this._x ?? 0)) + Math.abs(y - (this._y ?? 0)) < 2) return;  // a new picture under a still pointer
            [this._x, this._y] = [x, y];
            this._controlsShown();
        });
        over.add_controller(motion);
        const click = new Gtk.GestureClick();
        click.connect('released', (_c, times) => times === 2 ? this._fullscreen() : this.toggle());
        this.screen.add_controller(click);
        return over;
    }

    _controlsShown() {
        this.over.forEach(r => (r.reveal_child = true));
        this.screen.cursor = null;
        if (this._hide) GLib.source_remove(this._hide);
        this._hide = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 2600, () => {
            this._hide = 0;
            if (this.media?.playing && this.stack.visible_child_name === 'film') {
                this.over.forEach(r => (r.reveal_child = false));
                this.screen.cursor = Gdk.Cursor.new_from_name('none', null);
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    _fullscreen(on = !this.window.fullscreened) {
        if (on) this.window.fullscreen();
        else this.window.unfullscreen();
        this.full.icon_name = on ? 'view-restore-symbolic' : 'view-fullscreen-symbolic';
        this.full.tooltip_text = on ? 'Back to a window' : 'Whole screen';
    }

    _leave() {
        if (this.window.fullscreened) this._fullscreen(false);
        this.stack.set_visible_child_name('library');
        if (this.now?.video) this.media?.pause();
    }

    _key(key) {
        const typing = this.search.has_focus || this.window.focus_widget instanceof Gtk.Text;
        if (key === Gdk.KEY_Escape) {
            if (this.window.fullscreened) this._fullscreen(false);
            else if (this.stack.visible_child_name !== 'library') this._leave();
            else return false;
            return true;
        }
        if (typing || !this.media) return false;
        const film = this.stack.visible_child_name !== 'library';
        if (key === Gdk.KEY_space) this.toggle();
        else if (film && [Gdk.KEY_Left, Gdk.KEY_Right].includes(key)) this.seek(this.media.timestamp / 1e6 + (key === Gdk.KEY_Left ? -10 : 10));
        else if (film && [Gdk.KEY_Up, Gdk.KEY_Down].includes(key)) this.volume.value = Math.max(0, Math.min(1, this.volume.value + (key === Gdk.KEY_Up ? 0.05 : -0.05)));
        else if (this.now?.video && key === Gdk.KEY_f) this._fullscreen();
        else return false;
        if (film && this.now?.video) this._controlsShown();
        return true;
    }

    // ---------------------------------------------------------------- the library
    scan(asked = false) {
        const p = Gio.Subprocess.new(['python3', '-I', GLib.build_filenamev([HERE, 'library.py']), 'scan'], Gio.SubprocessFlags.STDOUT_PIPE);
        p.communicate_utf8_async(null, null, (_p, res) => {
            try {
                const got = JSON.parse(p.communicate_utf8_finish(res)[1]);
                const by = key => (a, b) => a[key].localeCompare(b[key]);
                this.songs = got.songs.sort(by('title'));
                this.videos = got.videos.map(v => ({...v, video: true})).sort(by('title'));
                this.ready = true;
                if (asked) this.toast(`${this.songs.length} songs and ${this.videos.length} videos`);
            } catch (e) {
                logError(e);
                this.toast('The songs could not be read');
            }
            this._fill();
            this._resume();
        });
        if (!this.ready) this._fill();
    }

    show(page) {
        this.page = page;
        this.list.select_row(this.list.get_row_at_index(PAGES.findIndex(p => p[0] === page)));
        this.album = null;
        this.picked = null;
        this.said.revealed = false;
        this.search.text = '';
        this.search.placeholder_text = page === 'spotify' ? 'Search in Spotify' : 'Search';
        if (page === 'spotify') this.spotify.look();
        this._fill();
    }

    _fill() {
        const words = this.search.text.trim().toLowerCase().split(/\s+/).filter(Boolean);
        const fits = s => words.every(w => `${s.title} ${s.artist ?? ''} ${s.album ?? ''} ${s.folder ?? ''}`.toLowerCase().includes(w));
        this.list.select_row(this.list.get_row_at_index(PAGES.findIndex(p => p[0] === this.page)));
        if (this.page === 'spotify') {
            this.claude.visible = this.shuffleAll.sensitive = false;
            this.pages.visible_child_name = 'spotify';
            return;
        }
        const pick = this.picked;
        const songs = (pick ?? (this.album ? this.album.songs : this.page === 'liked' ? this.songs.filter(s => this.liked.has(s.path)) : this.songs)).filter(fits);
        const videos = this.videos.filter(fits);
        this._shown = this.page === 'videos' ? videos : songs;
        this.shuffleAll.sensitive = this._shown.length > 1 && this.page !== 'videos';
        const conf = readSettings();
        this.claude.visible = conf.enabled === 'on' && conf.aiplayer === 'on' && words.length > 1 && this.page !== 'videos' && this.songs.length > 4 && !this._asking;
        this.claudeWords.label = `Make a list with Claude: “${this.search.text.trim()}”`;
        let page = this.page === 'videos' ? 'videos' : this.page === 'albums' && !this.album && !pick ? 'albums' : 'songs';
        if (page === 'albums') page = this._albums(fits) ? 'albums' : 'empty';
        else if (page === 'videos') this._videos(videos);
        else this.model.splice(0, this.model.get_n_items(), songs.map(s => new Item(s)));
        if (!this._shown.length || page === 'empty') {
            page = 'empty';
            const [title, description] = !this.ready ? ['Looking for your music…', ''] : words.length ? ['Nothing with this name', 'Try fewer words.']
                : this.page === 'liked' ? ['Nothing liked yet', 'Click the heart next to a song.'] : this.page === 'albums' && this.songs.length ? ['No albums', 'Your songs have no album in their files.']
                    : [this.page === 'videos' ? 'No videos here' : 'No songs here', 'Put them in your Music, Videos or Downloads folder, or drop a file on this window.'];
            Object.assign(this.empty, {title, description, icon_name: PAGES.find(p => p[0] === this.page)[2]});
        }
        this.pages.visible_child_name = page;
    }

    _albums(fits) {
        const albums = new Map();
        for (const s of this.songs) {
            if (!s.album) continue;
            const key = s.album.toLowerCase();
            if (!albums.has(key)) albums.set(key, {title: s.album, songs: []});
            albums.get(key).songs.push(s);
        }
        clear(this.albumGrid);
        const all = [...albums.values()].filter(a => a.songs.some(fits)).sort((a, b) => a.title.localeCompare(b.title));
        for (const album of all) {
            album.songs.sort((a, b) => a.track - b.track || a.title.localeCompare(b.title));
            const picture = new Cover(this.albumGrid.size);
            picture.set(album.songs.find(s => s.cover)?.cover);
            const artists = new Set(album.songs.map(s => s.artist).filter(Boolean));
            this._tile(this.albumGrid, picture.widget, album.title, artists.size > 2 ? 'Different artists' : [...artists].join(', ') || `${album.songs.length} songs`, () => {
                this.album = album;
                this.search.text = '';
                this.said.title = album.title;
                this.said.button_label = 'All albums';
                this.said.revealed = true;
                this._fill();
            });
        }
        return all.length;
    }

    _videos(videos) {
        clear(this.videoGrid);
        videos.forEach((video, i) => {
            const picture = new Gtk.Picture({content_fit: Gtk.ContentFit.COVER, width_request: 210, height_request: 118, css_classes: ['player-cover', 'player-cover-none'], overflow: Gtk.Overflow.HIDDEN, can_shrink: true});
            const icon = new Gtk.Image({icon_name: 'video-x-generic-symbolic', pixel_size: 44, css_classes: ['player-cover-none'], height_request: 118});
            const stack = new Gtk.Stack();
            stack.add_child(icon);
            stack.add_child(picture);
            const place = this.state.places[video.path];
            this._tile(this.videoGrid, stack, video.title, place ? `Go on at ${long(place)}` : video.folder ?? '', () => this.play(videos, i));
            this._thumbnail(video, texture => {
                picture.paintable = texture;
                stack.visible_child = picture;
            });
        });
    }

    // the small picture Files made of it; without one FFmpeg from "Ready to post" makes it, when that is here
    _thumbnail(video, done) {
        const file = Gio.File.new_for_path(video.path);
        file.query_info_async('thumbnail::path', Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_LOW, null, (_f, res) => {
            let path = null;
            try {
                path = file.query_info_finish(res).get_attribute_byte_string('thumbnail::path');
            } catch {}
            const show = from => {
                try {
                    done(Gdk.Texture.new_from_filename(from));
                    return true;
                } catch {
                    return false;
                }
            };
            if (path && show(path)) return;
            const own = GLib.build_filenamev([DATA, 'films', `${GLib.compute_checksum_for_string(GLib.ChecksumType.SHA256, `${video.path}${video.stamp}`, -1).slice(0, 32)}.jpg`]);
            if (show(own)) return;
            const ffmpeg = GLib.find_program_in_path('ffmpegthumbnailer') ?? '/usr/bin/totem-video-thumbnailer';
            if (!GLib.file_test(ffmpeg, GLib.FileTest.IS_EXECUTABLE)) return;
            GLib.mkdir_with_parents(GLib.path_get_dirname(own), 0o700);
            const args = ffmpeg.endsWith('totem-video-thumbnailer') ? [ffmpeg, '-s', '420', file.get_uri(), own] : [ffmpeg, '-s', '420', '-i', video.path, '-o', own];
            this._making = (this._making ?? Promise.resolve()).then(() => new Promise(next => {  // one at a time
                try {
                    const p = Gio.Subprocess.new(args, Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE);
                    p.wait_async(null, () => {
                        show(own);
                        next();
                    });
                } catch {
                    next();
                }
            }));
        });
    }

    _like(song) {
        if (this.liked.has(song.path)) this.liked.delete(song.path);
        else this.liked.add(song.path);
        this.rows.forEach(r => this._mark(r));
        this._labels();
        this._save();
    }

    // ---------------------------------------------------------------- Claude
    _askClaude() {
        const wish = this.search.text.trim();
        const songs = this.songs.slice(0, 1500);
        this._asking = true;
        this.claude.visible = false;
        this.said.title = 'Claude is choosing…';
        this.said.button_label = '';
        this.said.revealed = true;
        ask('songs', {wish, songs: songs.map(s => [s.title, s.artist, s.album]), liked: songs.map((s, i) => this.liked.has(s.path) ? i : -1).filter(i => i >= 0)}, (got, error) => {
            this._asking = false;
            this.said.button_label = 'Show all';
            if (got) {
                this.picked = got.picks.map(i => songs[i]);
                this.said.title = got.name;
                this.page = 'songs';
                this.search.text = '';
            } else {
                this.said.title = error;
            }
            this._fill();
        });
    }

    // ---------------------------------------------------------------- playing
    open(files) {
        const paths = files.map(f => f.get_path()).filter(Boolean);
        if (!paths.length) return;
        const known = new Map([...this.songs, ...this.videos].map(s => [s.path, s]));
        const list = paths.map(path => {
            const type = Gio.content_type_guess(path, null)[0];
            const name = GLib.path_get_basename(path).replace(/\.[^.]+$/, '');
            return known.get(path) ?? {path, title: name, artist: '', album: '', cover: '', seconds: 0, video: type.startsWith('video/')};
        });
        this.asked = true;
        this.play(list, 0);
        this.window.present();
    }

    play(list, i) {
        if (!list?.length) return;
        this.queue = [...list];
        this.at = i;
        this.order = null;
        this._start();
    }

    _start(play = true, from = 0) {
        const item = this.queue[this.at];
        if (!item) return;
        this._remember();
        this._stopMedia();
        this.now = item;
        const media = Gtk.MediaFile.new_for_filename(item.path);
        this.media = media;
        this._ids = [
            media.connect('notify::playing', () => this._playing()),
            media.connect('notify::timestamp', () => this._time()),
            media.connect('notify::duration', () => {
                this._time(true);
                this._tell('Metadata');
            }),
            media.connect('notify::ended', () => media.ended && this._ended()),
            media.connect('notify::error', () => media.error && this._broken(media.error)),
        ];
        media.volume = this.state.volume ** 3;  // as loud as it looks
        this.screen.paintable = item.video ? media : null;
        const start = from || (item.video ? this.state.places[item.path] ?? 0 : 0);
        if (start) {
            const go = () => {
                if (this.media !== media || !media.prepared) return;
                if (start < media.duration / 1e6 - 5) media.seek(start * 1e6);
            };
            if (media.prepared) go();
            else this._ids.push(media.connect('notify::prepared', go));
        }
        this._loadWords();
        this._wanted = play;
        if (play) media.play();
        this.bar.visible = true;
        if (item.video) {
            this.stack.set_visible_child_name('film');
            this._controlsShown();
        } else if (this.stack.visible_child_name === 'film') {
            this._leave();
        }
        this._labels();
        this._time(true);
        this._playing();
        this.rows.forEach(r => this._mark(r));
        this._tell('Metadata');
        if (play && !item.video) this._save();
    }

    _stopMedia() {
        if (!this.media) return;
        this._ids.forEach(id => this.media.disconnect(id));
        this.media.pause();
        this.media.clear?.();
        this.media = null;
    }

    toggle(play = !this.media?.playing) {
        if (!this.media) return;
        this._wanted ||= play;
        if (play && this.media.error) {
            this._broken(this.media.error);
            return;
        }
        if (play && this.media.ended) this.media.seek(0);
        if (play) this.media.play();
        else this.media.pause();
    }

    seek(seconds) {
        if (!this.media) return;
        const at = Math.max(0, Math.min(seconds, this.media.duration / 1e6 || seconds));
        this.media.seek(at * 1e6);
        this._mpris?.[1].emit_signal('Seeked', new GLib.Variant('(x)', [Math.round(at * 1e6)]));
    }

    _step(by) {
        const n = this.queue.length;
        if (!this.state.shuffle || n < 3) return this.at + by;
        if (!this.order || this.order.length !== n) {  // mixed once, so "the one before" is really the one before
            this.order = this.queue.map((_q, i) => i).filter(i => i !== this.at);
            for (let i = this.order.length - 1; i > 0; i--) {
                const j = Math.floor(Math.random() * (i + 1));
                [this.order[i], this.order[j]] = [this.order[j], this.order[i]];
            }
            this.order.unshift(this.at);
        }
        const k = this.order.indexOf(this.at) + by;
        return k < 0 ? -1 : k >= n ? n : this.order[k];
    }

    next(asked = false) {
        let i = this._step(1);
        if (i >= this.queue.length) {
            if (this.state.repeat !== 'all' && !asked) return;
            i = this.state.shuffle && this.order ? this.order[0] : 0;
        }
        this.at = i;
        this._start();
    }

    previous() {
        const i = this._step(-1);
        if (this.media && this.media.timestamp > 4e6 || i < 0) {
            this.seek(0);
            return;
        }
        this.at = i;
        this._start();
    }

    _ended() {
        delete this.state.places[this.now.path];
        if (this.state.repeat === 'one') {
            this.media.seek(0);
            this.media.play();
        } else if (!this.now.video || this.state.repeat === 'all') {
            this.next();
        } else {
            this._controlsShown();
        }
    }

    _broken(error) {
        if (!this._wanted) return;  // the song from last time, not asked for yet
        const {path, title} = this.now;
        print(`Player: ${path}: ${error.message}`);
        if (/missing a plug-in|missing decoder|no suitable plugins/i.test(error.message) && !GLib.file_test(CODECS, GLib.FileTest.EXISTS)) {
            this._missing(title, path);
            return;
        }
        const toast = new Adw.Toast({title: `“${GLib.markup_escape_text(title, -1)}” can’t be played here`, button_label: 'Open in another app', timeout: 12});
        toast.connect('button-clicked', () => {
            const launcher = new Gtk.FileLauncher({file: Gio.File.new_for_path(path)});
            launcher.always_ask = true;
            launcher.launch(this.window, null, null);
        });
        this.toasts.add_toast(toast);
        if (this.now.video) this._leave();
    }

    // the system has no decoder for this kind: one click gets it, for this user only
    _missing(title, path) {
        if (this._getting) return;
        const toast = new Adw.Toast({title: `“${GLib.markup_escape_text(title, -1)}” needs a part this PC doesn’t have yet`, button_label: 'Get it', timeout: 0});
        toast.connect('button-clicked', () => {
            this._getting = true;
            this.toast('Getting it… this takes a minute');
            const p = Gio.Subprocess.new(['python3', '-I', GLib.build_filenamev([HERE, 'codecs.py']), 'get'], Gio.SubprocessFlags.STDOUT_PIPE);
            p.communicate_utf8_async(null, null, (_p, res) => {
                this._getting = false;
                let got = null;
                try {
                    got = JSON.parse(p.communicate_utf8_finish(res)[1]);
                } catch {}
                if (!got?.ok) {
                    this.toast(got?.error ?? 'That did not work. Try again in a moment.');
                    return;
                }
                // GStreamer looks for its parts only when an app starts: Player starts again, with this song
                this._remember();
                Gio.Subprocess.new(['sh', '-c', 'sleep 1; exec "$HOME/.local/bin/aiw" play "$1"', 'sh', path], Gio.SubprocessFlags.NONE);
                this.window.close();
            });
        });
        this.toasts.add_toast(toast);
    }

    // ---------------------------------------------------------------- subtitles and song words
    _loadWords(path = null) {
        const {path: from, video} = this.now, base = from.replace(/\.[^./]+$/, '');
        this.lines = [];
        const looks = path ? [path] : video ? ['.srt', '.vtt', '.fa.srt', '.en.srt', '.fa.vtt', '.en.vtt'].map(e => base + e) : [`${base}.lrc`];
        for (const file of looks) {
            if (!GLib.file_test(file, GLib.FileTest.EXISTS)) continue;
            const raw = GLib.file_get_contents(file)[1];
            let text;
            try {
                text = new TextDecoder('utf-8', {fatal: true}).decode(raw);
            } catch {
                text = new TextDecoder('windows-1256').decode(raw);  // most older Persian subtitles
            }
            this.lines = file.endsWith('.lrc') ? parseWords(text) : parseSubs(text);
            break;
        }
        this.subs.visible = false;
        this.bigLine.visible = !video && this.lines.length > 0;
        this.subsButton.opacity = this.lines.length ? 1 : 0.6;
        this.subsButton.tooltip_text = this.lines.length ? 'Subtitles are on. Click to switch them off' : 'Choose subtitles';
    }

    _subsMenu() {
        if (this.lines.length) {
            this.lines = [];
            this.subs.visible = false;
            this.subsButton.opacity = 0.6;
            this.subsButton.tooltip_text = 'Choose subtitles';
            return;
        }
        this._chooseFile('Subtitles', ['*.srt', '*.vtt'], path => {
            this._loadWords(path);
            if (!this.lines.length) this.toast('There are no subtitles in this file');
        }, Gio.File.new_for_path(GLib.path_get_dirname(this.now.path)));
    }

    _chooseFile(title, patterns, done, folder = null) {
        const filter = new Gtk.FileFilter({name: title});
        patterns.forEach(p => (p.includes('/') ? filter.add_mime_type(p) : filter.add_pattern(p)));
        const filters = new Gio.ListStore({item_type: Gtk.FileFilter.$gtype});
        filters.append(filter);
        const dialog = new Gtk.FileDialog({title, filters, initial_folder: folder});
        dialog.open(this.window, null, (_d, res) => {
            try {
                done(dialog.open_finish(res).get_path());
            } catch {}  // closed without a choice
        });
    }

    _choose() {
        this._chooseFile('Music and videos', ['audio/*', 'video/*'], path => path && this.open([Gio.File.new_for_path(path)]));
    }

    _default() {
        const app = GioUnix.DesktopAppInfo.new('aiworkspace-player.desktop');
        if (!app) return;
        for (const type of [...MUSIC, ...FILMS]) app.set_as_default_for_type(type);
        this.toast('Your music and videos open here from now on');
    }

    toast(title) {
        this.toasts.add_toast(new Adw.Toast({title}));
    }

    // ---------------------------------------------------------------- what is shown
    _labels() {
        const s = this.now;
        if (!s) return;
        const about = [s.artist, s.album].filter(Boolean).join(' · ');
        this.barCover.set(s.cover);
        this.bigCover.set(s.cover);
        this.barTitle.label = this.bigTitle.label = this.filmTitle.label = s.title;
        this.barArtist.label = s.video ? 'Video' : s.artist || 'Unknown artist';
        this.bigArtist.label = about || 'Unknown artist';
        const liked = this.liked.has(s.path);
        this.bigHeart.css_classes = liked ? ['flat', 'circular', 'accent'] : ['flat', 'circular'];
        this.bigHeart.tooltip_text = liked ? 'Not in Liked anymore' : 'Put it in Liked';
        this.window.title = `${s.title} · Player`;
    }

    _playing() {
        const on = !!this.media?.playing;
        for (const b of this.plays) {
            b.icon_name = on ? 'media-playback-pause-symbolic' : 'media-playback-start-symbolic';
            b.tooltip_text = on ? 'Pause' : 'Play';
        }
        if (!on && this.now?.video) this._controlsShown();
        // the screen stays on while a video plays
        if (on && this.now?.video && !this._awake) {
            this._awake = this.app.inhibit(this.window, Gtk.ApplicationInhibitFlags.IDLE, 'A video is playing');
        } else if (this._awake && !(on && this.now?.video)) {
            this.app.uninhibit(this._awake);
            this._awake = 0;
        }
        if (on) this.spotify.pauseIt();
        this._tell('PlaybackStatus');
        if (!on) this._remember();
    }

    // GTK tells the time with each picture: the slider moves four times a second at most, and only where it is seen
    _time(force = false) {
        const m = this.media;
        if (!m) return;
        const now = m.timestamp / 1e6, all = m.duration / 1e6 || this.now.seconds || 0;
        if (!force && Math.abs(now - (this._told ?? -1)) < 0.25) return;
        this._told = now;
        if (this.lines?.length) {
            const words = wordsAt(this.lines, now), where = this.now.video ? this.subs : this.bigLine;
            if (where.label !== words) where.label = words;
            if (this.now.video) this.subs.visible = !!words;
        }
        for (const {from, to, scale} of this.seeks) {
            if (!force && !scale.get_mapped()) continue;
            scale.adjustment.upper = Math.max(1, all);
            scale.adjustment.value = now;
            from.label = long(now);
            to.label = long(all);
        }
    }

    _setShuffle(on) {
        this.state.shuffle = on;
        this.order = null;
        if (this.shuffle.active !== on) this.shuffle.active = on;
        this._tell('Shuffle');
    }

    _setRepeat(how) {
        this.state.repeat = ['no', 'all', 'one'].includes(how) ? how : 'no';
        this.repeat.icon_name = this.state.repeat === 'one' ? 'media-playlist-repeat-song-symbolic' : 'media-playlist-repeat-symbolic';
        this.repeat.opacity = this.state.repeat === 'no' ? 0.55 : 1;
        this.repeat.css_classes = this.state.repeat === 'no' ? ['flat', 'circular'] : ['flat', 'circular', 'accent'];
        this.repeat.tooltip_text = {no: 'Again: off', all: 'Again: the whole list', one: 'Again: this one'}[this.state.repeat];
        this._tell('LoopStatus');
    }

    // ---------------------------------------------------------------- remembering
    _remember() {
        if (!this.media || !this.now) return;
        const at = this.media.timestamp / 1e6, all = this.media.duration / 1e6;
        if (this.now.video) {
            if (at > 30 && at < all * 0.96) this.state.places[this.now.path] = Math.round(at);
            else if (at > 30) delete this.state.places[this.now.path];
            const old = Object.keys(this.state.places);
            old.slice(0, Math.max(0, old.length - 200)).forEach(p => delete this.state.places[p]);
        } else {
            this.state.last = {path: this.now.path, at: Math.round(at)};
        }
        this._save();
    }

    _save() {
        this.state.liked = [...this.liked];
        GLib.mkdir_with_parents(DATA, 0o700);
        try {
            GLib.file_set_contents(STATE, JSON.stringify(this.state));
        } catch (e) {
            logError(e);
        }
    }

    // the song from last time waits in the bar, quiet
    _resume() {
        if (this.asked || this.media || !this.state.last) return;
        const i = this.songs.findIndex(s => s.path === this.state.last.path);
        if (i < 0) return;
        this.queue = [...this.songs];
        this.at = i;
        this._start(false, this.state.last.at);
    }

    // ---------------------------------------------------------------- the rest of the desktop (MPRIS)
    _remote() {
        const p = this, art = () => p.now?.cover ? GLib.filename_to_uri(p.now.cover, null) : null;
        const root = {
            Raise: () => p.window.present(), Quit: () => p.window.close(), CanQuit: true, CanRaise: true, HasTrackList: false, Identity: 'Player', DesktopEntry: 'aiworkspace-player',
            SupportedUriSchemes: ['file'], SupportedMimeTypes: [...MUSIC, ...FILMS],
        };
        this.remote = {
            Next: () => p.next(true), Previous: () => p.previous(), Pause: () => p.toggle(false), Play: () => p.toggle(true), PlayPause: () => p.toggle(), Stop: () => p.toggle(false),
            Seek: by => p.seek(((p.media?.timestamp ?? 0) + Number(by)) / 1e6), SetPosition: (_id, at) => p.seek(Number(at) / 1e6),
            OpenUri: uri => p.open([Gio.File.new_for_uri(uri)]),
            get PlaybackStatus() { return !p.media ? 'Stopped' : p.media.playing ? 'Playing' : 'Paused'; },
            get LoopStatus() { return {no: 'None', all: 'Playlist', one: 'Track'}[p.state.repeat]; },
            set LoopStatus(how) { p._setRepeat({None: 'no', Playlist: 'all', Track: 'one'}[how]); },
            get Shuffle() { return p.state.shuffle; },
            set Shuffle(on) { p._setShuffle(on); },
            Rate: 1, MinimumRate: 1, MaximumRate: 1,
            get Volume() { return p.state.volume; },
            set Volume(v) { p.volume.value = Math.max(0, Math.min(1, v)); },
            get Position() { return p.media?.timestamp ?? 0; },
            get Metadata() {
                if (!p.now) return {};
                const s = p.now, out = {
                    'mpris:trackid': new GLib.Variant('o', `/org/aiworkspace/Player/${p.at}`), 'mpris:length': new GLib.Variant('x', p.media?.duration || s.seconds * 1e6 || 0),
                    'xesam:title': new GLib.Variant('s', s.title), 'xesam:artist': new GLib.Variant('as', s.artist ? [s.artist] : []), 'xesam:album': new GLib.Variant('s', s.album ?? ''),
                    'xesam:url': new GLib.Variant('s', GLib.filename_to_uri(s.path, null)),
                };
                if (art()) out['mpris:artUrl'] = new GLib.Variant('s', art());
                return out;
            },
            get CanGoNext() { return p.queue.length > 1; }, get CanGoPrevious() { return p.queue.length > 1; },
            get CanPlay() { return !!p.media; }, get CanPause() { return !!p.media; }, get CanSeek() { return !!p.media; }, CanControl: true,
        };
        const info = Gio.DBusNodeInfo.new_for_xml(MPRIS);
        this._mpris = [root, this.remote].map((object, i) => Gio.DBusExportedObject.wrapJSObject(info.interfaces[i], object));
        this._own = Gio.bus_own_name(Gio.BusType.SESSION, 'org.mpris.MediaPlayer2.aiworkspace_player', Gio.BusNameOwnerFlags.NONE,
            bus => this._mpris.forEach(m => m.export(bus, '/org/mpris/MediaPlayer2')), null, null);
    }

    _tell(name) {
        if (!this._mpris) return;
        const type = {PlaybackStatus: 's', LoopStatus: 's', Shuffle: 'b', Volume: 'd', Metadata: 'a{sv}'}[name];
        this._mpris[1].emit_property_changed(name, new GLib.Variant(type, this.remote[name]));
        if (name === 'Metadata') for (const can of ['CanPlay', 'CanPause', 'CanSeek', 'CanGoNext', 'CanGoPrevious']) this._mpris[1].emit_property_changed(can, new GLib.Variant('b', this.remote[can]));
    }
}

const app = new Adw.Application({application_id: 'org.aiworkspace.Player', flags: Gio.ApplicationFlags.HANDLES_OPEN});
app.connect('startup', () => {
    const css = new Gtk.CssProvider();
    css.load_from_string(CSS);
    Gtk.StyleContext.add_provider_for_display(Gdk.Display.get_default(), css, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION);
    Gtk.Window.set_default_icon_name('org.aiworkspace.Player');
});
const player = () => (app.player ??= new Player(app));
app.connect('activate', () => player().window.present());
app.connect('open', (_a, files) => player().open(files));
app.run([System.programInvocationName, ...ARGV]);
