// Guest mode: someone else uses this PC for a moment. All windows, chats, notes, notifications, search and the menus go away; a bar at the
// bottom has only a browser of its own (nothing of yours in it, and it forgets everything), a calculator and games. Ending it locks the
// screen, so it needs the password. extension.js stops all its other parts meanwhile, as on the lock screen.
// It is not a wall: who tries hard (an address like file:/// in the browser) still finds files. The locked folder is for those.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GioUnix from 'gi://GioUnix';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Volume from 'resource:///org/gnome/shell/ui/status/volume.js';

import {NAME, guestBrowser} from './guestweb.js';
import {hint} from './hint.js';

const BEFORE = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace', 'guest.json']);
const KEYS = [['org.gnome.desktop.notifications', 'show-banners'], ['org.gnome.desktop.privacy', 'remember-recent-files']];
const APPS = ['org.gnome.Calculator.desktop', 'gnome-calculator.desktop', 'org.gnome.clocks.desktop'], GAMES = 4;

// after a crash or a log-out in the middle of it, too
export function putBack() {
    try {
        const before = JSON.parse(new TextDecoder().decode(GLib.file_get_contents(BEFORE)[1]));
        for (const [schema, key] of KEYS) if (typeof before[key] === 'boolean') new Gio.Settings({schema_id: schema}).set_boolean(key, before[key]);
        GLib.unlink(BEFORE);
    } catch { /* there was none */ }
}

export class GuestMode {
    constructor(light, over) {
        this._light = light;
        this._over = over;
        this._ids = [];
        const before = {};
        for (const [schema, key] of KEYS) {
            const s = new Gio.Settings({schema_id: schema});
            before[key] = s.get_boolean(key);
            s.set_boolean(key, false);
        }
        GLib.file_set_contents_full(BEFORE, JSON.stringify(before), GLib.FileSetContentsFlags.CONSISTENT, 0o600);
        const on = (o, signal, f) => this._ids.push([o, o.connect(signal, f)]);

        this._mine = new Map();  // your windows: away until the end
        this._desktop = [];
        for (const actor of global.get_window_actors()) {
            const win = actor.meta_window;
            if (win.get_window_type() === Meta.WindowType.DESKTOP) {
                actor.hide();
                this._desktop.push(actor);
            } else if (win.can_minimize()) {
                this._mine.set(win, win.minimized);
                win.minimize();
            }
        }
        this._panel = Main.layoutManager.panelBox.visible;
        Main.layoutManager.panelBox.hide();
        this._backs = Main.layoutManager._bgManagers.map(b => b.backgroundActor);
        this._backs.forEach(b => (b.reactive = false));
        Main.overview.hide();
        Main.messageTray.hide();  // also a notification that is there right now
        // GNOME shows them again with each new window
        for (const actor of [Main.layoutManager.panelBox, Main.messageTray]) on(actor, 'notify::visible', () => actor.visible && actor.hide());
        on(Main.overview, 'showing', () => this._soon(() => Main.overview.hide()));
        on(global.window_manager, 'filter-keybinding', () => true);  // no menus, no other windows, no terminal by keys
        on(global.display, 'window-created', (_d, win) => this._soon(() => this._look(win)));
        on(global.display, 'notify::focus-window', () => {
            const win = global.display.focus_window;
            if (win && this._mine.has(win)) this._soon(() => win.minimize());
        });
        this._bar();
        on(Main.layoutManager, 'monitors-changed', () => this._place());
    }

