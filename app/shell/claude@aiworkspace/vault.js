// The locked folder in the shell: asks for the password, shows the folder in Files, takes files into it, and locks it with the screen.
// The work and the encryption are in app/system/vault.py; the password goes to it through a pipe and is not kept.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {Popup} from './extras.js';

const DATA = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace']);
const VAULT = GLib.build_filenamev([DATA, 'app', 'system', 'vault.py']), WAITING = GLib.build_filenamev([DATA, 'locked-put.json']);
const HOME = GLib.get_home_dir(), OPEN = GLib.build_filenamev([HOME, 'Locked']), MADE = GLib.build_filenamev([HOME, '.4lii-locked', 'gocryptfs.conf']);
const label = (style_class, text) => {
    const l = new St.Label({style_class, text});
    l.clutter_text.line_wrap = true;
    return l;
};

export class LockedFolder {
    constructor(ext) {
        this._ext = ext;
    }

    get isOpen() {
        try {
            return new TextDecoder().decode(GLib.file_get_contents('/proc/self/mountinfo')[1]).includes(` ${OPEN.replaceAll(' ', '\\040')} `);
        } catch {
            return false;
        }
    }

    get isMade() {
        return GLib.file_test(MADE, GLib.FileTest.EXISTS);
    }

    _run(args, words, done) {
        try {
            const p = Gio.Subprocess.new(['python3', '-I', VAULT, ...args], Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
            p.communicate_utf8_async(words ? `${words}\n` : '', null, (_p, res) => {
                let out = {error: 'The locked folder did not answer.'};
                try {
                    out = JSON.parse(p.communicate_utf8_finish(res)[1]);
                } catch {}
                done?.(out);
            });
        } catch (e) {
            console.error(`AI Workspace: locked folder: ${e.message}`);
        }
    }

    // the button: open it, or lock it; files that wait for it (right-click › Lock away) go in
    toggle() {
        let files = [];
        try {
            files = JSON.parse(new TextDecoder().decode(GLib.file_get_contents(WAITING)[1]));
            GLib.unlink(WAITING);
        } catch {}
        if (files.length) this.put(files);
        else if (this.isOpen) this.lock();
        else this.open();
    }

    open(then = null) {
        if (!this.isMade) {
            this._ext.openHome('privacy');
            return;
        }
        if (this.isOpen) {
            this._opened(then);
            return;
        }
        const popup = this._popup = new Popup('aiw-writer', () => (this._popup = null));
        const head = new St.BoxLayout({style_class: 'aiw-clip-head'});
        head.add_child(new St.Icon({icon_name: 'system-lock-screen-symbolic', icon_size: 18, y_align: Clutter.ActorAlign.CENTER}));
        head.add_child(new St.Label({text: 'Locked folder', style_class: 'aiw-popup-title', x_expand: true, y_align: Clutter.ActorAlign.CENTER}));
        popup.card.add_child(head);
        const entry = new St.PasswordEntry({hint_text: 'Its password', style_class: 'aiw-plans-entry', can_focus: true, x_expand: true});
        const say = label('aiw-widget-small', then ? 'Open it, and the files go in.' : 'It locks itself when the screen locks, and after 30 minutes without use.');
        entry.clutter_text.connect('activate', () => {
            const words = entry.get_text();
            if (!words || this._busy) return;
            this._busy = true;
            say.text = 'Opening…';
            this._run(['open'], words, out => {
                this._busy = false;
                if (this._gone) return;
                if (out.error) {
                    if (this._popup !== popup) return;
                    say.text = `${out.error} Forgotten? The recovery key helps, in Settings › Privacy.`;
                    entry.set_text('');
                    entry.grab_key_focus();
                    return;
                }
                popup.close();
                this._opened(then);
            });
        });
        popup.card.add_child(entry);
        popup.card.add_child(say);
        popup.place();
        entry.grab_key_focus();
    }

    _opened(then) {
        this._ext._part_island?.sync();
        if (then) then();
        else Gio.AppInfo.launch_default_for_uri(Gio.File.new_for_path(OPEN).get_uri(), global.create_app_launch_context(0, -1));
    }

    lock(now = false) {
        if (!this.isOpen) return;
        this._run(['lock', ...now ? ['--now'] : []], '', out => {
            if (this._gone) return;
            this._ext._part_island?.sync();
            Main.notify('Locked folder', out.error ?? 'It is locked. Nobody can see what is in it.');
        });
    }

    // moved, not copied: outside nothing stays; a name that is there already gets a number
    put(paths) {
        const move = () => {
            let n = 0, wrong = '';
            const files = paths.map(p => Gio.File.new_for_path(p)).filter(f => f.query_exists(null) && !f.get_path().startsWith(OPEN));
            const next = i => {
                if (i >= files.length) {
                    if (!this._gone) Main.notify('Locked folder', wrong || `${n === 1 ? '1 file is' : `${n} files are`} in it now`);
                    return;
                }
                const name = files[i].get_basename(), dot = name.lastIndexOf('.') > 0 ? name.lastIndexOf('.') : name.length;
                let to = Gio.File.new_for_path(GLib.build_filenamev([OPEN, name]));
                for (let k = 2; to.query_exists(null); k++) to = Gio.File.new_for_path(GLib.build_filenamev([OPEN, `${name.slice(0, dot)} ${k}${name.slice(dot)}`]));
                files[i].move_async(to, Gio.FileCopyFlags.NOFOLLOW_SYMLINKS, GLib.PRIORITY_DEFAULT, null, null, (f, res) => {
                    try {
                        f.move_finish(res);
                        n++;
                    } catch (e) {
                        wrong = `${name}: ${e.message}`;
                    }
                    next(i + 1);
                });
            };
            next(0);
        };
        this.open(move);
    }

    destroy() {  // the screen locks, guest mode starts, or it is switched off
        this._gone = true;
        this._popup?.close();
        if (this.isOpen) this._run(['lock', '--now'], '');
    }
}
