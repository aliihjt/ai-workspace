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
import {Extension, InjectionManager} from 'resource:///org/gnome/shell/extensions/extension.js';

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
    <method name="AskAbout"><arg type="as" direction="in" name="paths"/></method>
    <method name="Remind"><arg type="s" direction="in" name="text"/></method>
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
const HISTORY_FILE = GLib.build_filenamev([DATA, 'history.json']);
const ASK_DESKTOP = GLib.build_filenamev([GLib.get_user_data_dir(), 'applications', 'aiworkspace-ask.desktop']);
const NAUTILUS_SCRIPT = GLib.build_filenamev([GLib.get_user_data_dir(), 'nautilus', 'scripts', 'Ask Claude']);
const NAUTILUS_SOURCE = GLib.build_filenamev([DATA, 'app', 'nautilus', 'Ask Claude']);

// "4lii's Taste": every setting, shared with the assistant and `aiw set` (one "key=value" per line)
const DEFAULTS = {
    enabled: 'on', hold: 'on', wake: 'on', speak: 'on', screen: 'on', glow: 'on', autolisten: 'on',
    selection: 'on', memory: 'on', quick: 'on', files: 'on', history: 'on', search: 'on',
    rainbowmenus: 'on', rainbowwork: 'on',
    holdtime: 'normal', voice: 'auto', answers: 'short', hearing: 'accurate', hearlang: 'auto', rainbowmotion: 'gentle',
};
const CHOICES = {
    holdtime: [['short', 'Short'], ['normal', 'Normal'], ['long', 'Long']],
    voice: [['auto', 'Automatic'], ['fa', 'Persian · فارسی'], ['en', 'English']],
    answers: [['short', 'Short'], ['detailed', 'Detailed']],
    hearing: [['accurate', 'Accurate'], ['fast', 'Fast']],
    hearlang: [['auto', 'Automatic'], ['fa', 'Persian · فارسی'], ['en', 'English']],
    rainbowmotion: [['gentle', 'Gentle'], ['lively', 'Lively'], ['active', 'Only when Claude works']],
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
        this.menu.setHeader(gicon, "4lii's Taste", 'Claude in the desktop');
        this.connect('clicked', () => ext.setSetting('enabled', this.checked ? 'on' : 'off'));

        this._switches = {};
        this._choices = {};
        // the options in four groups that fold open, so the menu stays short
        const group = (title, icon) => {
            const sub = new PopupMenu.PopupSubMenuMenuItem(title, true);
            sub.icon.icon_name = icon;
            this.menu.addMenuItem(sub);
            return sub.menu;
        };
        const sw = (menu, key, label) => {
            const item = new StaySwitch(label, false);
            item.connect('toggled', (_i, state) => ext.setSetting(key, state ? 'on' : 'off'));
            menu.addMenuItem(item);
            this._switches[key] = item;
        };
        const choice = (menu, key, label) => {
            const row = new ChoiceRow(label, CHOICES[key], value => ext.setSetting(key, value));
            menu.addMenuItem(row);
            this._choices[key] = row;
        };
        const calling = group('Calling Claude', 'input-keyboard-symbolic');
        sw(calling, 'hold', 'Hold the Windows key');
        choice(calling, 'holdtime', 'Hold time');
        sw(calling, 'wake', 'Say "Hey Claude"');
        sw(calling, 'search', 'Search from the menu');
        sw(calling, 'files', 'Right-click a file');

        const voice = group('Voice', 'audio-input-microphone-symbolic');
        sw(voice, 'autolisten', 'Listen when it opens');
        choice(voice, 'hearing', 'Hearing');
        choice(voice, 'hearlang', 'I speak');
        sw(voice, 'speak', 'Talk back');
        choice(voice, 'voice', "Claude's voice");

        const uses = group('What Claude can use', 'view-reveal-symbolic');
        sw(uses, 'screen', 'See the screen');
        sw(uses, 'selection', 'Selected text');
        sw(uses, 'memory', 'Remember me');
        sw(uses, 'quick', 'Quick actions, no asking');
        choice(uses, 'answers', 'Answers');

        const rainbow = group('Rainbow · رنگین‌کمان', 'weather-clear-symbolic');
        sw(rainbow, 'glow', 'Glowing edges on the panel');
        sw(rainbow, 'rainbowmenus', 'Menus and notifications');
        sw(rainbow, 'rainbowwork', 'Screen edges while Claude works');
        choice(rainbow, 'rainbowmotion', 'Motion');

        const panel = group('Panel', 'view-paged-symbolic');
        sw(panel, 'history', 'Keep history');

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this.menu.addAction('New conversation · گفتگوی تازه', () => ext.newConversation());
        this.menu.addAction('Clear history', () => ext.clearHistory());
        this.menu.addAction('Forget what Claude remembers', () => ext.forgetMemory());
        this.menu.addAction('Update AI Workspace', () => ext.runAiw(['update']));
        this.sync();
    }

    sync() {
        const conf = this._ext.conf;
        const flags = this._ext.flags;
        this.checked = conf.enabled === 'on';
        this.subtitle = conf.enabled === 'on' ? 'On' : 'Off';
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
        this._choices.hearing.setSensitive(flags.accurate !== false && flags.voice !== false);
        this._choices.hearlang.setSensitive(flags.voice !== false);
        this.menu._getMenuItems().forEach(item => {
            if (item instanceof PopupMenu.PopupSubMenuMenuItem) item.visible = conf.enabled === 'on';
        });
    }
});

