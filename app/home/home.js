// AI Home: everything about Claude on this PC in one app, voice first (owner's wish).
// Talk (a glowing orb that listens), Chats, Memory, Customize your OS, PC health and the Claude account.
// It is a window onto the same Claude as the Windows-key panel: the desktop (the GNOME Shell extension) runs
// Claude and the voice; this app asks over D-Bus (org.aiworkspace.Claude, Home* methods) and follows the
// signal Event. Started with `aiw home` (gjs -m). GTK 4 + libadwaita, nothing else.

import Cairo from 'cairo';
import System from 'system';

import Adw from 'gi://Adw?version=1';
import Gdk from 'gi://Gdk?version=4.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';
import Pango from 'gi://Pango';

import {CustomizePage} from '../shell/claude@aiworkspace/customize.js';
import {readSettings, writeSettings} from '../shell/claude@aiworkspace/taste.js';

const NAME = 'org.aiworkspace.Claude';
const PATH = '/org/aiworkspace/Claude';
const HOME = GLib.get_home_dir();
const AIW = GLib.build_filenamev([HOME, '.local', 'bin', 'aiw']);
const MEMORY = GLib.build_filenamev([HOME, 'AI', 'memory.md']);
const HEALTH_QUESTION = 'Check my PC’s health: is anything making it slow, hot or full? Tell me what to fix first.';
const CLAUDE_LINUX = 'https://code.claude.com/docs/en/desktop-linux';
const COLORS = [[1.00, 0.45, 0.25], [1.00, 0.26, 0.60], [0.62, 0.38, 1.00], [0.25, 0.56, 1.00], [0.20, 0.84, 0.80]];

