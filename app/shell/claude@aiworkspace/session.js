// Carry on where you were: the apps that were open come back after a restart, each window in its place. The apps
// themselves decide about their documents and tabs; this only opens them again.

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const DATA = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace']);
const FILE = GLib.build_filenamev([DATA, 'session.json']);  // [{id, windows: [{x, y, w, h, max, workspace}]}]
const BEFORE = GLib.build_filenamev([DATA, 'session-before.json']);  // what was open before this log-in, for “Where was I?”
const TRYING = GLib.build_filenamev([DATA, 'session-restoring']);
const SEEN = GLib.build_filenamev([GLib.get_user_runtime_dir(), 'aiworkspace-session']);  // this log-in was handled
const LOOK_S = 20, WAIT_S = 4, PATIENCE_S = 60, MOST = 8;

const readText = path => {
    try {
        return new TextDecoder().decode(GLib.file_get_contents(path)[1]).trim();
    } catch {
        return '';
    }
};

// only you can read it: window titles are in it
const write = (path, text) => GLib.file_set_contents_full(path, text, GLib.FileSetContentsFlags.CONSISTENT, 0o600);

// the apps with their windows, as they are now: [{id, name, windows: [{x, y, w, h, max, workspace}]}]
export function openWindows(titles = false, workspace = null) {
    const tracker = Shell.WindowTracker.get_default();
    const apps = new Map();
    for (const win of global.display.get_tab_list(Meta.TabList.NORMAL_ALL, workspace)) {
        const app = tracker.get_window_app(win);
        const id = app?.get_id();
        if (!id || app.is_window_backed() || win.get_window_type() !== Meta.WindowType.NORMAL) continue;
        const r = win.get_frame_rect();
        if (!apps.has(id)) apps.set(id, {name: app.get_name(), windows: []});
        apps.get(id).windows.push({x: r.x, y: r.y, w: r.width, h: r.height, max: win.get_maximized() === Meta.MaximizeFlags.BOTH,
            workspace: win.get_workspace()?.index() ?? 0, ...titles ? {title: (win.get_title() ?? '').slice(0, 200)} : {}});
    }
    return [...apps].map(([id, {name, windows}]) => ({id, name, windows}));
}

// opens such a list again, each window in its place; done() a minute later, when no more are expected
export class WindowOpener {
    constructor(done) {
        this._done = done;
        this._waiting = new Map();
    }

    open(list) {
        const system = Shell.AppSystem.get_default();
        this._createdId = global.display.connect('window-created', (_d, win) => this._opened(win));
        for (const {id, windows} of list.slice(0, MOST)) {
            const app = system.lookup_app(id);
            if (!app || !Array.isArray(windows)) continue;  // it was removed
            if (app.get_state() !== Shell.AppState.STOPPED) {  // it runs already
                app.get_windows().slice(0, windows.length).forEach((win, i) => this._put(win, windows[i]));
                continue;
            }
            this._waiting.set(id, [...windows]);
            try {
                app.launch(0, -1, Shell.AppLaunchGpu.APP_PREF);
            } catch (e) {
                console.log(`AI Workspace: ${id} did not open again: ${e.message}`);
            }
        }
        this._timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, PATIENCE_S, () => {
            this._timer = 0;
            this.stop();
            this._done?.();
            return GLib.SOURCE_REMOVE;
        });
    }

    _opened(win) {
        const actor = win.get_compositor_private();
        if (!actor) return;
        const id = actor.connect('first-frame', () => {
            actor.disconnect(id);
            if (!this._createdId) return;
            const app = Shell.WindowTracker.get_default().get_window_app(win)?.get_id();
            const frame = this._waiting.get(app)?.shift();
            if (frame) this._put(win, frame);
        });
    }

    _put(win, {x, y, w, h, max, workspace}) {
        if (![x, y, w, h].every(Number.isFinite) || win.get_window_type() !== Meta.WindowType.NORMAL) return;
        const manager = global.workspace_manager;
        if (workspace === undefined) win.change_workspace(manager.get_active_workspace());
        else if (workspace > 0 && workspace < manager.n_workspaces + 1 && workspace < 10) win.change_workspace_by_index(workspace, true);
        if (win.minimized) win.unminimize();
        // the screen it was on may be gone
        const shown = Main.layoutManager.monitors.some(m => x < m.x + m.width - 60 && x + w > m.x + 60 && y >= m.y - 10 && y < m.y + m.height - 60);
        if (max) {
            win.maximize(Meta.MaximizeFlags.BOTH);
        } else if (shown && win.allows_move()) {
            if (win.get_maximized()) win.unmaximize(Meta.MaximizeFlags.BOTH);
            win.move_resize_frame(true, x, y, w, h);
        }
        win.raise();
    }

    stop() {
        if (this._timer) GLib.source_remove(this._timer);
        if (this._createdId) global.display.disconnect(this._createdId);
        this._timer = this._createdId = 0;
        this._waiting.clear();
    }
}