// "Ask Claude: …" as a result when searching (Activities and menus that show GNOME's search results)
class ClaudeSearchProvider {
    constructor(ext) {
        this._ext = ext;
        this.id = 'claude@aiworkspace';
        this.isRemoteProvider = false;
        this.canLaunchSearch = true;
        this.appInfo = Gio.DesktopAppInfo.new_from_filename(ASK_DESKTOP);
    }

    getInitialResultSet(terms) {
        const q = terms.join(' ').trim();
        return Promise.resolve(q.length >= 2 ? [`ask:${q}`] : []);
    }

    getSubsearchResultSet(_previous, terms) {
        return this.getInitialResultSet(terms);
    }

    getResultMetas(ids) {
        const gicon = Gio.File.new_for_path(LOGO).query_exists(null)
            ? new Gio.FileIcon({file: Gio.File.new_for_path(LOGO)}) : new Gio.ThemedIcon({name: 'starred-symbolic'});
        return Promise.resolve(ids.map(id => ({
            id,
            name: `Ask Claude: ${id.slice(4)}`,
            description: 'Press Enter · Enter بزن',
            createIcon: size => new St.Icon({gicon, icon_size: size}),
        })));
    }

    filterResults(results, max) {
        return results.slice(0, max);
    }

    activateResult(id) {
        this._ext.askLater(id.slice(4));
    }

    launchSearch(terms) {
        this._ext.askLater(terms.join(' '));
    }
}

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

// ------------------------------------------------------------------ rainbow edges on menus and notifications

const RAINBOW = [[1.00, 0.36, 0.33], [1.00, 0.68, 0.22], [0.36, 0.84, 0.45], [0.22, 0.70, 1.00],
    [0.56, 0.42, 1.00], [1.00, 0.36, 0.78]];
const FRAME_MARGIN = 10;  // room for the glow outside the edge

class RainbowLayer {
    constructor(ext) {
        this._ext = ext;
        this._frames = new Map();
        this._phase = 0;
        this._timer = 0;
    }

    // speed: how far the colours move each frame (the "Motion" setting, faster while Claude works)
    _speed() {
        const motion = this._ext.conf.rainbowmotion;
        const busy = this._ext.isBusy();
        if (motion === 'active') return busy ? 0.006 : 0;
        const base = motion === 'lively' ? 0.009 : 0.0025;
        return busy ? base * 3 : base;
    }

    track(actor) {
        if (!actor || this._frames.has(actor)) return;
        const area = new St.DrawingArea({reactive: false});
        area.connect('repaint', a => this._paint(a, actor));
        Main.layoutManager.uiGroup.add_child(area);
        const frame = {area, ids: []};
        this._frames.set(actor, frame);
        frame.ids.push(actor.connect('destroy', () => this.untrack(actor)));
        frame.ids.push(actor.connect('notify::mapped', () => {
            if (!actor.mapped) this.untrack(actor);
        }));
        this._place(actor, frame);
        this._start();
    }

    untrack(actor) {
        const frame = this._frames.get(actor);
        if (!frame) return;
        this._frames.delete(actor);
        for (const id of frame.ids) {
            try {
                actor.disconnect(id);
            } catch {}
        }
        frame.area.destroy();
        if (!this._frames.size) this._stop();
    }

    clear() {
        [...this._frames.keys()].forEach(a => this.untrack(a));
        this._stop();
    }

