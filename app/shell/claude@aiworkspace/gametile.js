// The Game tile in the Control Center: only there while a game is open. Pause it (its processes stand still), pause it and
// put the PC to sleep, show its speed and heat, limit its frames. app/system/games.py does the work.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as QuickSettings from 'resource:///org/gnome/shell/ui/quickSettings.js';
import * as SystemActions from 'resource:///org/gnome/shell/misc/systemActions.js';

import {hint} from './hint.js';
import {CHOICES} from './taste.js';

const GAMES = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace', 'app', 'system', 'games.py']);
const STEAM = /^(steam|steamwebhelper|com\.valvesoftware\.steam)$/i;

function games(args, done = null) {
    try {
        const proc = Gio.Subprocess.new(['python3', '-I', GAMES, ...args], Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
        proc.communicate_utf8_async(null, null, (p, res) => {
            let got = null;
            try {
                got = JSON.parse(p.communicate_utf8_finish(res)[1]);
            } catch {}
            done?.(got);
        });
    } catch {
        done?.(null);
    }
}

function isGame(win) {
    const name = win.get_wm_class() ?? '';
    if (STEAM.test(name)) return false;
    if (/^steam_app_\d+/.test(name)) return true;
    try {
        const text = new TextDecoder().decode(GLib.file_get_contents(`/proc/${win.get_pid()}/environ`)[1]);
        return /(^|\0)Steam(Game|App)Id=[1-9]/.test(text);
    } catch {
        return false;
    }
}

export class GameTile {
    constructor(ext) {
        this._ext = ext;
        this._games = new Map();  // window → its signals, the last one is the newest
        this._waiting = new Set();
        const panel = Main.panel.statusArea.quickSettings;
        if (!panel) return;
        const tile = this._tile = new QuickSettings.QuickMenuToggle({title: 'Game', iconName: 'applications-games-symbolic', toggleMode: false, visible: false});
        tile.menu.setHeader('applications-games-symbolic', 'Game');
        tile.connect('clicked', () => this.toggle());
        hint(tile, () => (this._paused ? 'Go on with the game' : 'Pause the game. An online game may lose its connection.'));
        this._pauseItem = tile.menu.addAction('Pause', () => this.toggle());
        tile.menu.addAction('Pause and put the PC to sleep', () => this.sleep());
        tile.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this._show = new PopupMenu.PopupSwitchMenuItem('Speed and heat on the game', false);
        this._show.connect('toggled', (_i, on) => ext.setSetting('fpsshow', on ? 'on' : 'off'));
        tile.menu.addMenuItem(this._show);
        this._limit = new PopupMenu.PopupSubMenuMenuItem('Frame limit');
        this._limits = CHOICES.fpslimit.map(([value, label]) => {
            const item = this._limit.menu.addAction(label, () => ext.setSetting('fpslimit', value));
            item._value = value;
            return item;
        });
        tile.menu.addMenuItem(this._limit);
        tile.menu.connect('open-state-changed', (_m, open) => open && this.sync());
        panel.menu.addItem(tile);
        this._created = global.display.connect('window-created', (_d, win) => this._look(win));
        this._focus = global.display.connect('notify::focus-window', () => {
            if (this._paused && global.display.focus_window === this._paused) this.resume();
        });
        for (const actor of global.get_window_actors()) this._look(actor.meta_window);
        // paused before the screen was locked, or by a desktop that ended: its window is still there, or it goes on
        games(['paused'], got => {
            if (!got?.pids?.length || this._gone) return;
            const win = global.get_window_actors().map(a => a.meta_window).find(w => got.pids.includes(w.get_pid()));
            if (!win) {
                games(['continue']);
                return;
            }
            this._add(win);
            this._setPaused(win);
        });
    }

    // a new window tells its name a moment later
    _look(win) {
        const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT_IDLE, 1500, () => {
            this._waiting.delete(id);
            if (win.get_compositor_private() && isGame(win)) this._add(win);
            return GLib.SOURCE_REMOVE;
        });
        this._waiting.add(id);
    }

    _add(win) {
        if (this._games.has(win) || !this._tile) return;
        this._games.set(win, win.connect('unmanaged', () => {
            this._games.delete(win);
            if (this._paused === win) {
                this._setPaused(null);
                games(['continue']);
            }
            this.sync();
        }));
        this.sync();
    }

    get paused() { return !!this._paused; }
    isGameWindow(win) { return this._games.has(win); }

    get game() { return this._paused ?? [...this._games.keys()].at(-1) ?? null; }

    toggle() {
        if (this._paused) {
            const win = this._paused;
            this.resume();
            win.activate(global.get_current_time());
        } else {
            this.pause();
        }
    }

    pause(done = null) {
        const win = this.game;
        if (!win || this._busy) return;
        this._busy = true;
        Main.panel.closeQuickSettings();
        win.minimize();  // it must still answer for this
        this._timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 500, () => {
            this._timer = 0;
            games(['pause', `${win.get_pid()}`], got => {
                this._busy = false;
                if (this._gone) return;
                if (!got?.pids?.length) {
                    Main.notify('Games', 'This game could not be paused.');
                    return;
                }
                if (!this._games.has(win) || !win.minimized) {  // closed or opened meanwhile
                    games(['continue']);
                    return;
                }
                this._setPaused(win);
                if (done) done();
                else Main.notify('Game paused', 'Open its window and it goes on.');
            });
            return GLib.SOURCE_REMOVE;
        });
    }

    sleep() {
        const go = () => SystemActions.getDefault().activateSuspend();
        if (this._paused) go();
        else this.pause(go);
    }

    resume() {
        if (!this._paused) return;
        this._setPaused(null);
        games(['continue']);
    }

    _setPaused(win) {
        if (this._opened) this._paused.disconnect(this._opened);
        this._opened = 0;
        this._paused = win;
        // however it is opened (dock, Alt+Tab, a click): it goes on
        if (win) this._opened = win.connect('notify::minimized', () => win.minimized || this.resume());
        this.sync();
    }

    sync() {
        if (!this._tile) return;
        const win = this.game, app = win && Shell.WindowTracker.get_default().get_window_app(win);
        this._tile.visible = !!win;
        if (!win) return;
        const name = win.get_title() || app?.get_name() || 'Game', paused = !!this._paused;
        this._tile.title = paused ? 'Go on' : 'Game';
        this._tile.subtitle = paused ? 'Paused' : name;
        this._tile.checked = paused;
        this._tile.iconName = paused ? 'media-playback-start-symbolic' : 'applications-games-symbolic';
        this._tile.menu.setHeader('applications-games-symbolic', name, paused ? 'Paused' : '');
        this._pauseItem.label.text = paused ? 'Go on' : 'Pause';
        this._show.setToggleState(this._ext.conf.fpsshow === 'on');
        for (const item of this._limits) item.setOrnament(item._value === this._ext.conf.fpslimit ? PopupMenu.Ornament.CHECK : PopupMenu.Ornament.NONE);
    }

    // the screen locks (also when the PC sleeps): a paused game stays paused. Turned off in Settings: it goes on.
    destroy() {
        this._gone = true;
        if (this._ext.conf.gametile !== 'on' && this._paused) games(['continue']);
        if (this._opened) this._paused.disconnect(this._opened);
        for (const id of this._waiting) GLib.source_remove(id);
        if (this._timer) GLib.source_remove(this._timer);
        for (const [win, id] of this._games) win.disconnect(id);
        this._games.clear();
        if (this._created) global.display.disconnect(this._created);
        if (this._focus) global.display.disconnect(this._focus);
        this._tile?.menu.destroy();
        this._tile?.destroy();
        this._tile = null;
    }
}
