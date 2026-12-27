// Settings: the one app for this computer and for Claude (owner's wish: AI Home and the system's Settings in one).
// Claude: Talk (an orb that listens), Chats, Memory, Tools, Customize, the account. This desktop: Themes, 4lii's Taste
// (every setting of ours), This PC. System: Wi-Fi, display, sound, power… (system.js).
// It is a window onto the same Claude as the Windows-key panel: the desktop (the GNOME Shell extension) runs
// Claude and the voice; this app asks over D-Bus (org.aiworkspace.Claude, Home* methods) and follows the
// signal Event. Started with `aiw home` (gjs -m). GTK 4 + libadwaita, nothing else.

import Cairo from 'cairo';
import System from 'system';

import Adw from 'gi://Adw?version=1';
import Gdk from 'gi://Gdk?version=4.0';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';
import Pango from 'gi://Pango';

import {StartupPage, StoragePage} from './pc.js';
import {OS_NAME, aboutPage} from './about.js';
import {CloudPage} from './cloud.js';
import {GamesPage} from './games.js';
import {PhonePage} from './phone.js';
import {FilesPage, sensorsGroup} from './files.js';
import {InternetPage} from './internet.js';
import {ScreenTimePage} from './screentime.js';
import {PlansPage} from './plans.js';
import {appsGroup} from './apps.js';
import {shopGroup} from './shop.js';
import {snippetsGroup} from './snippets.js';
import {VaultGroup} from './vault.js';
import {SafetyPage} from './safety.js';
import {UpdatesPage} from './updates.js';
import {SYSTEM, systemPage, wordsOf} from './system.js';
import {CustomizePage} from '../shell/claude@aiworkspace/customize.js';
import {TasteSettings} from '../shell/claude@aiworkspace/settings.js';
import {PAGES, SETTINGS_FILE, readSettings, writeSettings} from '../shell/claude@aiworkspace/taste.js';
import {ask} from '../shell/claude@aiworkspace/ai.js';
import {MODES, madeModes} from '../shell/claude@aiworkspace/modes.js';
import {THEMES, madeThemes, wallpaper} from '../shell/claude@aiworkspace/themes.js';

const NAME = 'org.aiworkspace.Claude';
const PATH = '/org/aiworkspace/Claude';
const HOME = GLib.get_home_dir();
const AIW = GLib.build_filenamev([HOME, '.local', 'bin', 'aiw']);
const MEMORY = GLib.build_filenamev([HOME, 'AI', 'memory.md']);
const HEALTH_QUESTION = 'Check my PC’s health: is anything making it slow, hot or full? Tell me what to fix first.';
const CLAUDE_LINUX = 'https://code.claude.com/docs/en/desktop-linux';
const COLOURS_CSS = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace', 'colours', 'gtk-4.0.css']);  // the desktop writes it

const CSS = `
.aiw-home .navigation-sidebar row { min-height: 38px; }
.aiw-glass { background-color: alpha(currentColor, 0.06); border-radius: 18px; }
.aiw-card { padding: 22px 26px; }
.aiw-status { font-size: 20pt; font-weight: 800; }
.aiw-small { opacity: 0.7; }
.aiw-heard { font-style: italic; opacity: 0.75; font-size: 12pt; }
.aiw-answer { font-size: 13pt; }
.aiw-report { font-family: monospace; font-size: 10.5pt; }
.aiw-theme { padding: 10px; border-radius: 20px; }
.aiw-theme picture { border-radius: 12px; }
.aiw-theme.chosen { box-shadow: inset 0 0 0 3px @accent_bg_color; }
.aiw-notes { background: none; }
.aiw-photo { border-radius: 10px; }
.aiw-photo-button { padding: 4px; }
.aiw-bar { background: alpha(@accent_bg_color, 0.55); border-radius: 7px; }
.aiw-bar-chosen .aiw-bar { background: @accent_bg_color; }
.aiw-bar-day { border-radius: 12px; padding: 10px 2px; margin: 4px; }
.aiw-category { min-width: 34px; min-height: 34px; border-radius: 10px; color: @accent_fg_color; margin: 6px 4px 6px 0; background: @accent_bg_color; }
.aiw-step { min-width: 26px; min-height: 26px; border-radius: 999px; font-weight: 700; background-color: alpha(currentColor, 0.12); }
.aiw-code label.title { font-size: 22pt; font-weight: 800; letter-spacing: 3px; }
.aiw-section { font-size: 9.5pt; font-weight: 700; opacity: 0.6; padding: 14px 10px 4px 10px; }
.aiw-find { margin: 2px 10px 8px 10px; border-radius: 999px; }
.aiw-master { padding: 6px 0; }
.aiw-master label.title { font-size: 14pt; font-weight: 700; }
.aiw-search { border-radius: 999px; min-height: 40px; }
.aiw-mode { padding: 14px 12px; border-radius: 16px; }
.aiw-mode:checked { background: alpha(@accent_bg_color, 0.16); box-shadow: inset 0 0 0 2px @accent_bg_color; }
.aiw-round { border-radius: 999px; min-width: 44px; min-height: 44px; padding: 0; }
.aiw-entry { border-radius: 999px; min-height: 44px; padding: 0 18px; }
`;

function call(method, params = null, replyType = null) {
    try {
        return Gio.DBus.session.call_sync(NAME, PATH, NAME, method, params,
            replyType ? new GLib.VariantType(replyType) : null, Gio.DBusCallFlags.NO_AUTO_START, 3000, null);
    } catch {
        return null;
    }
}

function run(argv, done = null) {
    try {
        const proc = Gio.Subprocess.new(argv, Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_MERGE);
        proc.communicate_utf8_async(null, null, (p, res) => {
            let out = '';
            try {
                [, out] = p.communicate_utf8_finish(res);
            } catch {}
            done?.(out ?? '');
        });
        return true;
    } catch {
        return false;
    }
}

function readText(path) {
    try {
        const [ok, bytes] = GLib.file_get_contents(path);
        return ok ? new TextDecoder().decode(bytes) : '';
    } catch {
        return '';
    }
}

function label(text, classes = [], extra = {}) {
    return new Gtk.Label({label: text, wrap: true, wrap_mode: Pango.WrapMode.WORD_CHAR, xalign: 0,
        css_classes: classes, ...extra});
}

// ------------------------------------------------------------------ the orb: listens, thinks, talks
const REST = 0.73;  // the orb's size when nothing happens

class Orb {
    constructor(onClick) {
        this._mode = 'idle';
        this.level = 0;
        this._t = 0;
        this._tick = 0;
        this._shown = 0;
        this.widget = new Gtk.DrawingArea({content_width: 240, content_height: 240, halign: Gtk.Align.CENTER,
            cursor: Gdk.Cursor.new_from_name('pointer', null), focusable: true, accessible_role: Gtk.AccessibleRole.BUTTON,
            tooltip_text: 'Talk to Claude'});
        this.widget.set_draw_func((_a, cr, w, h) => this._draw(cr, w, h));
        const click = new Gtk.GestureClick();
        click.connect('released', () => onClick());
        this.widget.add_controller(click);
        const keys = new Gtk.EventControllerKey();
        keys.connect('key-pressed', (_c, key) => {
            if (key === Gdk.KEY_space || key === Gdk.KEY_Return) {
                onClick();
                return true;
            }
            return false;
        });
        this.widget.add_controller(keys);
        this._move();
    }

