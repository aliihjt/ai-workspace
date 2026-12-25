// Settings › Tools › Your shop or page: what Claude answers customers from, and writes posts with (~/AI/shop.md, a plain text file).

import Adw from 'gi://Adw?version=1';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

const FILE = GLib.build_filenamev([GLib.get_home_dir(), 'AI', 'shop.md']);
const START = `What I sell:

Prices:

Sizes and how to choose:

Sending: cities, days, cost

Giving back or changing:

How I talk to customers:
`;

export function shopGroup() {
    const group = new Adw.PreferencesGroup({title: 'Your shop or page', description: 'Prices, sizes, sending, rules. Select a customer’s message anywhere and click “Reply”: Claude’s answers come from here. Persian or English.'});
    let text = '';
    try {
        text = new TextDecoder().decode(GLib.file_get_contents(FILE)[1]);
    } catch {}
    const view = new Gtk.TextView({wrap_mode: Gtk.WrapMode.WORD_CHAR, top_margin: 12, bottom_margin: 12, left_margin: 14, right_margin: 14, css_classes: ['aiw-notes']});
    view.buffer.text = text || START;
    const scroll = new Gtk.ScrolledWindow({child: view, min_content_height: 190, max_content_height: 420, propagate_natural_height: true, css_classes: ['card'], overflow: Gtk.Overflow.HIDDEN});
    let timer = 0;
    view.buffer.connect('changed', () => {  // saved a moment after the typing stops
        if (timer) GLib.source_remove(timer);
        timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 700, () => {
            timer = 0;
            GLib.mkdir_with_parents(GLib.path_get_dirname(FILE), 0o700);
            GLib.file_set_contents(FILE, view.buffer.text);
            return GLib.SOURCE_REMOVE;
        });
    });
    group.add(scroll);
    group.view = view;
    return group;
}
