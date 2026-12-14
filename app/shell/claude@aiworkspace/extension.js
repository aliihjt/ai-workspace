// Claude in the desktop (AI Workspace): hold the Windows key and Claude rises from the screen edges, like Siri.
// A short tap of the Windows key still opens Zorin's menu. Ctrl+Alt+A and "aiw show" open it too (D-Bus).
// Saying "Hey Claude" opens it too. Claude answers out loud when it was asked out loud, and can look at the
// screen as it was when it was called. The talking is done by app/assistant/assistant.py (all voice is offline).

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';
import Cairo from 'cairo';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {QuickMenuToggle, SystemIndicator} from 'resource:///org/gnome/shell/ui/quickSettings.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

const HOLD_MS = 550;          // how long the Windows key must be held ("normal" in 4lii's Taste)
const HOLD_TIMES = {short: 350, normal: HOLD_MS, long: 900};
const POLL_MS = 50;
const GLOW = 64;              // glow width at the screen edges, px
const COLORS = [[1.00, 0.45, 0.25], [1.00, 0.26, 0.60], [0.62, 0.38, 1.00], [0.25, 0.56, 1.00], [0.20, 0.84, 0.80]];
const ACCENTS = {
    blue: '#1f8fe5', green: '#2eb872', grey: '#7a8794', orange: '#f28a30', purple: '#8e5cf7',
    red: '#e5484d', brown: '#a8774e', yellow: '#d9a21b', teal: '#14a39a', pink: '#e05297', slate: '#64748b',
};
const DBUS_XML = `<node>
  <interface name="org.aiworkspace.Claude">
    <method name="Show"><arg type="b" direction="in" name="listen"/></method>
    <method name="Hide"/>
    <method name="Ask"><arg type="s" direction="in" name="text"/></method>
    <method name="Restart"/>
    <property name="Visible" type="b" access="read"/>
  </interface>
</node>`;

const DATA = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace']);
const HELPER = GLib.build_filenamev([DATA, 'app', 'assistant', 'assistant.py']);
const VOICE_BIN = GLib.build_filenamev([DATA, 'voice', 'sherpa', 'bin', 'sherpa-onnx-offline']);
const LOGO = GLib.build_filenamev([DATA, 'app', 'assets', 'ai-workspace.svg']);
const SYMBOLIC = GLib.build_filenamev([DATA, 'app', 'assets', 'claude-symbolic.svg']);
const SETTINGS_FILE = GLib.build_filenamev([GLib.get_user_config_dir(), 'aiworkspace', 'settings']);
const AIW = GLib.build_filenamev([GLib.get_home_dir(), '.local', 'bin', 'aiw']);

// "4lii's Taste": every setting, shared with the assistant and `aiw set` (one "key=value" per line)
const DEFAULTS = {
    enabled: 'on', hold: 'on', wake: 'on', speak: 'on', screen: 'on', glow: 'on', autolisten: 'on',
    holdtime: 'normal', voice: 'auto', answers: 'short',
};
const CHOICES = {
    holdtime: [['short', 'Short'], ['normal', 'Normal'], ['long', 'Long']],
    voice: [['auto', 'Automatic'], ['fa', 'Persian · فارسی'], ['en', 'English']],
    answers: [['short', 'Short'], ['detailed', 'Detailed']],
};

function readSettings() {
    const conf = {...DEFAULTS};
    try {
        const [ok, bytes] = GLib.file_get_contents(SETTINGS_FILE);
        if (ok) {
            for (const line of new TextDecoder().decode(bytes).split('\n')) {
                const i = line.indexOf('=');
                if (i < 0) continue;
                const key = line.slice(0, i).trim();
                const value = line.slice(i + 1).trim().toLowerCase();
                if (key in DEFAULTS) conf[key] = ['off', '0', 'no', 'false'].includes(value) ? 'off' : value;
            }
        }
    } catch {}
    for (const [key, options] of Object.entries(CHOICES)) {
        if (!options.some(([v]) => v === conf[key])) conf[key] = DEFAULTS[key];
    }
    return conf;
}

function writeSettings(conf) {
    GLib.mkdir_with_parents(GLib.path_get_dirname(SETTINGS_FILE), 0o700);
    const text = Object.entries(conf).map(([k, v]) => `${k}=${v}`).join('\n') + '\n';
    GLib.file_set_contents(SETTINGS_FILE, text);
}