    get mode() { return this._mode; }
    set mode(mode) {
        this._mode = mode;
        this._move();
    }

    // it moves while it listens, thinks or talks, 30 times a second; with nothing to do it comes to rest and costs nothing
    _move() {
        if (this._tick) return;
        let last = 0;
        this._tick = this.widget.add_tick_callback((_w, clock) => {
            const now = clock.get_frame_time() / 1e6;
            if (last && now - last < 0.03) return GLib.SOURCE_CONTINUE;
            this._t += last ? Math.min(0.1, now - last) : 0;
            last = now;
            this.level *= 0.87;
            this.widget.queue_draw();
            if (this._mode !== 'idle' || this.level > 0.01 || Math.abs(this._shown - REST) > 0.002) return GLib.SOURCE_CONTINUE;
            this._tick = 0;
            return GLib.SOURCE_REMOVE;
        });
    }

    setLevel(v) {
        this.level = Math.max(this.level * 0.6, v);
        this._move();
    }

    _draw(cr, w, h) {
        const t = this._t;
        const cx = w / 2, cy = h / 2;
        const target = this.mode === 'listening' ? 0.80 + this.level * 0.35
            : this.mode === 'speaking' ? 0.82 + 0.10 * Math.abs(Math.sin(t * 7))
                : this.mode === 'thinking' ? 0.74 + 0.04 * Math.sin(t * 5) : REST;
        this._shown += (target - this._shown) * 0.36;
        const r = Math.min(w, h) / 2 * Math.min(0.98, this._shown);
        const spin = this.mode === 'thinking' ? t * 2.4 : t * 0.5;
        // the glow behind
        // the theme's colour in five tones
        const c = this.widget.get_style_context().lookup_color('accent_bg_color')[1];
        const base = [c.red, c.green, c.blue], tones = [0, 0.32, -0.22, 0.14, -0.1];
        for (let i = 0; i < tones.length; i++) {
            const a = spin + i * 2 * Math.PI / tones.length;
            const [cr_, cg, cb] = base.map(v => (tones[i] > 0 ? v + (1 - v) * tones[i] : v * (1 + tones[i])));
            const x = cx + Math.cos(a) * r * 0.32, y = cy + Math.sin(a) * r * 0.32;
            const glow = new Cairo.RadialGradient(x, y, 0, x, y, r * 0.95);
            glow.addColorStopRGBA(0, cr_, cg, cb, 0.85);
            glow.addColorStopRGBA(1, cr_, cg, cb, 0);
            cr.setSource(glow);
            cr.arc(cx, cy, r, 0, 2 * Math.PI);
            cr.fill();
        }
        // the glass edge and a soft highlight
        cr.setLineWidth(2);
        cr.setSourceRGBA(1, 1, 1, 0.28);
        cr.arc(cx, cy, r - 1, 0, 2 * Math.PI);
        cr.stroke();
        const shine = new Cairo.RadialGradient(
            cx - r * 0.35, cy - r * 0.45, 0, cx - r * 0.35, cy - r * 0.45, r * 0.7);
        shine.addColorStopRGBA(0, 1, 1, 1, 0.35);
        shine.addColorStopRGBA(1, 1, 1, 1, 0);
        cr.setSource(shine);
        cr.arc(cx, cy, r, 0, 2 * Math.PI);
        cr.fill();
        cr.$dispose?.();
    }
}

