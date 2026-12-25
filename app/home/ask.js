// Settings › Files › Ask a folder: a question about the documents in a folder. The search is on this PC (assistant/folder.py);
// Claude reads only the pieces that fit, and the answer says from which file and page it is.

import Adw from 'gi://Adw?version=1';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

import {ask} from '../shell/claude@aiworkspace/ai.js';
import {readSettings} from '../shell/claude@aiworkspace/taste.js';

const LAST = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace', 'asked-folder']);
const escape = text => GLib.markup_escape_text(text, -1);
const short = path => path.replace(GLib.get_home_dir(), '~');

function openAt(path, page) {
    const viewer = page && ['evince', 'papers'].find(p => GLib.find_program_in_path(p));
    try {
        if (viewer) Gio.Subprocess.new([viewer, `--page-index=${page}`, path], Gio.SubprocessFlags.STDERR_SILENCE);
        else Gio.AppInfo.launch_default_for_uri(Gio.File.new_for_path(path).get_uri(), null);
    } catch {}
}

export class AskFolder {
    constructor(row) {
        this.widget = new Adw.PreferencesPage();
        this._row = row;
        const top = new Adw.PreferencesGroup({title: 'Ask your documents', description: 'PDF, Word, PowerPoint, Excel, e-books and text. The search is on this PC; Claude gets your question and the pieces that fit it, not the whole folder.'});
        this._folder = new Adw.ActionRow({title: 'Folder', activatable: true});
        this._folder.add_prefix(new Gtk.Image({icon_name: 'folder-symbolic'}));
        const pick = new Gtk.Button({label: 'Choose', valign: Gtk.Align.CENTER});
        this._folder.add_suffix(pick);
        this._folder.activatable_widget = pick;
        pick.connect('clicked', () => this._pick());
        this._entry = new Adw.EntryRow({title: 'Your question', show_apply_button: true, sensitive: false});
        this._entry.add_prefix(new Gtk.Image({icon_name: 'starred-symbolic'}));
        this._entry.connect('apply', () => this.ask(this._entry.text));
        top.add(this._folder);
        top.add(this._entry);
        this.widget.add(top);
        this._answer = new Adw.PreferencesGroup({title: 'Answer', visible: false});
        this._said = new Gtk.Label({wrap: true, xalign: 0, selectable: true, css_classes: ['aiw-answer'], margin_top: 14, margin_bottom: 14, margin_start: 16, margin_end: 16});
        const card = new Gtk.Box({css_classes: ['card']});
        card.append(this._said);
        this._answer.add(card);
        this.widget.add(this._answer);
        this._from = new Adw.PreferencesGroup({title: 'Where it is from', visible: false});
        this.widget.add(this._from);
        this._sources = [];
        const more = new Adw.PreferencesGroup();
        more.add(row);
        this.widget.add(more);
        try {
            this._set(new TextDecoder().decode(GLib.file_get_contents(LAST)[1]).trim());
        } catch {
            this._set('');
        }
    }

    open(place = '') {
        if (place) this._set(place);
        const conf = readSettings();
        this._can = conf.enabled === 'on' && conf.aifolder === 'on';
        this._entry.sensitive = this._can && !!this._place && !this._asked;
    }

    _set(place) {
        this._place = GLib.file_test(place, GLib.FileTest.IS_DIR) ? place : '';
        this._folder.subtitle = escape(this._place ? short(this._place) : 'Not chosen yet');
        this._entry.sensitive = !!this._place;
    }

    _pick() {
        const dialog = new Gtk.FileDialog({title: 'A folder with documents', initial_folder: Gio.File.new_for_path(this._place || GLib.get_home_dir())});
        dialog.select_folder(this.widget.get_root(), null, (_d, res) => {
            try {
                this._set(dialog.select_folder_finish(res).get_path());
                GLib.file_set_contents(LAST, this._place);
                this._entry.grab_focus();
            } catch {}
        });
    }

    ask(question) {
        if (!question.trim() || !this._place) return;
        this._entry.sensitive = false;
        this._answer.visible = true;
        this._from.visible = false;
        this._said.label = 'Reading your documents… The first time in a big folder this takes a minute.';
        this._asked = ask('folder', {folder: this._place, question}, (got, error) => {
            this._asked = null;
            this._entry.sensitive = true;
            this._said.label = got?.text ?? error;
            this._said.halign = /^[^A-Za-z]*[\u0590-\u08ff]/.test(this._said.label) ? Gtk.Align.END : Gtk.Align.START;
            for (const row of this._sources) this._from.remove(row);
            this._sources = (got?.sources ?? []).map(({name, path, page, text}) => {
                const row = new Adw.ActionRow({title: escape(page ? `${name}, page ${page}` : name), subtitle: escape(`“${text}…”`), activatable: true});
                row.subtitle_lines = 2;
                row.add_suffix(new Gtk.Image({icon_name: 'go-next-symbolic', css_classes: ['dim-label']}));
                row.connect('activated', () => openAt(path, page));
                this._from.add(row);
                return row;
            });
            this._from.visible = !!this._sources.length;
            if (got) this._from.description = `${got.files} documents were searched${got.more ? ', the first 500 of the folder' : ''}${got.empty ? `; ${got.empty} have no words in them (scanned pages)` : ''}.`;
        });
    }
}
