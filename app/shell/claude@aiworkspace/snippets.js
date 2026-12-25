// Snippets: a short word becomes a longer text. Typed with a space after it, in apps that tell the desktop what is around the
// cursor (GNOME's own and most others on Wayland); everywhere else the list types it with one click.
// $DATA/snippets.json: [{key, text}], written by Settings › Tools. {date} and {time} in a text become today's.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {Popup, pasteText} from './extras.js';
import {hint} from './hint.js';
import {expand, readSnippets, SNIPPETS} from './snippetlist.js';

const PRIVATE = 1 << 11, SECRET = new Set([8, 9]);  // a password or PIN field: never read

export class Snippets {
    constructor(ext) {
        this._ext = ext;
        this._list = readSnippets();
        this._watch = Gio.File.new_for_path(SNIPPETS).monitor_file(Gio.FileMonitorFlags.WATCH_MOVES, null);
        this._watch.connect('changed', () => (this._list = readSnippets()));
        this._id = Main.inputMethod.connect('surrounding-text-set', () => this._typed());
    }

    get any() { return this._list.length > 0; }

    _typed() {
        const im = Main.inputMethod;
        if (!this._list.length || this._busy || SECRET.has(im._purpose) || im._hints & PRIVATE) return;
        const [text, cursor, anchor] = im.getSurroundingText();
        if (!text || cursor !== anchor) return;
        const got = expand([...text].slice(0, cursor).join(''), this._list);
        if (!got) return;
        // not inside the app's own message
        this._busy = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            this._busy = 0;
            im.delete_surrounding(-got.length, got.length);
            im.commit(got.text);
            return GLib.SOURCE_REMOVE;
        });
    }

    toggle(at = null) {
        if (this._popup) {
            this._popup.close();
            return;
        }
        const popup = this._popup = new Popup('aiw-writer', () => (this._popup = null));
        const line = new St.BoxLayout({style_class: 'aiw-clip-head'});
        line.add_child(new St.Label({text: 'Your snippets', style_class: 'aiw-popup-title', x_expand: true, y_align: Clutter.ActorAlign.CENTER}));
        const change = new St.Button({label: this._list.length ? 'Change' : 'Make one', style_class: 'aiw-popup-link', can_focus: true});
        change.connect('clicked', () => {
            popup.close();
            this._ext.openHome('tools');
        });
        line.add_child(hint(change, 'In Settings › Tools'));
        popup.card.add_child(line);
        const box = new St.BoxLayout({vertical: true});
        for (const {key, text} of this._list) {
            const item = new St.Button({style_class: 'aiw-clip-item', can_focus: true, x_expand: true, accessible_name: `${key}: ${text}`});
            const words = new St.Label({text: `${key}   ${text.replace(/\s+/g, ' ')}`});
            words.clutter_text.ellipsize = Pango.EllipsizeMode.END;
            item.set_child(words);
            item.connect('clicked', () => {
                popup.close();
                pasteText(expand(`${key} `, this._list).text.replace(/ $/, ''), {restore: true});
            });
            box.add_child(item);
        }
        if (!this._list.length) box.add_child(new St.Label({text: 'A short word becomes a longer text: “;addr” your address.', style_class: 'aiw-popup-help'}));
        const scroll = new St.ScrollView({hscrollbar_policy: St.PolicyType.NEVER, vscrollbar_policy: St.PolicyType.AUTOMATIC, overlay_scrollbars: true, style: 'max-height: 320px;'});
        scroll.set_child(box);
        popup.card.add_child(scroll);
        this._ext.trackEdge(popup.card);
        popup.near(at);
        (box.get_first_child().can_focus ? box.get_first_child() : change).grab_key_focus();
    }

    destroy() {
        if (this._busy) GLib.source_remove(this._busy);
        this._watch.cancel();
        Main.inputMethod.disconnect(this._id);
        this._popup?.close();
    }
}