// ------------------------------------------------------------------ the window
class HomeWindow {
    constructor(app) {
        this.app = app;
        this.conf = readSettings();
        this.typing = false;
        this.window = new Adw.ApplicationWindow({application: app, title: 'Settings', default_width: 1060,
            default_height: 720});
        this.window.add_css_class('aiw-home');  // css_classes: would take away GTK's own ones, and with them the round corners
        const split = new Adw.NavigationSplitView({min_sidebar_width: 220, max_sidebar_width: 260});
        this.stack = new Gtk.Stack({transition_type: Gtk.StackTransitionType.CROSSFADE});

        const pages = [
            ['talk', 'Talk', 'audio-input-microphone-symbolic', 'Speak or type', () => this._talkPage()],
            ['chats', 'Chats', 'document-open-recent-symbolic', 'What you asked before', () => this._chatsPage()],
            ['memory', 'Memory', 'user-bookmarks-symbolic', 'What Claude knows about you', () => this._memoryPage()],
            ['tools', 'Tools', 'applications-utilities-symbolic', 'Windows, screen, clipboard', () => this._toolsPage()],
            ['customize', 'Customize', 'document-edit-symbolic', 'Tell Claude what to change', () => this._customizePage()],
            ['themes', 'Themes', 'applications-graphics-symbolic', 'Pick one, or describe one', () => this._themesPage()],
            ['games', 'Games', 'applications-games-symbolic', 'Steam, frame rate, graphics driver',
                () => (this._games = new GamesPage(run, this.taste, name => () => call('Action', new GLib.Variant('(s)', [name])))).widget],
            ['phone', 'Phone', 'phone-symbolic', 'iPhone: notifications, calls, what it plays', () => (this._phone = new PhonePage(run, this.taste)).widget],
            ['plans', 'Plans', 'x-office-calendar-symbolic', 'Calendar, tasks, reminders and your week', () => (this._plans = new PlansPage()).widget],
            ['files', 'Files', 'folder-symbolic', 'Ask your documents, find a photo, what was on the screen, tidy Downloads', () => (this._files = new FilesPage(run, this.taste)).widget],
            ['internet', 'Internet use', 'network-transmit-receive-symbolic', 'Each day, your package, DNS, low data', () => (this._internet = new InternetPage(run, this.taste)).widget],
            ['health', 'This PC', 'computer-symbolic', 'Health, storage, startup apps', () => this._pcPage()],
            ['account', 'Claude account', 'avatar-default-symbolic', 'Sign-in and the Claude app', () => this._accountPage()],
            ['taste', "4lii's Taste", 'emblem-system-symbolic', 'Dock, menus, voice, privacy, look', () => this._tastePage()],
        ];
        const desktop = ['plans', 'phone', 'themes', 'taste', 'games', 'files', 'internet', 'health'];
        const order = [...pages.filter(([id]) => !desktop.includes(id)).map(p => ['Claude', ...p]),
            ...desktop.map(id => ['This desktop', ...pages.find(p => p[0] === id)]),
            ...SYSTEM.map(p => ['System', p.id, p.title, p.icon, p.about, null]),
            ['System', 'cloud', 'Cloud files', 'folder-remote-symbolic', 'OneDrive, Google Drive, Dropbox, Nextcloud', () => (this._cloud = new CloudPage(run)).widget],
            ['System', 'safety', 'Sign-in and backup', 'dialog-password-symbolic', 'Fingerprint, go back in time, snapshots', () => (this._safety = new SafetyPage(run)).widget],
            ['System', 'updates', 'Updates', 'software-update-available-symbolic', 'New version of 4lii OS, automatic update, what is new',
                () => (this._updates = new UpdatesPage(run, AIW)).widget],
            ['System', 'about', `About ${OS_NAME}`, 'help-about-symbolic', 'Version, processor, memory',
                () => aboutPage(run, () => this.show('updates'))]];
        this._titles = Object.fromEntries(order.map(([, id, title]) => [id, title]));
        this.taste = new TasteSettings(call);
        const list = new Gtk.ListBox({css_classes: ['navigation-sidebar']});
        this._rows = {};
        for (const [section, id, title, icon, hint, build] of order) {
            if (build) this.stack.add_named(build(), id);  // the system's pages are made when they are opened
            const box = new Gtk.Box({spacing: 12});
            box.append(new Gtk.Image({icon_name: icon}));
            box.append(new Gtk.Label({label: title, xalign: 0}));
            const row = new Gtk.ListBoxRow({child: box, tooltip_text: hint});
            row._id = id;
            row._section = section;
            row._words = build ? `${title} ${hint}`.toLowerCase() : wordsOf(SYSTEM.find(p => p.id === id));
            if (id === 'taste') row._words += ` ${PAGES.flatMap(p => [p.title, ...p.groups.flatMap(g => g.rows.flatMap(r => r.slice(1)))]).join(' ').toLowerCase()}`;
            list.append(row);
            this._rows[id] = row;
        }
        list.set_header_func((row, before) => {
            row.set_header(before?._section === row._section ? null
                : new Gtk.Label({label: row._section, xalign: 0, css_classes: ['aiw-section']}));
        });
        const find = new Gtk.SearchEntry({placeholder_text: 'Search', css_classes: ['aiw-find']});
        const hit = row => find.text.toLowerCase().split(/\s+/).every(w => row._words.includes(w));
        list.set_filter_func(hit);
        list.set_placeholder(new Gtk.Label({label: 'Nothing found', margin_top: 24, css_classes: ['dim-label']}));
        const open = row => {
            this.show(row._id);
            if (row._id === 'taste' && find.text.trim()) this.taste.find(find.text.trim());
            split.show_content = true;
        };
        find.connect('search-changed', () => list.invalidate_filter());
        find.connect('activate', () => {
            const first = Object.values(this._rows).find(hit);
            if (first) open(first);
        });
        list.connect('row-activated', (_l, row) => open(row));

        const sideBox = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL});
        sideBox.append(new Adw.HeaderBar());
        sideBox.append(find);
        sideBox.append(new Gtk.ScrolledWindow({child: list, vexpand: true}));
        split.sidebar = new Adw.NavigationPage({title: 'Settings', child: sideBox});

        const contentBox = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL});
        const header = new Adw.HeaderBar();
        const fresh = new Gtk.Button({icon_name: 'list-add-symbolic', tooltip_text: 'New conversation'});
        fresh.connect('clicked', () => this._newConversation());
        header.pack_start(fresh);
        contentBox.append(header);
        contentBox.append(this.stack);
        this.stack.vexpand = true;
        split.content = new Adw.NavigationPage({title: 'Talk', child: contentBox});
        this._contentPage = split.content;
        this.window.set_content(split);

        list.select_row(this._rows.talk);
        this._list = list;
        this._listen();
        this.window.connect('notify::is-active', () => call('HomeActive', new GLib.Variant('(b)', [this.window.is_active])));
        this.window.connect('close-request', () => {
            call('HomeActive', new GLib.Variant('(b)', [false]));
            if (this.orb.mode === 'listening') call('HomeListen', new GLib.Variant('(b)', [false]));
            return false;
        });
        const keys = new Gtk.EventControllerKey();
        keys.connect('key-pressed', (_c, key, _code, state) => this._key(key, state));
        this.window.add_controller(keys);
    }

    _guestGroup() {
        const group = new Adw.PreferencesGroup({title: 'Guest mode', description: 'For lending this PC for a moment. Someone who tries hard can still find files: put what is private in the locked folder.'});
        group.add(this.taste.row('guest', 'Use it', 'A clean browser, a calculator and games; your windows, chats and notifications are away'));
        const row = new Adw.ActionRow({title: 'Start it now', subtitle: 'To end it, click End and give the password of this PC', activatable: true});
        row.add_suffix(new Gtk.Image({icon_name: 'go-next-symbolic', css_classes: ['dim-label']}));
        row.connect('activated', () => call('Action', new GLib.Variant('(s)', ['guest'])));
        group.add(row);
        return group;
    }

    show(id, tab = null) {
        const system = SYSTEM.find(p => p.id === id);
        if (system && !this.stack.get_child_by_name(id)) {
            this.stack.add_named(systemPage(system, id === 'privacy' ? [
                new VaultGroup(this.taste.row('locked', 'Use it', 'In the Control Center, and in the menu when you right-click files')).widget, this._guestGroup(),
                sensorsGroup(this.taste.row('sensors', 'Watch them', 'It also says so when an app turns the camera on'))] : null), id);
            this.taste.sync();
        }
        this.stack.visible_child_name = id;
        this._list.select_row(this._rows[id]);
        GLib.idle_add(GLib.PRIORITY_LOW, () => {  // the chosen page is seen in the list too
            const [ok, box] = this._rows[id].compute_bounds(this._list), view = this._list.get_ancestor(Gtk.ScrolledWindow)?.vadjustment;
            if (ok && view) view.clamp_page(box.get_y() - 40, box.get_y() + box.get_height() + 40);
            return GLib.SOURCE_REMOVE;
        });
        this._contentPage.title = this._titles[id];
        this.window.title = `${this._titles[id]} · Settings`;
        if (id === 'taste') this.taste.open(tab);
        if (id === 'health') this._openPc(tab);
        if (id === 'updates') this._updates.open();
        ({phone: this._phone, games: this._games, cloud: this._cloud, safety: this._safety, internet: this._internet})[id]?.open();
        if (id === 'plans') this._plans.open(tab);
        if (id === 'files') this._files.open(tab);
        if (id === 'tools' && tab === 'shop') {
            GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => this._shop.view.grab_focus() && GLib.SOURCE_REMOVE);
        }
        if (id === 'chats') this._fillChats();
        if (id === 'memory') this._fillMemory();
    }

    // ---- Talk: voice first
    _talkPage() {
        const page = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 18, margin_top: 18,
            margin_bottom: 22, margin_start: 28, margin_end: 28});
        this.orb = new Orb(() => this._orbClicked());
        page.append(this.orb.widget);
        this.status = label('', ['aiw-status'], {xalign: 0.5, justify: Gtk.Justification.CENTER, halign: Gtk.Align.CENTER});
        page.append(this.status);
        this.activity = label('', ['aiw-small'], {xalign: 0.5, halign: Gtk.Align.CENTER, visible: false});
        page.append(this.activity);

        // what you said and Claude's answer, in a glass card
        this.card = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 10, css_classes: ['aiw-glass', 'aiw-card'], valign: Gtk.Align.START,
            visible: false});
        this.heard = label('', ['aiw-heard'], {selectable: true});
        this.answer = label('', ['aiw-answer'], {selectable: true});
        this.card.append(this.heard);
        this.card.append(this.answer);
        // Allow / Don't allow
        this.approval = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 8, visible: false, margin_top: 6});
        this.approvalTitle = label('', ['heading']);
        this.approvalDetail = label('', ['aiw-small', 'aiw-report']);
        const buttons = new Gtk.Box({spacing: 10, halign: Gtk.Align.END});
        const deny = new Gtk.Button({label: 'Don’t allow', css_classes: ['pill']});
        const allow = new Gtk.Button({label: 'Allow', css_classes: ['pill', 'suggested-action']});
        deny.connect('clicked', () => this._decide(false));
        allow.connect('clicked', () => this._decide(true));
        buttons.append(deny);
        buttons.append(allow);
        this.approval.append(this.approvalTitle);
        this.approval.append(this.approvalDetail);
        this.approval.append(buttons);
        this.card.append(this.approval);
        const scroll = new Gtk.ScrolledWindow({child: this.card, vexpand: true, propagate_natural_height: true,
            hscrollbar_policy: Gtk.PolicyType.NEVER});
        this._scroll = scroll;
        // like Siri: with an answer on screen the orb gets smaller and the answer gets the room
        this.card.connect('notify::visible', () => {
            const size = this.card.visible ? 128 : 240;
            this.orb.widget.content_width = size;
            this.orb.widget.content_height = size;
        });
        const clamp = new Adw.Clamp({child: scroll, maximum_size: 760, vexpand: true});
        page.append(clamp);

        // bottom: ⌨ to type, like "Type to Siri"
        const bar = new Gtk.Box({spacing: 10, halign: Gtk.Align.CENTER});
        this.keyboard = new Gtk.Button({icon_name: 'input-keyboard-symbolic', tooltip_text: 'Type instead',
            css_classes: ['aiw-round', 'aiw-glass']});
        this.keyboard.connect('clicked', () => this._setTyping(!this.typing));
        this.entry = new Gtk.Entry({placeholder_text: 'Ask Claude…', css_classes: ['aiw-entry'], width_chars: 46,
            visible: false});
        this.entry.connect('activate', () => this._ask(this.entry.text));
        bar.append(this.keyboard);
        bar.append(this.entry);
        page.append(bar);
        this.hint = label('', ['aiw-small'], {xalign: 0.5, halign: Gtk.Align.CENTER});
        page.append(this.hint);
        this._setMode('idle');
        return page;
    }

    _setTyping(on) {
        this.typing = on;
        this.entry.visible = on;
        this.keyboard.icon_name = on ? 'audio-input-microphone-symbolic' : 'input-keyboard-symbolic';
        this.keyboard.tooltip_text = on ? 'Talk instead' : 'Type instead';
        if (on) {
            if (this.orb.mode === 'listening') call('HomeListen', new GLib.Variant('(b)', [false]));
            this.entry.grab_focus();
        }
        this._setMode(this.orb.mode);
    }

    _setMode(mode) {
        this.orb.mode = mode;
        const words = {
            listening: 'Listening…',
            transcribing: 'One moment…',
            thinking: 'Thinking…',
            working: 'Working on it…',
            speaking: '',
        };
        this.status.label = words[mode] ?? (this.typing ? 'Type your question' : 'Tap the orb and talk');
        this.status.visible = !!this.status.label;
        if (mode === 'listening' && this.live) this.status.label = 'I’m listening…';
        this.hint.label = mode === 'listening' && this.live ? 'Talk back, or say “thanks” when you’re done'
            : mode === 'listening' ? 'Tap the orb when you’re done'
            : this.typing ? 'Enter to send   ·   🎙 to talk' : 'Space to talk   ·   ⌨ or just start typing   ·   or hold the Windows key anywhere';
    }

    _orbClicked() {
        if (this.orb.mode === 'listening') {
            call('HomeListen', new GLib.Variant('(b)', [false]));
        } else if (!['thinking', 'working', 'transcribing'].includes(this.orb.mode)) {
            if (this.typing) this._setTyping(false);
            if (!call('HomeListen', new GLib.Variant('(b)', [true]))) this._notRunning();
        }
    }

    _key(key, state) {
        if (this.stack.visible_child_name !== 'talk' || this.typing) return false;
        if (state & (Gdk.ModifierType.CONTROL_MASK | Gdk.ModifierType.ALT_MASK)) return false;
        if (key === Gdk.KEY_space) {
            this._orbClicked();
            return true;
        }
        const ch = Gdk.keyval_to_unicode(key);
        if (ch > 32) {  // start typing: the keyboard takes over, with that letter
            this._setTyping(true);
            this.entry.text = String.fromCodePoint(ch);
            this.entry.set_position(-1);
            return true;
        }
        return false;
    }

    _ask(text) {
        text = (text ?? '').trim();
        if (!text) return;
        this.entry.text = '';
        this.show('talk');
        if (!call('HomeAsk', new GLib.Variant('(s)', [text]))) {
            this._notRunning();
            return;
        }
        this._turn(text);
    }

    _activity(text) {
        this.activity.label = text;
        this.activity.visible = !!text;
    }

    _turn(question) {
        this.card.visible = true;
        this.heard.label = question;
        this.heard.visible = !!question;
        this.answer.label = '';
        this.approval.visible = false;
    }

    _decide(allow) {
        this.approval.visible = false;
        call('HomeApprove', new GLib.Variant('(b)', [allow]));
    }

    _notRunning() {
        this.card.visible = true;
        this.heard.visible = false;
        this.answer.label = 'Claude in the desktop is not running. Log out and in once, then try again.';
    }

    _newConversation() {
        call('NewConversation');
        this.card.visible = false;
        this.activity.visible = false;
        this.show('talk');
    }

    // every message of the helper, as the desktop gets it
    _listen() {
        this._sub = Gio.DBus.session.signal_subscribe(null, NAME, 'Event', PATH, null, Gio.DBusSignalFlags.NONE,
            (_c, _s, _p, _i, _n, params) => {
                try {
                    this._event(JSON.parse(params.deep_unpack()[0]));
                } catch (e) {
                    logError(e);
                }
            });
        const reply = call('History', null, '(s)');
        if (!reply) return;
        try {
            const now = JSON.parse(reply.deep_unpack()[0]);
            this.voice = now.voice;
            const last = now.history.at(-1);
            if (last?.now) {
                this._turn(last.q);
                this.answer.label = last.a ?? '';
            }
            if (now.approval) this._event(now.approval);
            this._setMode(now.speaking ? 'speaking' : now.state);
        } catch {}
    }

    _event(msg) {
        switch (msg.type) {
        case 'state':
            this._setMode(msg.state === 'idle' ? (this.orb.mode === 'speaking' ? 'speaking' : 'idle') : msg.state);
            if (msg.state === 'idle') this.activity.visible = false;
            break;
        case 'level':
            this.orb.setLevel(msg.value);
            break;
        case 'live':  // a live conversation: Claude listens again after its answer, until silence or “thanks”
            this.live = !!msg.on;
            this._setMode(this.orb.mode);
            break;
        case 'speaking':
            this._setMode(msg.on ? 'speaking' : 'idle');
            break;
        case 'turn':  // a new question, asked here, in the panel or by voice
            this._turn(msg.text);
            break;
        case 'heard':
            if (msg.text) this._turn(msg.text);
            else this._activity('I didn’t catch that. Try again, or type.');
            break;
        case 'text':
        case 'done':
            this.card.visible = true;
            if (msg.text) this.answer.label = msg.text;
            if (msg.type === 'done') this.activity.visible = false;
            break;
        case 'error':
            this.card.visible = true;
            this.answer.label = msg.text ?? 'Something went wrong.';
            this.activity.visible = false;
            this._setMode('idle');
            break;
        case 'activity':
            this._activity(msg.text ?? '');
            break;
        case 'approve':
            this.card.visible = true;
            this.approvalTitle.label = msg.title || 'Claude wants to make a change';
            this.approvalDetail.label = msg.detail || '';
            this.approvalDetail.visible = !!msg.detail;
            this.approval.visible = true;
            if (this.window.is_active) this.show('talk');
            GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {  // Allow / Don't allow in view
                const adj = this._scroll.vadjustment;
                adj.value = adj.upper - adj.page_size;
                return GLib.SOURCE_REMOVE;
            });
            break;
        }
    }

    // ---- Chats: the same history as the panel
    _chatsPage() {
        const page = new Adw.PreferencesPage();
        this._chats = new Adw.PreferencesGroup({title: 'Your conversations',
            description: 'What you asked Claude here and with the Windows key, newest first.'});
        const clear = new Gtk.Button({label: 'Clear', css_classes: ['flat'], valign: Gtk.Align.CENTER});
        clear.connect('clicked', () => {
            call('Action', new GLib.Variant('(s)', ['clearhistory']));
            GLib.timeout_add(GLib.PRIORITY_DEFAULT, 300, () => {
                this._fillChats();
                return GLib.SOURCE_REMOVE;
            });
        });
        this._chats.set_header_suffix(clear);
        this._chatRows = [];
        page.add(this._chats);
        return page;
    }

    _fillChats() {
        this._chatRows.forEach(r => this._chats.remove(r));
        this._chatRows = [];
        let history = [];
        const reply = call('History', null, '(s)');
        try {
            history = reply ? JSON.parse(reply.deep_unpack()[0]).history : [];
        } catch {}
        for (const {q, a} of history.slice().reverse().slice(0, 100)) {
            const row = new Adw.ExpanderRow({title: GLib.markup_escape_text(q || '(spoken)', -1),
                subtitle: GLib.markup_escape_text((a || '').split('\n')[0].slice(0, 120), -1)});
            const full = label(a || '', ['aiw-answer'], {selectable: true, margin_top: 10, margin_bottom: 10,
                margin_start: 14, margin_end: 14});
            row.add_row(full);
            const again = new Gtk.Button({icon_name: 'view-refresh-symbolic', tooltip_text: 'Ask again',
                css_classes: ['flat'], valign: Gtk.Align.CENTER});
            again.connect('clicked', () => this._ask(q));
            row.add_suffix(again);
            this._chats.add(row);
            this._chatRows.push(row);
        }
        if (!history.length) {
            const row = new Adw.ActionRow({title: 'No conversations yet',
                subtitle: 'Talk to Claude on the Talk page, or hold the Windows key anywhere.'});
            this._chats.add(row);
            this._chatRows.push(row);
        }
    }

    // ---- Memory: on this PC (~/AI/memory.md) and shared with your other AIs (AI Bridge)
    _memoryPage() {
        const page = new Adw.PreferencesPage();
        const switches = new Adw.PreferencesGroup({title: 'Memory',
            description: 'Claude remembers what you tell it, so you don’t have to say it twice.'});
        for (const [key, title, subtitle] of [
            ['memory', 'Remember me', 'Facts and preferences you tell Claude, kept on this PC'],
            ['bridge', 'Shared memory (AI Bridge)',
                'Claude also uses and adds to the memory your other AIs share (the AI Bridge connector of your Claude account)'],
        ]) {
            switches.add(this.taste.row(key, title, subtitle));  // the same switch as in 4lii's Taste
        }
        page.add(switches);

        this._memory = new Adw.PreferencesGroup({title: 'Remembered on this PC',
            description: MEMORY.replace(HOME, '~')});
        const forget = new Gtk.Button({label: 'Forget all', css_classes: ['flat'], valign: Gtk.Align.CENTER});
        forget.connect('clicked', () => {
            call('Action', new GLib.Variant('(s)', ['forget']));
            GLib.timeout_add(GLib.PRIORITY_DEFAULT, 300, () => {
                this._fillMemory();
                return GLib.SOURCE_REMOVE;
            });
        });
        this._memory.set_header_suffix(forget);
        this._memoryRows = [];
        const add = new Adw.EntryRow({title: 'Add something to remember', show_apply_button: true});
        add.connect('apply', () => {
            const text = add.text.trim().replace(/\n/g, ' ');
            if (!text) return;
            this._writeMemory([...this._memoryLines(), text]);
            add.text = '';
        });
        this._memoryAdd = add;
        this._memory.add(add);
        page.add(this._memory);
        return page;
    }

    _memoryLines() {
        return readText(MEMORY).split('\n').map(l => l.replace(/^\s*[-*]\s*/, '').trim()).filter(Boolean);
    }

    _writeMemory(lines) {
        try {
            GLib.mkdir_with_parents(GLib.path_get_dirname(MEMORY), 0o755);
            GLib.file_set_contents(MEMORY, lines.map(l => `- ${l}`).join('\n') + (lines.length ? '\n' : ''));
        } catch (e) {
            logError(e);
        }
        call('Action', new GLib.Variant('(s)', ['new']));  // Claude starts again with the new memory
        this._fillMemory();
    }

    _fillMemory() {
        this._memoryRows.forEach(r => this._memory.remove(r));
        this._memoryRows = [];
        const lines = this._memoryLines();
        lines.forEach((line, i) => {
            const row = new Adw.ActionRow({title: GLib.markup_escape_text(line, -1)});
            const del = new Gtk.Button({icon_name: 'user-trash-symbolic', tooltip_text: 'Forget this',
                css_classes: ['flat'], valign: Gtk.Align.CENTER});
            del.connect('clicked', () => this._writeMemory(lines.filter((_l, j) => j !== i)));
            row.add_suffix(del);
            this._memory.add(row);
            this._memoryRows.push(row);
        });
    }

    // ---- Tools: what Claude can do anywhere on the desktop, each with its shortcut
    _toolsPage() {
        const page = new Adw.PreferencesPage();
        page.add(appsGroup());
        const group = new Adw.PreferencesGroup({title: 'Tools', description: 'Click one to use it. They are also in the dock, and appear by themselves where you type, select text or move a window.'});
        const action = (name, away) => () => {
            if (away) this.window.minimize();  // out of the way: the tool is about what is behind this window
            if (!call('Action', new GLib.Variant('(s)', [name]))) {
                this._notRunning();
                this.show('talk');
                this.window.present();
            }
        };
        for (const [title, subtitle, icon, run_] of [
            ['Pick a place for a window', 'Halves, thirds, quarters: choose where the window behind this one goes', 'view-dual-symbolic',
                action('snap', true)],
            ['Ask about part of the screen', 'Draw a box around anything and ask Claude about it', 'zoom-fit-best-symbolic',
                action('area', true)],
            ['Copy words from the screen', 'Draw a box around a picture or a video: the words in it are copied, read on this PC', 'format-text-rich-symbolic', action('words', true)],
            ['Translate a part of the screen', 'Draw a box around it: other languages come in Persian, Persian comes in English', 'preferences-desktop-locale-symbolic', action('translate', true)],
            ['What does this error mean?', 'Draw a box around the message: what it is, and what to do', 'dialog-warning-symbolic', action('whatserror', true)],
            ['Record the screen', 'With your voice, the PC’s sound and you in a circle; click again to stop', 'media-record-symbolic', action('record', true)],
            ['Make pictures ready to post', 'Background, Instagram sizes, your logo, subtitles, smaller files', 'image-x-generic-symbolic', action('studio')],
            ['Your plans', 'Calendar and tasks, with reminders', 'x-office-calendar-symbolic', action('plans')],
            ['Your week', 'What got done, screen time, what comes next', 'document-open-recent-symbolic', action('week')],
            ['Show me how', 'Claude points at the button to press, step by step', 'find-location-symbolic', action('guide', true)],
            ['English practice', 'Speak with Claude and be corrected gently', 'audio-input-microphone-symbolic', action('practice', true)],
            ['Shelf', 'Files wait here while you go somewhere else', 'folder-download-symbolic', action('shelf', true)],
            ['Locked folder', 'Opens with its password; click again to lock it', 'system-lock-screen-symbolic', action('locked', true)],
            ['Guest mode', 'Someone else uses this PC for a moment; your things are away', 'avatar-default-symbolic', action('guest', true)],
            ['Read aloud', 'The text you selected, in a voice of this PC; again to stop', 'audio-speakers-symbolic', action('readaloud')],
            ['Pick a colour', 'Click anywhere on the screen', 'color-select-symbolic', action('colour', true)],
            ['Clipboard history', 'The last things you copied; pick one to paste it', 'edit-paste-symbolic',
                action('clipboard', true)],
            ['Voice typing', 'Speak, and your words are typed in the window behind this one', 'audio-input-microphone-symbolic',
                action('dictate', true)],
            ['New note', 'A note on the desktop, behind the windows; put it where you like', 'accessories-text-editor-symbolic', action('note', true)],
            ['Live captions', 'What the PC plays, as text on the screen; heard on this PC only', 'media-view-subtitles-symbolic', action('captions', true)],
            ['Send files to a phone or PC', 'Over your own Wi-Fi, with LocalSend. The other device needs LocalSend too (free, for Android, iPhone, Windows and Mac). Keep it open to receive.',
                'send-to-symbolic', () => run([AIW, 'send'])],
            ['Stage Manager', 'On or off: one window in the middle, the others as small pictures at the left', 'view-dual-symbolic', action('stage', false)],
            ['Keyboard on the screen', 'Move it anywhere, Persian and English; type with the mouse or a finger, or speak', 'input-keyboard-symbolic', action('keyboard', true)],
            ['Emoji', 'Pick one and it is typed in the window behind this one', 'face-smile-symbolic', action('emoji', true)],
            ['What did I miss?', 'Claude sums up the notifications waiting for you', 'preferences-system-notifications-symbolic',
                () => this._ask('What did I miss?')],
            ['Where was I?', 'After a restart: what you were doing before it', 'document-open-recent-symbolic',
                () => this._ask('Where was I before the restart?')],
            ['Reminders', 'See the reminders you set, or ask for a new one', 'alarm-symbolic',
                () => this._ask('What reminders do I have?')],
        ]) {
            const row = new Adw.ActionRow({title, subtitle, activatable: !!run_});
            row.add_prefix(new Gtk.Image({icon_name: icon}));
            if (run_) {
                row.add_suffix(new Gtk.Image({icon_name: 'go-next-symbolic'}));
                row.connect('activated', run_);
            }
            group.add(row);
        }
        page.add(group);

        const system = new Adw.PreferencesGroup({title: 'Screen', description: 'After it, a small picture in the corner lets you draw on it.'});
        const shot = new Adw.ActionRow({title: 'Take a screenshot', subtitle: 'The screen, a window or a part of it; it can record a video too', activatable: true});
        shot.add_prefix(new Gtk.Image({icon_name: 'camera-photo-symbolic'}));
        shot.add_suffix(new Gtk.Image({icon_name: 'go-next-symbolic'}));
        shot.connect('activated', action('screenshot', true));
        system.add(shot);
        page.add(system);

        const modes = new Adw.PreferencesGroup({title: 'Modes', description: 'Many things with one click; also in the Control Center, at the top right.'});
        for (const mode of [...MODES, {id: 'off', name: 'Off', icon: 'edit-undo-symbolic', about: 'Everything goes back to how it was'}]) {
            const row = new Adw.ActionRow({title: mode.name, subtitle: mode.about, activatable: true});
            row.add_prefix(new Gtk.Image({icon_name: mode.icon}));
            row.connect('activated', action(`mode-${mode.id}`, false));
            modes.add(row);
        }
        page.add(modes);
        page.add(this._madeModes(action));
        page.add(this._shop = shopGroup());
        page.add(snippetsGroup());
        page.add(this._webApps());
        return page;
    }

    // the modes Claude made, and a line for a new one
    _madeModes(action) {
        const group = new Adw.PreferencesGroup({title: 'Your own modes', description: 'Say what it is for. Claude makes it and turns it on.'});
        const entry = new Adw.EntryRow({title: 'For example: studying at night', show_apply_button: true});
        const said = new Adw.ActionRow({visible: false});
        let rows = [];
        const fill = () => {
            rows.forEach(row => group.remove(row));
            rows = madeModes().map(mode => {
                const row = new Adw.ActionRow({title: GLib.markup_escape_text(mode.name, -1), subtitle: GLib.markup_escape_text(mode.about, -1), activatable: true});
                row.add_prefix(new Gtk.Image({icon_name: mode.icon}));
                const drop = new Gtk.Button({icon_name: 'user-trash-symbolic', valign: Gtk.Align.CENTER, tooltip_text: 'Delete this mode', css_classes: ['flat']});
                drop.connect('clicked', () => run([AIW, 'mode', 'remove', mode.id], fill));
                row.add_suffix(drop);
                row.connect('activated', action(`mode-${mode.id}`, false));
                group.add(row);
                return row;
            });
        };
        entry.connect('apply', () => {
            const wish = entry.text.trim(), conf = readSettings();
            if (!wish) return;
            said.visible = true;
            if (conf.enabled !== 'on' || conf.aimodes !== 'on') {
                said.title = 'Turn on 4lii’s Taste › Claude › Modes and sound first.';
                return;
            }
            said.title = 'Claude is making it…';
            entry.sensitive = false;
            ask('mode', {wish, save: true}, (got, error) => {
                entry.sensitive = true;
                said.title = GLib.markup_escape_text(got ? `${got.mode.name} is ready` : error, -1);
                if (!got) return;
                entry.text = '';
                fill();
                action(`mode-${got.id}`, false)();
            });
        });
        group.add(entry);
        group.add(said);
        fill();
        return group;
    }

    // websites as apps (app/system/webapps.py)
    _webApps() {
        const group = new Adw.PreferencesGroup({title: 'Websites as apps', description: 'A site you use often gets its own window, and its own icon in the menu and the dock.'});
        const entry = new Adw.EntryRow({title: 'Address, like wikipedia.org', show_apply_button: true});
        const said = new Adw.ActionRow({visible: false});
        let rows = [];
        const read = (args, done) => {
            try {
                const proc = Gio.Subprocess.new([AIW, 'webapp', ...args], Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
                proc.communicate_utf8_async(null, null, (p, res) => {
                    let got = null;
                    try {
                        got = JSON.parse(p.communicate_utf8_finish(res)[1]);
                    } catch {}
                    done(got);
                });
            } catch {
                done(null);
            }
        };
        const fill = () => read(['list'], list => {
            rows.forEach(row => group.remove(row));
            rows = (list ?? []).map(({id, name, url, icon}) => {
                const row = new Adw.ActionRow({title: GLib.markup_escape_text(name, -1), subtitle: GLib.markup_escape_text(url, -1), activatable: true});
                row.add_prefix(new Gtk.Image({icon_name: icon, pixel_size: 32}));
                const drop = new Gtk.Button({icon_name: 'user-trash-symbolic', valign: Gtk.Align.CENTER, tooltip_text: 'Remove this app', css_classes: ['flat']});
                drop.connect('clicked', () => read(['remove', id], fill));
                row.add_suffix(drop);
                row.connect('activated', () => run([AIW, 'webapp', 'open', id]));
                group.add(row);
                return row;
            });
        });
        entry.connect('apply', () => {
            const address = entry.text.trim();
            if (!address) return;
            entry.sensitive = false;
            said.visible = true;
            said.title = 'Making it…';
            read(['add', address], got => {
                entry.sensitive = true;
                said.title = GLib.markup_escape_text(got?.name ? `${got.name} is in the menu now` : got?.error ?? 'That didn’t work. Try again.', -1);
                if (!got?.name) return;
                entry.text = '';
                fill();
            });
        });
        group.add(entry);
        group.add(said);
        fill();
        return group;
    }

    // ---- 4lii's Taste: every setting (settings.js), in tabs, and removing 4lii OS
    _tastePage() {
        return this.taste.widget(this._removeGroup());
    }

    _removeGroup() {
        const group = new Adw.PreferencesGroup();
        const row = new Adw.ActionRow({title: `Remove ${OS_NAME}…`,
            subtitle: 'Puts this PC back as it was. Your AI folder stays.', activatable: true});
        row.add_suffix(new Gtk.Image({icon_name: 'go-next-symbolic'}));
        // a terminal opens and asks once more before anything is removed
        row.connect('activated', () => run(['gtk-launch', 'aiworkspace-undo']));
        group.add(row);
        return group;
    }

    // ---- Customize your OS how you want (customize.js, customize.js)
    _customizePage() {
        this.customizer = new CustomizePage({
            send: text => {
                const ok = !!call('HomeCustomize', new GLib.Variant('(s)', [text]));
                if (ok) {
                    this._turn(text);
                    this.show('talk');
                }
                return ok;
            },
            isOn: () => readSettings().enabled !== 'off',
            whereToAnswer: 'on the Talk page',
        });
        return this.customizer.page;
    }

    // ---- themes: wallpaper, light or dark, colours and icons in one click
    _themesPage() {
        const page = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 16, margin_top: 18,
            margin_bottom: 22, margin_start: 28, margin_end: 28});
        page.append(label('Themes', ['aiw-title']));
        page.append(label('One click changes the wallpaper, the icons and the colour of everything. “Your own” brings back what you had before.',
            ['aiw-small']));
        page.append(this._makeTheme());
        const flow = new Gtk.FlowBox({selection_mode: Gtk.SelectionMode.NONE, homogeneous: true, column_spacing: 14, row_spacing: 14,
            max_children_per_line: 4, min_children_per_line: 2, valign: Gtk.Align.START});
        let cards = {};
        const mark = () => {
            const now = readSettings().theme;
            for (const [id, card] of Object.entries(cards)) {
                if (id === now) card.add_css_class('chosen');
                else card.remove_css_class('chosen');
            }
        };
        const add = theme => {
            const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 6});
            const picture = theme.id === 'own'
                ? new Gtk.Image({icon_name: 'user-home-symbolic', pixel_size: 48, height_request: 112})
                : new Gtk.Picture({paintable: this._smallPicture(wallpaper(theme.id)), content_fit: Gtk.ContentFit.COVER,
                    height_request: 112, overflow: Gtk.Overflow.HIDDEN});
            box.append(picture);
            box.append(new Gtk.Label({label: theme.name, css_classes: ['heading']}));
            box.append(new Gtk.Label({label: theme.about, css_classes: ['aiw-small', 'caption'], wrap: true, justify: Gtk.Justification.CENTER}));
            const card = new Gtk.Button({child: box, css_classes: ['aiw-theme', 'flat']});
            card.connect('clicked', () => {
                if (!call('Set', new GLib.Variant('(ss)', ['theme', theme.id])))
                    writeSettings({...readSettings(), theme: theme.id});  // used at the next log-in
                mark();
            });
            cards[theme.id] = card;
            const over = new Gtk.Overlay({child: card});
            if (theme.id.startsWith('my-')) {
                const remove = new Gtk.Button({icon_name: 'user-trash-symbolic', tooltip_text: 'Remove this theme', halign: Gtk.Align.END,
                    valign: Gtk.Align.START, margin_top: 16, margin_end: 16, css_classes: ['circular', 'osd']});
                remove.connect('clicked', () => run([AIW, 'theme', 'remove', theme.id], () => this._fillThemes()));
                over.add_overlay(remove);
            }
            flow.append(over);
        };
        this._fillThemes = () => {
            flow.remove_all();
            cards = {};
            for (const theme of [THEMES[0], ...madeThemes(), ...THEMES.slice(1)]) add(theme);
            mark();
        };
        this._fillThemes();
        this._themesMonitor = Gio.File.new_for_path(SETTINGS_FILE).monitor_file(Gio.FileMonitorFlags.NONE, null);
        this._themesMonitor.connect('changed', mark);
        page.append(new Gtk.ScrolledWindow({child: flow, vexpand: true, hscrollbar_policy: Gtk.PolicyType.NEVER}));
        return page;
    }

    // Claude makes a theme from a description (`aiw theme make`), and it is put on at once
    _makeTheme() {
        const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 8});
        const row = new Gtk.Box({spacing: 10});
        const entry = new Gtk.Entry({placeholder_text: 'Describe a theme, and Claude makes it…', hexpand: true, css_classes: ['aiw-entry']});
        const button = new Gtk.Button({label: 'Make it', tooltip_text: 'Claude picks the colours and paints a wallpaper: about 15 seconds. You can remove it later.', css_classes: ['pill', 'suggested-action']});
        const said = label('', ['aiw-small'], {visible: false});
        const make = () => {
            const wish = entry.text.trim();
            if (!wish || !button.sensitive) return;
            button.sensitive = false;
            button.label = 'Making…';
            const started = run([AIW, 'theme', 'make', wish], out => {
                button.sensitive = true;
                button.label = 'Make it';
                said.label = out.trim().split('\n').pop() || 'That didn’t work. Try again.';
                said.visible = true;
                if (/^New theme:/m.test(out)) entry.text = '';
                this._fillThemes();
            });
            if (!started) {
                button.sensitive = true;
                button.label = 'Make it';
            }
        };
        entry.connect('activate', make);
        button.connect('clicked', make);
        row.append(entry);
        row.append(button);
        box.append(row);
        const ideas = new Gtk.Box({spacing: 8});
        for (const idea of ['Calm purple night', 'Persian garden in spring', 'Snow on the Alborz mountains', 'Neon rain in the city']) {
            const chip = new Gtk.Button({label: idea, css_classes: ['pill', 'flat', 'aiw-small']});
            chip.connect('clicked', () => {
                entry.text = idea;
                make();
            });
            ideas.append(chip);
        }
        box.append(new Gtk.ScrolledWindow({child: ideas, vscrollbar_policy: Gtk.PolicyType.NEVER}));
        box.append(said);
        return box;
    }

    // the wallpapers are big: the cards need small ones
    _smallPicture(path) {
        try {
            return Gdk.Texture.new_for_pixbuf(GdkPixbuf.Pixbuf.new_from_file_at_scale(path, 420, -1, true));
        } catch {
            return null;
        }
    }

    // ---- PC health
    _pcPage() {
        this.pc = new Adw.ViewStack({vexpand: true});
        this._pcTabs = {storage: new StoragePage(run, AIW),
            screentime: new ScreenTimePage([this.taste.row('screentime', 'Screen time', 'Count how long each app is used'),
                this.taste.row('eyebreaks', 'Rest for the eyes', 'After each 20 minutes: 20 seconds to look far away')]),
            startup: new StartupPage(this.taste.row('restore', 'Carry on after a restart', 'The apps that were open come back, each window in its place'))};
        for (const [id, title, icon, child] of [['health', 'Health', 'computer-symbolic', this._healthPage()],
            ['storage', 'Storage', 'drive-harddisk-symbolic', this._pcTabs.storage.widget],
            ['screentime', 'Screen time', 'x-office-calendar-symbolic', this._pcTabs.screentime.widget],
            ['startup', 'Startup apps', 'media-playback-start-symbolic', this._pcTabs.startup.widget]])
            this.pc.add_titled_with_icon(child, id, title, icon);
        this.taste.sync();  // the switches on these pages
        this.pc.connect('notify::visible-child-name', () => this.stack.visible_child_name === 'health' && this._openPc());
        const page = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL});
        page.append(new Adw.ViewSwitcher({stack: this.pc, policy: Adw.ViewSwitcherPolicy.WIDE, halign: Gtk.Align.CENTER, margin_top: 10}));
        page.append(this.pc);
        return page;
    }

    _openPc(tab = null) {
        if (tab && this.pc.get_child_by_name(tab)) this.pc.visible_child_name = tab;
        this._pcTabs[this.pc.visible_child_name]?.open();
    }

    _healthPage() {
        const page = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 16, margin_top: 18,
            margin_bottom: 22, margin_start: 28, margin_end: 28});
        page.append(label('A quick look at memory, disk, heat, the NVIDIA driver and what is running. It only looks; ' +
            'nothing is changed.', ['aiw-small']));
        const buttons = new Gtk.Box({spacing: 10});
        const check = new Gtk.Button({label: 'Check now', css_classes: ['pill', 'suggested-action']});
        const ask = new Gtk.Button({label: 'Ask Claude what to fix', css_classes: ['pill']});
        buttons.append(check);
        buttons.append(ask);
        page.append(buttons);
        const report = label('', ['aiw-report'], {selectable: true, wrap: false});
        const card = new Gtk.Box({css_classes: ['aiw-glass', 'aiw-card'], visible: false});
        card.append(report);
        page.append(new Gtk.ScrolledWindow({child: card, vexpand: true}));
        check.connect('clicked', () => {
            check.sensitive = false;
            check.label = 'Checking…';
            const started = run([AIW, 'health'], out => {
                report.label = out.trim() || 'No report.';
                card.visible = true;
                check.sensitive = true;
                check.label = 'Check again';
            });
            if (!started) {
                report.label = 'Could not run the check (aiw is missing).';
                card.visible = true;
                check.sensitive = true;
                check.label = 'Check now';
            }
        });
        ask.connect('clicked', () => this._ask(HEALTH_QUESTION));
        return page;
    }

    // ---- the Claude account: the official app, claude.ai, and the shared memory
    _accountPage() {
        const page = new Adw.PreferencesPage();
        const hasApp = !!GLib.find_program_in_path('claude-desktop');
        const group = new Adw.PreferencesGroup({title: 'Your Claude account',
            description: 'Your chats, projects and memory on claude.ai live in your account. Open them in the Claude app; ' +
                'Claude on this desktop shares memory with it through AI Bridge.'});
        const open = new Adw.ActionRow({title: hasApp ? 'Open the Claude app' : 'Open Claude chat',
            subtitle: hasApp ? 'Your chats, projects and memory (the official app)' : 'Your chats on claude.ai, in a window of its own',
            activatable: true});
        open.add_suffix(new Gtk.Image({icon_name: 'adw-external-link-symbolic'}));
        open.connect('activated', () => run([AIW, 'claude']));
        group.add(open);
        if (!hasApp) {
            const get = new Adw.ActionRow({title: 'Get the Claude app for Linux',
                subtitle: 'The official app (beta) for Ubuntu and Debian, which this system is built on. Installing it needs your ' +
                    'password once; Settings then opens it instead.', activatable: true});
            get.add_suffix(new Gtk.Image({icon_name: 'adw-external-link-symbolic'}));
            get.connect('activated', () => Gio.AppInfo.launch_default_for_uri(CLAUDE_LINUX, null));
            group.add(get);
        }
        const login = new Adw.ActionRow({title: 'Sign in Claude on this desktop',
            subtitle: 'Use the same Claude account here, so AI Bridge and your account’s connectors work', activatable: true});
        login.add_suffix(new Gtk.Image({icon_name: 'go-next-symbolic'}));
        login.connect('activated', () => run([AIW, 'login']));
        group.add(login);
        page.add(group);
        const more = new Adw.PreferencesGroup({title: 'Good to know',
            description: 'Claude on this desktop can’t read your claude.ai chat history or claude.ai memory. Your shared ' +
                'memory (Memory › Shared memory) is how what you told your other AIs reaches it.'});
        page.add(more);
        return page;
    }
}