// A switch row that stays in the open menu (GNOME's own closes the menu)
const StaySwitch = GObject.registerClass(
class StaySwitch extends PopupMenu.PopupSwitchMenuItem {
    activate(_event) {
        if (this._switch.mapped) this.toggle();
    }
});

// A row that shows a value and moves to the next one when clicked: "Hold time    Normal"
const ChoiceRow = GObject.registerClass(
class ChoiceRow extends PopupMenu.PopupBaseMenuItem {
    _init(label, options, onPick) {
        super._init();
        this._options = options;
        this._onPick = onPick;
        this.add_child(new St.Label({text: label, x_expand: true, y_align: Clutter.ActorAlign.CENTER}));
        this._value = new St.Label({style_class: 'aiw-choice-value', y_align: Clutter.ActorAlign.CENTER});
        this.add_child(this._value);
    }

    setValue(value) {
        this._current = value;
        this._value.text = (this._options.find(([v]) => v === value) || this._options[0])[1];
    }

    activate(_event) {
        const i = this._options.findIndex(([v]) => v === this._current);
        const next = this._options[(i + 1) % this._options.length][0];
        this.setValue(next);
        this._onPick(next);
    }
});

// The "4lii's Taste" tile in the top-right system menu (next to Wi-Fi and Bluetooth)
const TasteToggle = GObject.registerClass(
class TasteToggle extends QuickMenuToggle {
    _init(ext) {
        const gicon = Gio.File.new_for_path(SYMBOLIC).query_exists(null)
            ? new Gio.FileIcon({file: Gio.File.new_for_path(SYMBOLIC)}) : new Gio.ThemedIcon({name: 'starred-symbolic'});
        super._init({title: "4lii's Taste", gicon, toggleMode: true});
        this._ext = ext;
        this.menu.setHeader(gicon, "4lii's Taste", 'Claude in the desktop · Claude در دسکتاپ');
        this.connect('clicked', () => ext.setSetting('enabled', this.checked ? 'on' : 'off'));

        this._switches = {};
        const sw = (key, label) => {
            const item = new StaySwitch(label, false);
            item.connect('toggled', (_i, state) => ext.setSetting(key, state ? 'on' : 'off'));
            this.menu.addMenuItem(item);
            this._switches[key] = item;
        };
        sw('hold', 'Hold the Windows key');
        sw('wake', 'Say "Hey Claude"');
        sw('autolisten', 'Listen when it opens');
        sw('speak', 'Talk back');
        sw('screen', 'See the screen');
        sw('glow', 'Glowing edges');

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this._choices = {};
        const choice = (key, label) => {
            const row = new ChoiceRow(label, CHOICES[key], value => ext.setSetting(key, value));
            this.menu.addMenuItem(row);
            this._choices[key] = row;
        };
        choice('holdtime', 'Hold time');
        choice('voice', "Claude's voice");
        choice('answers', 'Answers');

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this.menu.addAction('New conversation · گفتگوی تازه', () => ext.newConversation());
        this.menu.addAction('Update AI Workspace', () => ext.runAiw(['update']));
        this.sync();
    }

    sync() {
        const conf = this._ext.conf;
        const flags = this._ext.flags;
        this.checked = conf.enabled === 'on';
        this.subtitle = conf.enabled !== 'on' ? 'Off' : conf.wake === 'on' && flags.can_wake !== false
            ? 'Hold ⊞ · "Hey Claude"' : 'Hold ⊞';
        for (const [key, item] of Object.entries(this._switches)) item.setToggleState(conf[key] === 'on');
        for (const [key, row] of Object.entries(this._choices)) {
            row.setValue(conf[key]);
            row._value.set_style(`color: ${this._ext.accent};`);
        }
        // voice parts that aren't installed can't be turned on
        const off = (key, missing) => {
            this._switches[key].setSensitive(!missing);
            if (missing) this._switches[key].setToggleState(false);
        };
        off('wake', flags.can_wake === false);
        off('speak', flags.can_speak === false);
        off('autolisten', flags.voice === false);
        this._choices.voice.setSensitive(flags.can_speak !== false);
        for (const key of ['hold', 'wake', 'autolisten', 'speak', 'screen', 'glow'])
            this._switches[key].visible = conf.enabled === 'on';
    }
});

