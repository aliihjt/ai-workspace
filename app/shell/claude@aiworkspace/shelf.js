// The shelf: drag files to the right edge of the screen and let go; they wait there until you drag them out again. This part sees that
// files are being dragged, shows the place at the edge, and keeps the window (app/files/shelf.js) there, above the others.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const DATA = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace']);
const LIST = GLib.build_filenamev([DATA, 'shelf.json']), WINDOW = GLib.build_filenamev([DATA, 'app', 'files', 'shelf.js']);
const DND = Meta.SelectionType.SELECTION_DND, URIS = 'text/uri-list', NEAR = 260, W = 168, H = 190;
export const SHELF = /aiworkspace\.Shelf/;

export class Shelf {
    constructor(ext) {
        this._ext = ext;
        this._selection = global.display.get_selection();
        this._ids = [
            [this._selection, this._selection.connect('owner-changed', (_s, type, source) => type === DND && (source ? this._begin() : this._end()))],
            [global.display, global.display.connect('window-created', (_d, win) => this._place(win))],
        ];
    }

    get window() {
        return global.get_window_actors().map(a => a.meta_window).find(w => SHELF.test(`${w.get_wm_class()}${w.get_gtk_application_id?.() ?? ''}`));
    }

    // ---- something is being dragged: files, and not over the shelf's own window?
    _begin() {
        if (this._timer || this.window || !this._selection.get_mimetypes(DND).includes(URIS)) return;
        this._files = null;
        this._timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 60, () => {
            const [x, y, mods] = global.get_pointer();
            if (!(mods & Clutter.ModifierType.BUTTON1_MASK)) {
                this._timer = 0;
                this._end();
                return GLib.SOURCE_REMOVE;
            }
            this._over(x, y);
            return GLib.SOURCE_CONTINUE;
        });
    }

    _over(x, y) {
        const m = Main.layoutManager.currentMonitor, near = x > m.x + m.width - NEAR && Math.abs(y - m.y - m.height / 2) < m.height * 0.4;
        this._in = near && x > m.x + m.width - W - 24 && Math.abs(y - m.y - m.height / 2) < H / 2 + 30;
        if (!near) {
            this._zone?.hide();
            return;
        }
        if (!this._zone) {
            const box = this._zone = new St.BoxLayout({vertical: true, width: W, height: H, style_class: `aiw-shot aiw-shelf-zone${this._ext.isLight() ? ' aiw-light' : ''}`});
            box.add_child(new St.Icon({icon_name: 'folder-download-symbolic', icon_size: 34, y_expand: true, y_align: Clutter.ActorAlign.END, x_align: Clutter.ActorAlign.CENTER}));
            const words = new St.Label({text: 'Let go here to\nkeep it on the shelf', y_expand: true, x_align: Clutter.ActorAlign.CENTER});
            words.clutter_text.line_alignment = 1;
            box.add_child(words);
            Main.layoutManager.addTopChrome(box, {affectsInputRegion: false});
        }
        this._zone.show();
        this._zone.set_position(m.x + m.width - W - 14, Math.round(m.y + (m.height - H) / 2));
        if (this._in) this._zone.add_style_pseudo_class('hover');
        else this._zone.remove_style_pseudo_class('hover');
        if (!this._files) this._read();
    }

    // what is dragged can only be asked while it is dragged
    _read() {
        const files = this._files = [], out = Gio.MemoryOutputStream.new_resizable();
        this._selection.transfer_async(DND, URIS, 512 * 1024, out, null, (_s, res) => {
            try {
                this._selection.transfer_finish(res);
                out.close(null);
                files.push(...new TextDecoder().decode(out.steal_as_bytes().toArray()).split(/\r?\n/).filter(u => u.startsWith('file://')).map(u => Gio.File.new_for_uri(u.trim()).get_path()).filter(Boolean));
            } catch {}
            if (this._waiting === files) this.keep(files);
        });
    }

    _end() {
        if (this._timer) GLib.source_remove(this._timer);
        this._timer = 0;
        this._zone?.destroy();
        this._zone = null;
        const files = this._files, take = this._in && files;
        this._in = false;
        this._files = null;
        if (!take) return;
        if (files.length) this.keep(files);
        else this._waiting = files;
    }

    keep(files) {
        this._waiting = null;
        if (!files.length || this._gone) return;
        let list = [];
        try {
            list = JSON.parse(new TextDecoder().decode(GLib.file_get_contents(LIST)[1]));
        } catch {}
        try {
            GLib.file_set_contents_full(LIST, JSON.stringify([...new Set([...Array.isArray(list) ? list : [], ...files])]), GLib.FileSetContentsFlags.CONSISTENT, 0o600);
        } catch (e) {
            console.error(`AI Workspace: shelf: ${e.message}`);
        }
        this.open();
    }

    open() {
        const win = this.window;
        if (win) {
            win.activate(global.get_current_time());
            return;
        }
        try {
            const launcher = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE});
            if (this._ext.conf.enabled !== 'on') launcher.setenv('AIW_NO_CLAUDE', '1', true);
            launcher.spawnv(['gjs', '-m', WINDOW]);
        } catch (e) {
            console.error(`AI Workspace: shelf: ${e.message}`);
        }
    }

    toggle() {
        const win = this.window;
        if (win) win.delete(global.get_current_time());
        else this.open();
    }

    _place(win) {
        const id = win.connect('shown', () => {
            win.disconnect(id);
            if (!SHELF.test(`${win.get_wm_class()}${win.get_gtk_application_id?.() ?? ''}`)) return;
            win.make_above();
            win.stick();
            const put = () => {
                const area = win.get_work_area_current_monitor(), f = win.get_frame_rect();
                win.move_frame(true, area.x + area.width - f.width - 14, Math.round(area.y + Math.max(0, (area.height - f.height) / 2)));
            };
            put();
            win.connect('size-changed', put);
        });
    }

    destroy() {
        this._gone = true;
        this._in = false;
        this._end();
        for (const [o, id] of this._ids) o.disconnect(id);
        this.window?.delete(global.get_current_time());
    }
}
