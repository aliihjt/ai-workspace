// Settings › Tools › Snippets: the short words and what they become.

import Adw from 'gi://Adw?version=1';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

import {goodKey, readSnippets, writeSnippets} from '../shell/claude@aiworkspace/snippetlist.js';

const escape = text => GLib.markup_escape_text(text, -1);

export function snippetsGroup() {
    const group = new Adw.PreferencesGroup({title: 'Snippets', description: 'Type the short word and a space, and the text takes its place. In apps where that does not work, the snippets are next to the cursor. {date} and {time} become today’s.'});
    const fresh = new Adw.ExpanderRow({title: 'New snippet', subtitle: 'For example “;addr” for your address'});
    fresh.add_prefix(new Gtk.Image({icon_name: 'list-add-symbolic'}));
    const key = new Adw.EntryRow({title: 'Short word, without a space'}), text = new Adw.EntryRow({title: 'What it becomes', show_apply_button: true});
    const said = new Adw.ActionRow({visible: false});
    for (const row of [key, text, said]) fresh.add_row(row);
    let rows = [];
    const fill = () => {
        rows.forEach(row => group.remove(row));
        rows = readSnippets().map(s => {
            const row = new Adw.ActionRow({title: escape(s.key), subtitle: escape(s.text)});
            row.subtitle_lines = 2;
            const edit = new Gtk.Button({icon_name: 'document-edit-symbolic', valign: Gtk.Align.CENTER, tooltip_text: 'Change it', css_classes: ['flat']});
            edit.connect('clicked', () => {
                [key.text, text.text] = [s.key, s.text];
                fresh.expanded = true;
                text.grab_focus();
            });
            const drop = new Gtk.Button({icon_name: 'user-trash-symbolic', valign: Gtk.Align.CENTER, tooltip_text: 'Delete it', css_classes: ['flat']});
            drop.connect('clicked', () => {
                writeSnippets(readSnippets().filter(o => o.key !== s.key));
                fill();
            });
            row.add_suffix(edit);
            row.add_suffix(drop);
            group.add(row);
            return row;
        });
    };
    text.connect('apply', () => {
        const k = key.text.trim(), t = text.text.trim();
        said.visible = !goodKey(k) || !t;
        said.title = !goodKey(k) ? 'The short word needs 2 to 30 letters and no space.' : 'Write what it becomes.';
        if (said.visible) return;
        writeSnippets([...readSnippets().filter(s => s.key !== k), {key: k, text: t}]);
        key.text = text.text = '';
        fresh.expanded = false;
        fill();
    });
    group.add(fresh);
    fill();
    return group;
}