    _soon(f) {
        GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            if (!this._gone) f();
            return GLib.SOURCE_REMOVE;
        });
    }

    // only what the bar started stays open
    _look(win) {
        let top = win;
        while (top.get_transient_for()) top = top.get_transient_for();
        if (win.get_window_type() === Meta.WindowType.DESKTOP || win.is_override_redirect()) return;
        const app = Shell.WindowTracker.get_default().get_window_app(top)?.get_id();
        if (this._mine.has(top) || (app && this._allowed.has(app)) || (this._browserName && this._browserName.test(`${top.get_wm_class()} ${app ?? ''}`))) {
            if (this._mine.has(top)) win.minimize();
            return;
        }
        win.delete(global.get_current_time());
        this._say.text = 'Not in guest mode';
        if (this._sayTimer) GLib.source_remove(this._sayTimer);
        this._sayTimer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 3, () => {
            this._sayTimer = 0;
            this._say.text = 'Guest';
            return GLib.SOURCE_REMOVE;
        });
    }

    _bar() {
        const bar = this._box = new St.BoxLayout({style_class: `aiw-dock aiw-guest-bar${this._light ? ' aiw-light' : ''}`, reactive: true});
        const button = (child, words, f) => {
            const b = new St.Button({style_class: 'aiw-dock-item aiw-guest-key', child, can_focus: true, accessible_name: words, y_align: Clutter.ActorAlign.CENTER});
            b.connect('clicked', f);
            hint(b, words);
            bar.add_child(b);
            return b;
        };
        bar.add_child(new St.Icon({icon_name: 'avatar-default-symbolic', icon_size: 20, y_align: Clutter.ActorAlign.CENTER}));
        this._say = new St.Label({text: 'Guest', style_class: 'aiw-guest-words', y_align: Clutter.ActorAlign.CENTER});
        bar.add_child(this._say);

        this._allowed = new Set();
        // the usual browser, or another one that can do it
        const how = a => a && guestBrowser(a.get_commandline() ?? '', a.get_id() ?? '', GLib.get_home_dir(), GLib.get_user_cache_dir());
        const web = [Gio.AppInfo.get_default_for_uri_scheme('https'), ...Gio.AppInfo.get_all().filter(a => a.should_show())].find(how), own = how(web);
        if (own) {
            this._folder = own.folder;
            wipe(own.folder);
            this._browserName = new RegExp((web.get_id() ?? '').replace(/\.desktop$/, '').split('.').at(-1).split(/[-_]/)[0], 'i');
            button(new St.Icon({gicon: web.get_icon(), icon_size: 36}), `${web.get_name()}, without anything of yours; it forgets all at the end`, () => this._browse(own));
        }
        const games = Gio.AppInfo.get_all().filter(a => a.should_show() && /(^|;)Game(;|$)/.test(GioUnix.DesktopAppInfo.new(a.get_id())?.get_categories() ?? '')).slice(0, GAMES).map(a => a.get_id());
        for (const id of [...APPS, ...games]) {
            const app = Shell.AppSystem.get_default().lookup_app(id);
            if (!app) continue;
            this._allowed.add(id);
            button(app.create_icon_texture(36), app.get_name(), () => app.activate());
        }
        const calculator = GioUnix.DesktopAppInfo.new('aiworkspace-calculator.desktop');
        if (calculator && !APPS.slice(0, 2).some(id => this._allowed.has(id))) {  // ours, without your sums and without Claude
            this._allowed.add('aiworkspace-calculator.desktop');
            button(new St.Icon({gicon: calculator.get_icon(), icon_size: 36}), 'Calculator', () => {
                const context = global.create_app_launch_context(0, -1);
                context.setenv('AIW_GUEST', '1');
                calculator.launch([], context);
            });
        }
        const mixer = Volume.getMixerControl(), step = by => {
            const out = mixer.get_default_sink();
            if (!out) return;
            const most = mixer.get_vol_max_norm();
            out.volume = Math.max(0, Math.min(most, out.volume + by * most));
            out.push_volume();
            if (out.is_muted && by > 0) out.change_is_muted(false);
        };
        button(new St.Icon({icon_name: 'audio-volume-low-symbolic', icon_size: 18}), 'Quieter', () => step(-0.08));
        button(new St.Icon({icon_name: 'audio-volume-high-symbolic', icon_size: 18}), 'Louder', () => step(0.08));
        this._time = new St.Label({style_class: 'aiw-guest-words', y_align: Clutter.ActorAlign.CENTER});
        bar.add_child(this._time);
        const tell = () => (this._time.text = GLib.DateTime.new_now_local().format('%H:%M'));
        tell();
        this._clock = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 10, () => {
            tell();
            return GLib.SOURCE_CONTINUE;
        });
        const end = button(new St.Label({text: 'End'}), 'Ends guest mode. It asks for the password of this PC.', () => this._over());
        end.add_style_class_name('aiw-guest-end');
        Main.layoutManager.addChrome(bar, {affectsStruts: false, trackFullscreen: true});
        this._place();
        this._sized = bar.connect('notify::width', () => this._place());
    }

    _place() {
        const m = Main.layoutManager.primaryMonitor;
        if (!m || !this._box) return;
        const [, w] = this._box.get_preferred_width(-1), [, h] = this._box.get_preferred_height(w);
        this._box.set_position(Math.round(m.x + (m.width - w) / 2), Math.round(m.y + m.height - h - 10));
    }

    _browse({argv, folder}) {
        const open = global.get_window_actors().map(a => a.meta_window).find(w => !this._mine.has(w) && this._browserName.test(w.get_wm_class() ?? ''));
        if (open) {
            open.activate(global.get_current_time());
            return;
        }
        try {
            GLib.mkdir_with_parents(folder, 0o700);
            this._web = Gio.Subprocess.new(argv, Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE);
        } catch (e) {
            console.error(`AI Workspace: guest browser: ${e.message}`);
        }
    }

    // everything back; the guest's own windows are closed, and what its browser knew is deleted
    end() {
        this._gone = true;
        for (const [o, id] of this._ids) o.disconnect(id);
        for (const t of [this._clock, this._sayTimer]) if (t) GLib.source_remove(t);
        const now = global.get_current_time();
        for (const actor of global.get_window_actors()) {
            const win = actor.meta_window;
            if (!this._mine.has(win) && win.can_close() && win.get_window_type() === Meta.WindowType.NORMAL) win.delete(now);
        }
        for (const [win, was] of this._mine) {
            try {
                if (!was) win.unminimize();
            } catch { /* closed meanwhile */ }
        }
        this._desktop.forEach(a => a.show());
        this._backs.forEach(b => (b.reactive = true));
        if (this._panel) Main.layoutManager.panelBox.show();
        Main.messageTray.show();
        this._box.destroy();
        this._box = null;
        putBack();
        const web = this._web, folder = this._folder;
        GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 2, () => {  // the browser had time to close
            web?.force_exit();
            if (folder) wipe(folder);
            return GLib.SOURCE_REMOVE;
        });
    }
}

// only ever the folder with our own name
function wipe(folder) {
    if (GLib.path_get_basename(folder) === NAME && GLib.file_test(folder, GLib.FileTest.EXISTS)) Gio.Subprocess.new(['rm', '-rf', '--', folder], Gio.SubprocessFlags.NONE);
}

// the setting: only the way in
export class Guest {
    constructor(ext) {
        this._ext = ext;
    }

    start() {
        this._ext.startGuest();
    }

    destroy() {}
}