const CSS = `
window.aiw-home {
  background-color: #0b0d18;
  background-image: radial-gradient(circle at 12% 8%, rgba(124, 77, 255, 0.35), transparent 42%),
                    radial-gradient(circle at 88% 92%, rgba(0, 170, 200, 0.28), transparent 48%),
                    radial-gradient(circle at 70% 15%, rgba(255, 80, 150, 0.18), transparent 40%);
  color: #f3f3f5;
}
.aiw-home headerbar { background: transparent; box-shadow: none; }
.aiw-home .sidebar-pane { background-color: rgba(255, 255, 255, 0.045); }
.aiw-home .content-pane, .aiw-home preferencespage, .aiw-home scrolledwindow, .aiw-home viewport { background: transparent; }
.aiw-home .navigation-sidebar { background: transparent; }
.aiw-home .navigation-sidebar row { border-radius: 12px; margin: 2px 6px; padding: 8px 10px; }
.aiw-home .navigation-sidebar row:selected { background-color: rgba(255, 255, 255, 0.12); }
@define-color accent_bg_color #7a5cff;
@define-color accent_color #a99bff;
.aiw-glass, .aiw-home .boxed-list, .aiw-home list.boxed-list {
  background-color: rgba(255, 255, 255, 0.07);
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 22px;
  box-shadow: 0 10px 34px rgba(0, 0, 0, 0.35);
}
.aiw-home .boxed-list row { background: transparent; }
.aiw-card { padding: 22px 26px; }
.aiw-status { font-size: 22pt; font-weight: 800; }
.aiw-small { opacity: 0.65; }
.aiw-heard { font-style: italic; opacity: 0.72; font-size: 12pt; }
.aiw-answer { font-size: 14pt; }
.aiw-report { font-family: monospace; font-size: 10.5pt; }
.aiw-round { border-radius: 999px; min-width: 44px; min-height: 44px; padding: 0; }
.aiw-allow { background-color: #6f5cff; color: white; }
.aiw-entry { border-radius: 999px; min-height: 44px; padding: 0 18px; background-color: rgba(255, 255, 255, 0.10); }
.aiw-title { font-size: 26pt; font-weight: 800; }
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
class Orb {
    constructor(onClick) {
        this.mode = 'idle';
        this.level = 0;
        this._t = 0;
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
        this.widget.add_tick_callback(() => {
            this._t += 1 / 60;
            this.level *= 0.93;
            this.widget.queue_draw();
            return GLib.SOURCE_CONTINUE;
        });
    }

    setLevel(v) {
        this.level = Math.max(this.level * 0.6, v);
    }

    _draw(cr, w, h) {
        const t = this._t;
        const cx = w / 2, cy = h / 2;
        const target = this.mode === 'listening' ? 0.80 + this.level * 0.35
            : this.mode === 'speaking' ? 0.82 + 0.10 * Math.abs(Math.sin(t * 7))
                : this.mode === 'thinking' ? 0.74 + 0.04 * Math.sin(t * 5) : 0.72 + 0.03 * Math.sin(t * 1.6);
        this._shown += (target - this._shown) * 0.2;
        const r = Math.min(w, h) / 2 * Math.min(0.98, this._shown);
        const spin = this.mode === 'thinking' ? t * 2.4 : t * 0.5;
        // the glow behind
        for (let i = 0; i < COLORS.length; i++) {
            const a = spin + i * 2 * Math.PI / COLORS.length;
            const [cr_, cg, cb] = COLORS[i];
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
        this.window = new Adw.ApplicationWindow({application: app, title: 'AI Home', default_width: 1040,
            default_height: 720, css_classes: ['aiw-home']});
        const split = new Adw.NavigationSplitView({min_sidebar_width: 220, max_sidebar_width: 260});
        this.stack = new Gtk.Stack({transition_type: Gtk.StackTransitionType.CROSSFADE});

        const pages = [
            ['talk', 'Talk', 'audio-input-microphone-symbolic', () => this._talkPage()],
            ['chats', 'Chats', 'document-open-recent-symbolic', () => this._chatsPage()],
            ['memory', 'Memory', 'user-bookmarks-symbolic', () => this._memoryPage()],
            ['customize', 'Customize', 'document-edit-symbolic', () => this._customizePage()],
            ['health', 'PC Health', 'computer-symbolic', () => this._healthPage()],
            ['account', 'Claude account', 'avatar-default-symbolic', () => this._accountPage()],
        ];
        const list = new Gtk.ListBox({css_classes: ['navigation-sidebar']});
        this._rows = {};
        for (const [id, title, icon, build] of pages) {
            this.stack.add_named(build(), id);
            const box = new Gtk.Box({spacing: 12});
            box.append(new Gtk.Image({icon_name: icon}));
            box.append(new Gtk.Label({label: title, xalign: 0}));
            const row = new Gtk.ListBoxRow({child: box});
            row._id = id;
            list.append(row);
            this._rows[id] = row;
        }
        const settings = new Gtk.Button({child: new Adw.ButtonContent({icon_name: 'emblem-system-symbolic',
            label: "4lii's Taste"}), css_classes: ['flat'], margin_start: 8, margin_end: 8, margin_bottom: 10});
        settings.connect('clicked', () => run([AIW, 'taste']));
        list.connect('row-activated', (_l, row) => {
            this.show(row._id);
            split.show_content = true;
        });

        const sideBox = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL});
        const sideHeader = new Adw.HeaderBar({show_title: false});
        sideBox.append(sideHeader);
        const brand = label('AI Home', ['aiw-title'], {margin_start: 18, margin_bottom: 10});
        sideBox.append(brand);
        sideBox.append(new Gtk.ScrolledWindow({child: list, vexpand: true}));
        sideBox.append(settings);
        split.sidebar = new Adw.NavigationPage({title: 'AI Home', child: sideBox});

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

    show(id) {
        this.stack.visible_child_name = id;
        this._list.select_row(this._rows[id]);
        this._contentPage.title = {talk: 'Talk', chats: 'Chats', memory: 'Memory', customize: 'Customize',
            health: 'PC Health', account: 'Claude account'}[id];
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
        const allow = new Gtk.Button({label: 'Allow', css_classes: ['pill', 'aiw-allow']});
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
        // “What did I miss?”: Claude sums up the notifications waiting in GNOME's list
        const missed = new Gtk.Button({icon_name: 'preferences-system-notifications-symbolic',
            tooltip_text: 'What did I miss?', css_classes: ['aiw-round', 'aiw-glass']});
        missed.connect('clicked', () => this._ask('What did I miss?'));
        bar.append(this.keyboard);
        bar.append(missed);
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
            const row = new Adw.SwitchRow({title, subtitle, active: this.conf[key] !== 'off'});
            row.connect('notify::active', () => this._set(key, row.active ? 'on' : 'off'));
            switches.add(row);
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

    _set(key, value) {
        if (!call('Set', new GLib.Variant('(ss)', [key, value]))) {
            const conf = readSettings();
            conf[key] = value;
            writeSettings(conf);
        }
        this.conf[key] = value;
    }

    // ---- Customize your OS how you want (customize.js, the same page as in 4lii's Taste)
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

    // ---- PC health
    _healthPage() {
        const page = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 16, margin_top: 18,
            margin_bottom: 22, margin_start: 28, margin_end: 28});
        page.append(label('PC Health', ['aiw-title']));
        page.append(label('A quick look at memory, disk, heat, the NVIDIA driver and what is running. It only looks; ' +
            'nothing is changed.', ['aiw-small']));
        const buttons = new Gtk.Box({spacing: 10});
        const check = new Gtk.Button({label: 'Check now', css_classes: ['pill', 'aiw-allow']});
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
                subtitle: 'The official app (beta) for Ubuntu and Debian, which Zorin is built on. Installing it needs your ' +
                    'password once; AI Home then opens it instead.', activatable: true});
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
    Adw.StyleManager.get_default().color_scheme = Adw.ColorScheme.FORCE_DARK;
    const css = new Gtk.CssProvider();
    css.load_from_string(CSS);
    Gtk.StyleContext.add_provider_for_display(Gdk.Display.get_default(), css, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION);
});
app.connect('command-line', (_a, cmd) => {
    if (!app._home) app._home = new HomeWindow(app);
    const page = cmd.get_arguments().slice(1).find(a => !a.startsWith('-'));
    if (page && app._home._rows[page]) app._home.show(page);
    app._home.window.present();
    // voice first: with voice on, it opens listening (like the panel); --quiet opens without listening
    const conf = readSettings();
    if (!page && !cmd.get_arguments().includes('--quiet') && conf.autolisten !== 'off' && conf.enabled !== 'off' &&
        app._home.voice && app._home.orb.mode === 'idle')
        call('HomeListen', new GLib.Variant('(b)', [true]));
    return 0;
});
app.run([System.programInvocationName, ...ARGV]);