export class SessionRestore {
    constructor(ext) {
        this._ext = ext;
        this._timers = new Set();
        const session = `${new Gio.Credentials().get_unix_pid()} ${GLib.getenv('XDG_SESSION_ID') ?? ''}`;
        const fresh = readText(SEEN) !== session;
        let last = [];
        try {
            last = JSON.parse(readText(FILE));
        } catch {}
        try {
            GLib.file_set_contents(SEEN, session);
        } catch {}
        if (fresh) {
            try {
                if (this._titles() && Array.isArray(last) && last.length) write(BEFORE, JSON.stringify(last));
                else GLib.unlink(BEFORE);
            } catch {}
        }
        // the last time it never got to the end: one of the apps may have taken the desktop with it. Not again.
        const broken = GLib.file_test(TRYING, GLib.FileTest.EXISTS);
        if (broken) GLib.unlink(TRYING);
        if (fresh && !broken && Array.isArray(last) && last.length) this._later(WAIT_S, () => this._restore(last));
        else this._watch();
    }

    _later(seconds, f) {
        const id = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, seconds, () => {
            this._timers.delete(id);
            f();
            return GLib.SOURCE_REMOVE;
        });
        this._timers.add(id);
        return id;
    }

    // what the windows were about is only kept when Claude may answer “Where was I?”
    _titles() { return this._ext.canAI('airestore'); }

    // was something open before this log-in? (the smart menu asks)
    get before() { return this._titles() && GLib.file_test(BEFORE, GLib.FileTest.EXISTS); }

    syncAI() {
        if (!this._titles() && GLib.file_test(BEFORE, GLib.FileTest.EXISTS)) GLib.unlink(BEFORE);
    }

    // ---- what is open, kept while you work
    _now() { return JSON.stringify(openWindows(this._titles())); }

    // Written when it stayed the same for a while: at log-out the apps close one after another, and that must not count
    _watch() {
        this._written = readText(FILE);
        // a title may change all the time (a song, a video): only which windows are open must hold still
        const places = open => open.replace(/"title":"(?:[^"\\]|\\.)*"/g, '');
        let before = places(this._now());
        const id = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, LOOK_S, () => {
            const open = this._now();
            if (places(open) === before && open !== this._written) {
                try {
                    write(FILE, open);
                    this._written = open;
                } catch (e) {
                    console.error(`AI Workspace: open apps: ${e.message}`);
                }
            }
            before = places(open);
            return GLib.SOURCE_CONTINUE;
        });
        this._timers.add(id);
    }

    // ---- after a restart
    _restore(last) {
        try {
            GLib.file_set_contents(TRYING, 'yes\n');
        } catch {}
        this._opener = new WindowOpener(() => {
            this._opener = null;
            if (GLib.file_test(TRYING, GLib.FileTest.EXISTS)) GLib.unlink(TRYING);
            this._watch();
        });
        this._opener.open(last);
    }

    destroy() {
        for (const id of this._timers) GLib.source_remove(id);
        this._timers.clear();
        this._opener?.stop();
        // locked or logged out in the first minute: that is not a crash
        if (GLib.file_test(TRYING, GLib.FileTest.EXISTS)) GLib.unlink(TRYING);
    }
}