const TasteIndicator = GObject.registerClass(
class TasteIndicator extends SystemIndicator {
    _init(ext) {
        super._init();
        this.toggle = new TasteToggle(ext);
        this.quickSettingsItems.push(this.toggle);
    }

    destroy() {
        this.quickSettingsItems.forEach(item => item.destroy());
        super.destroy();
    }
});

// ------------------------------------------------------------------ the glow around the screen

const EdgeGlow = GObject.registerClass(
class EdgeGlow extends St.Widget {
    _init() {
        super._init({reactive: false, visible: false});
        this._phase = 0;
        this._level = 0;      // what is drawn (smoothed)
        this._target = 0;     // voice level, 0..1
        this._mode = 'idle';  // idle | listening | thinking | speaking
        this._fade = 0;
        this._edges = ['top', 'bottom', 'left', 'right'].map(side => {
            const area = new St.DrawingArea({reactive: false});
            area.connect('repaint', a => this._paint(a, side));
            this.add_child(area);
            return [side, area];
        });
    }

    layoutFor(monitor) {
        this.set_position(monitor.x, monitor.y);
        this.set_size(monitor.width, monitor.height);
        for (const [side, area] of this._edges) {
            if (side === 'top') { area.set_position(0, 0); area.set_size(monitor.width, GLOW); }
            if (side === 'bottom') { area.set_position(0, monitor.height - GLOW); area.set_size(monitor.width, GLOW); }
            if (side === 'left') { area.set_position(0, 0); area.set_size(GLOW, monitor.height); }
            if (side === 'right') { area.set_position(monitor.width - GLOW, 0); area.set_size(GLOW, monitor.height); }
        }
    }

    setMode(mode) { this._mode = mode; }
    setLevel(v) { this._target = Math.max(0, Math.min(1, v)); }

    start() {
        this._fade = 0;
        this.show();
        if (!this._timer) {
            this._timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 33, () => {
                this._tick();
                return GLib.SOURCE_CONTINUE;
            });
        }
    }

    stop() {
        if (this._timer) {
            GLib.source_remove(this._timer);
            this._timer = 0;
        }
        this.hide();
    }

    _tick() {
        const t = GLib.get_monotonic_time() / 1e6;
        const speed = this._mode === 'thinking' ? 0.010 : this._mode === 'speaking' ? 0.008
            : this._mode === 'listening' ? 0.006 + this._level * 0.02 : 0.003;
        this._phase = (this._phase + speed) % 1;
        let target = 0.30;
        if (this._mode === 'listening') target = 0.45 + this._target * 0.55;
        else if (this._mode === 'thinking') target = 0.55 + 0.25 * Math.sin(t * 4.2);
        else if (this._mode === 'speaking') target = 0.6 + 0.3 * Math.abs(Math.sin(t * 7.5)) * (0.6 + 0.4 * Math.sin(t * 2.1));
        this._level += (target - this._level) * 0.25;
        this._fade = Math.min(1, this._fade + 0.12);
        for (const [, area] of this._edges)
            area.queue_repaint();
    }

    _paint(area, side) {
        const cr = area.get_context();
        const [w, h] = area.get_surface_size();
        const along = side === 'top' || side === 'bottom' ? w : h;
        const off = this._phase * along;
        // the colours run along the edge and drift slowly; two cycles so any offset is covered
        const horizontal = side === 'top' || side === 'bottom';
        const g = horizontal ? new Cairo.LinearGradient(-off, 0, 2 * along - off, 0)
            : new Cairo.LinearGradient(0, -off, 0, 2 * along - off);
        const n = COLORS.length * 2;
        for (let i = 0; i <= n; i++) {
            const [r, gg, b] = COLORS[i % COLORS.length];
            g.addColorStopRGB(i / n, r, gg, b);
        }
        // strongest at the screen edge, fading towards the middle
        const depth = GLOW * (0.55 + 0.45 * this._level);
        let m;
        if (side === 'top') m = new Cairo.LinearGradient(0, 0, 0, depth);
        else if (side === 'bottom') m = new Cairo.LinearGradient(0, h, 0, h - depth);
        else if (side === 'left') m = new Cairo.LinearGradient(0, 0, depth, 0);
        else m = new Cairo.LinearGradient(w, 0, w - depth, 0);
        const a = Math.min(1, 0.95 * this._level * this._fade);
        m.addColorStopRGBA(0, 0, 0, 0, a);
        m.addColorStopRGBA(0.35, 0, 0, 0, a * 0.45);
        m.addColorStopRGBA(1, 0, 0, 0, 0);
        cr.setSource(g);
        cr.mask(m);
        cr.$dispose();
    }
});