const app = new Adw.Application({application_id: 'org.aiworkspace.Home', flags: Gio.ApplicationFlags.HANDLES_COMMAND_LINE});
app.connect('startup', () => {
    const css = new Gtk.CssProvider();
    css.load_from_string(CSS);
    Gtk.StyleContext.add_provider_for_display(Gdk.Display.get_default(), css, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION);
    // another theme chosen: this window changes with it at once (other apps when they open the next time)
    const colours = new Gtk.CssProvider(), file = Gio.File.new_for_path(COLOURS_CSS);
    const paint = () => file.query_exists(null) && readSettings().rainbowapps === 'on' && colours.load_from_file(file);
    paint();
    app._colours = file.monitor_file(Gio.FileMonitorFlags.WATCH_MOVES, null);
    app._colours.connect('changed', (_m, _f, _o, event) => {
        if (event === Gio.FileMonitorEvent.DELETED) return;
        paint();
        app._home?.orb.widget.queue_draw();  // at rest it draws only when asked
    });
    Gtk.StyleContext.add_provider_for_display(Gdk.Display.get_default(), colours, Gtk.STYLE_PROVIDER_PRIORITY_USER + 1);
});
app.connect('command-line', (_a, cmd) => {
    const fresh = !app._home?.window.visible;
    if (!app._home) app._home = new HomeWindow(app);
    const [page, tab] = cmd.get_arguments().slice(1).filter(a => !a.startsWith('-'));
    // `settings`: from the app menu or the dock; a window that is open already stays where it is
    if (page === 'settings') fresh && app._home.show('taste');
    else if (page && app._home._rows[page]) app._home.show(page, tab);
    app._home.window.present();
    if (fresh) {  // not the search box: nothing is typed yet
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 60, () => {
            app._home._list.get_selected_row()?.grab_focus();
            return GLib.SOURCE_REMOVE;
        });
    }
    // voice first: with voice on, it opens listening (like the panel); --quiet opens without listening
    const conf = readSettings();
    if (!page && !cmd.get_arguments().includes('--quiet') && conf.autolisten !== 'off' && conf.enabled !== 'off' &&
        app._home.voice && app._home.orb.mode === 'idle')
        call('HomeListen', new GLib.Variant('(b)', [true]));
    return 0;
});
app.run([System.programInvocationName, ...ARGV]);
