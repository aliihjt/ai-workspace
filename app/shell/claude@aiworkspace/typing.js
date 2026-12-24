// Typing: the emoji picker, and a pill that shows the language when it changes (فا / EN is what is on the key caps).
// Both work without Claude and are settings in 4lii's Taste.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {getInputSourceManager} from 'resource:///org/gnome/shell/ui/status/keyboard.js';

import {ask} from './ai.js';
import {Popup, pasteText} from './extras.js';
import {hint} from './hint.js';

const DATA = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace']);
const EMOJI = GLib.build_filenamev([DATA, 'app', 'assets', 'emoji.json']);  // [[group, [[emoji, words in English and Persian]]]]
const RECENT = GLib.build_filenamev([DATA, 'emoji-recent.json']);
const COLUMNS = 10, FOUND = 80, KEEP_RECENT = 30;
const GROUP_ICONS = ['people', 'body', 'nature', 'food', 'travel', 'activities', 'objects', 'symbols', 'flags']
    .map(name => `emoji-${name}-symbolic`);

const readJson = path => {
    try {
        return JSON.parse(new TextDecoder().decode(GLib.file_get_contents(path)[1]));
    } catch {
        return null;
    }
};

export class EmojiPicker {
    constructor(ext) {
        this._ext = ext;
    }

    // at: where the cursor is ({x, top, bottom}); without it, in the middle
    toggle(at = null) {
        if (this._popup) this._popup.close();
        else this.show(at);
    }

    show(at) {
        this._groups ??= readJson(EMOJI) ?? [];
        const recent = (readJson(RECENT) ?? []).filter(e => typeof e === 'string');
        const popup = this._popup = new Popup('aiw-emoji', () => {
            this._popup = null;
            this._asking?.cancel();
            this._asking = null;
        });
        const card = popup.card;
        const entry = new St.Entry({hint_text: 'Search emoji, in English or Persian…', style_class: 'aiw-popup-entry', can_focus: true, x_expand: true});
        const tabs = new St.BoxLayout({style_class: 'aiw-emoji-tabs', x_align: Clutter.ActorAlign.CENTER, x_expand: true});
        const grid = new St.BoxLayout({vertical: true, style_class: 'aiw-emoji-grid'});
        const scroll = new St.ScrollView({style_class: 'aiw-emoji-scroll', hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC, overlay_scrollbars: true});
        scroll.set_child(grid);
        const line = new St.BoxLayout({style_class: 'aiw-clip-head'});
        line.add_child(entry);
        card.add_child(line);
        card.add_child(tabs);
        card.add_child(scroll);

        let first = null;
        const fill = items => {
            grid.destroy_all_children();
            scroll.vadjustment.value = 0;
            first = items[0]?.[0] ?? null;
            if (!first) grid.add_child(new St.Label({text: 'Nothing found. Try another word.', style_class: 'aiw-clip-empty'}));
            for (let i = 0; i < items.length; i += COLUMNS) {
                const row = new St.BoxLayout({style_class: 'aiw-emoji-row'});
                for (const [emoji, words] of items.slice(i, i + COLUMNS)) {
                    const button = new St.Button({label: emoji, style_class: 'aiw-emoji-button', can_focus: true, accessible_name: words});
                    button.connect('clicked', () => this._put(emoji, recent));
                    row.add_child(button);
                }
                grid.add_child(row);
            }
        };
        const all = this._groups.flatMap(([, items]) => items);
        const open = [];
        const choose = n => {
            open.forEach(({button}, i) => (i === n ? button.add_style_pseudo_class('checked') : button.remove_style_pseudo_class('checked')));
            if (n >= 0) fill(open[n].items);
        };
        const tab = (icon, name, items) => {
            const n = open.length;
            const button = new St.Button({style_class: 'aiw-emoji-tab', can_focus: true, accessible_name: name,
                child: new St.Icon({icon_name: icon, icon_size: 18})});
            button.connect('clicked', () => {
                entry.set_text('');
                choose(n);
            });
            tabs.add_child(hint(button, name));
            open.push({button, items});
        };
        if (recent.length) tab('emoji-recent-symbolic', 'Used lately', recent.map(e => all.find(([x]) => x === e) ?? [e, e]));
        this._groups.forEach(([name, items], i) => tab(GROUP_ICONS[i] ?? 'emoji-symbols-symbolic', name, items));
        choose(0);

        const say = text => {
            fill([]);
            grid.get_first_child().text = text;
        };
        if (this._ext.canAI('aiwriting')) {
            const claude = new St.Button({style_class: 'aiw-emoji-tab', can_focus: true, accessible_name: 'Claude suggests',
                child: new St.Icon({gicon: this._ext.claudeIcon(), icon_size: 18}), y_align: Clutter.ActorAlign.CENTER});
            claude.connect('clicked', () => {
                const wish = entry.text.trim();
                entry.grab_key_focus();
                choose(-1);
                if (!wish) {
                    say('Write a feeling or your message in the line above, then click here.');
                    return;
                }
                say('Claude is looking…');
                this._asking?.cancel();
                this._asking = ask('emoji', {wish}, (got, error) => {
                    this._asking = null;
                    // only real emojis: what the picker knows, with or without the sign that makes them colourful
                    const plain = e => e.replace(/\ufe0f/g, '');
                    const items = (got?.emojis ?? []).map(e => all.find(([x]) => plain(x) === plain(e))).filter(Boolean);
                    if (items.length) fill([...new Set(items)]);
                    else say(error ?? 'Claude found none. Say it another way.');
                });
            });
            line.add_child(hint(claude, 'Claude finds the ones that fit a feeling or your message'));
        }
        entry.clutter_text.connect('text-changed', () => {
            this._asking?.cancel();
            this._asking = null;
            // the Persian letters ی and ک come in two forms, by keyboard
            const words = entry.get_text().toLowerCase().replace(/\u064A/g, '\u06CC').replace(/\u0643/g, '\u06A9').split(/\s+/).filter(Boolean);
            if (!words.length) {
                choose(0);
                return;
            }
            const hits = all.map(item => [item, words.map(w => (` ${item[1]} `.includes(` ${w} `) ? 2 : item[1].includes(w) ? 1 : 0))])
                .filter(([, points]) => points.every(p => p));
            hits.sort((a, b) => Math.min(...b[1]) - Math.min(...a[1]));  // whole words first
            choose(-1);
            fill(hits.slice(0, FOUND).map(([item]) => item));
        });
        entry.clutter_text.connect('activate', () => first && this._put(first, recent));
        entry.clutter_text.connect('key-press-event', (_a, event) => {
            if (event.get_key_symbol() !== Clutter.KEY_Down) return Clutter.EVENT_PROPAGATE;
            grid.get_first_child()?.get_first_child()?.grab_key_focus?.();
            return Clutter.EVENT_STOP;
        });
        card.connect('key-press-event', (_a, event) => {
            const to = {[Clutter.KEY_Down]: St.DirectionType.DOWN, [Clutter.KEY_Up]: St.DirectionType.UP,
                [Clutter.KEY_Left]: St.DirectionType.LEFT, [Clutter.KEY_Right]: St.DirectionType.RIGHT}[event.get_key_symbol()];
            if (to === undefined) return Clutter.EVENT_PROPAGATE;
            card.navigate_focus(global.stage.get_key_focus(), to, false);
            return Clutter.EVENT_STOP;
        });
        this._ext.trackRainbow(card);
        popup.near(at);
        entry.grab_key_focus();
    }