    _start() {
        if (this._timer) return;
        this._timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 40, () => {
            this._phase = (this._phase + this._speed()) % 1;
            for (const [actor, frame] of this._frames) {
                this._place(actor, frame);
                frame.area.queue_repaint();
            }
            return GLib.SOURCE_CONTINUE;
        });
    }

    _stop() {
        if (this._timer) GLib.source_remove(this._timer);
        this._timer = 0;
    }

    _place(actor, frame) {
        const [x, y] = actor.get_transformed_position();
        const [w, h] = actor.get_transformed_size();
        if (!w || !h || Number.isNaN(x)) {
            frame.area.hide();
            return;
        }
        frame.area.show();
        frame.area.set_position(Math.round(x) - FRAME_MARGIN, Math.round(y) - FRAME_MARGIN);
        frame.area.set_size(Math.round(w) + 2 * FRAME_MARGIN, Math.round(h) + 2 * FRAME_MARGIN);
        frame.area.opacity = actor.get_paint_opacity();
        const group = Main.layoutManager.uiGroup;
        if (group.get_last_child() !== frame.area) group.set_child_above_sibling(frame.area, null);
    }

    _paint(area, actor) {
        const cr = area.get_context();
        const [w, h] = area.get_surface_size();
        let r = 12;
        try {
            r = actor.get_theme_node().get_border_radius(St.Corner.TOPLEFT) || 12;
        } catch {}
        const m = FRAME_MARGIN;
        const x0 = m, y0 = m, x1 = w - m, y1 = h - m;
        r = Math.min(r, (x1 - x0) / 2, (y1 - y0) / 2);
        const path = () => {
            cr.newPath();
            cr.arc(x1 - r, y0 + r, r, -Math.PI / 2, 0);
            cr.arc(x1 - r, y1 - r, r, 0, Math.PI / 2);
            cr.arc(x0 + r, y1 - r, r, Math.PI / 2, Math.PI);
            cr.arc(x0 + r, y0 + r, r, Math.PI, 1.5 * Math.PI);
            cr.closePath();
        };
        // the colours run around the edge diagonally and drift; two cycles so any shift is covered
        const len = w + h;
        const off = this._phase * len;
        for (const [width, alpha] of [[14, 0.07], [8, 0.16], [4, 0.38], [1.6, 0.95]]) {
            const g = new Cairo.LinearGradient(-off, -off, 2 * len - off, 2 * len - off);
            const n = RAINBOW.length * 2;
            for (let i = 0; i <= n; i++) {
                const [cr_, cg, cb] = RAINBOW[i % RAINBOW.length];
                g.addColorStopRGBA(i / n, cr_, cg, cb, alpha);
            }
            path();
            cr.setLineWidth(width);
            cr.setSource(g);
            cr.stroke();
        }
        cr.$dispose();
    }
}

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
        this._startRainbow();
        this._syncSearch();
        this._syncFilesScript();
        this._loadHistory();

        // started now (not on first use) so it can listen for "Hey Claude"
        this._startHelper();
    }

    get flags() { return this._flags; }

    isBusy() {
        return ['listening', 'transcribing', 'thinking', 'working'].includes(this._state) || !!this._speaking;
    }

    // Rainbow edges on every GNOME menu (top bar, system menu, Zorin menu) and on notifications,
    // and a soft screen-edge glow while Claude works with the panel closed.
    _startRainbow() {
        this._rainbow = new RainbowLayer(this);
        const layer = this._rainbow;
        const ext = this;
        this._injections = new InjectionManager();
        this._injections.overrideMethod(PopupMenu.PopupMenu.prototype, 'open', original => function (...args) {
            original.call(this, ...args);
            if (ext.conf.rainbowmenus === 'on' && ext.conf.enabled === 'on') layer.track(this.box);
        });
        const bannerBin = Main.messageTray._bannerBin;
        if (bannerBin) {
            this._bannerId = bannerBin.connect('child-added', (_bin, banner) => {
                if (this.conf.rainbowmenus === 'on' && this.conf.enabled === 'on') layer.track(banner);
            });
        }
        this._workGlow = new EdgeGlow();
        Main.layoutManager.uiGroup.add_child(this._workGlow);
        const m = Main.layoutManager.primaryMonitor;
        if (m) this._workGlow.layoutFor(m);
    }

    _stopRainbow() {
        this._injections?.clear();
        this._injections = null;
        if (this._bannerId) Main.messageTray._bannerBin?.disconnect(this._bannerId);
        this._bannerId = 0;
        this._rainbow?.clear();
        this._rainbow = null;
        this._workGlow?.stop();
        this._workGlow?.destroy();
        this._workGlow = null;
    }

    // the screen edges glow softly while Claude works in the background (panel closed) or a reminder rings
    _syncWorkGlow(force = false) {
        const g = this._workGlow;
        if (!g) return;
        const want = this.conf.rainbowwork === 'on' && this.conf.enabled === 'on' && !this._visible &&
            (force || this.isBusy());
        if (want) {
            const m = Main.layoutManager.primaryMonitor;
            if (m) g.layoutFor(m);
            g.setMode(this._speaking || force ? 'speaking' : 'thinking');
            Main.layoutManager.uiGroup.set_child_above_sibling(g, null);
            if (!g.visible) g.start();
        } else if (g.visible) {
            g.stop();
        }
    }

    get accent() { return this._accent || ACCENTS.blue; }

    setSetting(key, value) {
        this.conf[key] = value;
        try {
            writeSettings(this.conf);
        } catch (e) {
            console.error(`Claude (AI Workspace): settings: ${e.message}`);
        }
        this._send({type: 'settings'});
        if (key === 'search') this._syncSearch();
        if (key === 'rainbowmenus' && value === 'off') this._rainbow?.clear();
        if (key === 'rainbowwork' || key === 'enabled') this._syncWorkGlow();
        if (key === 'files') this._syncFilesScript();
        if (key === 'history' && value === 'off') this._saveHistory();
        if (key === 'glow' && this._visible) {
            if (value === 'on') this._glow.start();
            else this._glow.stop();
        }
        this._taste?.toggle.sync();
    }

    newConversation() {
        this._send({type: 'reset'});
        if (this._thread.get_n_children()) {
            const line = new St.Label({style_class: 'aiw-divider', text: 'New conversation · گفتگوی تازه',
                x_align: Clutter.ActorAlign.CENTER});
            this._thread.add_child(line);
        }
        this._turn = null;
        this._setActivity('');
        this._scrollDown();
    }

    clearHistory() {
        this._thread.destroy_all_children();
        this._turn = null;
        this._history = [];
        this._saveHistory();
        this._scroll.hide();
        this._placeCard();
    }

    forgetMemory() {
        this._send({type: 'forget'});
        Main.notify("4lii's Taste", 'Claude forgot what it remembered about you.');
    }

    askLater(text) {  // from search: the overview closes first
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 350, () => {
            this.Ask(text);
            return GLib.SOURCE_REMOVE;
        });
    }

    _syncSearch() {
        const want = this.conf.search === 'on' && this.conf.enabled === 'on';
        if (want && !this._search) {
            const provider = new ClaudeSearchProvider(this);
            if (!provider.appInfo) return;  // its app-menu entry is made by Setup
            Main.overview.searchController.addProvider(provider);
            this._search = provider;
        } else if (!want && this._search) {
            Main.overview.searchController.removeProvider(this._search);
            this._search = null;
        }
    }

    _syncFilesScript() {
        // Files › right-click › Scripts › Ask Claude
        const link = Gio.File.new_for_path(NAUTILUS_SCRIPT);
        try {
            link.delete(null);
        } catch {}
        if (this.conf.files !== 'on' || !GLib.file_test(NAUTILUS_SOURCE, GLib.FileTest.EXISTS)) return;
        try {
            GLib.mkdir_with_parents(GLib.path_get_dirname(NAUTILUS_SCRIPT), 0o755);
            link.make_symbolic_link(NAUTILUS_SOURCE, null);
        } catch (e) {
            console.error(`Claude (AI Workspace): Files script: ${e.message}`);
        }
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
        this._stopRainbow();
        if (this._search) Main.overview.searchController.removeProvider(this._search);
        this._search = null;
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

    AskAbout(paths) {  // Files › right-click › Scripts › Ask Claude
        this._files = paths;
        this._showChip('files', `📄 ${paths.map(p => GLib.path_get_basename(p)).join(', ')}`);
        this._send({type: 'files', paths});
        this.show(this._hasVoice() && this.conf.autolisten === 'on');
    }

    Remind(text) {  // a reminder Claude set with `aiw remind` is due
        try {
            global.display.get_sound_player().play_from_theme('alarm-clock-elapsed', 'Reminder', null);
        } catch {}
        Main.notify('⏰ Claude', text);
        this._send({type: 'say', text});
        this._syncWorkGlow(true);
        GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 4, () => {
            this._syncWorkGlow();
            return GLib.SOURCE_REMOVE;
        });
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

        // the conversation: earlier questions and answers stay above, dimmed; scroll up to see them
        this._thread = new St.BoxLayout({style_class: 'aiw-thread', vertical: true});
        this._scroll = new St.ScrollView({style_class: 'aiw-scroll', visible: false,
            hscrollbar_policy: St.PolicyType.NEVER, vscrollbar_policy: St.PolicyType.AUTOMATIC});
        if (this._scroll.set_child) this._scroll.set_child(this._thread);
        else this._scroll.add_actor(this._thread);
        this._card.add_child(this._scroll);
        this._turn = null;
        this._history = [];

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

        // what goes with the next question: selected text, files from right-click (✕ removes it)
        this._chips = new St.BoxLayout({style_class: 'aiw-chips', visible: false});
        this._card.add_child(this._chips);
        this._chipItems = {};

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
            this._grabSelection();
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
        this._syncWorkGlow();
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
        this._syncWorkGlow();
    }

    _listen() {
        if (!this._hasVoice()) {
            this._setActivity('Voice is not installed: type your question.');
            return;
        }
        this._send({type: 'listen'});
    }

    _newTurn(question) {
        if (this._turn) this._turn.box.opacity = 150;
        const box = new St.BoxLayout({style_class: 'aiw-turn', vertical: true});
        const q = new St.Label({style_class: 'aiw-heard', text: question || '', visible: !!question});
        const a = new St.Label({style_class: 'aiw-answer', text: '', visible: false});
        this._wrap(q);
        this._wrap(a);
        box.add_child(q);
        box.add_child(a);
        this._thread.add_child(box);
        this._turn = {box, q, a, question: question || ''};
        this._scroll.show();
        this._scrollDown();
        return this._turn;
    }

    _scrollDown() {
        GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            const adj = this._scroll?.vadjustment ?? this._scroll?.get_vscroll_bar?.()?.adjustment;
            if (adj) adj.value = adj.upper - adj.page_size;
            this._placeCard();
            return GLib.SOURCE_REMOVE;
        });
    }

    _showChip(key, text) {
        this._chipItems[key]?.destroy();
        const chip = new St.Button({style_class: 'aiw-chip', label: `${text.length > 60 ? `${text.slice(0, 57)}…` : text}  ✕`});
        chip.connect('clicked', () => {
            this._send({type: key, text: '', paths: []});
            chip.destroy();
            delete this._chipItems[key];
            this._chips.visible = Object.keys(this._chipItems).length > 0;
            this._placeCard();
        });
        this._chipItems[key] = chip;
        this._chips.add_child(chip);
        this._chips.show();
        this._placeCard();
    }

    _clearChips() {
        Object.values(this._chipItems).forEach(c => c.destroy());
        this._chipItems = {};
        this._chips.hide();
    }

    _grabSelection() {
        if (this.conf.selection !== 'on') return;
        St.Clipboard.get_default().get_text(St.ClipboardType.PRIMARY, (_clip, text) => {
            text = (text || '').trim();
            // only a fresh selection: the last one stays in PRIMARY long after it was used
            if (!text || text === this._lastSelection) return;
            this._lastSelection = text;
            this._send({type: 'selection', text});
            this._showChip('selection', `✂ «${text.replace(/\s+/g, ' ')}»`);
        });
    }

    _loadHistory() {
        if (this.conf.history !== 'on') return;
        try {
            const [ok, bytes] = GLib.file_get_contents(HISTORY_FILE);
            if (!ok) return;
            this._history = JSON.parse(new TextDecoder().decode(bytes)).slice(-30);
        } catch {
            this._history = [];
        }
        for (const {q, a} of this._history) {
            const turn = this._newTurn(q);
            turn.a.text = a;
            turn.a.show();
        }
        if (this._turn) this._turn.box.opacity = 150;
        this._turn = null;
    }

    _saveHistory() {
        try {
            if (this.conf.history !== 'on') {
                Gio.File.new_for_path(HISTORY_FILE).delete(null);
                return;
            }
            GLib.file_set_contents(HISTORY_FILE, JSON.stringify(this._history.slice(-30)));
        } catch {}
    }

    _ask(text) {
        if (this._pendingApproval) this._decide(false);  // a new question replaces an unanswered "Allow?"
        this._entry.set_text('');
        this._newTurn(text);
        this._clearChips();  // selection and files went with this question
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
        if (!text) return;
        const turn = this._turn || this._newTurn('');
        turn.a.text = text;
        turn.a.show();
        this._scrollDown();
    }

    _setState(state) {
        this._state = state;
        this._syncWorkGlow();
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
            this._syncWorkGlow();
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
                this._newTurn(msg.text);
                this._clearChips();
            } else {
                this._setActivity("I didn't catch that. Try again, or type.");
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
            if (this._turn && msg.text) {
                this._history.push({q: this._turn.question, a: msg.text});
                this._saveHistory();
            }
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