// ------------------------------------------------------------------ the extension

export default class ClaudeExtension extends Extension {
    enable() {
        this._superSince = 0;
        this._fired = false;
        this._blocked = false;
        this._visible = false;
        this._state = 'idle';
        this._pendingApproval = null;
        this._queue = [];
        this._flags = {};
        this._restarts = 0;
        this._enabled = true;
        this.conf = readSettings();

        this._buildUi();
        this._interface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        this._themeIds = ['changed::color-scheme', 'changed::gtk-theme']
            .map(sig => this._interface.connect(sig, () => this._applyTheme()));
        this._applyTheme();
        this._monitorsId = Main.layoutManager.connect('monitors-changed', () => this._layout());

        this._poll = GLib.timeout_add(GLib.PRIORITY_DEFAULT, POLL_MS, () => {
            this._checkWindowsKey();
            return GLib.SOURCE_CONTINUE;
        });

        this._dbus = Gio.DBusExportedObject.wrapJSObject(DBUS_XML, this);
        this._dbus.export(Gio.DBus.session, '/org/aiworkspace/Claude');
        this._nameId = Gio.bus_own_name_on_connection(Gio.DBus.session, 'org.aiworkspace.Claude',
            Gio.BusNameOwnerFlags.REPLACE, null, null);

        this._taste = new TasteIndicator(this);
        Main.panel.statusArea.quickSettings.addExternalIndicator(this._taste);

        // started now (not on first use) so it can listen for "Hey Claude"
        this._startHelper();
    }

    get flags() { return this._flags; }

    get accent() { return this._accent || ACCENTS.blue; }

    setSetting(key, value) {
        this.conf[key] = value;
        try {
            writeSettings(this.conf);
        } catch (e) {
            console.error(`Claude (AI Workspace): settings: ${e.message}`);
        }
        this._send({type: 'settings'});
        if (key === 'glow' && this._visible) {
            if (value === 'on') this._glow.start();
            else this._glow.stop();
        }
        this._taste?.toggle.sync();
    }

    newConversation() {
        this._send({type: 'reset'});
        this._heard.hide();
        this._setAnswer('');
        this._setActivity('');
    }

    runAiw(args) {
        try {
            Gio.Subprocess.new([AIW, ...args], Gio.SubprocessFlags.NONE);
            Main.notify("4lii's Taste", 'Updating AI Workspace in the background…');
        } catch (e) {
            Main.notify("4lii's Taste", `Could not start: ${e.message}`);
        }
    }

    disable() {
        this._enabled = false;
        this._taste?.destroy();
        this._taste = null;
        if (this._poll) GLib.source_remove(this._poll);
        this._poll = 0;
        this._unblockWindowsKey();
        if (this._nameId) Gio.bus_unown_name(this._nameId);
        this._nameId = 0;
        this._dbus?.unexport();
        this._dbus = null;
        if (this._visible) Main.popModal(this._grab);
        this._grab = null;
        this._visible = false;
        this._glow.stop();
        this._themeIds?.forEach(id => this._interface.disconnect(id));
        this._interface = null;
        if (this._monitorsId) Main.layoutManager.disconnect(this._monitorsId);
        this._monitorsId = 0;
        this._stopHelper();
        this._root.destroy();
        this._root = null;
    }

    // ---- D-Bus (Ctrl+Alt+A and `aiw show` call these)
    Show(listen) { this.show(listen); }
    Hide() { this.hide(); }
    Ask(text) {
        this.show(false);
        if (this._shooting) this._pendingAsk = text;  // asked once the screen picture is ready
        else this._ask(text);
    }

    Restart() {  // `aiw set …` changed a setting
        this.conf = readSettings();
        this._taste?.toggle.sync();
        this._stopHelper();
        this._restarts = 0;
        this._startHelper();
    }

    get Visible() { return this._visible; }