    _put(emoji, recent) {
        this._popup?.close();
        try {
            GLib.file_set_contents(RECENT, JSON.stringify([emoji, ...recent.filter(e => e !== emoji)].slice(0, KEEP_RECENT)));
        } catch (e) {
            console.error(`AI Workspace: emoji: ${e.message}`);
        }
        pasteText(emoji, {restore: true});
    }

    destroy() {
        this._popup?.close();
        this._groups = null;
    }
}

const GLYPHS = {fa: '\u0641\u0627', ar: '\u0639', ir: '\u0641\u0627'};  // others: their two letters

export class LanguagePill {
    constructor(ext) {
        this._ext = ext;
        this._manager = getInputSourceManager();
        this._last = this._manager.currentSource?.id;
        this._id = this._manager.connect('current-source-changed', () => this._changed());
    }

    _changed() {
        const source = this._manager.currentSource;
        if (!source || source.id === this._last) return;
        const first = !this._last;  // log-in, not a change
        this._last = source.id;
        if (!first) this._show(source);
    }

    _show(source) {
        this._drop();
        const pill = this._pill = new St.BoxLayout({vertical: true, style_class: `aiw-language${this._ext.isLight() ? ' aiw-light' : ''}`});
        const short = source.shortName.replace(/[^a-z]/gi, '').slice(0, 2).toLowerCase();
        pill.add_child(new St.Label({text: GLYPHS[short] ?? short.toUpperCase(), style_class: 'aiw-language-big', x_align: Clutter.ActorAlign.CENTER}));
        pill.add_child(new St.Label({text: source.displayName, style_class: 'aiw-language-name', x_align: Clutter.ActorAlign.CENTER}));
        Main.uiGroup.add_child(pill);
        const m = Main.layoutManager.focusMonitor ?? Main.layoutManager.primaryMonitor;
        const [, w] = pill.get_preferred_width(-1), [, h] = pill.get_preferred_height(-1);
        pill.set_position(Math.round(m.x + (m.width - w) / 2), Math.round(m.y + (m.height - h) / 2));
        this._timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 750, () => {
            this._timer = 0;
            pill.ease({opacity: 0, duration: 200, onComplete: () => this._pill === pill && this._drop()});
            return GLib.SOURCE_REMOVE;
        });
    }

    _drop() {
        if (this._timer) GLib.source_remove(this._timer);
        this._timer = 0;
        const pill = this._pill;
        this._pill = null;
        pill?.destroy();
    }

    destroy() {
        this._manager.disconnect(this._id);
        this._drop();
    }
}
