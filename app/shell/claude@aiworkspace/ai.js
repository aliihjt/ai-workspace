// One short question to Claude from a part of the desktop (notifications, windows, the lock screen's line, preview):
// app/assistant/quick.py does it. Shared by the extension and the preview app: no Shell or GTK imports here.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const DATA = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace']);
const QUICK = GLib.build_filenamev([DATA, 'app', 'assistant', 'quick.py']);

// ask('brief', {…}, (answer, error) => …) → {cancel()}. After cancel nothing is called back.
export function ask(task, data, done) {
    let proc = null, live = true;
    const finish = (answer, error) => {
        if (!live) return;
        live = false;
        done(answer, error);
    };
    try {
        proc = Gio.Subprocess.new(['python3', QUICK, task],
            Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_PIPE);
        proc.communicate_utf8_async(JSON.stringify(data), null, (p, res) => {
            let got = null;
            try {
                got = JSON.parse(p.communicate_utf8_finish(res)[1]);
            } catch {}
            if (got?.ok) finish(got, null);
            else finish(null, got?.error ?? 'That didn’t work. Try again.');
        });
    } catch (e) {
        console.error(`Claude (AI Workspace): ${task}: ${e.message}`);
        GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            finish(null, 'That didn’t work. Try again.');
            return GLib.SOURCE_REMOVE;
        });
    }
    return {
        cancel() {
            if (!live) return;
            live = false;
            proc?.send_signal(15);  // quick.py stops its Claude too
        },
    };
}

// the lock screen's line: written while the PC is in use, only read on the lock screen
export const LINE_FILE = GLib.build_filenamev([DATA, 'lock-line.json']);
export const LINE_NEW_S = 5 * 3600;
const LINE_OLD_S = 9 * 3600;

export function lockLine(maxAge = LINE_OLD_S) {
    try {
        const line = JSON.parse(new TextDecoder().decode(GLib.file_get_contents(LINE_FILE)[1]));
        return Date.now() / 1000 - line.time < maxAge ? line.text : '';
    } catch {
        return '';
    }
}