    // ---- holding the Windows key
    _checkWindowsKey() {
        const [, , mods] = global.get_pointer();
        const others = Clutter.ModifierType.SHIFT_MASK | Clutter.ModifierType.CONTROL_MASK |
            Clutter.ModifierType.MOD1_MASK | Clutter.ModifierType.BUTTON1_MASK |
            Clutter.ModifierType.BUTTON2_MASK | Clutter.ModifierType.BUTTON3_MASK;
        const superDown = (mods & Clutter.ModifierType.MOD4_MASK) !== 0 || (mods & Clutter.ModifierType.SUPER_MASK) !== 0;
        if (!superDown) {
            this._superSince = 0;
            if (this._fired) {
                this._fired = false;
                // the key's release opens Zorin's menu: let that pass by first
                GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
                    this._unblockWindowsKey();
                    return GLib.SOURCE_REMOVE;
                });
            }
            return;
        }
        if (mods & others) {
            this._superSince = -1;  // a shortcut like Windows+Left: not for us
            return;
        }
        const now = GLib.get_monotonic_time() / 1000;
        if (this._superSince === 0) this._superSince = now;
        const holdMs = HOLD_TIMES[this.conf.holdtime] || HOLD_MS;
        if (this._superSince > 0 && !this._fired && now - this._superSince >= holdMs &&
            this.conf.enabled === 'on' && this.conf.hold === 'on') {
            this._fired = true;
            this._blockWindowsKey();
            this.show(this._hasVoice() && this.conf.autolisten === 'on');
        }
    }

    _blockWindowsKey() {
        if (this._blocked) return;
        GObject.signal_handlers_block_matched(global.display, {signalId: 'overlay-key'});
        this._blocked = true;
    }

    _unblockWindowsKey() {
        if (!this._blocked) return;
        GObject.signal_handlers_unblock_matched(global.display, {signalId: 'overlay-key'});
        this._blocked = false;
    }

    _hasVoice() {
        return GLib.file_test(VOICE_BIN, GLib.FileTest.IS_EXECUTABLE);
    }

    // ---- the panel
    _buildUi() {
        this._root = new St.Widget({reactive: true, visible: false, can_focus: true});
        this._root.connect('key-press-event', (_a, event) => {
            if (event.get_key_symbol() === Clutter.KEY_Escape) {
                this.hide();
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });

        this._backdrop = new St.Widget({style_class: 'aiw-backdrop', reactive: true});
        this._backdrop.connect('button-press-event', () => {
            this.hide();
            return Clutter.EVENT_STOP;
        });
        this._root.add_child(this._backdrop);

        this._glow = new EdgeGlow();
        this._root.add_child(this._glow);

        this._card = new St.BoxLayout({style_class: 'aiw-card', vertical: true, reactive: true});
        this._card.connect('button-press-event', () => Clutter.EVENT_STOP);
        this._card.connect('notify::height', () => this._placeCard());
        this._root.add_child(this._card);

        this._heard = new St.Label({style_class: 'aiw-heard', visible: false});
        this._wrap(this._heard);
        this._card.add_child(this._heard);

        this._answer = new St.Label({style_class: 'aiw-answer'});
        this._wrap(this._answer);
        const box = new St.BoxLayout({vertical: true});
        box.add_child(this._answer);
        this._scroll = new St.ScrollView({style_class: 'aiw-scroll', visible: false,
            hscrollbar_policy: St.PolicyType.NEVER, vscrollbar_policy: St.PolicyType.AUTOMATIC});
        if (this._scroll.set_child) this._scroll.set_child(box);
        else this._scroll.add_actor(box);
        this._card.add_child(this._scroll);

        this._approval = new St.BoxLayout({style_class: 'aiw-approval', vertical: true, visible: false});
        this._approvalTitle = new St.Label({style_class: 'aiw-approval-title'});
        this._wrap(this._approvalTitle);
        this._approvalDetail = new St.Label({style_class: 'aiw-approval-detail'});
        this._wrap(this._approvalDetail);
        const buttons = new St.BoxLayout({style_class: 'aiw-approval-buttons'});
        this._allow = new St.Button({style_class: 'aiw-pill aiw-accent', label: 'Allow  ·  اجازه', can_focus: true});
        this._deny = new St.Button({style_class: 'aiw-pill', label: "Don't allow  ·  نه", can_focus: true});
        this._allow.connect('clicked', () => this._decide(true));
        this._deny.connect('clicked', () => this._decide(false));
        buttons.add_child(this._allow);
        buttons.add_child(this._deny);
        this._approval.add_child(this._approvalTitle);
        this._approval.add_child(this._approvalDetail);
        this._approval.add_child(buttons);
        this._card.add_child(this._approval);

        this._activity = new St.Label({style_class: 'aiw-activity', visible: false});
        this._card.add_child(this._activity);

        const row = new St.BoxLayout({style_class: 'aiw-input-row'});
        const logo = new St.Icon({style_class: 'aiw-logo', icon_size: 26, y_align: Clutter.ActorAlign.CENTER,
            gicon: Gio.File.new_for_path(LOGO).query_exists(null) ? new Gio.FileIcon({file: Gio.File.new_for_path(LOGO)})
                : new Gio.ThemedIcon({name: 'starred-symbolic'})});
        row.add_child(logo);
        this._entry = new St.Entry({style_class: 'aiw-entry', x_expand: true, can_focus: true,
            hint_text: 'از Claude بپرس…'});
        this._entry.clutter_text.connect('activate', () => {
            const text = this._entry.get_text().trim();
            if (text) this._ask(text);
        });
        this._entry.clutter_text.connect('text-changed', () => {
            if (this._entry.get_text() && this._state === 'listening') this._send({type: 'cancel'});
            this._updateMic();
        });
        row.add_child(this._entry);
        this._micIcon = new St.Icon({icon_name: 'audio-input-microphone-symbolic', icon_size: 18});
        this._mic = new St.Button({style_class: 'aiw-round', child: this._micIcon, can_focus: true,
            y_align: Clutter.ActorAlign.CENTER});
        this._mic.connect('clicked', () => this._micClicked());
        row.add_child(this._mic);
        this._card.add_child(row);

        Main.uiGroup.add_child(this._root);
        this._layout();
    }

    _wrap(label) {
        label.clutter_text.line_wrap = true;
        label.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
        label.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
    }

    _monitor() {
        return Main.layoutManager.primaryMonitor;
    }

    _layout() {
        const m = this._monitor();
        if (!m || !this._root) return;
        this._root.set_position(m.x, m.y);
        this._root.set_size(m.width, m.height);
        this._backdrop.set_size(m.width, m.height);
        this._glow.layoutFor({x: 0, y: 0, width: m.width, height: m.height});
        this._card.set_width(Math.min(620, m.width - 48));
        this._placeCard();
    }

    _placeCard() {
        const m = this._monitor();
        if (!m || !this._card) return;
        const area = Main.layoutManager.getWorkAreaForMonitor(Main.layoutManager.primaryIndex);
        const [, h] = this._card.get_preferred_height(this._card.width);
        const x = Math.round((m.width - this._card.width) / 2);
        const y = Math.round(area.y - m.y + area.height - h - 28);
        this._card.set_position(x, Math.max(24, y));
    }

    _applyTheme() {
        const scheme = this._interface.get_string('color-scheme');
        const theme = this._interface.get_string('gtk-theme');
        const dark = scheme === 'prefer-dark' || /dark/i.test(theme);
        if (dark) this._card.remove_style_class_name('aiw-light');
        else this._card.add_style_class_name('aiw-light');
        let name = (/^Zorin([A-Za-z]+?)-/.exec(theme) || [])[1];
        if (!name && this._interface.settings_schema.has_key('accent-color'))
            name = this._interface.get_string('accent-color');
        this._accent = ACCENTS[(name || 'blue').toLowerCase()] || ACCENTS.blue;
        this._allow.set_style(`background-color: ${this._accent};`);
        this._updateMic();
        this._taste?.toggle.sync();
    }

    _updateMic() {
        if (!this._mic) return;
        const typing = this._entry.get_text().trim().length > 0;
        const listening = this._state === 'listening';
        this._micIcon.icon_name = typing ? 'go-up-symbolic' : 'audio-input-microphone-symbolic';
        this._mic.visible = typing || this._hasVoice();
        if (typing || listening) {
            this._mic.add_style_class_name('aiw-accent');
            this._mic.set_style(`background-color: ${this._accent};`);
        } else {
            this._mic.remove_style_class_name('aiw-accent');
            this._mic.set_style(null);
        }
    }

    _micClicked() {
        const text = this._entry.get_text().trim();
        if (text) this._ask(text);
        else if (this._state === 'listening') this._send({type: 'stop'});
        else this._listen();
    }

    show(listen = false) {
        if (!this._root || this._shooting) return;
        if (!this._visible && this.conf.screen === 'on') {
            // a picture of the screen as it is now, before Claude covers it ("what's this error?")
            this._shooting = true;
            this._captureScreen(() => {
                this._shooting = false;
                this._reveal(listen);
                if (this._pendingAsk) {
                    const text = this._pendingAsk;
                    this._pendingAsk = null;
                    this._ask(text);
                }
            });
            return;
        }
        this._reveal(listen);
    }

    _captureScreen(done) {
        const dir = GLib.build_filenamev([GLib.get_home_dir(), 'AI', '.screen']);
        const path = GLib.build_filenamev([dir, 'now.png']);
        let timer = 0;
        let finished = false;
        const finish = () => {
            if (finished) return;
            finished = true;
            if (timer) GLib.source_remove(timer);
            timer = 0;
            done();
        };
        timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 800, () => {
            timer = 0;
            finish();
            return GLib.SOURCE_REMOVE;
        });
        try {
            GLib.mkdir_with_parents(dir, 0o700);
            const stream = Gio.File.new_for_path(path).replace(null, false, Gio.FileCreateFlags.NONE, null);
            new Shell.Screenshot().screenshot(false, stream, (shooter, res) => {
                try {
                    shooter.screenshot_finish(res);
                    stream.close(null);
                    this._send({type: 'screen', path});
                } catch (e) {
                    console.error(`Claude (AI Workspace): screenshot: ${e.message}`);
                }
                finish();
            });
        } catch (e) {
            console.error(`Claude (AI Workspace): screenshot: ${e.message}`);
            finish();
        }
    }

    _reveal(listen) {
        if (!this._root) return;
        if (!this._visible) {
            this._layout();
            Main.uiGroup.set_child_above_sibling(this._root, null);
            this._root.show();
            this._grab = Main.pushModal(this._root, {actionMode: Shell.ActionMode.POPUP});
            this._visible = true;
            if (this.conf.glow === 'on') this._glow.start();
            this._card.opacity = 0;
            this._card.translation_y = 30;
            this._card.ease({opacity: 255, translation_y: 0, duration: 260, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
            this._backdrop.opacity = 0;
            this._backdrop.ease({opacity: 255, duration: 200, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
        }
        this._entry.grab_key_focus();
        if (this._pendingApproval) this._showApproval(this._pendingApproval);
        if (listen && this._state !== 'thinking' && this._state !== 'working') this._listen();
        this._dbus?.emit_property_changed('Visible', GLib.Variant.new_boolean(true));
    }

    hide() {
        if (!this._visible) return;
        this._visible = false;
        this._send({type: 'quiet'});  // stop listening and stop talking
        Main.popModal(this._grab);
        this._grab = null;
        this._backdrop.ease({opacity: 0, duration: 160, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
        this._card.ease({
            opacity: 0, translation_y: 30, duration: 180, mode: Clutter.AnimationMode.EASE_IN_QUAD,
            onComplete: () => {
                if (this._visible) return;
                this._glow.stop();
                this._root.hide();
            },
        });
        this._dbus?.emit_property_changed('Visible', GLib.Variant.new_boolean(false));
    }

    _listen() {
        if (!this._hasVoice()) {
            this._setActivity('Voice is not installed: type your question.');
            return;
        }
        this._heard.hide();
        this._send({type: 'listen'});
    }

    _ask(text) {
        if (this._pendingApproval) this._decide(false);  // a new question replaces an unanswered "Allow?"
        this._entry.set_text('');
        this._heard.text = text;
        this._heard.show();
        this._answer.text = '';
        this._scroll.hide();
        this._send({type: 'ask', text});
    }

    _decide(allow) {
        if (!this._pendingApproval) return;
        this._send({type: 'approve', id: this._pendingApproval.id, allow});
        this._pendingApproval = null;
        this._approval.hide();
        this._entry.grab_key_focus();
        this._placeCard();
    }

    _showApproval(req) {
        this._approvalTitle.text = req.title || 'Claude wants to make a change';
        this._approvalDetail.text = req.detail || '';
        this._approvalDetail.visible = !!req.detail;
        this._approval.show();
        this._setActivity('');
        this._allow.grab_key_focus();
        this._placeCard();
    }

    _setActivity(text) {
        this._activity.text = text || '';
        this._activity.visible = !!text;
        this._placeCard();
    }

    _setAnswer(text) {
        this._answer.text = text || '';
        this._scroll.visible = !!text;
        this._placeCard();
    }

    _setState(state) {
        this._state = state;
        this._glow.setMode(state === 'listening' ? 'listening'
            : state === 'thinking' || state === 'working' || state === 'transcribing' ? 'thinking' : 'idle');
        const words = {
            listening: 'Listening…   ·   دارم گوش می‌دم…',
            transcribing: 'One moment…',
            thinking: 'Thinking…',
        };
        if (words[state]) this._setActivity(words[state]);
        else if (state === 'idle') this._setActivity('');
        this._updateMic();
    }

    // ---- the helper process
    _handle(msg) {
        switch (msg.type) {
        case 'ready':
            this._flags = msg;
            this._updateMic();
            this._taste?.toggle.sync();
            break;
        case 'wake':
            if (this.conf.enabled !== 'on') break;
            if (this._visible) this._listen();
            else this.show(true);
            break;
        case 'speaking':
            this._speaking = msg.on;
            this._glow.setMode(msg.on ? 'speaking' : 'idle');
            break;
        case 'state':
            this._setState(msg.state);
            break;
        case 'level':
            this._glow.setLevel(msg.value);
            break;
        case 'heard':
            if (msg.text) {
                this._heard.text = msg.text;
                this._heard.show();
            } else {
                this._setAnswer("I didn't catch that. Hold the Windows key and try again, or type.");
            }
            break;
        case 'text':
            this._setAnswer(msg.text);
            break;
        case 'activity':
            if (!this._pendingApproval) this._setActivity(msg.text);
            break;
        case 'approve':
            this._pendingApproval = msg;
            if (!this._visible) this.show(false);
            else this._showApproval(msg);
            break;
        case 'done':
            this._setAnswer(msg.text);
            if (!this._visible && msg.text) Main.notify('Claude', msg.text);
            break;
        case 'error':
            this._setAnswer(msg.text);
            this._setState('idle');
            if (!this._visible) Main.notify('Claude', msg.text);
            break;
        }
    }

    _send(obj) {
        if (!this._proc) this._startHelper();
        if (!this._stdin) {
            this._queue.push(obj);
            return;
        }
        try {
            const bytes = new TextEncoder().encode(`${JSON.stringify(obj)}\n`);
            this._stdin.write_all(bytes, null);
        } catch (e) {
            console.error(`Claude (AI Workspace): ${e.message}`);
            this._stopHelper();
            this._setAnswer('Claude could not start. Run AI Workspace update and try again.');
        }
    }

    _startHelper() {
        const python = GLib.find_program_in_path('python3');
        if (!python || !GLib.file_test(HELPER, GLib.FileTest.EXISTS)) {
            this._setAnswer('AI Workspace is not installed completely. Run its Setup.sh again.');
            return;
        }
        const launcher = new Gio.SubprocessLauncher({
            flags: Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_PIPE,
        });
        launcher.set_stderr_file_path(GLib.build_filenamev([DATA, 'assistant-log.txt']));
        launcher.setenv('PYTHONUNBUFFERED', '1', true);
        launcher.set_cwd(GLib.get_home_dir());
        this._cancellable = new Gio.Cancellable();
        this._proc = launcher.spawnv([python, HELPER]);
        this._stdin = this._proc.get_stdin_pipe();
        this._stdout = new Gio.DataInputStream({base_stream: this._proc.get_stdout_pipe(), close_base_stream: true});
        const proc = this._proc;
        proc.wait_async(null, () => {
            if (this._proc !== proc || !this._enabled) return;
            this._proc = null;
            this._stdin = null;
            this._setState('idle');
            // keep it running for "Hey Claude", but don't loop if it keeps failing
            if (this._enabled && this._restarts++ < 5) {
                GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 5, () => {
                    if (this._enabled && !this._proc) this._startHelper();
                    return GLib.SOURCE_REMOVE;
                });
            }
        });
        this._readLine();
        const queued = this._queue;
        this._queue = [];
        queued.forEach(obj => this._send(obj));
    }

    _readLine() {
        const stream = this._stdout;
        stream.read_line_async(GLib.PRIORITY_DEFAULT, this._cancellable, (s, res) => {
            let line;
            try {
                [line] = s.read_line_finish_utf8(res);
            } catch {
                return;
            }
            if (line === null) return;
            try {
                this._handle(JSON.parse(line));
            } catch (e) {
                console.error(`Claude (AI Workspace): ${e.message}`);
            }
            if (this._stdout === stream) this._readLine();
        });
    }

    _stopHelper() {
        this._cancellable?.cancel();
        try {
            this._stdin?.close(null);
        } catch {}
        this._proc?.force_exit();
        this._proc = null;
        this._stdin = null;
        this._stdout = null;
        this._queue = [];
    }
}
