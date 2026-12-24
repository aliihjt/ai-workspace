// GNOME's Extensions app shows a "Settings" button for every extension: here it opens the real place, Settings ›
// 4lii's Taste, so there is one settings page only (settings.js).

import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const AIW = GLib.build_filenamev([GLib.get_home_dir(), '.local', 'bin', 'aiw']);

export default class TastePreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        window.set_default_size(480, 260);
        const page = new Adw.PreferencesPage();
        const group = new Adw.PreferencesGroup({title: "4lii's Taste"});
        const row = new Adw.ActionRow({title: 'Open the settings in Settings', activatable: true});
        const open = () => {
            try {
                Gio.Subprocess.new([AIW, 'home', 'taste'], Gio.SubprocessFlags.NONE);
                window.close();
            } catch (e) {
                row.subtitle = `Could not open Settings: ${e.message}`;
            }
        };
        row.connect('activated', open);
        group.add(row);
        page.add(group);
        window.add(page);
        GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            open();
            return GLib.SOURCE_REMOVE;
        });
    }
}
