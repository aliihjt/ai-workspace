// Player › Spotify. Spotify's music plays only in Spotify's own app (from Flathub, after a click), with the person's own account:
// this page searches in it, shows what it plays and controls it, over the desktop's media interface (MPRIS). No password or
// account passes through here.

import Adw from 'gi://Adw?version=1';
import Gdk from 'gi://Gdk?version=4.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

const APPS = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace', 'app', 'system', 'stockapps.py']);
const NAME = 'org.mpris.MediaPlayer2.spotify', PATH = '/org/mpris/MediaPlayer2', PLAYER = 'org.mpris.MediaPlayer2.Player';
// where Spotify keeps its covers; a picture from anywhere else is not loaded
const ART = /^https:\/\/(i\.scdn\.co|open\.spotify\.com)\/image\/([0-9a-f]{40})$/;

export class SpotifyPage {
    // parts: {cover, label, button} of Player, so that it looks the same; pause() stops Player's own music
    constructor({cover, label, button, toast, pause}) {
        this._toast = toast;
        this._pause = pause;
        this.widget = new Gtk.Stack();
        this._get = new Gtk.Button({label: 'Get Spotify', css_classes: ['pill', 'suggested-action'], halign: Gtk.Align.CENTER});
        this._get.connect('clicked', () => this._install());
        this._start = new Adw.StatusPage({icon_name: 'folder-music-symbolic', title: 'Spotify', child: this._get,
            description: 'Spotify’s own app plays, with your own account; you control it from here. About 160 MB. Iran is not on Spotify’s list of countries.'});
        this.widget.add_named(this._start, 'get');

        const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 16, valign: Gtk.Align.CENTER, margin_top: 18, margin_bottom: 18, margin_start: 24, margin_end: 24});
        this._cover = cover;
        this._title = label('', ['title-2'], {xalign: 0.5});
        this._artist = label('', ['dim-label'], {xalign: 0.5});
        const controls = new Gtk.Box({spacing: 6, halign: Gtk.Align.CENTER});
        controls.append(button('media-skip-backward-symbolic', 'The one before', () => this._call('Previous')));
        this._play = button('media-playback-start-symbolic', 'Play', () => this._call('PlayPause'), ['suggested-action', 'player-play']);
        controls.append(this._play);
        controls.append(button('media-skip-forward-symbolic', 'The next one', () => this._call('Next')));
        this._open = new Gtk.Button({label: 'Open Spotify', css_classes: ['pill'], halign: Gtk.Align.CENTER});
        this._open.connect('clicked', () => this.open('spotify:'));
        this._controls = controls;
        this._hint = label('Search at the top: the results open in Spotify.', ['caption', 'dim-label'], {xalign: 0.5});
        for (const part of [cover.widget, this._title, this._artist, controls, this._open, this._hint]) box.append(part);
        this.widget.add_named(new Gtk.ScrolledWindow({child: box, hscrollbar_policy: Gtk.PolicyType.NEVER}), 'on');

        Gio.bus_watch_name(Gio.BusType.SESSION, NAME, Gio.BusNameWatcherFlags.NONE, () => this._came(), () => this._went());
        this._sync();
    }

    // is the app here? (asked each time the page is opened, and while it is being fetched)
    look() {
        this._tool(['list'], got => {
            const app = got?.find?.(a => a.id === 'spotify');
            if (!app) return;
            this.here = app.here;
            this.widget.visible_child_name = app.here ? 'on' : 'get';
            this._get.sensitive = !app.busy;
            this._get.label = app.busy ? 'Getting it…' : app.failed ? 'Try again' : 'Get Spotify';
            if (app.failed && this._waiting) this._toast('Spotify could not be fetched. Is the internet on?');
            this._waiting = app.busy;
            if (app.busy && !this._timer) {
                this._timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 3, () => {
                    this._timer = 0;
                    this.look();
                    return GLib.SOURCE_REMOVE;
                });
            }
        });
    }

    _tool(args, done = () => {}) {
        const p = Gio.Subprocess.new(['python3', '-I', APPS, ...args], Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
        p.communicate_utf8_async(null, null, (_p, res) => {
            let got = null;
            try {
                got = JSON.parse(p.communicate_utf8_finish(res)[1]);
            } catch {}
            done(got);
        });
    }

    _install() {
        this._get.sensitive = false;
        this._waiting = true;
        this._tool(['get', 'spotify'], () => this.look());
    }

    search(words) {
        if (this.here) this.open(`spotify:search:${encodeURIComponent(words)}`);
    }

    open(uri) {
        this._pause();
        try {
            Gio.AppInfo.launch_default_for_uri(uri, null);
        } catch {
            this._tool(['open', 'spotify']);
        }
    }

    _came() {
        if (this._sub) return;
        this._sub = Gio.DBus.session.signal_subscribe(NAME, 'org.freedesktop.DBus.Properties', 'PropertiesChanged', PATH, PLAYER, Gio.DBusSignalFlags.NONE,
            (_c, _s, _p, _i, _n, args) => this._changed(args.recursiveUnpack()[1]));
        Gio.DBus.session.call(NAME, PATH, 'org.freedesktop.DBus.Properties', 'GetAll', new GLib.Variant('(s)', [PLAYER]), null, Gio.DBusCallFlags.NONE, 4000, null, (bus, res) => {
            try {
                this._changed(bus.call_finish(res).recursiveUnpack()[0]);
            } catch {}
        });
    }

    _went() {
        if (this._sub) Gio.DBus.session.signal_unsubscribe(this._sub);
        this._sub = 0;
        this._now = null;
        this._playing = false;
        this._sync();
    }

    _changed(what) {
        if (what.PlaybackStatus) {
            const on = what.PlaybackStatus === 'Playing';
            if (on && !this._playing) this._pause();  // not two songs at once
            this._playing = on;
        }
        if (what.Metadata) this._now = what.Metadata;
        this._sync();
    }

    pauseIt() {
        if (this._playing) this._call('Pause');
    }

    _call(method) {
        Gio.DBus.session.call(NAME, PATH, PLAYER, method, null, null, Gio.DBusCallFlags.NO_AUTO_START, 4000, null, (bus, res) => {
            try {
                bus.call_finish(res);
            } catch {}
        });
    }

    _sync() {
        const title = this._now?.['xesam:title'], on = !!title;
        this._title.label = title || (this._sub ? 'Spotify is open' : 'Spotify is closed');
        this._artist.label = on ? (this._now['xesam:artist'] ?? []).join(', ') : 'Open it and choose something to hear';
        this._controls.visible = on;
        this._cover.widget.visible = on;
        this._play.icon_name = this._playing ? 'media-playback-pause-symbolic' : 'media-playback-start-symbolic';
        this._play.tooltip_text = this._playing ? 'Pause' : 'Play';
        const id = ART.exec(this._now?.['mpris:artUrl'] ?? '')?.[2] ?? '';
        if (id === this._art) return;
        this._art = id;
        this._cover.texture(null);
        if (!id) return;
        Gio.File.new_for_uri(`https://i.scdn.co/image/${id}`).load_contents_async(null, (file, res) => {
            try {
                const [, bytes] = file.load_contents_finish(res);
                if (id === this._art && bytes.length < 4e6) this._cover.texture(Gdk.Texture.new_from_bytes(new GLib.Bytes(bytes)));
            } catch {}  // no internet: the note stays
        });
    }
}
