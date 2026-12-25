// After a screenshot: a small picture in the corner with buttons (draw on it, show the file, delete it) in place of
// GNOME's notification. The picture is already on the clipboard and in Pictures › Screenshots, as always.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {hint} from './hint.js';

const AIW = GLib.build_filenamev([GLib.get_home_dir(), '.local', 'bin', 'aiw']);
const STAY_S = 8, WIDTH = 230, HEIGHT = 144;

export class Shots {
    constructor(ext) {
        this._ext = ext;
        this._id = Main.screenshotUI.connect('screenshot-taken', (_ui, file) => {
            if (file) this.show(file);
        });
    }

    show(file) {
        this.close();
        // the same news twice is one too many: GNOME's own "Screenshot captured" goes
        for (const source of Main.messageTray.getSources()) {
            if ((source.icon ?? source.gicon)?.to_string?.().includes('screenshot-recorded-symbolic')) source.destroy();
        }
        this._file = file;
        const card = this._card = new St.BoxLayout({vertical: true, reactive: true, track_hover: true,
            style_class: `aiw-shot${this._ext.isLight() ? ' aiw-light' : ''}`});
        const picture = new St.Button({style_class: 'aiw-shot-picture', can_focus: true, accessible_name: 'Draw on the screenshot',
            width: WIDTH, height: HEIGHT});
        picture.set_style(`background-image: url("${file.get_uri()}");`);
        picture.connect('clicked', () => this._edit());
        card.add_child(hint(picture, 'Click to draw on it, hide a part or cut it'));
        const row = new St.BoxLayout({style_class: 'aiw-shot-row', x_align: Clutter.ActorAlign.CENTER, x_expand: true});
        const claude = this._ext.canAI('aishots'), path = file.get_path();
        for (const [icon, words, run] of [
            ...claude ? [
                [this._ext.claudeIcon(), 'Ask Claude about it', () => this._ext.askAboutPicture(path)],
                ['format-text-rich-symbolic', 'Take the words out of it, to copy or translate', () => this._ext.openWriter({words: path})],
            ] : [],
            ...this._ext._part_screentools ? [['edit-select-all-symbolic', 'Copy the words in it, read on this PC', () => this._ext._part_screentools?.read(path)]] : [],
            ...this._ext.conf.studio === 'on' ? [['image-x-generic-symbolic', 'Ready to post: background, size, your logo', () => this._ext.runAiw(['studio', path])]] : [],
            ['document-edit-symbolic', 'Draw on it, hide a part or cut it', () => this._edit()],
            ['folder-open-symbolic', 'Show the file', () => this._folder()],
            ['user-trash-symbolic', 'Delete it (goes to the Trash)', () => this._delete()],
            ['window-close-symbolic', 'Close. The picture is saved and copied.', () => {}],
        ]) {
            const button = new St.Button({style_class: 'aiw-shot-button', can_focus: true, accessible_name: words,
                child: new St.Icon({...typeof icon === 'string' ? {icon_name: icon} : {gicon: icon}, icon_size: 16})});
            button.connect('clicked', () => {
                this.close();
                run();
            });
            row.add_child(hint(button, words));
        }
        card.add_child(row);
        Main.layoutManager.addTopChrome(card);
        const m = Main.layoutManager.primaryMonitor;
        const [, w] = card.get_preferred_width(-1), [, h] = card.get_preferred_height(-1);
        card.set_position(m.x + m.width - w - 20, m.y + m.height - h - 96);  // above the dock
        card.opacity = 0;
        card.ease({opacity: 255, duration: 180, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
        this._left = STAY_S;
        this._timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => {
            if (card.hover) this._left = STAY_S;
            if (--this._left > 0) return GLib.SOURCE_CONTINUE;
            this._timer = 0;
            this.close();
            return GLib.SOURCE_REMOVE;
        });
    }

    _edit() {
        Gio.Subprocess.new([AIW, 'shot', this._file.get_path()], Gio.SubprocessFlags.NONE);
        this.close();
    }

    _folder() {
        Gio.DBus.session.call('org.freedesktop.FileManager1', '/org/freedesktop/FileManager1', 'org.freedesktop.FileManager1',
            'ShowItems', new GLib.Variant('(ass)', [[this._file.get_uri()], '']), null, Gio.DBusCallFlags.NONE, -1, null, null);
    }

    _delete() {
        this._file.trash_async(GLib.PRIORITY_DEFAULT, null, (file, res) => {
            try {
                file.trash_finish(res);
            } catch (e) {
                Main.notify('Screenshot', `It could not be deleted: ${e.message}`);
            }
        });
    }

    close() {
        if (this._timer) GLib.source_remove(this._timer);
        this._timer = 0;
        const card = this._card;
        this._card = null;
        if (!card) return;
        card.hide();
        card.destroy();
    }

    destroy() {
        Main.screenshotUI.disconnect(this._id);
        this.close();
    }
}
