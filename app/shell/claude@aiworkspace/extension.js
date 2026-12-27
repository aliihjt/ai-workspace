// Claude in the desktop (AI Workspace): hold the Windows key and Claude rises from the screen edges, like Siri.
// A short tap of the Windows key still opens Zorin's menu. Ctrl+Alt+A and "aiw show" open it too (D-Bus).
// Saying "Hey Claude" opens it too. Claude answers out loud when it was asked out loud, and can look at the
// screen as it was when it was called. The talking is done by app/assistant/assistant.py (all voice is offline).

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';
import Cairo from 'cairo';

import * as AppFavorites from 'resource:///org/gnome/shell/ui/appFavorites.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {Extension, InjectionManager} from 'resource:///org/gnome/shell/extensions/extension.js';

import {CHOICES, PRESETS, readSettings, validValue, writeSettings} from './taste.js';
import {MacDock} from './dock.js';
import {AppVolume, Modes, SystemMonitor} from './controls.js';
import {accentOf, appCss, logo, macCss, onPane, shellCss, switchSvg} from './colours.js';
import {isNight} from './daylight.js';
import {dropHints, hint} from './hint.js';
import {Captions} from './captions.js';
import {HotCorners} from './corners.js';
import {GameTile} from './gametile.js';
import {AppSets, Awake, ScreenTools, WindowTools} from './everyday.js';
import {EyeBreaks, Focus, Island, ScreenTime, Sounds, Standby} from './life.js';
import {PersianMonth} from './month.js';
import {ExplainErrors, ReadAloud, Recall, TranslateScreen} from './claudetools.js';
import {Dns, LowData, NetUse, Sensors} from './net.js';
import {Phone} from './phone.js';
import {Snippets} from './snippets.js';
import {Suggestions} from './suggest.js';
import {convert, findFeatures, findFiles, findSettings, latinDigits} from './search.js';
import {ScreenKeys} from './screenkeys.js';
import {SessionRestore} from './session.js';
import {Stage} from './stage.js';
import {StartScreen} from './splash.js';
import {Writer} from './writer.js';
import {Recorder} from './recorder.js';
import {Replies} from './reply.js';
import {Plans} from './plans.js';
import {Guide} from './guide.js';
import {Shelf} from './shelf.js';
import {Gestures, SoftWindows, ScrollLevels, FindPointer, LiveWallpaper} from './feel.js';
import {LockedFolder} from './vault.js';
import {Guest, GuestMode, putBack} from './guest.js';
import {Shots} from './shots.js';
import {FloatingButtons} from './floating.js';
import {EmojiPicker, LanguagePill} from './typing.js';
import {DesktopWidgets} from './widgets.js';
import {LINE_FILE, LINE_NEW_S, ask, lockLine} from './ai.js';
import {ControlCenter} from './controlcenter.js';
import {AreaPicker, ClipboardHistory, forgetKeyboard, hostKeys, pictureOf, unhostKeys} from './extras.js';
import {Dictation} from './dictation.js';
import {NotificationCenter, lastWeather} from './center.js';
import {LockLook} from './lock.js';
import {VoiceWave} from './wave.js';
import {OsdStyle} from './osd.js';
import {Snap, Switcher} from './windows.js';
import * as Volume from 'resource:///org/gnome/shell/ui/status/volume.js';
import {findTheme, installed, rgbOf, wallpaper} from './themes.js';

const HOLD_MS = 550;          // how long the Windows key must be held ("normal" in 4lii's Taste)
const HOLD_TIMES = {short: 350, normal: HOLD_MS, long: 900};
const POLL_MS = 50;
const GLOW = 64;              // glow width at the screen edges, px
const DBUS_XML = `<node>
  <interface name="org.aiworkspace.Claude">
    <method name="Show"><arg type="b" direction="in" name="listen"/></method>
    <method name="Hide"/>
    <method name="Ask"><arg type="s" direction="in" name="text"/></method>
    <method name="Restart"/>
    <method name="AskAbout"><arg type="as" direction="in" name="paths"/></method>
    <method name="Remind"><arg type="s" direction="in" name="text"/></method>
    <method name="Welcome"/>
    <method name="Set"><arg type="s" direction="in" name="key"/><arg type="s" direction="in" name="value"/></method>
    <method name="Action"><arg type="s" direction="in" name="name"/></method>
    <method name="Flags"><arg type="s" direction="out" name="json"/></method>
    <method name="Preset"><arg type="s" direction="in" name="name"/></method>
    <method name="Clipboard"/>
    <method name="AskArea"/>
    <method name="ControlCenter"/>
    <method name="VoiceTyping"/>
    <method name="Customize"><arg type="s" direction="in" name="text"/></method>
    <method name="Guide"><arg type="s" direction="in" name="wish"/></method>
    <method name="HomeAsk"><arg type="s" direction="in" name="text"/></method>
    <method name="HomeCustomize"><arg type="s" direction="in" name="text"/></method>
    <method name="HomeListen"><arg type="b" direction="in" name="on"/></method>
    <method name="HomeApprove"><arg type="b" direction="in" name="allow"/></method>
    <method name="HomeActive"><arg type="b" direction="in" name="active"/></method>
    <method name="NewConversation"/>
    <method name="Arrange"><arg type="s" direction="in" name="wish"/></method>
    <method name="Level"><arg type="s" direction="in" name="kind"/><arg type="s" direction="in" name="value"/><arg type="s" direction="out" name="said"/></method>
    <method name="History"><arg type="s" direction="out" name="json"/></method>
    <signal name="Event"><arg type="s" name="json"/></signal>
    <property name="Visible" type="b" access="read"/>
  </interface>
</node>`;

const DATA = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace']);
const HELPER = GLib.build_filenamev([DATA, 'app', 'assistant', 'assistant.py']);
const VOICE_BIN = GLib.build_filenamev([DATA, 'voice', 'sherpa', 'bin', 'sherpa-onnx-offline']);
const LOGO_SOURCE = GLib.build_filenamev([DATA, 'app', 'assets', 'ai-workspace.svg']);
const OS_SOURCE = GLib.build_filenamev([DATA, 'app', 'assets', '4lii.svg']);
const OS_SYMBOLIC = GLib.build_filenamev([DATA, 'app', 'assets', '4lii-symbolic.svg']);
const SYMBOLIC = GLib.build_filenamev([DATA, 'app', 'assets', 'claude-symbolic.svg']);
const AIW = GLib.build_filenamev([GLib.get_home_dir(), '.local', 'bin', 'aiw']);
const HISTORY_FILE = GLib.build_filenamev([DATA, 'history.json']);
// "What did I miss?": the notifications waiting in GNOME's list, saved for Claude before each question
const NOTIFICATIONS_FILE = GLib.build_filenamev([DATA, 'notifications.json']);
const MISSED_SEEN = GLib.build_filenamev([DATA, 'missed-seen']);  // when they last heard what they missed
const MISSED_NUDGE = 3;  // this many new ones while away (locked or Do Not Disturb): offer a summary
// when a notification was first seen, for a GNOME that doesn't say when it came (kept while the screen is locked)
const FIRST_SEEN = new WeakMap();
const WELCOME_DONE = GLib.build_filenamev([DATA, 'welcome-done']);
const CREDENTIALS = GLib.build_filenamev([GLib.get_home_dir(), '.claude', '.credentials.json']);
// the search result belongs to Settings: GNOME leaves out results of apps hidden from the app menu (NoDisplay)
// Claude's sign as a picture, in the theme's colour (_syncColours writes it there)
const LOGO = GLib.build_filenamev([GLib.get_user_data_dir(), 'icons', 'hicolor', 'scalable', 'apps', 'aiworkspace.svg']);
const OS_LOGO = GLib.build_filenamev([GLib.get_user_data_dir(), 'icons', 'hicolor', 'scalable', 'apps', 'aiworkspace-4lii.svg']);
const logoIcon = () => new Gio.ThemedIcon({names: ['aiworkspace', 'starred-symbolic']});
const COLOURS_DIR = GLib.build_filenamev([DATA, 'colours']);
const SHELL_CSS = GLib.build_filenamev([COLOURS_DIR, 'shell.css']);
const MAC_CSS = GLib.build_filenamev([DATA, 'mac', 'gtk4', 'aiworkspace.css']);  // next to its pictures
const ICONS_BASE = GLib.build_filenamev([COLOURS_DIR, 'icons-before']);  // the icon theme under ours
const OUR_ICONS = /^AIWorkspace-/;
const HOME_DESKTOP = GLib.build_filenamev([GLib.get_user_data_dir(), 'applications', 'aiworkspace-home.desktop']);
const NAUTILUS_SCRIPTS = GLib.build_filenamev([GLib.get_user_data_dir(), 'nautilus', 'scripts']);
const NAUTILUS_SOURCES = GLib.build_filenamev([DATA, 'app', 'nautilus']);

// the Mac look: a dark macOS-style theme for apps and the Mac cursor (files from Setup, step "Mac look")
const MAC_DIR = GLib.build_filenamev([DATA, 'mac']);
const MAC_PREVIOUS = GLib.build_filenamev([MAC_DIR, 'previous']);   // the look before, to put back
const MAC_GTK4 = GLib.build_filenamev([MAC_DIR, 'gtk4', 'gtk-dark.css']);
const MAC_MARK = "/* AI Workspace Mac look, 4lii's Taste */";
const MAC_THEME = 'WhiteSur-Dark';
const MAC_CURSORS = 'WhiteSur-cursors';
const TASKBARS = ['zorin-taskbar@zorinos.com', 'ubuntu-dock@ubuntu.com'];  // step aside while the Mac dock is on
const TASKBAR_FLAG = GLib.build_filenamev([MAC_DIR, 'taskbar-was-on']);
// Windows+V is GNOME's second key for the notification list; it's clipboard history while that's on
const SUPER_V_FLAG = GLib.build_filenamev([DATA, 'super-v-was-notifications']);
// Windows+H minimizes the window in GNOME; it's voice typing while that's on (as in Windows 11)
const SUPER_H_FLAG = GLib.build_filenamev([DATA, 'super-h-was-minimize']);
const HEALTH_QUESTION = 'Check my PC’s health: is anything making it slow, hot or full? Tell me what to fix first.';
const EXAMPLES = [
    ['👀  What’s on my screen?', 'What’s on my screen?'],
    ['⏰  Remind me in 10 minutes', 'Remind me in 10 minutes to take a break'],
    ['🌙  Turn on dark mode', 'Turn on dark mode'],
    ['🩺  Why is my PC slow?', HEALTH_QUESTION],
    ['✍️  Help me write an email', 'Help me write a short, friendly email'],
    ['💡  What can you do?', 'What can you do on this computer? Give me a few examples.'],
];

function userDir(kind, name) {
    for (const base of [GLib.get_user_data_dir(), GLib.build_filenamev([GLib.get_home_dir(), `.${kind}`])]) {
        const dir = GLib.build_filenamev([base, kind, name]);
        if (GLib.file_test(GLib.build_filenamev([dir, 'index.theme']), GLib.FileTest.EXISTS)) return dir;
    }
    return null;
}

// "Ask Claude: …" as a result when searching (Activities and menus that show GNOME's search results)
class ClaudeSearchProvider {
    constructor(ext) {
        this._ext = ext;
        this.id = 'claude@aiworkspace';
        this.isRemoteProvider = false;
        this.canLaunchSearch = true;
        this.appInfo = Gio.DesktopAppInfo.new_from_filename(HOME_DESKTOP);
    }

    getInitialResultSet(terms) {
        const q = terms.join(' ').trim();
        return Promise.resolve(q.length >= 2 ? [`ask:${q}`] : []);
    }

    getSubsearchResultSet(_previous, terms) {
        return this.getInitialResultSet(terms);
    }

    getResultMetas(ids) {
        const gicon = logoIcon();
        return Promise.resolve(ids.map(id => ({
            id,
            name: `Ask Claude: ${id.slice(4)}`,
            description: 'Press Enter',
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

// ------------------------------------------------------------------ one colour: the theme's
// The edges that are drawn by hand (menus, panels, the screen) use this; everything else gets it from the style sheet that
// colours.js makes. Nothing here has a colour of its own, and it does not move.
let EDGE = [0.4, 0.6, 1];

// ------------------------------------------------------------------ the glow around the screen

const EdgeGlow = GObject.registerClass(
class EdgeGlow extends St.Widget {
    _init() {
        super._init({reactive: false, visible: false});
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
        this._look = null;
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
        let target = 0.30;
        if (this._mode === 'listening') target = 0.45 + this._target * 0.55;
        else if (this._mode === 'thinking') target = 0.55 + 0.25 * Math.sin(t * 4.2);
        else if (this._mode === 'speaking') target = 0.6 + 0.3 * Math.abs(Math.sin(t * 7.5)) * (0.6 + 0.4 * Math.sin(t * 2.1));
        this._level += (target - this._level) * 0.25;
        this._fade = Math.min(1, this._fade + 0.12);
        // drawn again only when it looks different: a glow that stands still costs nothing
        const look = `${Math.round(this._level * 100)} ${this._fade.toFixed(2)} ${EDGE}`;
        if (look === this._look) return;
        this._look = look;
        for (const [, area] of this._edges)
            area.queue_repaint();
    }

    _paint(area, side) {
        const cr = area.get_context();
        const [w, h] = area.get_surface_size();
        // strongest at the screen edge, fading towards the middle
        const depth = GLOW * (0.55 + 0.45 * this._level);
        let m;
        if (side === 'top') m = new Cairo.LinearGradient(0, 0, 0, depth);
        else if (side === 'bottom') m = new Cairo.LinearGradient(0, h, 0, h - depth);
        else if (side === 'left') m = new Cairo.LinearGradient(0, 0, depth, 0);
        else m = new Cairo.LinearGradient(w, 0, w - depth, 0);
        const a = Math.min(1, 0.95 * this._level * this._fade);
        m.addColorStopRGBA(0, ...EDGE, a);
        m.addColorStopRGBA(0.35, ...EDGE, a * 0.45);
        m.addColorStopRGBA(1, ...EDGE, 0);
        cr.setSource(m);
        cr.paint();
        cr.$dispose();
    }
});

// ------------------------------------------------------------------ edges around menus and notifications

const APPS_CSS = version => GLib.build_filenamev([COLOURS_DIR, `${version}.css`]);
const GTK_MARK = '/* AI Workspace colours */';
const OLD_MARK = 'AI Workspace rainbow';  // before 2026-12-24

const FRAME_MARGIN = 10;  // room for the glow outside the edge
const GLOW_GIVE_UP_S = 180;  // the work glow goes away when Claude has said nothing for this long

class EdgeLayer {
    // A soft edge in the theme's colour around open menus and notification banners. It is its own actor, placed before
    // every frame is drawn (so it never lags behind a menu that moves or animates), just above the menu (so dialogs,
    // the screenshot tool and on-screen popups stay on top of it), and drawn again only when its size or colour changes.
    constructor(ext) {
        this._ext = ext;
        this._frames = new Map();
        this._later = 0;
    }

    track(actor, menu = null) {
        if (!actor || this._frames.has(actor)) return;
        const area = new St.DrawingArea({reactive: false, visible: false});
        area.connect('repaint', a => this._paint(a, actor));
        Main.layoutManager.uiGroup.add_child(area);
        const frame = {area, ids: [], menu, menuId: 0};
        this._frames.set(actor, frame);
        frame.ids.push(actor.connect('destroy', () => this.untrack(actor)));
        frame.ids.push(actor.connect('notify::mapped', () => {
            if (!actor.mapped) this.untrack(actor);
        }));
        // a menu that starts closing loses its edge and colours at once, not after its fade-out
        if (menu) {
            frame.menuId = menu.connect('open-state-changed', (_m, open) => {
                if (!open) this.untrack(actor);
            });
        }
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
        if (frame.menuId) {
            try {
                frame.menu.disconnect(frame.menuId);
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
        if (this._later) return;
        // with the frames GNOME draws anyway; a repeating "later" would ask for a new frame all the time
        this._later = global.stage.connect('before-update', () => {
            for (const [actor, frame] of this._frames) this._place(actor, frame);
        });
    }

    repaint() {
        for (const frame of this._frames.values()) frame.area.queue_repaint();
    }

    _stop() {
        dropHints();
        if (this._later) global.stage.disconnect(this._later);
        this._later = 0;
    }

    _place(actor, frame) {
        if (!actor.mapped) {
            frame.area.hide();
            return;
        }
        // the menu is about to lay itself out again (a tile, a slider or a label changed): the edge stays where it
        // is for this frame; hiding it here made it blink
        if (!actor.has_allocation()) return;
        const [x, y] = actor.get_transformed_position();
        const [w, h] = actor.get_transformed_size();
        if (!w || !h || Number.isNaN(x)) {
            frame.area.hide();
            return;
        }
        frame.area.visible = this._ext.conf.rainbowmenus === 'on';
        const group = Main.layoutManager.uiGroup, parent = actor.get_parent();
        // the keyboard on the screen lies on this window: the edge goes in between
        const keys = this._ext._part_screenkeys?.box, under = keys && actor !== keys && parent !== group && keys.get_parent() === parent;
        const home = under ? parent : group;
        if (frame.area.get_parent() !== home) {
            frame.area.get_parent().remove_child(frame.area);
            home.add_child(frame.area);
        }
        const [px, py] = under ? parent.get_transformed_position() : [0, 0];
        const at = [Math.round(x - px) - FRAME_MARGIN, Math.round(y - py) - FRAME_MARGIN];
        const size = [Math.round(w) + 2 * FRAME_MARGIN, Math.round(h) + 2 * FRAME_MARGIN];
        if (frame.area.x !== at[0] || frame.area.y !== at[1]) frame.area.set_position(...at);
        if (frame.area.width !== size[0] || frame.area.height !== size[1]) frame.area.set_size(...size);
        const opacity = actor.get_paint_opacity();
        if (frame.area.opacity !== opacity) frame.area.opacity = opacity;
        // just above the menu's own top-level actor, not above everything on the screen
        let top = actor;
        while (top && top.get_parent() !== home) top = top.get_parent();
        if (top && top !== frame.area && frame.area.get_previous_sibling() !== top)
            home.set_child_above_sibling(frame.area, top);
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
        for (const [width, alpha] of [[14, 0.05], [8, 0.10], [4, 0.22], [1.4, 0.70]]) {
            path();
            cr.setLineWidth(width);
            cr.setSourceRGBA(...EDGE, alpha);
            cr.stroke();
        }
        cr.$dispose();
    }
}

// ------------------------------------------------------------------ the smart menu (tap the Windows key)

const RECENT_FILES = GLib.build_filenamev([GLib.get_user_data_dir(), 'recently-used.xbel']);
const QUESTION = /\?\s*$|؟\s*$|^(how|what|why|when|where|who|which|can|should|is|are|do|does|write|explain|translate|summari[sz]e|help|tell|چطور|چگونه|چرا|چه|کی|کجا|آیا|بنویس|توضیح|ترجمه|بگو)(?=\s|$)/i;

function greeting() {
    const h = GLib.DateTime.new_now_local().get_hour();
    if (h < 5) return ['Good night'];
    if (h < 12) return ['Good morning'];
    if (h < 17) return ['Good afternoon'];
    if (h < 21) return ['Good evening'];
    return ['Good night'];
}

// "12*7+3" → 87 (digits and + - * / % ( ) only, so nothing else can run)
function calculate(text) {
    const q = latinDigits(text).replace(/×/g, '*').replace(/÷/g, '/').replace(/,/g, '').trim();
    if (!/^[\d\s+\-*/().%]+$/.test(q) || !/\d/.test(q) || !/[+\-*/%]/.test(q)) return null;
    try {
        const value = Function(`"use strict"; return (${q});`)();
        if (typeof value !== 'number' || !Number.isFinite(value)) return null;
        return Number.isInteger(value) ? value.toString() : value.toFixed(6).replace(/0+$/, '').replace(/\.$/, '');
    } catch {
        return null;
    }
}

function recentFiles(max) {
    try {
        const [ok, bytes] = GLib.file_get_contents(RECENT_FILES);
        if (!ok) return [];
        const xml = new TextDecoder().decode(bytes);
        const files = [];
        for (const m of xml.matchAll(/<bookmark\s+href="([^"]+)"[^>]*?modified="([^"]+)"/g)) {
            if (!m[1].startsWith('file://')) continue;
            const file = Gio.File.new_for_uri(m[1].replace(/&amp;/g, '&'));
            if (file.query_exists(null)) files.push({file, when: m[2]});
        }
        files.sort((a, b) => b.when.localeCompare(a.when));
        return files.slice(0, max);
    } catch {
        return [];
    }
}

class SmartMenu {
    constructor(ext) {
        this._ext = ext;
        this._apps = Shell.AppSystem.get_default();
        this._results = [];
        this._selected = -1;

        this._root = new St.Widget({reactive: true, visible: false, can_focus: true, style_class: 'aiw-smart-backdrop'});
        this._root.connect('button-press-event', () => {
            this.close();
            return Clutter.EVENT_STOP;
        });
        this._root.connect('key-press-event', (_a, e) => this._key(e));
        this._card = new St.BoxLayout({style_class: 'aiw-smart', vertical: true, reactive: true});
        this._card.connect('button-press-event', () => Clutter.EVENT_STOP);
        this._root.add_child(this._card);

        const top = new St.BoxLayout({style_class: 'aiw-smart-top'});
        this._hello = new St.Label({style_class: 'aiw-smart-hello', x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        this._clock = new St.Label({style_class: 'aiw-smart-clock', y_align: Clutter.ActorAlign.CENTER});
        top.add_child(this._hello);
        top.add_child(this._clock);
        this._card.add_child(top);

        this._entry = new St.Entry({style_class: 'aiw-smart-entry', can_focus: true,
            hint_text: 'Search apps, files and settings, work something out, or ask Claude…'});
        this._entry.set_primary_icon(new St.Icon({icon_name: 'edit-find-symbolic', icon_size: 18}));
        this._entry.clutter_text.connect('text-changed', () => this._refresh());
        this._entry.clutter_text.connect('activate', () => this._activate());
        this._entry.clutter_text.connect('key-press-event', (_a, e) => this._key(e));
        this._card.add_child(this._entry);

        this._body = new St.BoxLayout({vertical: true, style_class: 'aiw-smart-body'});
        const scroll = this._scroll = new St.ScrollView({hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC, style_class: 'aiw-smart-scroll', y_expand: true});
        if (scroll.set_child) scroll.set_child(this._body);
        else scroll.add_actor(this._body);
        this._card.add_child(scroll);

        const bottom = new St.BoxLayout({style_class: 'aiw-smart-bottom'});
        const real = GLib.get_real_name();
        const me = new St.Label({style_class: 'aiw-smart-me', x_expand: true, y_align: Clutter.ActorAlign.CENTER,
            text: real && real !== 'Unknown' ? real : GLib.get_user_name()});
        bottom.add_child(me);
        const round = (icon, tip, cb) => {
            const b = new St.Button({style_class: 'aiw-smart-round', can_focus: true, accessible_name: tip,
                child: new St.Icon({icon_name: icon, icon_size: 16})});
            b.connect('clicked', () => {
                this.close();
                cb();
            });
            hint(b, tip);
            bottom.add_child(b);
            return b;
        };
        round('preferences-system-symbolic', 'Settings', () => this._ext.openHome('settings'));
        round('system-lock-screen-symbolic', 'Lock', () => Main.screenShield?.lock(true));
        round('weather-clear-night-symbolic', 'Sleep', () => spawn(['systemctl', 'suspend']));
        round('system-reboot-symbolic', 'Restart', () => spawn(['gnome-session-quit', '--reboot']));
        round('system-shutdown-symbolic', 'Shut down', () => spawn(['gnome-session-quit', '--power-off']));
        this._card.add_child(bottom);

        Main.layoutManager.uiGroup.add_child(this._root);
    }

    destroy() {
        this.close();
        this._root.destroy();
    }

    get visible() {
        return this._root.visible;
    }

    toggle() {
        if (this.visible) this.close();
        else this.open();
    }

    open() {
        const m = Main.layoutManager.primaryMonitor;
        if (!m) return;
        this._root.set_position(m.x, m.y);
        this._root.set_size(m.width, m.height);
        const w = Math.min(760, m.width - 64), h = Math.min(600, m.height - 120);
        this._card.set_size(w, h);
        this._card.set_position(Math.round((m.width - w) / 2), Math.round((m.height - h) / 2) - 10);
        const [en] = greeting();
        const name = (GLib.get_real_name() || '').split(' ')[0];
        this._hello.text = `${en}${name && name !== 'Unknown' ? `, ${name}` : ''}`;
        this._clock.text = GLib.DateTime.new_now_local().format('%A %-d %B   %H:%M');
        this._entry.set_text('');
        this._refresh();
        Main.layoutManager.uiGroup.set_child_above_sibling(this._root, null);
        this._root.show();
        // opened again while it was still fading out: keep the one grab it has (two would never both be let go)
        if (!this._grab) hostKeys(this._root);
        this._grab ??= Main.pushModal(this._root, {actionMode: Shell.ActionMode.POPUP});
        this._card.opacity = 0;
        this._card.scale_x = this._card.scale_y = 0.96;
        this._card.set_pivot_point(0.5, 0.5);
        this._card.ease({opacity: 255, scale_x: 1, scale_y: 1, duration: 180, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
        this._entry.grab_key_focus();
        this._ext.trackEdge(this._card);
    }

    close() {
        if (!this._root.visible) return;
        this._stopFinding();
        if (this._grab) Main.popModal(this._grab);
        this._grab = null;
        unhostKeys(this._root);
        this._card.ease({opacity: 0, duration: 120, mode: Clutter.AnimationMode.EASE_IN_QUAD,
            onComplete: () => this._root.hide()});
    }

    setLight(light) {
        if (light) this._card.add_style_class_name('aiw-light');
        else this._card.remove_style_class_name('aiw-light');
    }

    _key(event) {
        const key = event.get_key_symbol();
        if (key === Clutter.KEY_Escape) {
            if (this._entry.get_text()) this._entry.set_text('');
            else if (this._all) this._refresh();  // from All apps back to the menu
            else this.close();
            return Clutter.EVENT_STOP;
        }
        if (key === Clutter.KEY_Down || key === Clutter.KEY_Up) {
            if (this._results.length) {
                const step = key === Clutter.KEY_Down ? 1 : -1;
                this._select((this._selected + step + this._results.length) % this._results.length);
            }
            return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
    }

    _select(i) {
        this._results.forEach((r, j) => {
            if (j === i) r.button.add_style_pseudo_class('selected');
            else r.button.remove_style_pseudo_class('selected');
        });
        this._selected = i;
    }

    _activate() {
        const r = this._results[this._selected] || this._results[0];
        if (r) r.run();
    }

    _section(title) {
        const label = new St.Label({style_class: 'aiw-smart-section', text: title});
        this._body.add_child(label);
    }

    _row(icon, title, subtitle, run, {selectable = true} = {}) {
        const box = new St.BoxLayout({style_class: 'aiw-smart-row-box', x_expand: true, x_align: Clutter.ActorAlign.FILL});
        box.add_child(icon);
        const text = new St.BoxLayout({vertical: true, y_align: Clutter.ActorAlign.CENTER, x_expand: true});
        const t = new St.Label({style_class: 'aiw-smart-row-title', text: title});
        t.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        text.add_child(t);
        if (subtitle) {
            const sub = new St.Label({style_class: 'aiw-smart-row-sub', text: subtitle});
            sub.clutter_text.ellipsize = Pango.EllipsizeMode.MIDDLE;
            text.add_child(sub);
        }
        box.add_child(text);
        const button = new St.Button({style_class: 'aiw-smart-row', child: box, can_focus: true, x_expand: true,
            x_align: Clutter.ActorAlign.FILL});
        const go = () => {
            this.close();
            run();
        };
        button.connect('clicked', go);
        this._body.add_child(button);
        if (selectable) this._results.push({button, run: go});
        return button;
    }

    _grid(apps) {
        const grid = new St.BoxLayout({style_class: 'aiw-smart-grid'});
        let row = null;
        apps.forEach((app, i) => {
            if (i % 6 === 0) {
                row = new St.BoxLayout({style_class: 'aiw-smart-grid-row'});
                grid.add_child(row);
            }
            const box = new St.BoxLayout({vertical: true, style_class: 'aiw-smart-tile-box'});
            box.add_child(app.create_icon_texture(44));
            const label = new St.Label({style_class: 'aiw-smart-tile-label', text: app.get_name(),
                x_align: Clutter.ActorAlign.CENTER});
            label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
            box.add_child(label);
            const tile = new St.Button({style_class: 'aiw-smart-tile', child: box, can_focus: true});
            tile.connect('clicked', () => {
                this.close();
                app.activate();
            });
            row.add_child(tile);
        });
        grid.vertical = true;
        this._body.add_child(grid);
    }

    _claudeIcon(size = 28) {
        const gicon = logoIcon();
        return new St.Icon({gicon, icon_size: size});
    }

    _chips(chips) {
        const box = new St.BoxLayout({style_class: 'aiw-smart-chips'});
        for (const [text, icon, run, words] of chips) {
            const inside = new St.BoxLayout({style_class: 'aiw-smart-chip-box'});
            inside.add_child(new St.Icon({icon_size: 16, ...typeof icon === 'string' ? {icon_name: icon} : {gicon: icon}}));
            inside.add_child(new St.Label({text, y_align: Clutter.ActorAlign.CENTER}));
            const chip = new St.Button({style_class: 'aiw-smart-chip', child: inside, can_focus: true, accessible_name: text});
            chip.connect('clicked', () => {
                this.close();
                run();
            });
            if (words) hint(chip, words);
            box.add_child(chip);
        }
        this._body.add_child(box);
    }

    _clear() {
        this._stopFinding();
        this._body.destroy_all_children();
        this._results = [];
        this._selected = -1;
        this._all = false;
        this._scroll.vadjustment.value = 0;
    }

    // a link inside the menu: it changes what the menu shows, without closing it
    _link(text, icon, run) {
        const inside = new St.BoxLayout({style_class: 'aiw-smart-chip-box'});
        inside.add_child(new St.Icon({...typeof icon === 'string' ? {icon_name: icon} : {gicon: icon}, icon_size: 16}));
        inside.add_child(new St.Label({text, y_align: Clutter.ActorAlign.CENTER}));
        const link = new St.Button({style_class: 'aiw-smart-chip', child: inside, can_focus: true, accessible_name: text,
            x_align: Clutter.ActorAlign.START});
        link.connect('clicked', () => {
            // after this click is over: the button itself goes away with the old page
            GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
                if (this.visible) run();
                return GLib.SOURCE_REMOVE;
            });
        });
        this._body.add_child(link);
        return link;
    }

    // every app on the PC, A to Z
    showAllApps() {
        this._clear();
        this._all = true;
        this._link('Back', 'go-previous-symbolic', () => this._refresh());
        this._section('All apps');
        const apps = this._apps.get_installed().filter(info => info.should_show())
            .map(info => this._apps.lookup_app(info.get_id())).filter(Boolean)
            .sort((a, b) => a.get_name().localeCompare(b.get_name()));
        this._grid(apps);
        this._entry.grab_key_focus();
    }

    _refresh() {
        this._clear();
        const q = this._entry.get_text().trim();
        if (q) this._search(q);
        else this._home();
        if (this._results.length) this._select(0);
    }

    _home() {
        const pinned = global.settings.get_strv('favorite-apps').map(id => this._apps.lookup_app(id)).filter(Boolean);
        if (pinned.length) {
            this._section('Pinned');
            this._grid(pinned.slice(0, 12));
        }
        const usage = Shell.AppUsage.get_default();
        const suggested = usage.get_most_used().filter(a => !pinned.includes(a)).slice(0, 6);
        if (suggested.length) {
            this._section('Suggested for you');
            this._grid(suggested);
        }
        this._link('All apps', 'view-app-grid-symbolic', () => this.showAllApps());
        this._section('Claude');
        // one way in, and what is waiting for you; everything else about Claude is in Settings
        const chips = [['Ask Claude', this._ext.claudeIcon(), () => this._ext.show(this._ext.voiceFirst()), 'Talk or type']];
        const missed = this._ext.missedCount();
        if (missed) {
            chips.push([`What did I miss? (${missed})`, 'preferences-system-notifications-symbolic',
                () => this._ext.whatDidIMiss(), 'Claude sums up the notifications waiting for you']);
        }
        if (this._ext._part_restore?.before) {
            chips.push(['Where was I?', 'document-open-recent-symbolic', () => this._ext.Ask('Where was I before the restart?'),
                'Claude says what you were doing before the last restart']);
        }
        const reminders = this._ext.reminderCount();
        if (reminders) {
            chips.push([`${reminders} reminder${reminders > 1 ? 's' : ''}`, 'alarm-symbolic',
                () => this._ext.Ask('What reminders do I have?')]);
        }
        this._chips(chips);
        this._chips(this._ext.claudeTools().filter(([id]) => id !== 'brief' || !missed).map(([, ...chip]) => chip));
        const files = recentFiles(5);
        if (files.length) {
            this._section('Recent files');
            for (const {file} of files) {
                const info = file.query_info('standard::icon,standard::display-name', Gio.FileQueryInfoFlags.NONE, null);
                const parent = file.get_parent()?.get_path()?.replace(GLib.get_home_dir(), '~') ?? '';
                this._row(new St.Icon({gicon: info.get_icon(), icon_size: 24}), info.get_display_name(), parent,
                    () => Gio.AppInfo.launch_default_for_uri(file.get_uri(), null));
            }
        }
    }

    _fileRow(path, inside) {
        const file = Gio.File.new_for_path(path);
        try {
            const info = file.query_info('standard::icon,standard::display-name', Gio.FileQueryInfoFlags.NONE, null);
            const parent = file.get_parent()?.get_path()?.replace(GLib.get_home_dir(), '~') ?? '';
            this._row(new St.Icon({gicon: info.get_icon(), icon_size: 24}), info.get_display_name(), inside ? `${parent} · the words are in it` : parent,
                () => Gio.AppInfo.launch_default_for_uri(file.get_uri(), null));
        } catch {}  // gone meanwhile
    }

    _findWithClaude(q) {
        this._clear();
        this._link('Back', 'go-previous-symbolic', () => this._refresh());
        this._section('Files that fit');
        const say = new St.Label({style_class: 'aiw-smart-row-sub', text: 'Claude is thinking about where it can be…'});
        this._body.add_child(say);
        this._finding = ask('find', {wish: q}, (got, error) => {
            this._finding = null;
            if (!got) {
                say.text = error;
                return;
            }
            say.destroy();
            for (const path of got.files) this._fileRow(path, false);
            if (this._results.length) this._select(0);
        });
    }

    _stopFinding() {
        if (this._wait) GLib.source_remove(this._wait);
        this._wait = 0;
        this._finding?.cancel();
        this._finding = null;
    }

    _search(q) {
        const ask = () => this._ext.Ask(q);
        const askRow = () => this._row(this._claudeIcon(), `Ask Claude: ${q}`, 'Claude answers or does it for you · Enter',
            ask);
        const sum = calculate(q) ?? convert(q);
        if (sum !== null) {
            this._row(new St.Icon({icon_name: 'accessories-calculator-symbolic', icon_size: 28}), `= ${sum}`,
                'Press Enter to copy', () => St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, sum));
        }
        // a question goes to Claude first; a name goes to apps first
        const question = QUESTION.test(q) || q.split(/\s+/).length > 3;
        if (question) askRow();
        const ids = Shell.AppSystem.search(q).flat().slice(0, 6);
        const apps = ids.map(id => this._apps.lookup_app(id)).filter(Boolean);
        if (apps.length) {
            this._section('Apps');
            for (const app of apps) {
                const info = app.get_app_info();
                this._row(app.create_icon_texture(28), app.get_name(), info?.get_description() || '', () => app.activate());
            }
        }
        const can = findFeatures(q, this._ext.conf);
        if (can.length) {
            this._section('You can');
            for (const {title, about, icon, run} of can)
                this._row(new St.Icon({icon_name: icon, icon_size: 24}), title, about, () => this._ext.runFeature(run));
        }
        const settings = findSettings(q);
        if (settings.length) {
            this._section('Settings');
            for (const {title, about, icon, open} of settings)
                this._row(new St.Icon({icon_name: icon, icon_size: 24}), title, about, () => this._ext.openHome(...open));
        }
        // the files you used last are there at once; the rest of the home folder follows
        const lower = q.toLowerCase();
        const recent = recentFiles(30).map(({file}) => file.get_path()).filter(p => p && GLib.path_get_basename(p).toLowerCase().includes(lower)).slice(0, 4);
        const place = new St.BoxLayout({vertical: true, style_class: 'aiw-smart-body'}), at = this._results.length;
        this._body.add_child(place);
        const show = found => {
            const mine = this._fileRows ?? 0, kept = this._results.splice(at), body = this._body;
            place.destroy_all_children();
            this._body = place;
            if (found.length) this._section('Files');
            for (const {path, inside} of found) this._fileRow(path, inside);
            this._body = body;
            this._fileRows = this._results.length - at;
            this._results.push(...kept.slice(mine));
            if (this._selected >= at) this._select(Math.min(this._selected, this._results.length - 1));
        };
        this._fileRows = 0;
        show(recent.map(path => ({path, inside: false})));
        if (q.length > 1) {
            this._wait = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 220, () => {
                this._wait = 0;
                this._finding = findFiles(q, found => {
                    this._finding = null;
                    show([...recent.map(path => ({path, inside: false})), ...found.filter(({path}) => !recent.includes(path))].slice(0, 8));
                });
                return GLib.SOURCE_REMOVE;
            });
        }
        if (this._ext.conf.photosearch === 'on' && q.length > 2) this._link('Find it in my photos', 'image-x-generic-symbolic', () => this._ext.openHome('files', `photos:${q}`));
        if (this._ext.conf.recall === 'on' && q.length > 2) this._link('Find it in what was on the screen', 'document-open-recent-symbolic', () => this._ext.openHome('files', `seen:${q}`));
        // a file whose name you forgot: only your words go to Claude, the search is on this PC
        if (this._ext.canAI('aifind') && q.split(/\s+/).length > 1) {
            const link = this._link('Find this file with Claude', this._ext.claudeIcon(), () => this._findWithClaude(q));
            hint(link, 'When you don’t know its name: “the contract from last month”');
        }
        this._section('Web');
        this._row(new St.Icon({icon_name: 'web-browser-symbolic', icon_size: 24}), `Search the web: ${q}`, 'DuckDuckGo, in your browser',
            () => Gio.AppInfo.launch_default_for_uri(`https://duckduckgo.com/?q=${encodeURIComponent(q)}`, null));
        if (!question) {
            this._section('Claude');
            askRow();
        }
    }
}

// ------------------------------------------------------------------ a top bar like macOS

function spawn(argv) {
    try {
        Gio.Subprocess.new(argv, Gio.SubprocessFlags.NONE);
    } catch (e) {
        Main.notify('Claude', `Could not open ${argv[0]}`);
    }
}

// Left: the 4lii menu (like the Apple menu) and the app you are using, in bold, with its own menu.
// Right (on Zorin, where the taskbar is at the bottom): the clock.
// When GNOME's own top bar is already showing, the menu and app name go into it instead of a second bar.
class MacBar {
    constructor(ext) {
        this._ext = ext;
        this._buttons = [];
        this._ids = [];
    }

    enable() {
        const m = Main.layoutManager.primaryMonitor;
        if (!m) return;
        const panelBox = Main.layoutManager.panelBox;
        this._inGnomeBar = panelBox.visible && Main.panel.visible && Main.panel.get_parent() === panelBox &&
            Math.abs(panelBox.y - m.y) < 2;
        const logo = this._logoButton();
        const app = this._appButton();
        if (this._inGnomeBar) {
            Main.panel.addToStatusArea('aiw-logo', logo, 0, 'left');
            Main.panel.addToStatusArea('aiw-app', app, 1, 'left');
            this._activities = Main.panel.statusArea.activities;
            this._activities?.container.hide();
            return;
        }
        this._bar = new St.BoxLayout({style_class: 'aiw-macbar', reactive: true, x_expand: true});
        const left = new St.BoxLayout({x_expand: true, style_class: 'aiw-macbar-side'});
        const right = new St.BoxLayout({x_align: Clutter.ActorAlign.END, style_class: 'aiw-macbar-side'});
        this._bar.add_child(left);
        this._bar.add_child(right);
        for (const b of [logo, app]) {
            Main.panel.menuManager.addMenu(b.menu);
            b.set_style('padding: 0 12px; border-radius: 8px;');
            left.add_child(b.container);
        }
        // the taskbar below already has the Control Center and "AI": no second button for either
        if (this._ext.conf.aiindicator !== 'on')
            right.add_child(this._iconButton('aiw-claude', LOGO, () => this._ext.show(this._ext.voiceFirst())));
        this._clock = new St.Label({style_class: 'aiw-macbar-clock', y_align: Clutter.ActorAlign.CENTER});
        const clockButton = new St.Button({style_class: 'aiw-macbar-button', child: this._clock});
        clockButton.connect('clicked', () => Main.panel.statusArea.dateMenu?.menu.toggle());
        right.add_child(clockButton);
        this._tick();
        this._clockTimer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 10, () => {
            this._tick();
            return GLib.SOURCE_CONTINUE;
        });
        // no background blur (it flickers on some graphics drivers): the bar's own colour does the job
        Main.layoutManager.addChrome(this._bar, {affectsStruts: true, trackFullscreen: true});
        this._bar.set_position(m.x, m.y);
        this._bar.set_size(m.width, 30);
        this.setLight(this._light);
    }

    disable() {
        if (this._clockTimer) GLib.source_remove(this._clockTimer);
        this._clockTimer = 0;
        this._ids.forEach(([obj, id]) => obj.disconnect(id));
        this._ids = [];
        this._buttons.forEach(b => b.destroy());
        this._buttons = [];
        if (!Main.sessionMode.isLocked) this._activities?.container.show();  // GNOME has none on the lock screen
        this._activities = null;
        if (this._bar) {
            Main.layoutManager.removeChrome(this._bar);
            this._bar.destroy();
        }
        this._bar = null;
    }

    setLight(light) {
        this._light = light;
        if (!this._bar) return;
        if (light) this._bar.add_style_class_name('aiw-light');
        else this._bar.remove_style_class_name('aiw-light');
    }

    _tick() {
        this._ui ??= new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        const time = this._ui.get_string('clock-format') === '12h' ? '%-I:%M %p' : '%H:%M';
        const text = GLib.DateTime.new_now_local().format(`%a %-d %b   ${time}`);
        if (this._clock.text !== text) this._clock.text = text;  // a new text relayouts the whole bar
    }

    _iconButton(name, file, onClick, iconName) {
        const gicon = file && Gio.File.new_for_path(file).query_exists(null)
            ? new Gio.FileIcon({file: Gio.File.new_for_path(file)}) : new Gio.ThemedIcon({name: iconName || 'starred-symbolic'});
        const button = new St.Button({style_class: 'aiw-macbar-button', name,
            child: new St.Icon({gicon, icon_size: 16, style_class: 'aiw-macbar-icon'})});
        button.connect('clicked', onClick);
        hint(button, name.startsWith('aiw') ? 'Ask Claude' : name);
        return button;
    }

    _logoButton() {
        const button = new PanelMenu.Button(0.0, '4lii OS', false);
        button.add_style_class_name('aiw-macbar-button');
        const gicon = Gio.File.new_for_path(OS_SYMBOLIC).query_exists(null)
            ? new Gio.FileIcon({file: Gio.File.new_for_path(OS_SYMBOLIC)}) : new Gio.ThemedIcon({name: 'start-here-symbolic'});
        button.add_child(new St.Icon({gicon, icon_size: 16, style_class: 'system-status-icon aiw-macbar-icon'}));
        const menu = button.menu;
        menu.addAction('About 4lii OS', () => this._ext.openHome('about'));
        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        menu.addAction('Settings…', () => this._ext.openHome('settings'));
        menu.addAction('App Store…', () => spawn(['gnome-software']));
        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        menu.addAction('Sleep', () => spawn(['systemctl', 'suspend']));
        menu.addAction('Restart…', () => spawn(['gnome-session-quit', '--reboot']));
        menu.addAction('Shut Down…', () => spawn(['gnome-session-quit', '--power-off']));
        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        menu.addAction('Lock Screen', () => Main.screenShield?.lock(true));
        menu.addAction('Log Out…', () => spawn(['gnome-session-quit', '--logout']));
        this._buttons.push(button);
        return button;
    }

    _appButton() {
        const button = new PanelMenu.Button(0.0, 'App', false);
        button.add_style_class_name('aiw-macbar-button');
        const label = new St.Label({style_class: 'aiw-macbar-app', y_align: Clutter.ActorAlign.CENTER});
        button.add_child(label);
        const tracker = Shell.WindowTracker.get_default();
        const update = () => {
            const app = tracker.focus_app;
            label.text = app ? app.get_name() : 'Desktop';
            button._app = app;
        };
        this._ids.push([tracker, tracker.connect('notify::focus-app', update)]);
        update();
        button.menu.connect('open-state-changed', (menu, open) => {
            if (!open) return;
            menu.removeAll();
            const app = button._app;
            if (!app) {
                menu.addAction('Show all apps', () => this._ext.openAppsMenu(true));
                return;
            }
            menu.addAction('New Window', () => app.open_new_window(-1));
            menu.addAction('Show All Windows', () => Main.overview.show());
            menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
            menu.addAction(`Quit ${app.get_name()}`, () => app.request_quit());
        });
        this._buttons.push(button);
        return button;
    }
}

// ------------------------------------------------------------------ "AI" in the top bar

// A sparkle and "AI" next to the clock and Wi-Fi, so it is always clear this computer has Claude built in.
// It shows what Claude is doing (Listening… Thinking… Talking…) in the theme's colour; a click opens Claude.
const AiIndicator = GObject.registerClass(
class AiIndicator extends PanelMenu.Button {
    _init(ext) {
        super._init(0.5, 'Claude AI', true);
        this._ext = ext;
        const gicon = Gio.File.new_for_path(SYMBOLIC).query_exists(null)
            ? new Gio.FileIcon({file: Gio.File.new_for_path(SYMBOLIC)}) : new Gio.ThemedIcon({name: 'starred-symbolic'});
        const box = new St.BoxLayout({style_class: 'aiw-ai-box'});
        this._icon = new St.Icon({gicon, icon_size: 16, style_class: 'system-status-icon aiw-ai-icon'});
        this._label = new St.Label({text: 'AI', y_align: Clutter.ActorAlign.CENTER, style_class: 'aiw-ai-label'});
        box.add_child(this._icon);
        box.add_child(this._label);
        this.add_child(box);
        this.connect('button-press-event', () => {
            if (ext._visible) ext.hide();
            else ext.show(ext.voiceFirst());
            return Clutter.EVENT_STOP;
        });
    }

    setState(state, speaking) {
        const busy = speaking || ['listening', 'transcribing', 'thinking', 'working'].includes(state);
        if (busy) this.add_style_class_name('aiw-ai-busy');
        else this.remove_style_class_name('aiw-ai-busy');
        this._label.text = speaking ? 'Talking…' : state === 'listening' ? 'Listening…'
            : ['transcribing', 'thinking', 'working'].includes(state) ? 'Thinking…' : 'AI';
    }
});

// ------------------------------------------------------------------ the extension

// parts of the desktop that work without Claude: [setting, what it makes]
const PARTS = [
    ['center', ext => new NotificationCenter(ext)],
    ['osd', ext => new OsdStyle(ext)],
    ['snap', ext => new Snap(ext)],
    ['switcher', ext => new Switcher(ext)],
    ['shots', ext => new Shots(ext)],
    ['appvolume', ext => new AppVolume(ext)],
    ['sysmon', ext => new SystemMonitor(ext)],
    ['widgets', ext => new DesktopWidgets(ext)],
    ['langpill', ext => new LanguagePill(ext)],
    ['emoji', ext => new EmojiPicker(ext)],
    ['screenkeys', ext => new ScreenKeys(ext)],
    ['restore', ext => new SessionRestore(ext)],
    ['floating', ext => new FloatingButtons(ext)],
    ['modes', ext => new Modes(ext)],
    ['corners', ext => new HotCorners(ext)],
    ['stage', ext => new Stage(ext)],
    ['captions', ext => new Captions(ext)],
    ['gametile', ext => new GameTile(ext)],
    ['phone', ext => new Phone(ext)],
    ['dns', ext => new Dns(ext)],
    ['lowdata', () => new LowData()],
    ['netuse', ext => new NetUse(ext)],
    ['sensors', ext => new Sensors(ext)],
    ['recorder', ext => new Recorder(ext)],
    ['aireply', ext => new Replies(ext)],
    ['plans', ext => new Plans(ext)],
    ['aiguide', ext => new Guide(ext)],
    ['shelf', ext => new Shelf(ext)],
    ['gestures', ext => new Gestures(ext)],
    ['softwindows', ext => new SoftWindows(ext)],
    ['scrolllevels', ext => new ScrollLevels(ext)],
    ['findpointer', ext => new FindPointer(ext)],
    ['livewall', ext => new LiveWallpaper(ext)],
    ['locked', ext => new LockedFolder(ext)],
    ['guest', ext => new Guest(ext)],
    ['readaloud', ext => new ReadAloud(ext)],
    ['aierror', ext => new ExplainErrors(ext)],
    ['aitranslate', ext => new TranslateScreen(ext)],
    ['recall', ext => new Recall(ext)],
    ['persiancal', ext => new PersianMonth(ext)],
    ['sounds', ext => new Sounds(ext)],
    ['focus', ext => new Focus(ext)],
    ['eyebreaks', ext => new EyeBreaks(ext)],
    ['screentime', () => new ScreenTime()],
    ['standby', ext => new Standby(ext)],
    ['island', ext => new Island(ext)],
    ['screentools', ext => new ScreenTools(ext)],
    ['windowtools', ext => new WindowTools(ext)],
    ['awake', ext => new Awake(ext)],
    ['sets', ext => new AppSets(ext)],
    ['snippets', ext => new Snippets(ext)],
    ['suggest', ext => new Suggestions(ext)],
];
const THEME_DIR = GLib.build_filenamev([DATA, 'theme']);
const THEME_PREVIOUS = GLib.build_filenamev([THEME_DIR, 'previous']);  // SCHEMA KEY VALUE lines, also read by `aiw undo`
const THEME_APPLIED = GLib.build_filenamev([THEME_DIR, 'applied']);
const DAYLIGHT_DIR = GLib.build_filenamev([DATA, 'daylight']);  // light by day, dark by night: previous (KEY=VALUE), now
const BACKGROUND = 'org.gnome.desktop.background', INTERFACE = 'org.gnome.desktop.interface';
// Space in Files asks this D-Bus name for a preview; a service file of the user goes before the system's
const PREVIEW_SERVICE = GLib.build_filenamev([GLib.get_user_data_dir(), 'dbus-1', 'services',
    'org.gnome.NautilusPreviewer.service']);

export default class ClaudeExtension extends Extension {
    // The extension also runs on the lock screen, but only for how it looks (lock.js) and for short questions that see
    // nothing of the person (lockask.js): everything else of Claude stops when the screen locks (no "Hey Claude", no
    // shortcuts, nothing on D-Bus), and starts again after unlocking.
    enable() {
        putBack();  // guest mode was on when the session ended
        const tools = GLib.build_filenamev([DATA, 'sound', 'bin']);  // install_sound_tools in common.sh: also for what we start
        const paths = GLib.getenv('PATH') ?? '';
        if (!paths.split(':').includes(tools)) GLib.setenv('PATH', `${paths}:${tools}`, true);
        this._modeId = Main.sessionMode.connect('updated', () => this._syncMode());
        this._syncMode();
    }

    disable() {
        Main.sessionMode.disconnect(this._modeId);
        this._modeId = 0;
        this._lock?.destroy();
        this._lock = null;
        this._endGuest();
        if (this._enabled) this._stop();
        else this._dropColours();
    }

    // ---- someone else uses this PC for a moment (guest.js): all our parts rest, as on the lock screen
    startGuest() {
        if (this._guest || !this._enabled || Main.sessionMode.isLocked) return;
        const light = this.isLight();
        this._stop();
        this._setTaskbar(false);
        try {
            this._guest = new GuestMode(light, () => {
                Main.screenShield?.lock(true);  // the password; _syncMode does the rest
                if (Main.screenShield?.active) return;
                this._endGuest();
                this._syncMode();
            });
        } catch (e) {
            console.error(`AI Workspace: guest mode: ${e.message}`);
            putBack();
            this._start();
        }
    }

    _endGuest() {
        const guest = this._guest;
        this._guest = null;
        guest?.end();
        if (guest && readSettings().macdock !== 'on') this._setTaskbar(true);
    }

    _syncMode() {
        const locked = Main.sessionMode.currentMode === 'unlock-dialog';
        if (locked && this._enabled) this._stop();
        if (locked) this._endGuest();
        if (this._guest) return;
        if (!locked) {
            this._lock?.destroy();
            this._lock = null;
            if (!this._enabled) this._start();
            this._askAfterUnlock();
        } else if (!this._lock && readSettings().lock === 'on') {
            try {
                this._lock = new LockLook(this);
            } catch (e) {  // unlocking must always work: GNOME's own lock screen then
                console.error(`AI Workspace: lock screen: ${e.message}`);
            }
        }
    }

    // asked on the lock screen, but it needs the PC: it waits in the panel. Never sent by itself: anyone could have written it.
    _askAfterUnlock() {
        if (!this.afterUnlock || this._afterTimer) return;
        this._afterTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1200, () => {
            this._afterTimer = 0;
            const text = this.afterUnlock;
            this.afterUnlock = '';
            if (!text || !this._enabled || this.conf.enabled !== 'on') return GLib.SOURCE_REMOVE;
            this.show(false);
            this._setTyping(true);
            this._entry.set_text(text);
            return GLib.SOURCE_REMOVE;
        });
    }

    _start() {
        this._superSince = 0;
        this._blocked = false;
        this._visible = false;
        this._state = 'idle';
        this._pendingApproval = null;
        this._queue = [];
        this._flags = {};
        this._restarts = 0;
        this._watching = false;
        this._enabled = true;
        this.conf = readSettings();

        this._buildUi();
        this._interface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        this._themeIds = ['changed::color-scheme', 'changed::gtk-theme']
            .map(sig => this._interface.connect(sig, () => this._applyTheme()));
        // another icon theme chosen in Zorin's settings: ours is made again over it
        this._themeIds.push(this._interface.connect('changed::icon-theme', () => {
            if (!OUR_ICONS.test(this._interface.get_string('icon-theme'))) this._syncAppIcons();
        }));
        // a new app gets its icon a moment after it is installed; and once after log-in
        const newIcons = seconds => {
            if (this._installedTimer) GLib.source_remove(this._installedTimer);
            this._installedTimer = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, seconds, () => {
                this._installedTimer = 0;
                this._syncAppIcons(true);
                return GLib.SOURCE_REMOVE;
            });
        };
        this._installedId = Shell.AppSystem.get_default().connect('installed-changed', () => newIcons(4));
        newIcons(20);
        this._applyTheme();
        this._monitorsId = Main.layoutManager.connect('monitors-changed', () => {
            this._layout();
            this._syncMacBar();
        });

        this._takeWindowsKey();
        this._poll = GLib.timeout_add(GLib.PRIORITY_DEFAULT, POLL_MS, () => {
            this._checkWindowsKey();
            return GLib.SOURCE_CONTINUE;
        });

        this._dbus = Gio.DBusExportedObject.wrapJSObject(DBUS_XML, this);
        this._dbus.export(Gio.DBus.session, '/org/aiworkspace/Claude');
        this._nameId = Gio.bus_own_name_on_connection(Gio.DBus.session, 'org.aiworkspace.Claude',
            Gio.BusNameOwnerFlags.REPLACE, null, null);
        // Settings closed or crashed without saying so: it is not in front anymore
        this._homeWatch = Gio.bus_watch_name_on_connection(Gio.DBus.session, 'org.aiworkspace.Home',
            Gio.BusNameWatcherFlags.NONE, null, () => this.HomeActive(false));

        this._startEdges();
        this._macbar = new MacBar(this);
        this._syncMacBar();
        this._leftId = Main.panel._leftBox.connect('child-added', () => this._syncSystemMenu());
        this._syncAiIndicator();
        this._syncSmartMenu();

        // the first log-in after Setup: Claude says hello and shows you around
        if (!GLib.file_test(WELCOME_DONE, GLib.FileTest.EXISTS) && this.conf.enabled === 'on') {
            this._welcomeTimer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 6, () => {
                this._welcomeTimer = 0;
                this.startTour();
                return GLib.SOURCE_REMOVE;
            });
        }
        this._syncSearch();
        this._syncFilesScript();
        this._loadHistory();
        this._syncLook();
        if (Main.layoutManager._startingUp && this.conf.splash === 'on') this._startScreen();  // the colours are there now
        for (const [key] of PARTS) this._syncPart(key);
        this._syncPreview();
        this._syncDock();
        this._syncClipboard();
        this._syncControlCenter();
        // Windows+V: clipboard history; Windows+Shift+S: ask about part of the screen
        this._keys = this.getSettings();
        const modes = Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW;
        Main.wm.addKeybinding('clipboard-history', this._keys, Meta.KeyBindingFlags.NONE, modes,
            () => this.showClipboard());
        Main.wm.addKeybinding('ask-area', this._keys, Meta.KeyBindingFlags.NONE, modes, () => this.askAboutArea());
        // Windows+Z: pick a place for the window in front
        Main.wm.addKeybinding('snap-window', this._keys, Meta.KeyBindingFlags.NONE, modes, () => this._part_snap?.pick());
        // Windows+. : emoji
        Main.wm.addKeybinding('emoji-picker', this._keys, Meta.KeyBindingFlags.NONE, modes, () => this._part_emoji?.toggle());
        // Windows+H: voice typing
        this._dictation = new Dictation(this);
        this._syncDictation();

        // the lock screen's line, a minute after log-in and then when it gets old
        this._lineTimer = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, 60, () => {
            this._writeLockLine();
            return GLib.SOURCE_CONTINUE;
        });

        // started now (not on first use) so it can listen for "Hey Claude"
        this._startHelper();

        // back at the PC (this runs again after unlocking) or out of Do Not Disturb: offer what was missed
        this._notifySettings = new Gio.Settings({schema_id: 'org.gnome.desktop.notifications'});
        this._bannersId = this._notifySettings.connect('changed::show-banners', () => {
            if (this._notifySettings.get_boolean('show-banners')) this._nudgeMissed();
        });
        this._nudgeTimer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 4, () => {
            this._nudgeTimer = 0;
            this._nudgeMissed();
            return GLib.SOURCE_REMOVE;
        });
    }

    get flags() { return this._flags; }

    // what Claude can do right now, each with its button (the dock, the smart menu): [id, name, icon, run, hint]
    claudeTools() {
        const on = this.conf.enabled === 'on';
        return [
            [on && this._part_snap && this.conf.aiwindows === 'on', 'arrange', 'Arrange windows', 'view-dual-symbolic',
                () => this._part_snap?.arrange(), 'Claude places your open windows side by side'],
            [on, 'area', 'Ask about the screen', 'zoom-fit-best-symbolic',
                () => this.askAboutArea(), 'Draw a box around anything and ask Claude about it'],
            [this.canDictate(), 'dictate', 'Voice typing', 'audio-input-microphone-symbolic',
                () => this.toggleDictation(), 'Speak, and your words are typed where the cursor is'],
            [this._clip, 'clipboard', 'Clipboard', 'edit-paste-symbolic',
                () => this.showClipboard(), 'What you copied: click one to paste it, or ask Claude about it'],
            [this._part_emoji, 'emoji', 'Emoji', 'face-smile-symbolic',
                () => this._part_emoji?.toggle(), 'Pick one and it is typed where the cursor is'],
            [this._part_center && this.canAI('aicenter') && this.canAI('notifications'), 'brief', 'Brief me', 'preferences-system-notifications-symbolic',
                () => {
                    Main.panel.statusArea.dateMenu.menu.open();
                    this._part_center?.brief();
                }, 'Claude sums up your notifications, the weather and reminders'],
        ].filter(([can]) => can).map(([, ...tool]) => tool);
    }

    // may this part of the desktop ask Claude? (4lii's Taste › Claude › Inside the desktop)
    canDictate() { return this.conf.enabled === 'on' && !!this._dictation && this._hasVoice(); }

    canAskLocked() {
        this.conf = readSettings();
        return this.canAI('asklock');
    }

    canAI(key) {
        return this.conf.enabled === 'on' && this.conf[key] === 'on';
    }

    _syncAI() {
        for (const [key] of PARTS) this[`_part_${key}`]?.syncAI?.();
        this._cc?.syncAI();
        if (!this.canAI('aiwriting') && !this.canAI('aishots')) this._writer?.close();
        if (!this.canAI('ailock')) {
            this._lineAsk?.cancel();
            this._lineAsk = null;
            if (GLib.file_test(LINE_FILE, GLib.FileTest.EXISTS)) GLib.unlink(LINE_FILE);
        }
    }

    // Claude doesn't run on the lock screen: its line is written here, from the weather and the day only
    _writeLockLine() {
        const w = lastWeather(), now = Date.now() / 1000;
        if (this.conf.lock !== 'on' || !this.canAI('ailock') || !w || this._lineAsk || lockLine(LINE_NEW_S)) return;
        if (now < (this._lineRetry ?? 0)) return;
        this._lineRetry = now + 3600;  // no internet or not signed in: once an hour is enough
        this._lineAsk = ask('line', {day: GLib.DateTime.new_now_local().format('%A %-d %B'),
            weather: `${w.city} ${Math.round(w.temp)}°C, ${w.words}, ${Math.round(w.low)}° to ${Math.round(w.high)}° today`}, answer => {
            this._lineAsk = null;
            if (answer) GLib.file_set_contents(LINE_FILE, JSON.stringify({text: answer.text, time: Math.round(Date.now() / 1000)}));
        });
    }

    // D-Bus, `aiw arrange "browser left, files right"`: Claude places the windows ("undo" puts them back)
    Arrange(wish) {
        if (wish === 'undo') this._part_snap?.putBack();
        else this._part_snap?.arrange(wish);
    }

    // D-Bus, `aiw level volume 40|+10|-10|mute|unmute`, `aiw level brightness 60`: with the same pop-up as the keys
    // by hand (scrolling on the top bar): the same, without Claude's sign
    level(kind, step) {
        this._byHand = true;
        this.LevelAsync([kind, `${step > 0 ? '+' : ''}${step}`], {return_value: () => {}});
    }

    LevelAsync([kind, value], invocation) {
        const byHand = this._byHand;
        this._byHand = false;
        const say = text => invocation.return_value(new GLib.Variant('(s)', [text]));
        const change = now => Math.max(0, Math.min(100, Math.round(/^[+-]/.test(value) ? now + Number(value) : Number(value))));
        const show = (icon, level) => {
            const osd = this._part_osd;
            if (osd) osd.byClaude = !byHand;
            Main.osdWindowManager.show(-1, Gio.Icon.new_for_string(icon), null, level / 100, 1);
            if (osd) osd.byClaude = false;
        };
        const number = /^[+-]?\d{1,3}$/.test(value);
        if (kind.startsWith('app:')) {  // the sound of one app
            const name = kind.slice(4), to = Math.max(0, Math.min(100, Number(value)));
            if (!/^\d{1,3}$/.test(value)) say('Say a number from 0 to 100.');
            else if (this._part_appvolume?.setLevel(name, to)) say(`${name}: ${to}%`);
            else say(`${name} is not playing anything now.`);
            return;
        }
        if (kind === 'volume' && (number || value === 'mute' || value === 'unmute')) {
            const mixer = Volume.getMixerControl(), sink = mixer.get_default_sink();
            if (!sink) {
                say('No sound output was found.');
                return;
            }
            if (number) {
                const to = change(sink.volume / mixer.get_vol_max_norm() * 100);
                sink.volume = Math.round(to / 100 * mixer.get_vol_max_norm());
                sink.push_volume();
                sink.change_is_muted(to === 0);
                show(`audio-volume-${to === 0 ? 'muted' : to < 34 ? 'low' : to < 67 ? 'medium' : 'high'}-symbolic`, to);
                say(`Volume: ${to}%`);
            } else {
                sink.change_is_muted(value === 'mute');
                const now = value === 'mute' ? 0 : Math.round(sink.volume / mixer.get_vol_max_norm() * 100);
                show(value === 'mute' ? 'audio-volume-muted-symbolic' : 'audio-volume-high-symbolic', now);
                say(value === 'mute' ? 'Sound is off' : `Volume: ${now}%`);
            }
        } else if (kind === 'brightness' && number) {
            const props = (method, args, done) => Gio.DBus.session.call('org.gnome.SettingsDaemon.Power', '/org/gnome/SettingsDaemon/Power',
                'org.freedesktop.DBus.Properties', method, args, null, Gio.DBusCallFlags.NONE, 3000, null, (bus, res) => {
                    try {
                        done(bus.call_finish(res).recursiveUnpack());
                    } catch {
                        say('The brightness of this screen can’t be changed from the PC.');
                    }
                });
            const SCREEN = 'org.gnome.SettingsDaemon.Power.Screen';
            props('Get', new GLib.Variant('(ss)', [SCREEN, 'Brightness']), ([now]) => {
                if (now < 0) {
                    say('The brightness of this screen can’t be changed from the PC.');
                    return;
                }
                const to = Math.max(5, change(now));  // never quite dark: they must still see the screen
                props('Set', new GLib.Variant('(ssv)', [SCREEN, 'Brightness', new GLib.Variant('i', to)]), () => {
                    show('display-brightness-symbolic', to);
                    say(`Brightness: ${to}%`);
                });
            });
        } else {
            say('Say: volume 40, +10, -10, mute or unmute; brightness 60, +10 or -10.');
        }
    }

    isBusy() {
        return ['listening', 'transcribing', 'thinking', 'working'].includes(this._state) || !!this._speaking;
    }

    // Edges in the theme's colour on every GNOME menu (top bar, system menu, Zorin menu) and on notifications,
    // and a soft screen-edge glow while Claude works with the panel closed.
    _startEdges() {
        this._edges = new EdgeLayer(this);
        const layer = this._edges;
        const ext = this;
        this._injections = new InjectionManager();
        this._injections.overrideMethod(PopupMenu.PopupMenu.prototype, 'open', original => function (...args) {
            original.call(this, ...args);
            if (ext.conf.rainbowmenus === 'on' && ext.conf.enabled === 'on')
                layer.track(this.box, this);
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

    // The theme's colour, everywhere: the desktop's style sheet, the hand-drawn edges, the apps, Claude's sign, app icons.
    _syncColours() {
        if (!this._interface || !this._edges) return;
        const iface = this._interface;
        const system = iface.settings_schema.has_key('accent-color') ? iface.get_string('accent-color') : null;
        const accent = this._accent = accentOf(findTheme(this.conf.theme), iface.get_string('gtk-theme'), system);
        // GNOME's own menus get the pane's tone only when their words are light (a light look keeps its own menus)
        let menus = false;
        try {
            const words = Main.panel.statusArea.quickSettings.menu.box.get_theme_node().get_foreground_color();
            menus = !!findTheme(this.conf.theme).color && !this._light && words.red + words.green + words.blue > 480;
        } catch {}
        const css = shellCss(accent, menus);
        EDGE = rgbOf(onPane(accent, this._light));
        try {
            GLib.mkdir_with_parents(COLOURS_DIR, 0o755);
            if (css !== this._shellCss) {
                const sheet = Gio.File.new_for_path(SHELL_CSS), theme = St.ThemeContext.get_for_stage(global.stage).get_theme();
                if (this._shellCss) theme.unload_stylesheet(sheet);
                this._writeIfNew(GLib.build_filenamev([COLOURS_DIR, `toggle-${accent.slice(1)}.svg`]), switchSvg(accent));
                GLib.file_set_contents(SHELL_CSS, css);
                theme.load_stylesheet(sheet);
                this._shellCss = css;
            }
            this._syncLogo(accent);
            this._syncApps(accent);
        } catch (e) {
            console.error(`AI Workspace: colours: ${e.message}`);
        }
        this._edges.repaint();
        this._syncAppIcons();
    }

    _dropColours(all = !Main.sessionMode.isLocked) {  // the lock screen wears them too
        if (this._shellCss && all) St.ThemeContext.get_for_stage(global.stage).get_theme().unload_stylesheet(Gio.File.new_for_path(SHELL_CSS));
        if (all) this._shellCss = null;
        if (this._installedTimer) GLib.source_remove(this._installedTimer);
        this._installedTimer = 0;
    }

    _writeIfNew(path, text) {
        try {
            if (new TextDecoder().decode(GLib.file_get_contents(path)[1]) === text) return;
        } catch {}
        GLib.mkdir_with_parents(GLib.path_get_dirname(path), 0o755);
        GLib.file_set_contents(path, text);
    }

    _syncLogo(accent) {
        for (const [source, to] of [[LOGO_SOURCE, LOGO], [OS_SOURCE, OS_LOGO]]) {
            if (GLib.file_test(source, GLib.FileTest.EXISTS))
                this._writeIfNew(to, logo(new TextDecoder().decode(GLib.file_get_contents(source)[1]), accent, this.conf.iconshape));
        }
    }

    // Files, Contacts, Calculator and every other app: ~/.config/gtk-3.0 and gtk-4.0/gtk.css. They pick it up when they start.
    _syncApps(accent) {
        const on = this.conf.rainbowapps === 'on';
        const mac = this.conf.maclook === 'on' && this._wantedTheme().scheme !== 'light' && !!userDir('themes', MAC_THEME) &&
            GLib.file_test(MAC_GTK4, GLib.FileTest.EXISTS);
        if (mac && on) this._writeIfNew(MAC_CSS, macCss(new TextDecoder().decode(GLib.file_get_contents(MAC_GTK4)[1]), accent));
        for (const version of ['gtk-3.0', 'gtk-4.0']) {
            if (on) this._writeIfNew(APPS_CSS(version), appCss(accent, version));
            const path = GLib.build_filenamev([GLib.get_user_config_dir(), version, 'gtk.css']);
            let text = '';
            try {
                text = new TextDecoder().decode(GLib.file_get_contents(path)[1]);
            } catch {}
            const kept = text.split('\n').filter(line => ![GTK_MARK, OLD_MARK, MAC_MARK].some(m => line.includes(m))).join('\n');
            const lines = [];
            if (mac && version === 'gtk-4.0') lines.push(`@import url("file://${on ? MAC_CSS : MAC_GTK4}"); ${MAC_MARK}`);
            if (on) lines.push(`@import url("file://${APPS_CSS(version)}"); ${GTK_MARK}`);
            const next = lines.length ? `${lines.join('\n')}\n${kept}` : kept;
            if (next !== text) this._writeIfNew(path, next);
        }
    }

    // ---- one design for the icons of all apps (app/theme/icons.js), over the icon theme from before
    _baseIcons() {
        const now = this._interface.get_string('icon-theme');
        if (!OUR_ICONS.test(now)) return now;
        try {
            return new TextDecoder().decode(GLib.file_get_contents(ICONS_BASE)[1]).trim() || 'Adwaita';
        } catch {
            return 'Adwaita';
        }
    }

    _setBaseIcons(name) {
        if (OUR_ICONS.test(this._interface.get_string('icon-theme'))) {
            GLib.mkdir_with_parents(COLOURS_DIR, 0o755);
            GLib.file_set_contents(ICONS_BASE, name);
            this._syncAppIcons();
        } else {
            this._interface.set_string('icon-theme', name);
        }
    }

    _syncAppIcons(again = false) {
        if (!this._interface || !this._accent) return;
        const iface = this._interface, base = this._baseIcons(), now = iface.get_string('icon-theme');
        if (this.conf.appicons !== 'on') {
            if (now !== base) iface.set_string('icon-theme', base);
            return;
        }
        const shape = this.conf.iconshape;
        const name = `AIWorkspace-${shape}-${this._accent.slice(1)}-${base}`;
        if ((now === name && !again) || this._iconsFor === name) return;
        this._iconsFor = name;
        // after the desktop is up, in a program of its own: nothing waits for it
        const maker = GLib.build_filenamev([DATA, 'app', 'theme', 'icons.js']);
        try {
            const proc = Gio.Subprocess.new(['gjs', '-m', maker, name, base, this._accent, shape], Gio.SubprocessFlags.STDERR_SILENCE);
            proc.wait_async(null, (p, res) => {
                p.wait_finish(res);
                if (this._iconsFor !== name) return;  // another colour was chosen meanwhile
                this._iconsFor = null;
                if (!this._enabled || this.conf.appicons !== 'on' || !p.get_successful()) return;
                GLib.file_set_contents(ICONS_BASE, base);
                if (iface.get_string('icon-theme') === name) return;
                iface.set_string('icon-theme', name);
                spawn(['sh', '-c', 'cd "$1" && for d in AIWorkspace-*; do [ "$d" = "$2" ] || rm -rf "./$d"; done', 'sh',
                    GLib.build_filenamev([GLib.get_user_data_dir(), 'icons']), name]);
            });
        } catch (e) {
            this._iconsFor = null;
            console.error(`AI Workspace: app icons: ${e.message}`);
        }
    }

    // after log-in, while GNOME builds the desktop
    _startScreen() {
        const sign = [OS_LOGO, OS_SOURCE].find(f => GLib.file_test(f, GLib.FileTest.EXISTS));
        try {
            if (sign) this._splash = new StartScreen(sign, this._wantedTheme().scheme === 'light');
        } catch (e) {  // the desktop comes without it
            console.error(`AI Workspace: start screen: ${e.message}`);
        }
    }

    // ---- the welcome tour
    startTour() {
        this._tourOn = true;
        this.show(false);
        this._inputRow.hide();
        this._voice.hide();
        this._help.hide();
        this._examples.hide();
        this._scroll.hide();
        this._clearChips();
        this._tour.show();
        this._tourStep(0);
    }

    _endTour(done) {
        this._tourOn = false;
        this._stopTourPoll();
        this._tour.hide();
        this._help.show();
        this._setTyping(this._typing);
        if (done) {
            try {
                GLib.file_set_contents(WELCOME_DONE, `${GLib.DateTime.new_now_local().format_iso8601()}\n`);
            } catch {}
        }
        this._entry.grab_key_focus();
        this._placeCard();
    }

    _stopTourPoll() {
        if (this._tourPoll) GLib.source_remove(this._tourPoll);
        this._tourPoll = 0;
    }

    _setTour(n, title, body, main, other, extra = []) {
        this._tourCount.text = `${n + 1} / 6`;
        this._tourTitle.text = title;
        this._tourBody.text = body;
        this._tourExtra.destroy_all_children();
        extra.forEach(e => this._tourExtra.add_child(e));
        this._tourExtra.visible = extra.length > 0;
        this._tourMain.label = main[0];
        this._tourOther.label = other ? other[0] : '';
        this._tourOther.visible = !!other;
        this._tourAction = {main: main[1], other: other?.[1]};
        this._tourMain.grab_key_focus();
        this._placeCard();
        this._scrollDown();  // once the new text has wrapped, place the card again
    }

    _tourStep(n) {
        this._stopTourPoll();
        this._tourAt = n;
        const next = () => this._tourStep(n + 1);
        const later = ['Later', () => {
            this._endTour(false);
            this.hide();
        }];
        switch (n) {
        case 0:
            this._setTour(0, 'Welcome to 4lii OS',
                'I’m Claude, and I’m part of your desktop. Let’s set up a few things together; it takes about a minute.',
                ['Let’s go', next], later);
            this._send({type: 'say', text: 'Hi! I’m Claude. Let’s get started.'});
            break;
        case 1: {
            const signedIn = () => GLib.file_test(CREDENTIALS, GLib.FileTest.EXISTS);
            if (signedIn()) {
                this._setTour(1, 'You’re signed in ✓', 'Claude can work for you.',
                    ['Next', next]);
                break;
            }
            this._setTour(1, 'Sign in to Claude',
                'Press Sign in. A window opens: type /login, press Enter, and sign in with your Claude account in ' +
                'the browser. I’ll notice when you’re done.',
                ['Sign in', () => {
                    spawn([AIW, 'login']);
                    this._tourPoll = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 2, () => {
                        if (!signedIn()) return GLib.SOURCE_CONTINUE;
                        this._tourPoll = 0;
                        this.show(false);
                        this._tourStep(1);
                        return GLib.SOURCE_REMOVE;
                    });
                }], ['Skip', next]);
            break;
        }
        case 2:
            if (!this._hasVoice()) {
                this._setTour(2, 'Voice is still getting ready 🎙️',
                    'The voice files are still downloading. Type for now; I’ll be able to hear you soon.', ['Next', next]);
                break;
            }
            this._setTour(2, 'Let’s test your microphone 🎙️',
                'Press Start and say something, like «Hello Claude».',
                ['Start', () => {
                    this._tourBody.text = 'Listening…';
                    this._send({type: 'listen', test: true});
                }], ['Skip', next]);
            break;
        case 3:
            if (this._flags.wake === false || this.conf.wake !== 'on') {
                this._setTour(3, `«${this.wakeLabel()}» is off`,
                    'You can turn it on later in Settings › 4lii’s Taste.', ['Next', next]);
                break;
            }
            this._setTour(3, `Now say «${this.wakeLabel()}» 👂`,
                'Just say it, like you’d call a friend. The screen edges light up when I hear you.',
                ['I said it, next', next], ['Skip', next]);
            break;
        case 4: {
            const pick = (key, label) => {
                const options = CHOICES[key] || [['on', 'On'], ['off', 'Off']];
                const button = new St.Button({style_class: 'aiw-pill aiw-tour-choice', x_align: Clutter.ActorAlign.START});
                const show = () => {
                    const v = this.conf[key];
                    button.label = `${label}:  ${(options.find(([o]) => o === v) || options[0])[1]}`;
                };
                button.connect('clicked', () => {
                    const i = options.findIndex(([o]) => o === this.conf[key]);
                    this.setSetting(key, options[(i + 1) % options.length][0]);
                    show();
                });
                show();
                return button;
            };
            this._setTour(4, 'Your taste',
                'Tap to change. Everything else is in Settings › 4lii’s Taste.',
                ['Next', next], null,
                [pick('speak', 'Talk back'), pick('voice', 'Claude’s voice'), pick('answers', 'Answers')]);
            break;
        }
        default:
            this._setTour(5, 'All set ✨',
                `Hold the Windows key or say «${this.wakeLabel()}» anytime. Everything else is in Settings › ` +
                '4lii’s Taste.',
                ['Start using Claude', () => this._endTour(true)]);
        }
    }

    trackEdge(actor) {
        if (this.conf.rainbowmenus === 'on' && this.conf.enabled === 'on')
            this._edges?.track(actor);
    }

    reminderCount() {
        try {
            const dir = Gio.File.new_for_path(GLib.build_filenamev([DATA, 'reminders']));
            const list = dir.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
            let n = 0;
            for (let info = list.next_file(null); info; info = list.next_file(null))
                if (info.get_name().startsWith('aiw-remind-')) n++;
            return n;
        } catch {
            return 0;
        }
    }

    hasHistory() {
        return this._history?.length > 0;
    }

    // Tapping the Windows key opens the smart menu instead of Zorin's menu (Zorin's stays on its taskbar button)
    _syncSmartMenu() {
        const want = this.conf.smartmenu === 'on' && this.conf.enabled === 'on';
        if (want) {
            this._smart ??= new SmartMenu(this);
            this._smart.setLight(this._card?.has_style_class_name('aiw-light'));
        } else {
            this._smart?.close();
        }
        this._syncSystemMenu();
    }

    // Two menus next to each other in the top bar are one too many: the system's own has its button there only while ours is off
    _syncSystemMenu(away = false) {
        const button = Main.panel.statusArea['zorin-menu']?.container;
        const hide = !away && !!this._macbar?._inGnomeBar && this.conf.macbar === 'on' && this.conf.smartmenu === 'on' && this.conf.enabled === 'on';
        if (hide) button?.hide();
        else if (this._systemMenuHidden) button?.show();
        this._systemMenuHidden = hide;
    }

    // the dock's Apps button: the same menu as a tap of the Windows key (GNOME's app grid when that menu is off)
    openAppsMenu(all = false) {
        if (!this._smart || this.conf.smartmenu !== 'on' || this.conf.enabled !== 'on') {
            Main.overview.showApps();
            return;
        }
        if (this._visible) this.hide();
        if (Main.overview.visible) Main.overview.hide();
        if (all) {
            if (!this._smart.visible) this._smart.open();
            this._smart.showAllApps();
        } else {
            this._smart.toggle();
        }
    }

    _syncAiIndicator() {
        const want = this.conf.aiindicator === 'on' && this.conf.enabled === 'on';
        if (want && !this._ai) {
            this._ai = new AiIndicator(this);
            Main.panel.addToStatusArea('aiw-ai', this._ai, 0, 'right');
            this._ai.setState(this._state, this._speaking);
        } else if (!want && this._ai) {
            this._ai.destroy();
            this._ai = null;
        }
    }

    _syncMacBar() {
        if (!this._macbar) return;
        this._macbar.disable();
        if (this.conf.macbar === 'on' && this.conf.enabled === 'on') {
            this._macbar.setLight(this._card?.has_style_class_name('aiw-light'));
            this._macbar.enable();
        }
        this._syncSystemMenu();
    }

    // 4lii's Taste is a page of Settings; page: 'customize', or one of its tabs ('look', 'privacy'…)
    spawn(argv) {
        spawn(argv);
    }

    isLight() {
        return !!this._light;
    }

    _syncPart(key) {
        const want = this.conf[key] === 'on';
        const field = `_part_${key}`;
        if (want && !this[field]) this[field] = PARTS.find(([k]) => k === key)[1](this);
        else if (!want && this[field]) {
            this[field].destroy();
            this[field] = null;
        }
    }

    // the numbers on a game and its frame limit: a game that is open follows at once
    _syncGameNumbers() {
        this._part_gametile?.sync();
        try {
            Gio.Subprocess.new(['python3', '-I', GLib.build_filenamev([DATA, 'app', 'system', 'games.py']), 'hud'],
                Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE);
        } catch (e) {
            console.error(`Claude (AI Workspace): games: ${e.message}`);
        }
    }

    // Space on a file in Files: our preview (app/preview/preview.js) answers instead of GNOME's
    _syncPreview() {
        const want = this.conf.preview === 'on';
        try {
            const there = GLib.file_test(PREVIEW_SERVICE, GLib.FileTest.EXISTS);
            const text = `[D-BUS Service]\nName=org.gnome.NautilusPreviewer\nExec=${AIW} preview-service\n`;
            if (want) {
                if (there && new TextDecoder().decode(GLib.file_get_contents(PREVIEW_SERVICE)[1]) === text) return;
                GLib.mkdir_with_parents(GLib.path_get_dirname(PREVIEW_SERVICE), 0o755);
                GLib.file_set_contents(PREVIEW_SERVICE, text);
            } else if (there) {
                GLib.unlink(PREVIEW_SERVICE);
            } else {
                return;
            }
            Gio.DBus.session.call('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'ReloadConfig',
                null, null, Gio.DBusCallFlags.NONE, -1, null, null);
        } catch (e) {
            console.error(`AI Workspace: preview: ${e.message}`);
        }
    }

    // ---- light by day, dark by night (daylight.js), with any theme and with the Mac look (which is dark: it is the night)
    _wantedTheme() {
        const theme = findTheme(this.conf.theme);
        return this.conf.autodark === 'on' ? {...theme, scheme: this._night ? 'dark' : 'light'} : theme;
    }

    _syncLook() {
        const on = this.conf.autodark === 'on';
        this._night = on && isNight();
        if (!on) this._stopDaylight();  // first: what the Mac look or the theme remembers is the person's own look again
        this._syncMacLook();
        this._syncTheme();
        if (on) this._shade();
        if (on && !this._dayTimer) {
            this._dayTimer = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, 60, () => {
                if (isNight() !== this._night) this._syncLook();
                return GLib.SOURCE_CONTINUE;
            });
        } else if (!on && this._dayTimer) {
            GLib.source_remove(this._dayTimer);
            this._dayTimer = 0;
        }
    }

    // "Your own" look: the same colours, light or dark. Once per sunrise and sunset, so a change by hand stays.
    _shade() {
        const now = GLib.build_filenamev([DAYLIGHT_DIR, 'now']), previous = GLib.build_filenamev([DAYLIGHT_DIR, 'previous']);
        const shade = `${this._night ? 'Dark' : 'Light'} ${this.conf.theme}`;
        if (this.conf.theme !== 'own') {
            if (GLib.file_test(now, GLib.FileTest.EXISTS)) GLib.unlink(now);
            return;
        }
        const iface = this._interface;
        if (GLib.file_test(MAC_PREVIOUS, GLib.FileTest.EXISTS)) return;  // the Mac look is on: it is dark already
        const read = path => (GLib.file_test(path, GLib.FileTest.EXISTS) ? new TextDecoder().decode(GLib.file_get_contents(path)[1]) : '');
        if (read(now) === shade) return;
        try {
            GLib.mkdir_with_parents(DAYLIGHT_DIR, 0o755);
            if (!read(previous))
                GLib.file_set_contents(previous, ['gtk-theme', 'color-scheme'].map(k => `${k}=${iface.get_string(k)}\n`).join(''));
            const gtk = iface.get_string('gtk-theme').replace(/-(Dark|Light)$/, `-${this._night ? 'Dark' : 'Light'}`);
            if (installed('themes', [gtk])) iface.set_string('gtk-theme', gtk);
            iface.set_string('color-scheme', this._night ? 'prefer-dark' : 'prefer-light');
            GLib.file_set_contents(now, shade);
        } catch (e) {
            console.error(`AI Workspace: light and dark: ${e.message}`);
        }
    }

    // turned off: the person's own light or dark again, also where the Mac look or a theme remembers it
    _stopDaylight() {
        const previous = GLib.build_filenamev([DAYLIGHT_DIR, 'previous']), now = GLib.build_filenamev([DAYLIGHT_DIR, 'now']);
        try {
            if (GLib.file_test(previous, GLib.FileTest.EXISTS)) {
                const values = new TextDecoder().decode(GLib.file_get_contents(previous)[1]).split('\n').filter(Boolean)
                    .map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]);
                const kept = [[MAC_PREVIOUS, (k, v) => [new RegExp(`^${k}=.*$`, 'm'), `${k}=${v}`]],
                    [THEME_PREVIOUS, (k, v) => [new RegExp(`^${INTERFACE} ${k} .*$`, 'm'), `${INTERFACE} ${k} ${GLib.Variant.new_string(v).print(false)}`]]]
                    .filter(([path]) => GLib.file_test(path, GLib.FileTest.EXISTS));
                for (const [path, line] of kept) {
                    let text = new TextDecoder().decode(GLib.file_get_contents(path)[1]);
                    for (const [key, value] of values) {
                        const [find, put] = line(key, value);
                        text = text.replace(find, () => put);
                    }
                    GLib.file_set_contents(path, text);
                }
                if (!kept.length) for (const [key, value] of values) this._interface.set_string(key, value);
                GLib.unlink(previous);
            }
            if (GLib.file_test(now, GLib.FileTest.EXISTS)) GLib.unlink(now);
        } catch (e) {
            console.error(`AI Workspace: light and dark: ${e.message}`);
        }
    }

    // ---- themes: wallpaper, light or dark, colours and icons in one click (themes.js)
    _syncTheme() {
        const theme = this._wantedTheme();
        try {
            this._applyLook(theme);
        } catch (e) {
            console.error(`AI Workspace: theme: ${e.message}`);
        }
        this._applyTheme();
    }

    _applyLook(theme) {
        const read = path => (GLib.file_test(path, GLib.FileTest.EXISTS)
            ? new TextDecoder().decode(GLib.file_get_contents(path)[1]) : '');
        const mac = GLib.file_test(MAC_PREVIOUS, GLib.FileTest.EXISTS);  // the Mac look is on now
        const saved = read(THEME_PREVIOUS);
        const bg = new Gio.Settings({schema_id: BACKGROUND});
        const iface = this._interface;
        if (theme.id === 'own') {
            if (!saved) return;
            let macLines = read(MAC_PREVIOUS);
            for (const line of saved.split('\n').filter(Boolean)) {
                const [schema, key, ...rest] = line.split(' ');
                const value = GLib.Variant.parse(null, rest.join(' '), null, null);
                if (key === 'icon-theme') {
                    this._setBaseIcons(value.unpack());
                } else if (mac && ['gtk-theme', 'color-scheme'].includes(key)) {
                    // the Mac look stays: remember what comes back when it is turned off
                    macLines = macLines.replace(new RegExp(`^${key}=.*$`, 'm'), () => `${key}=${value.unpack()}`);
                } else {
                    (schema === BACKGROUND ? bg : iface).set_value(key, value);
                }
            }
            if (mac) GLib.file_set_contents(MAC_PREVIOUS, macLines);
            GLib.unlink(THEME_PREVIOUS);
            GLib.unlink(THEME_APPLIED);
            return;
        }
        // once per theme, so a wallpaper picked later in Settings stays
        const stamp = `${theme.id} ${mac ? 'mac' : 'zorin'} ${theme.scheme}`;
        const applied = read(THEME_APPLIED);
        if (applied === stamp) return;
        GLib.mkdir_with_parents(THEME_DIR, 0o755);
        if (!saved) {
            const macValue = key => (key === 'icon-theme' ? this._baseIcons() : new RegExp(`^${key}=(.*)$`, 'm').exec(read(MAC_PREVIOUS))?.[1]);
            const lines = ['picture-uri', 'picture-uri-dark', 'picture-options']
                .map(k => `${BACKGROUND} ${k} ${bg.get_value(k).print(false)}`);
            for (const k of ['gtk-theme', 'color-scheme', 'icon-theme'])
                lines.push(`${INTERFACE} ${k} ${GLib.Variant.new_string(macValue(k) ?? iface.get_string(k)).print(false)}`);
            GLib.file_set_contents(THEME_PREVIOUS, lines.join('\n') + '\n');
        }
        if (applied.split(' ')[0] !== theme.id) {
            const uri = GLib.filename_to_uri(wallpaper(theme.id), null);
            bg.set_string('picture-uri', uri);
            bg.set_string('picture-uri-dark', uri);
            bg.set_string('picture-options', 'zoom');
        }
        const shade = theme.scheme === 'dark' ? 'Dark' : 'Light';
        const icons = installed('icons', [`Zorin${theme.accent}-${shade}`, `Zorin${theme.accent}`]);
        if (icons) this._setBaseIcons(icons);
        if (!mac) {
            const gtk = installed('themes', [`Zorin${theme.accent}-${shade}`]);
            if (gtk) iface.set_string('gtk-theme', gtk);
            iface.set_string('color-scheme', theme.scheme === 'dark' ? 'prefer-dark' : 'prefer-light');
        }
        GLib.file_set_contents(THEME_APPLIED, stamp);
    }

    openTaste(page = null) {
        if (page === 'customize') this.openHome('customize');
        else this.openHome('taste', page);
    }

    // Claude's sparkle, as a system-style (one-colour) icon
    claudeIcon() {
        const file = Gio.File.new_for_path(SYMBOLIC);
        return file.query_exists(null) ? new Gio.FileIcon({file}) : new Gio.ThemedIcon({name: 'starred-symbolic'});
    }

    // D-Bus, from the settings window: change one setting, run one of its buttons, which voice parts exist
    Set(key, value) {
        if (validValue(key, value) && this.conf[key] !== value) this.setSetting(key, value);
    }

    Action(name) {
        const actions = {
            tour: () => this.startTour(),
            new: () => this.newConversation(),
            clearhistory: () => this.clearHistory(),
            forget: () => this.forgetMemory(),
            update: () => this.runAiw(['home', 'updates']),
            waketest: () => this.runAiw(['wake-test', 'window']),
            health: () => this.checkHealth(),
            missed: () => this.whatDidIMiss(),
            resume: () => this.Ask('Where was I before the restart?'),
            area: () => this.askAboutArea(),
            clipboard: () => this.showClipboard(),
            emoji: () => this._part_emoji?.toggle(),
            keyboard: () => this._part_screenkeys?.toggle(),
            controls: () => this._cc?.change(),
            screenshot: () => Main.screenshotUI.open(),
            record: () => this._part_recorder?.toggle(),
            shop: () => this.openHome('tools', 'shop'),
            dictate: () => this.toggleDictation(),
            snap: () => this._part_snap?.pick(),
            note: () => this._part_widgets?.newNote(),
            captions: () => this._part_captions?.toggle(),
            stage: () => this.setSetting('stage', this.conf.stage === 'on' ? 'off' : 'on'),
            arrange: () => this._part_snap?.arrange(),
            lowdata: () => this._part_lowdata?.set(!this._part_lowdata.on),
            netuse: () => this.openHome('internet'),
            photos: () => this.openHome('files', 'photos'),
            tidy: () => this.openHome('files', 'tidy'),
            twice: () => this.openHome('files', 'twice'),
            sensors: () => this.openHome('privacy'),
            readaloud: () => this._part_readaloud?.toggle(),
            translate: () => this.canAI('aitranslate') && this._part_aitranslate?.pick(),
            whatserror: () => this.canAI('aierror') && this._part_aierror?.pick(),
            askfolder: () => this.openHome('files', 'ask'),
            seen: () => this.openHome('files', 'seen'),
            standby: () => this._part_standby?.show(),
            sound: () => this._part_sounds?._tile.emit('clicked', 1),
            focus: () => this._part_focus?._tile.emit('clicked', 1),
            screentime: () => this.openHome('health', 'screentime'),
            words: () => this._part_screentools?.words(),
            colour: () => this._part_screentools?.colour(),
            ontop: () => this._part_windowtools?.onTop(),
            mini: () => this._part_windowtools?.shrink(),
            snippets: () => this._part_snippets?.toggle(),
            saveset: () => this._part_sets?.save(),
            browser: () => this.runAiw(['browse']),
            mail: () => this.runAiw(['mail']),
            player: () => this.runAiw(['play']),
            gallery: () => this.runAiw(['photos']),
            documents: () => this.runAiw(['documents']),
            notes: () => this.runAiw(['notes']),
            calculator: () => this.runAiw(['calculator']),
            clock: () => this.runAiw(['clock']),
            camera: () => this.runAiw(['camera']),
            studio: () => this.runAiw(['studio']),
            plans: () => this.openHome('plans'),
            week: () => this.openHome('plans', 'week'),
            guide: () => this._part_aiguide?.toggle(),
            practice: () => this.practice(),
            shelf: () => this._part_shelf?.toggle(),
            locked: () => this._part_locked?.toggle(),
            guest: () => this._part_guest?.start(),
            awake: () => this._part_awake?._tile.emit('clicked', 1),
            phonescreen: () => this._part_phone?.tools.screen(),
            phonephotos: () => this._part_phone?.tools.photos(),
            weather: () => this._part_center?.refreshWeather(),
        };
        if (name.startsWith('sound-')) this._part_sounds?.play(name.slice(6));
        else if (name.startsWith('dns-')) this._part_dns?.set(name.slice(4));
        else if (name.startsWith('set-')) this._part_sets?.open(name.slice(4));
        else if (name.startsWith('mode-')) this._part_modes?.set(name.slice(5));
        else actions[name]?.();
    }

    Flags() {
        return JSON.stringify(this._flags ?? {});
    }

    // ---- clipboard history (Windows+V)
    _syncClipboard() {
        const want = this.conf.clipboard === 'on';
        if (want && !this._clip) {
            this._clip = new ClipboardHistory(this);
            this._clip.enable();
        } else if (!want && this._clip) {
            this._clip.disable();
            this._clip = null;
        }
        // GNOME also opens the notification list with Windows+V (and Windows+M): free it while this is on
        try {
            const keys = new Gio.Settings({schema_id: 'org.gnome.shell.keybindings'});
            const tray = keys.get_strv('toggle-message-tray');
            if (want && tray.includes('<Super>v')) {
                GLib.file_set_contents(SUPER_V_FLAG, 'yes\n');
                keys.set_strv('toggle-message-tray', tray.filter(k => k !== '<Super>v'));
            } else if (!want && GLib.file_test(SUPER_V_FLAG, GLib.FileTest.EXISTS)) {
                GLib.unlink(SUPER_V_FLAG);
                if (!tray.includes('<Super>v')) keys.set_strv('toggle-message-tray', ['<Super>v', ...tray]);
            }
        } catch (e) {
            console.error(`Claude (AI Workspace): Windows+V: ${e.message}`);
        }
    }

    showClipboard() {
        if (!this._clip) {
            Main.notify('Clipboard history is off', 'Turn it on in 4lii’s Taste › Desktop.');
            return;
        }
        if (this.visible) this.hide();
        this._smart?.close?.();
        this._clip.toggle();
    }

    // ---- voice typing (Windows+H): speak, and the words are typed where the cursor is
    _syncDictation() {
        if (!this._keys) return;
        const want = this.conf.dictation === 'on' && this.conf.enabled === 'on';
        // GNOME minimizes the window with Windows+H: free it while voice typing is on, give it back when it's off
        try {
            const wm = new Gio.Settings({schema_id: 'org.gnome.desktop.wm.keybindings'});
            const minimize = wm.get_strv('minimize');
            if (want && minimize.includes('<Super>h')) {
                GLib.file_set_contents(SUPER_H_FLAG, 'yes\n');
                wm.set_strv('minimize', minimize.filter(k => k !== '<Super>h'));
            } else if (!want && GLib.file_test(SUPER_H_FLAG, GLib.FileTest.EXISTS)) {
                GLib.unlink(SUPER_H_FLAG);
                if (!minimize.includes('<Super>h')) wm.set_strv('minimize', ['<Super>h', ...minimize]);
            }
        } catch (e) {
            console.error(`Claude (AI Workspace): Windows+H: ${e.message}`);
        }
        if (want && !this._dictationKey) {
            Main.wm.addKeybinding('voice-typing', this._keys, Meta.KeyBindingFlags.NONE,
                Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW, () => this.toggleDictation());
            this._dictationKey = true;
        } else if (!want && this._dictationKey) {
            Main.wm.removeKeybinding('voice-typing');
            this._dictationKey = false;
            this._dictation?.cancel();
        }
    }

    toggleDictation() {
        if (this.conf.enabled !== 'on' || !this._dictation) return;
        if (this.conf.dictation !== 'on') {
            Main.notify('Voice typing is off', 'Turn it on in 4lii’s Taste › Voice.');
            return;
        }
        if (this._visible) {  // the panel is open: speak to Claude instead
            this._listen();
            return;
        }
        if (!this._dictation.active && !this._hasVoice()) {
            Main.notify('Voice typing', 'Voice is not installed. Update 4lii OS (Settings › Updates).');
            return;
        }
        this._smart?.close?.();
        Main.panel.statusArea.quickSettings?.menu.close();
        this._dictation.toggle();
    }

    VoiceTyping() {
        this.toggleDictation();
    }

    // ---- 4lii's Taste › "Customize your OS how you want": Claude changes the OS as asked, asking before each change
    Customize(text) {
        text = (text ?? '').trim();
        if (!text || this.conf.enabled !== 'on') return;
        this._send({type: 'customize'});
        this.Ask(text);
    }

    // ---- show me how (guide.js), from `aiw guide "…"`
    Guide(wish) {
        this.hide();
        this._part_aiguide?.open(wish);
    }

    // ---- speaking English with Claude: he begins, then listens after each answer (live conversation)
    practice() {
        if (!this.canAI('aipractice')) return;
        this._smart?.close?.();
        this.newConversation();
        this._send({type: 'practice'});
        this.show(false);
        const begin = () => {
            if (this._shooting) return GLib.SOURCE_CONTINUE;
            if (this._hasVoice()) this._setTyping(false);
            this._newTurn('English practice');
            this._send({type: 'ask', spoken: true, text: 'Hello! Let’s practise English. Please begin: greet me and ask me one easy question.'});
            return GLib.SOURCE_REMOVE;
        };
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 200, begin);
    }

    // ---- PC health check: Claude runs `aiw health` (it only looks) and explains it in simple words
    checkHealth() {
        if (this.conf.enabled !== 'on') {
            this.runAiw(['health', 'window']);
            return;
        }
        this._smart?.close?.();
        Main.panel.statusArea.quickSettings?.menu.close();
        this.Ask(HEALTH_QUESTION);
    }

    // ---- ask about part of the screen (Windows+Shift+S)
    askAboutPicture(path) {
        if (this.conf.enabled === 'on') this._showArea(path, 'Your screenshot');
    }

    // Claude's small writing card (writer.js), next to the cursor or the selected text
    openWriter(what) {
        if (!this._enabled || !this.canAI(what.words ? 'aishots' : 'aiwriting') || Main.modalCount > 0) return;
        this._writer ??= new Writer(this);
        this._writer.open(what);
    }

    askAboutArea() {
        if (this.conf.enabled !== 'on' || this._areaPicker) return;
        if (this.visible) this.hide();
        this._smart?.close?.();
        Main.panel.statusArea.quickSettings?.menu.close();
        this._areaPicker = new AreaPicker(path => {
            this._areaPicker = null;
            if (!path) return;
            this._showArea(path, '⬚  The part of the screen you chose');
        });
        this._areaPicker.open();
    }

    // Alt+Tab, C: the panel opens with a picture of that window
    askAboutWindow(win) {
        this._windowTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 450, () => {  // once the switcher is gone and the window is in front
            this._windowTimer = 0;
            if (!win.get_compositor_private()) return GLib.SOURCE_REMOVE;
            const {x, y, width, height} = win.get_frame_rect(), title = win.get_title() ?? '';
            const x1 = Math.max(0, x), y1 = Math.max(0, y);
            pictureOf({x: x1, y: y1, w: Math.min(global.stage.width, x + width) - x1, h: Math.min(global.stage.height, y + height) - y1},
                path => path && this._enabled && this._showArea(path, `Window: ${title}`));
            return GLib.SOURCE_REMOVE;
        });
    }

    _showArea(path, words) {
        this.show(false);
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 300, () => {
            this._send({type: 'area', path});
            this._showChip('area', words);
            this._entry?.grab_key_focus();
            return GLib.SOURCE_REMOVE;
        });
    }

    // a question about something specific: open Claude with it attached (a chip you can remove)
    askAbout(kind, text) {
        this.show(false);
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 300, () => {
            this._send({type: kind, text});
            this._showChip(kind, `📋 «${text.replace(/\s+/g, ' ')}»`);
            this._entry?.grab_key_focus();
            return GLib.SOURCE_REMOVE;
        });
    }

    // ---- the Control Center: GNOME's own top-right menu, with Claude in it
    _syncControlCenter() {
        const want = this.conf.maccc === 'on';
        if (want && !this._cc) {
            this._cc = new ControlCenter(this);
            this._cc.enable();
        } else if (!want && this._cc) {
            this._cc.disable();
            this._cc = null;
        }
    }

    Clipboard() {
        this.showClipboard();
    }

    AskArea() {
        this.askAboutArea();
    }

    ControlCenter() {
        Main.panel.statusArea.quickSettings?.menu.toggle();
    }

    // the wake word as you say it (4lii's Taste › Wake word)
    wakeLabel() {
        return CHOICES.wakeword.find(([v]) => v === this.conf.wakeword)?.[1] ?? 'Hey Claude';
    }

    Preset(name) {
        const preset = PRESETS[name];
        if (!preset) return;
        const changes = Object.fromEntries(Object.entries(preset).filter(([k, v]) => this.conf[k] !== v));
        if (Object.keys(changes).length) this.setSettings(changes);
    }

    // ---- the Mac look: theme for apps, Mac cursor, dark; the look before is saved and put back when it's off
    _syncMacLook() {
        const iface = this._interface;
        const theme = userDir('themes', MAC_THEME);
        const want = this.conf.maclook === 'on' && !!theme && this._wantedTheme().scheme !== 'light';  // it is dark
        try {
            const saved = GLib.file_test(MAC_PREVIOUS, GLib.FileTest.EXISTS);
            if (want) {
                if (!saved) {
                    GLib.mkdir_with_parents(MAC_DIR, 0o755);
                    const keys = ['gtk-theme', 'cursor-theme', 'color-scheme'];
                    GLib.file_set_contents(MAC_PREVIOUS,
                        keys.map(k => `${k}=${iface.get_string(k)}`).join('\n') + '\n');
                }
                if (iface.get_string('gtk-theme') !== MAC_THEME) iface.set_string('gtk-theme', MAC_THEME);
                if (userDir('icons', MAC_CURSORS) && iface.get_string('cursor-theme') !== MAC_CURSORS)
                    iface.set_string('cursor-theme', MAC_CURSORS);
                if (iface.get_string('color-scheme') !== 'prefer-dark') iface.set_string('color-scheme', 'prefer-dark');
            } else if (saved) {
                const [, bytes] = GLib.file_get_contents(MAC_PREVIOUS);
                for (const line of new TextDecoder().decode(bytes).split('\n')) {
                    const i = line.indexOf('=');
                    if (i > 0) iface.set_string(line.slice(0, i), line.slice(i + 1));
                }
                GLib.unlink(MAC_PREVIOUS);
            }
        } catch (e) {
            console.error(`Claude (AI Workspace): Mac look: ${e.message}`);
        }
    }

    // ---- the Mac dock; Zorin's taskbar steps aside while it's on, and comes back when it's off
    _syncDock() {
        const want = this.conf.macdock === 'on';
        if (want && !this._dock) {
            this._setTaskbar(false);
            this._dock = new MacDock(this);
            this._dock.enable();
            this._dock.setLight(this._card?.has_style_class_name('aiw-light'));
        } else if (!want && this._dock) {
            this._dock.disable();
            this._dock = null;
            this._setTaskbar(true);
        }
    }

    _setTaskbar(on) {
        const manager = Main.extensionManager;
        try {
            if (!on) {
                // Ubuntu's dock is not in the list of the person: the session turns it on
                const on = [...global.settings.get_strv('enabled-extensions'), ...Main.sessionMode.enabledExtensions];
                const off = global.settings.get_strv('disabled-extensions');
                const bar = TASKBARS.find(id => manager.lookup(id) && on.includes(id) && !off.includes(id));
                if (!bar) return;
                GLib.mkdir_with_parents(MAC_DIR, 0o755);
                GLib.file_set_contents(TASKBAR_FLAG, `${bar}\n`);
                manager.disableExtension(bar);
            } else if (GLib.file_test(TASKBAR_FLAG, GLib.FileTest.EXISTS)) {
                const bar = new TextDecoder().decode(GLib.file_get_contents(TASKBAR_FLAG)[1]).trim();
                GLib.unlink(TASKBAR_FLAG);
                manager.enableExtension(TASKBARS.includes(bar) ? bar : TASKBARS[0]);  // older versions wrote "on"
            } else {
                return;
            }
        } catch (e) {
            console.error(`Claude (AI Workspace): taskbar: ${e.message}`);
            return;
        }
        // GNOME's own top bar comes back (or goes): put the Mac top bar in the right place again
        this._barTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 600, () => {
            this._barTimer = 0;
            this._syncMacBar();
            this._placeCard();
            return GLib.SOURCE_REMOVE;
        });
    }

    _stopEdges() {
        this._dropColours();
        this._injections?.clear();
        this._injections = null;
        if (this._bannerId) Main.messageTray._bannerBin?.disconnect(this._bannerId);
        this._bannerId = 0;
        this._edges?.clear();
        this._edges = null;
        if (this._glowWatch) GLib.source_remove(this._glowWatch);
        this._glowWatch = 0;
        this._workGlow?.stop();
        this._workGlow?.destroy();
        this._workGlow = null;
    }

    // the screen edges glow softly while Claude works in the background (panel closed) or a reminder rings
    _syncWorkGlow(force = false) {
        const g = this._workGlow;
        if (!g || this._holdPreview) return;
        // Claude said nothing for 3 minutes while "busy": something is stuck, the glow must not stay on the screen
        const quietFor = GLib.get_monotonic_time() / 1e6 - (this._lastHelperAt ?? 0);
        const want = this.conf.rainbowwork === 'on' && this.conf.enabled === 'on' && !this._visible && !this._part_modes?.calm &&
            (force || (this.isBusy() && quietFor < GLOW_GIVE_UP_S));
        if (want && !this._glowWatch) {
            this._glowWatch = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 15, () => {
                this._syncWorkGlow();
                if (this._workGlow?.visible) return GLib.SOURCE_CONTINUE;
                this._glowWatch = 0;
                return GLib.SOURCE_REMOVE;
            });
        }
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

    setSetting(key, value) {
        this.setSettings({[key]: value});
    }

    setSettings(changes) {
        Object.assign(this.conf, changes);
        try {
            writeSettings(this.conf);
        } catch (e) {
            console.error(`Claude (AI Workspace): settings: ${e.message}`);
        }
        this._send({type: 'settings'});
        for (const [key, value] of Object.entries(changes)) this._applySetting(key, value);
        this._cc?.refresh();
    }

    _applySetting(key, value) {
        if (key === 'clipboard') this._syncClipboard();
        if (key === 'notifications') this._saveNotifications();
        if (key === 'dictation' || key === 'enabled') this._syncDictation();
        if (key === 'maccc' || key === 'enabled') this._syncControlCenter();
        if (['maclook', 'theme', 'autodark'].includes(key)) {
            this._syncLook();
        }
        if (PARTS.some(([part]) => part === key)) this._syncPart(key);
        if (/^corner../.test(key)) this._part_corners?.sync();
        if (/^w(plans|countdown|prices|music|photo)$/.test(key)) this._part_widgets?.syncCards();
        if (['enabled', 'notifications'].includes(key) || key.startsWith('ai')) this._syncAI();
        if (key === 'preview') this._syncPreview();
        if (key === 'macdock') this._syncDock();
        this._dock?.syncTools();
        if (key === 'search') this._syncSearch();
        if (key === 'macbar' || key === 'enabled') this._syncMacBar();
        if (key === 'aiindicator' || key === 'enabled') this._syncAiIndicator();
        if (key === 'smartmenu' || key === 'enabled') this._syncSmartMenu();
        if (key === 'rainbowmenus' && value === 'off') this._edges?.clear();
        if (key === 'rainbowapps' || key === 'appicons' || key === 'iconshape') this._syncColours();
        if (key === 'rainbowwork' || key === 'enabled') this._syncWorkGlow();
        if (key === 'ownapps') this.runAiw(['ownapps', value]);
        if (['files', 'filetools', 'studio'].includes(key)) this._syncFilesScript();
        if (key === 'fpsshow' || key === 'fpslimit') this._syncGameNumbers();
        if (key === 'history' && value === 'off') this._saveHistory();
        if (key === 'glow' && this._visible) {
            if (value === 'on') this._glow.start();
            else this._glow.stop();
        }
    }

    newConversation() {
        this._send({type: 'reset'});
        if (this._thread.get_n_children()) {
            const line = new St.Label({style_class: 'aiw-divider', text: 'New conversation',
                x_align: Clutter.ActorAlign.CENTER});
            this._thread.add_child(line);
        }
        this._turn = null;
        this._setActivity('');
        this._scrollDown();
        this._syncExamples();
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
        Main.notify('Claude', 'Claude forgot what it remembered about you.');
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
        // Files › right-click › Scripts
        for (const [key, name] of [['files', 'Ask Claude'], ['filetools', 'Rename files'], ['locked', 'Lock away'], ['studio', 'Ready to post or send'], ['filetools', 'Send to a phone or PC']]) {
            const source = GLib.build_filenamev([NAUTILUS_SOURCES, name]), path = GLib.build_filenamev([NAUTILUS_SCRIPTS, name]);
            const link = Gio.File.new_for_path(path);
            try {
                if (GLib.file_test(path, GLib.FileTest.IS_SYMLINK)) link.delete(null);  // a file of the person's own stays
            } catch {}
            if (this.conf[key] !== 'on' || !GLib.file_test(source, GLib.FileTest.EXISTS)) continue;
            try {
                GLib.mkdir_with_parents(NAUTILUS_SCRIPTS, 0o755);
                link.make_symbolic_link(source, null);
            } catch (e) {
                console.error(`Claude (AI Workspace): Files script: ${e.message}`);
            }
        }
    }

    // Settings (app/home/home.js): everything about Claude in one app
    openHome(...where) {
        this.hide();
        try {
            // started like the desktop starts any app, so the window comes to the front
            Gio.AppInfo.create_from_commandline([AIW, 'home', ...where.filter(Boolean)].map(a => GLib.shell_quote(a)).join(' '),
                'Settings', Gio.AppInfoCreateFlags.SUPPORTS_STARTUP_NOTIFICATION)
                .launch([], global.create_app_launch_context(0, -1));
        } catch (e) {
            Main.notify('Settings', `Could not start: ${e.message}`);
        }
    }

    // something the desktop can do, from search.js: a page of Settings, an `aiw` command or an action
    runFeature(run) {
        if (Array.isArray(run)) {
            if (run[0] === 'home') this.openHome(...run.slice(1));
            else this.runAiw(run);
            return;
        }
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {  // the menu closes first
            this.Action(run);
            return GLib.SOURCE_REMOVE;
        });
    }

    runAiw(args, message = null) {
        try {
            Gio.Subprocess.new([AIW, ...args], Gio.SubprocessFlags.NONE);
            if (message) Main.notify('Claude', message);
        } catch (e) {
            Main.notify('Claude', `Could not start: ${e.message}`);
        }
    }

    _stop() {
        this._enabled = false;
        if (this._afterTimer) GLib.source_remove(this._afterTimer);
        this._afterTimer = 0;
        this._splash?.destroy();
        this._splash = null;
        this._writer?.close();
        this._writer = null;
        for (const [key] of PARTS) {
            this[`_part_${key}`]?.destroy();
            this[`_part_${key}`] = null;
        }
        if (this._bannersId) this._notifySettings.disconnect(this._bannersId);
        this._bannersId = 0;
        this._notifySettings = null;
        for (const id of ['_lineTimer', '_windowTimer', '_dayTimer']) {
            if (this[id]) GLib.source_remove(this[id]);
            this[id] = 0;
        }
        this._lineAsk?.cancel();
        this._lineAsk = null;
        if (this._nudgeTimer) GLib.source_remove(this._nudgeTimer);
        this._nudgeTimer = 0;
        this._missedSource?.destroy();
        this._missedSource = null;
        this._missedNote = null;
        this._ai?.destroy();
        this._ai = null;
        this._smart?.destroy();
        this._smart = null;
        if (this._welcomeTimer) GLib.source_remove(this._welcomeTimer);
        this._welcomeTimer = 0;
        this._pushing = false;
        if (this._acceleratorId) global.display.disconnect(this._acceleratorId);
        this._acceleratorId = null;
        this._stopTourPoll();
        if (this._leftId) Main.panel._leftBox.disconnect(this._leftId);
        this._leftId = 0;
        this._syncSystemMenu(true);
        this._macbar?.disable();
        this._macbar = null;
        Main.wm.removeKeybinding('clipboard-history');
        Main.wm.removeKeybinding('ask-area');
        Main.wm.removeKeybinding('snap-window');
        Main.wm.removeKeybinding('emoji-picker');
        if (this._dictationKey) Main.wm.removeKeybinding('voice-typing');
        this._dictationKey = false;
        this._dictation?.close();
        this._dictation = null;
        forgetKeyboard();
        this._keys = null;
        this._clip?.disable();
        this._clip = null;
        this._cc?.disable();
        this._cc = null;
        this._areaPicker?._close(null);
        this._areaPicker = null;
        // the dock goes with the lock screen; Zorin's taskbar stays aside (the dock is back after unlocking)
        this._dock?.disable();
        this._dock = null;
        for (const id of ['_barTimer']) {
            if (this[id]) GLib.source_remove(this[id]);
            this[id] = 0;
        }
        this._stopEdges();
        if (this._search) Main.overview.searchController.removeProvider(this._search);
        this._search = null;
        if (this._poll) GLib.source_remove(this._poll);
        this._poll = 0;
        this._giveBackWindowsKey();
        if (this._nameId) Gio.bus_unown_name(this._nameId);
        this._nameId = 0;
        if (this._homeWatch) Gio.bus_unwatch_name(this._homeWatch);
        this._homeWatch = 0;
        this._dbus?.unexport();
        this._dbus = null;
        if (this._visible) Main.popModal(this._grab);
        this._grab = null;
        this._visible = false;
        this._glow.stop();
        this._themeIds?.forEach(id => this._interface.disconnect(id));
        if (this._installedId) Shell.AppSystem.get_default().disconnect(this._installedId);
        this._installedId = 0;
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

    // ---- Settings (app/home/home.js): the same Claude and conversation, in a window of its own.
    // It hears every message of the helper (signal Event) and asks without the panel opening.
    HomeAsk(text) {
        this._ask(text);
    }

    HomeCustomize(text) {
        this._send({type: 'customize'});
        this._ask(text);
    }

    HomeListen(on) {
        if (!on) this._send({type: 'stop'});
        else if (this._hasVoice()) this._send({type: 'listen'});
        else this._emitEvent({type: 'error', text: 'Voice is not installed. Update 4lii OS (Settings › Updates).'});
    }

    HomeApprove(allow) {
        this._decide(allow);
    }

    NewConversation() {
        this.newConversation();
    }

    HomeActive(active) {  // Settings is in front: what Claude says goes there, the panel stays down
        this._homeActive = active;
        this._syncWatching();
    }

    // a live conversation listens again after a spoken answer only while someone is looking: the panel in voice
    // mode, or Settings in front
    _syncWatching() {
        const on = !!((this._visible && !this._typing) || this._homeActive);
        if (on === this._watching) return;
        this._watching = on;
        this._send({type: 'watching', on});
    }

    // ---- "What did I miss?": the notifications waiting in GNOME's list (not the ones already dismissed)
    waitingNotifications() {
        const items = [];
        let sources = [];
        try {
            sources = Main.messageTray.getSources();
        } catch {}
        for (const source of sources) {
            if (source === this._missedSource) continue;  // Claude's own offer
            for (const n of source.notifications ?? []) {
                const title = String(n.title ?? '').trim();
                const text = String(n.body ?? n.bannerBodyText ?? '').replace(/\s+/g, ' ').trim();
                if (!title && !text) continue;
                if (!FIRST_SEEN.has(n)) FIRST_SEEN.set(n, GLib.DateTime.new_now_local());
                const when = n.datetime instanceof GLib.DateTime ? n.datetime : FIRST_SEEN.get(n);
                items.push({app: String(source.title ?? ''), title, text: text.slice(0, 500),
                    time: when.format('%a %H:%M'), at: when.to_unix()});
            }
        }
        return items.sort((a, b) => a.at - b.at);
    }

    missedCount() {
        return this.conf.notifications === 'on' ? this.waitingNotifications().length : 0;
    }

    // Claude reads them from this file (the helper puts them with a question about notifications)
    _saveNotifications() {
        try {
            if (this.conf.notifications !== 'on') {
                if (GLib.file_test(NOTIFICATIONS_FILE, GLib.FileTest.EXISTS)) GLib.unlink(NOTIFICATIONS_FILE);
                return;
            }
            GLib.mkdir_with_parents(DATA, 0o755);
            GLib.file_set_contents(NOTIFICATIONS_FILE, JSON.stringify(this.waitingNotifications()));
        } catch (e) {
            console.error(`Claude (AI Workspace): notifications: ${e.message}`);
        }
    }

    whatDidIMiss() {
        if (this.conf.notifications !== 'on') {
            Main.notify('Claude can’t see your notifications', 'Turn on 4lii’s Taste › Privacy › Notifications.');
            return;
        }
        try {
            GLib.file_set_contents(MISSED_SEEN, `${Math.floor(Date.now() / 1000)}\n`);
        } catch {}
        this._missedNote?.destroy?.();
        this._missedNote = null;
        this.Ask('What did I miss?');
    }

    _nudgeMissed() {
        if (this.conf.notifications !== 'on' || this.conf.enabled !== 'on' || this._visible) return;
        let since = 0;
        try {
            const [ok, bytes] = GLib.file_get_contents(MISSED_SEEN);
            if (ok) since = Number(new TextDecoder().decode(bytes).trim()) || 0;
        } catch {}
        const fresh = this.waitingNotifications().filter(n => n.at > since);
        if (fresh.length < MISSED_NUDGE) return;
        try {
            GLib.file_set_contents(MISSED_SEEN, `${Math.floor(Date.now() / 1000)}\n`);
        } catch {}
        const title = `You missed ${fresh.length} notifications`;
        const body = 'Claude can sum them up for you.';
        try {
            // a source of its own: GNOME keeps only 3 notifications per source, so the offer pushes none of theirs out
            if (!this._missedSource) {
                this._missedSource = new MessageTray.Source({title: 'Claude', iconName: 'starred-symbolic'});
                this._missedSource.connect('destroy', () => {
                    this._missedSource = null;
                });
                Main.messageTray.add(this._missedSource);
            }
            const source = this._missedSource;
            const note = new MessageTray.Notification({source, title, body, isTransient: true});
            note.addAction('What did I miss?', () => this.whatDidIMiss());
            note.connect('destroy', () => {
                if (this._missedNote === note) this._missedNote = null;
            });
            this._missedNote = note;
            source.addNotification(note);
        } catch (e) {
            console.error(`Claude (AI Workspace): missed: ${e.message}`);
        }
    }

    History() {
        const turn = this._turn && !this._history.some(h => h.q === this._turn.question && h.a === this._turn.a.text)
            ? [{q: this._turn.question, a: this._turn.a.text, now: true}] : [];
        return JSON.stringify({history: this._history.concat(turn), state: this._state ?? 'idle',
            approval: this._pendingApproval ?? null, voice: this._hasVoice(), speaking: !!this._speaking});
    }

    _emitEvent(msg) {
        try {
            this._dbus?.emit_signal('Event', new GLib.Variant('(s)', [JSON.stringify(msg)]));
        } catch {}
    }

    AskAbout(paths) {  // Files › right-click › Scripts › Ask Claude
        if (paths.length === 1 && this.canAI('aifolder') && GLib.file_test(paths[0], GLib.FileTest.IS_DIR)) {  // a folder: a question about its documents
            this.openHome('files', `ask:${paths[0]}`);
            return;
        }
        this._files = paths;
        this._showChip('files', `📄 ${paths.map(p => GLib.path_get_basename(p)).join(', ')}`);
        this._send({type: 'files', paths});
        this.show(this.voiceFirst());
    }

    Welcome() {  // `aiw welcome`
        this.startTour();
    }

    Remind(text) {  // a reminder Claude set with `aiw remind` is due
        try {
            global.display.get_sound_player().play_from_theme('alarm-clock-elapsed', 'Reminder', null);
        } catch {}
        Main.notify(text.startsWith('Timer: ') ? '⏰ Timer' : '⏰ Claude', text);  // the desktop's timer uses reminders too
        this._send({type: 'say', text});
        this._syncWorkGlow(true);
        GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 4, () => {
            this._syncWorkGlow();
            return GLib.SOURCE_REMOVE;
        });
    }

    Restart() {  // `aiw set …` changed a setting
        this.conf = readSettings();
        this._stopHelper();
        this._restarts = 0;
        this._startHelper();
    }

    get Visible() { return this._visible; }

    // ---- holding the Windows key
    // The Windows key, one thing at a time:
    //  - a tap opens the smart menu (or Zorin's own menu if the smart menu is off), or closes Claude
    //  - hold it and talk, like Siri: once it is held long enough Claude opens and listens while it is held;
    //    letting go (seen by the key poll: with the panel open GNOME reports no "overlay-key") ends what you say
    //    and Claude answers ("push to talk"). Another key pressed meanwhile (Windows+E…) puts it away again.
    //    Without voice, a long hold opens Claude when the key is released.
    // Everyone else's Windows-key handlers are paused; a tap is passed on to them when it isn't ours.
    _takeWindowsKey() {
        if (this._keyHandler) return;
        // a shortcut (Windows+E…) that GNOME ran while the key was held: it was not push to talk
        this._acceleratorId ??= global.display.connect('accelerator-activated', () => {
            if (this._pushing) this._cancelPush();
        });
        GObject.signal_handlers_block_matched(global.display, {signalId: 'overlay-key'});
        this._keyHandler = global.display.connect('overlay-key', () => this._windowsKey());
    }

    _giveBackWindowsKey() {
        if (!this._keyHandler) return;
        global.display.disconnect(this._keyHandler);
        this._keyHandler = 0;
        GObject.signal_handlers_unblock_matched(global.display, {signalId: 'overlay-key'});
    }

    _windowsKey() {
        if (this._pushing) {  // let go after talking: Claude answers what was said
            this._finishPush();
            return;
        }
        const now = GLib.get_monotonic_time() / 1000;
        if (now - (this._pushEndedAt || 0) < 1500) return;  // the same press as the push to talk that just ended
        const held = this._superSince > 0 ? now - this._superSince
            : now - (this._releasedAt || 0) < 400 ? this._lastHold || 0 : 0;
        this._stopHoldPreview();
        const holdMs = HOLD_TIMES[this.conf.holdtime] || HOLD_MS;
        if (this.conf.enabled === 'on' && this.conf.hold === 'on' && held >= holdMs) {
            this._smart?.close();
            this.show(this.voiceFirst());
            return;
        }
        if (this._visible) {  // a tap while Claude is open just closes it
            this.hide();
            return;
        }
        if (this._smart && this.conf.smartmenu === 'on' && this.conf.enabled === 'on') {
            this._smart.toggle();
            return;
        }
        // not ours: Zorin's menu (or GNOME's overview) gets the tap, exactly once
        GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            this._giveBackWindowsKey();
            global.display.emit('overlay-key');
            if (this._enabled) this._takeWindowsKey();
            return GLib.SOURCE_REMOVE;
        });
    }

    _checkWindowsKey() {
        const [, , mods] = global.get_pointer();
        const others = Clutter.ModifierType.SHIFT_MASK | Clutter.ModifierType.CONTROL_MASK |
            Clutter.ModifierType.MOD1_MASK | Clutter.ModifierType.BUTTON1_MASK |
            Clutter.ModifierType.BUTTON2_MASK | Clutter.ModifierType.BUTTON3_MASK;
        const superDown = (mods & Clutter.ModifierType.MOD4_MASK) !== 0 || (mods & Clutter.ModifierType.SUPER_MASK) !== 0;
        const now = GLib.get_monotonic_time() / 1000;
        if (!superDown) {
            if (this._superSince > 0) {
                this._lastHold = now - this._superSince;
                this._releasedAt = now;
            }
            this._superSince = 0;
            this._pushDone = false;
            if (this._pushing) this._finishPush();  // let go: Claude answers what was said
            if (this._holdPreview) {  // released after a shortcut like Windows+E: no Claude
                GLib.timeout_add(GLib.PRIORITY_DEFAULT, 300, () => {
                    this._stopHoldPreview();
                    return GLib.SOURCE_REMOVE;
                });
            }
            return;
        }
        if (mods & others) {
            this._superSince = -1;  // Windows+Shift…, Windows+drag: not for us
            this._stopHoldPreview();
            if (this._pushing) this._cancelPush();
            return;
        }
        if (this._superSince === 0) this._superSince = now;
        const holdMs = HOLD_TIMES[this.conf.holdtime] || HOLD_MS;
        // held long enough with voice: Claude opens and listens right away, while the key is held (push to talk)
        if (this._superSince > 0 && !this._pushing && now - this._superSince >= holdMs && this._canPush()) {
            this._startPush();
            return;
        }
        // without voice: while it is held long enough, the edges start to glow: "let go to talk to Claude"
        if (this._superSince > 0 && !this._holdPreview && !this._visible && now - this._superSince >= holdMs &&
            this.conf.enabled === 'on' && this.conf.hold === 'on' && this.conf.glow === 'on' && this._workGlow) {
            this._holdPreview = true;
            const m = Main.layoutManager.primaryMonitor;
            if (m) this._workGlow.layoutFor(m);
            this._workGlow.setMode('listening');
            this._workGlow.setLevel(0.4);
            Main.layoutManager.uiGroup.set_child_above_sibling(this._workGlow, null);
            this._workGlow.start();
        }
    }

    _canPush() {
        return this.conf.enabled === 'on' && this.conf.hold === 'on' && this._hasVoice() && !this._tourOn &&
            !this._shooting && !this._dictation?.active && !['thinking', 'working'].includes(this._state) &&
            !this._pushDone;  // once per press
    }

    _startPush() {
        this._pushing = true;
        this._pushDone = true;
        this._lastPush = 'listening';
        this._pushOpened = !this._visible;  // put away again if it turns out to be a shortcut
        this._stopHoldPreview();
        this._smart?.close();
        if (this._visible) {  // held again while the panel is open: the next question
            this._setTyping(false);
            this._listen(true);
        } else {
            this.show('hold');
        }
    }

    _finishPush() {
        this._pushing = false;
        this._lastPush = 'answered';
        this._pushEndedAt = GLib.get_monotonic_time() / 1000;
        if (this._shooting) return;  // let go before the panel was up: it opens listening as usual (ends on silence)
        this._send({type: 'stop'});
    }

    // a shortcut was used (Windows+E…), not push to talk: forget what was heard and put Claude away
    _cancelPush() {
        this._pushing = false;
        this._pushEndedAt = GLib.get_monotonic_time() / 1000;
        this._lastPush = 'cancelled';
        this._send({type: 'quiet'});
        if (this._pushOpened) this.hide();
    }

    _stopHoldPreview() {
        if (!this._holdPreview) return;
        this._holdPreview = false;
        this._syncWorkGlow();
    }

    // calling Claude opens it listening (voice first, like Siri) when voice is installed and "Listen when it opens" is on
    voiceFirst() {
        return this._hasVoice() && this.conf.autolisten === 'on';
    }

    _hasVoice() {
        return GLib.file_test(VOICE_BIN, GLib.FileTest.IS_EXECUTABLE);
    }

    // ---- the panel
    _buildUi() {
        this._typing = true;  // the keyboard until the panel opens (voice first when called with the voice)
        this._root = new St.Widget({reactive: true, visible: false, can_focus: true});
        this._root.connect('key-press-event', (_a, event) => {
            if (event.get_key_symbol() === Clutter.KEY_Escape) {
                if (this._pushing) this._cancelPush();
                this.hide();
                return Clutter.EVENT_STOP;
            }
            if (this._pushing && ![Clutter.KEY_Super_L, Clutter.KEY_Super_R, Clutter.KEY_Meta_L, Clutter.KEY_Meta_R]
                .includes(event.get_key_symbol())) {
                this._cancelPush();  // Windows+E and the like: not push to talk
                return Clutter.EVENT_STOP;
            }
            // voice mode: start typing and the keyboard takes over, with what you typed
            const ch = event.get_key_unicode();
            if (!this._typing && !this._tourOn && ch && ch.length === 1 && ch >= ' ' &&
                !(event.get_state() & (Clutter.ModifierType.CONTROL_MASK | Clutter.ModifierType.MOD1_MASK))) {
                this._setTyping(true);
                this._entry.set_text(ch.trim() ? ch : '');
                this._entry.clutter_text.set_cursor_position(-1);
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
        this._card.request_mode = Clutter.RequestMode.HEIGHT_FOR_WIDTH;  // as high as its text once it has wrapped
        this._root.add_child(this._card);

        // the welcome tour (first log-in, or 4lii's Taste › Welcome tour)
        this._tour = new St.BoxLayout({style_class: 'aiw-tour', vertical: true, visible: false});
        this._tourCount = new St.Label({style_class: 'aiw-tour-count'});
        this._tourTitle = new St.Label({style_class: 'aiw-tour-title'});
        this._tourBody = new St.Label({style_class: 'aiw-tour-body'});
        this._wrap(this._tourTitle);
        this._wrap(this._tourBody);
        this._tourExtra = new St.BoxLayout({style_class: 'aiw-tour-extra', vertical: true});
        const tourButtons = new St.BoxLayout({style_class: 'aiw-approval-buttons'});
        this._tourMain = new St.Button({style_class: 'aiw-pill aiw-accent', can_focus: true});
        this._tourOther = new St.Button({style_class: 'aiw-pill', can_focus: true});
        this._tourMain.connect('clicked', () => this._tourAction?.main?.());
        this._tourOther.connect('clicked', () => this._tourAction?.other?.());
        tourButtons.add_child(this._tourMain);
        tourButtons.add_child(this._tourOther);
        for (const child of [this._tourCount, this._tourTitle, this._tourBody, this._tourExtra, tourButtons])
            this._tour.add_child(child);
        this._card.add_child(this._tour);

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
        this._allow = new St.Button({style_class: 'aiw-pill aiw-accent', label: '✓  Allow', can_focus: true});
        this._deny = new St.Button({style_class: 'aiw-pill', label: "✕  Don't allow", can_focus: true});
        this._approvalHint = new St.Label({style_class: 'aiw-approval-hint',
            text: 'Claude asks before changing things on your PC. You decide how much it may do on its own in ' +
                '4lii’s Taste › Privacy.'});
        this._wrap(this._approvalHint);
        this._allow.connect('clicked', () => this._decide(true));
        this._deny.connect('clicked', () => this._decide(false));
        buttons.add_child(this._allow);
        buttons.add_child(this._deny);
        this._approval.add_child(this._approvalTitle);
        this._approval.add_child(this._approvalDetail);
        this._approval.add_child(buttons);
        this._approval.add_child(this._approvalHint);
        this._card.add_child(this._approval);

        this._activity = new St.Label({style_class: 'aiw-activity', visible: false});
        this._card.add_child(this._activity);

        // what goes with the next question: selected text, files from right-click (✕ removes it)
        this._chips = new St.BoxLayout({style_class: 'aiw-chips', visible: false});
        this._card.add_child(this._chips);
        this._chipItems = {};

        // things to try, while the panel is empty
        this._examples = new St.BoxLayout({style_class: 'aiw-examples', vertical: true, visible: false});
        const examplesTitle = new St.Label({style_class: 'aiw-examples-title', text: 'Try asking'});
        this._examples.add_child(examplesTitle);
        const grid = new St.BoxLayout({vertical: true, style_class: 'aiw-examples-grid'});
        for (let i = 0; i < EXAMPLES.length; i += 2) {
            const line = new St.BoxLayout({style_class: 'aiw-examples-line'});
            line.layout_manager.homogeneous = true;
            for (const [label, question] of EXAMPLES.slice(i, i + 2)) {
                const b = new St.Button({style_class: 'aiw-example', label, x_expand: true, can_focus: true});
                b.connect('clicked', () => this._ask(question));
                line.add_child(b);
            }
            grid.add_child(line);
        }
        this._examples.add_child(grid);
        this._card.add_child(this._examples);

        // voice first, like Siri: a wave that follows your voice; your words appear once you've finished talking.
        // ⌨ (or just typing) switches to the keyboard.
        this._voice = new St.BoxLayout({style_class: 'aiw-voice', vertical: true, visible: false});
        this._voiceText = new St.Label({style_class: 'aiw-voice-text', x_align: Clutter.ActorAlign.CENTER});
        this._wrap(this._voiceText);
        this._voiceText.clutter_text.set_line_alignment(Pango.Alignment.CENTER);
        this._voice.add_child(this._voiceText);
        const voiceBar = new St.BoxLayout({style_class: 'aiw-voice-bar'});
        this._keyboardButton = new St.Button({style_class: 'aiw-round', can_focus: true, accessible_name: 'Type',
            child: new St.Icon({icon_name: 'input-keyboard-symbolic', icon_size: 18}), y_align: Clutter.ActorAlign.CENTER});
        this._keyboardButton.connect('clicked', () => this._setTyping(true));
        this._wave = new VoiceWave(() => this._waveClicked());
        const balance = new St.Widget({style_class: 'aiw-round-space'});  // keeps the wave in the middle
        voiceBar.add_child(this._keyboardButton);
        voiceBar.add_child(hint(this._wave.actor, 'Start or stop talking'));
        voiceBar.add_child(balance);
        this._voice.add_child(voiceBar);
        this._card.add_child(this._voice);

        const row = new St.BoxLayout({style_class: 'aiw-input-row'});
        this._inputRow = row;
        const logo = new St.Icon({style_class: 'aiw-logo', icon_size: 26, y_align: Clutter.ActorAlign.CENTER,
            gicon: logoIcon()});
        row.add_child(logo);
        this._entry = new St.Entry({style_class: 'aiw-entry', x_expand: true, can_focus: true,
            hint_text: 'Ask Claude…'});
        this._entry.clutter_text.connect('activate', () => {
            const text = this._entry.get_text().trim();
            if (text) this._ask(text);
        });
        this._entry.clutter_text.connect('text-changed', () => {
            if (this._entry.get_text() && this._state === 'listening') this._send({type: 'cancel'});
            this._updateMic();
            this._syncExamples();
        });
        row.add_child(this._entry);
        this._micIcon = new St.Icon({icon_name: 'audio-input-microphone-symbolic', icon_size: 18});
        this._mic = new St.Button({style_class: 'aiw-round', child: this._micIcon, can_focus: true,
            y_align: Clutter.ActorAlign.CENTER});
        this._mic.connect('clicked', () => this._micClicked());
        row.add_child(this._mic);
        this._card.add_child(row);
        this._help = new St.Button({style_class: 'aiw-close', x_align: Clutter.ActorAlign.CENTER, can_focus: true, label: 'Close'});
        this._help.connect('clicked', () => this.hide());
        hint(this._help, 'Close Claude. The conversation stays in Settings.');
        hint(this._mic, () => (this._entry.get_text().trim() ? 'Send' : 'Talk to Claude'));
        hint(this._keyboardButton, 'Type instead of talking');
        hint(this._wave.actor, 'Tap and talk');
        hint(this._allow, 'Claude makes this change now');
        hint(this._deny, 'Nothing is changed');
        this._card.add_child(this._help);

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
        this._light = !dark;
        if (dark) this._card.remove_style_class_name('aiw-light');
        else this._card.add_style_class_name('aiw-light');
        this._macbar?.setLight(!dark);
        this._dock?.setLight(!dark);
        this._smart?.setLight(!dark);
        this._updateMic();
        this._syncColours();
    }

    _updateMic() {
        if (!this._mic) return;
        const typing = this._entry.get_text().trim().length > 0;
        const listening = this._state === 'listening';
        this._micIcon.icon_name = typing ? 'go-up-symbolic' : 'audio-input-microphone-symbolic';
        this._mic.visible = typing || this._hasVoice();
        if (typing || listening) {
            this._mic.add_style_class_name('aiw-accent');
        } else {
            this._mic.remove_style_class_name('aiw-accent');
        }
    }

    // voice mode (the wave) or the keyboard (text box); voice first when Claude is called with the voice on
    _setTyping(on) {
        if (!this._voice) return;
        if (on && !this._typing && this._state === 'listening') this._send({type: 'quiet'});
        this._typing = on;
        if (!this._tourOn) {
            this._inputRow.visible = on;
            this._voice.visible = !on;
        }
        if (on) this._entry.grab_key_focus();
        else this._root.grab_key_focus();
        this._syncWatching();
        this._compact();
        this._syncVoice();
        this._syncExamples();
        this._placeCard();
    }

    // in voice mode only the question and answer of now show, like Siri; the keyboard shows the conversation
    _compact() {
        if (!this._thread) return;
        let shown = 0;
        for (const child of this._thread.get_children()) {
            child.visible = this._typing || child === this._turn?.box;
            if (child.visible) shown++;
        }
        if (!this._tourOn) this._scroll.visible = shown > 0;
    }

    _syncVoice() {
        if (!this._voiceText) return;
        const words = {
            listening: 'Listening…',
            transcribing: 'One moment…',
            thinking: '',
            working: '',
        };
        let text = words[this._state] ?? '';
        if (this._state === 'listening' && this._pushing) text = 'Listening… let go when you’re done';
        else if (this._state === 'listening' && this._live) text = 'I’m listening… say “thanks” when you’re done';
        if (!text && ['idle', 'ready', undefined].includes(this._state) && !this._turn)
            text = this._hasVoice() ? 'What can I do for you?' : 'Voice is not installed: press ⌨ to type.';
        this._voiceText.text = text;
        this._voiceText.visible = !!text;
        this._wave.setMode(this._speaking ? 'speaking' : this._state === 'listening' ? 'listening'
            : ['transcribing', 'thinking', 'working'].includes(this._state) ? 'thinking' : 'idle');
    }

    _waveClicked() {
        if (this._state === 'listening') this._send({type: 'stop'});
        else if (this._speaking) this._send({type: 'quiet'});
        else if (!['thinking', 'working', 'transcribing'].includes(this._state)) this._listen();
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
        if (listen === 'hold' && this._lastPush === 'cancelled') return;  // it was a shortcut (Windows+E…), not for us
        const opening = !this._visible;
        if (!this._visible) {
            this._grabSelection();
            this._syncExamples();
            this._layout();
            Main.uiGroup.set_child_above_sibling(this._root, null);
            this._root.show();
            this._grab = Main.pushModal(this._root, {actionMode: Shell.ActionMode.POPUP});
            hostKeys(this._root);
            this._visible = true;
            if (this.conf.glow === 'on') this._glow.start();
            this._card.opacity = 0;
            this._card.translation_y = 30;
            this._card.ease({opacity: 255, translation_y: 0, duration: 260, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
            this._backdrop.opacity = 0;
            this._backdrop.ease({opacity: 255, duration: 200, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
        }
        // called with the voice: the wave; asked with words (search, a menu, a file): the keyboard
        if (opening && !this._tourOn) this._setTyping(!(listen && this._hasVoice()));
        else if (this._typing) this._entry.grab_key_focus();
        else this._root.grab_key_focus();
        if (this._pendingApproval) this._showApproval(this._pendingApproval);
        if (listen === 'hold' && !this._pushing) listen = true;  // let go before it opened: listen as usual
        if (listen && this._state !== 'thinking' && this._state !== 'working') this._listen(listen === 'hold');
        this._wave.start();
        this._syncWatching();
        this._dbus?.emit_property_changed('Visible', GLib.Variant.new_boolean(true));
        this._syncWorkGlow();
    }

    hide() {
        if (!this._visible) return;
        this._visible = false;
        this._live = false;
        this._syncWatching();
        this._send({type: 'quiet'});  // stop listening and stop talking
        Main.popModal(this._grab);
        this._grab = null;
        unhostKeys(this._root);
        this._backdrop.ease({opacity: 0, duration: 160, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
        this._card.ease({
            opacity: 0, translation_y: 30, duration: 180, mode: Clutter.AnimationMode.EASE_IN_QUAD,
            onComplete: () => {
                if (this._visible) return;
                this._glow.stop();
                this._wave.stop();
                this._root.hide();
            },
        });
        this._dbus?.emit_property_changed('Visible', GLib.Variant.new_boolean(false));
        this._syncWorkGlow();
    }

    // hold = push to talk: it listens until the Windows key is let go
    _listen(hold = false) {
        if (!this._hasVoice()) {
            this._setActivity('Voice is not installed: type your question.');
            return;
        }
        if (this._typing && !this._tourOn && !this._entry.get_text().trim()) this._setTyping(false);
        this._send({type: 'listen', hold});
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
        this._compact();
        this._syncVoice();
        this._emitEvent({type: 'turn', text: question || ''});  // Settings shows the same question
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
            this._syncExamples();
            this._placeCard();
        });
        this._chipItems[key] = chip;
        this._chips.add_child(chip);
        this._chips.show();
        this._syncExamples();
        this._placeCard();
    }

    _clearChips() {
        Object.values(this._chipItems).forEach(c => c.destroy());
        this._chipItems = {};
        this._chips.hide();
        this._syncExamples();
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
        this._saveNotifications();
        this._send({type: 'ask', text});
    }

    _decide(allow) {
        if (!this._pendingApproval) return;
        this._send({type: 'approve', id: this._pendingApproval.id, allow});
        this._pendingApproval = null;
        this._approval.hide();
        this._syncExamples();
        this._entry.grab_key_focus();
        this._placeCard();
    }

    _showApproval(req) {
        this._approvalTitle.text = req.title || 'Claude wants to make a change';
        this._approvalDetail.text = req.detail || '';
        this._approvalDetail.visible = !!req.detail;
        this._approval.show();
        this._syncExamples();
        this._setActivity('');
        this._allow.grab_key_focus();
        this._placeCard();
    }

    // example questions show while nothing else is in the panel
    _syncExamples() {
        if (!this._examples) return;
        const empty = this._typing && !this._turn && !this._entry.get_text() && !this._approval.visible && !this._tourOn &&
            !Object.keys(this._chipItems ?? {}).length &&
            ['idle', 'ready'].includes(this._state ?? 'idle');
        if (this._examples.visible === empty) return;
        this._examples.visible = empty;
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
        if (state === 'listening' && this._state !== 'listening') this._saveNotifications();  // a spoken question
        this._state = state;
        this._syncWorkGlow();
        this._ai?.setState(state, this._speaking);
        this._glow.setMode(state === 'listening' ? 'listening'
            : state === 'thinking' || state === 'working' || state === 'transcribing' ? 'thinking' : 'idle');
        const words = {
            listening: 'Listening…',
            transcribing: 'One moment…',
            thinking: 'Thinking…',
        };
        if (words[state] && this._typing) this._setActivity(words[state]);
        else if (state === 'idle' || !this._typing) this._setActivity('');
        this._syncVoice();
        this._updateMic();
        this._syncExamples();
    }

    // ---- the helper process
    _handle(msg) {
        this._lastHelperAt = GLib.get_monotonic_time() / 1e6;
        if (!['dictation', 'dictated'].includes(msg.type)) this._emitEvent(msg);  // Settings follows along
        switch (msg.type) {
        case 'ready':
            this._flags = msg;
            this._dock?.syncTools();
            this._updateMic();
                break;
        case 'wake':
            if (this.conf.enabled !== 'on') break;
            if (this._tourOn && this._tourAt === 3) {
                this._glow.setMode('speaking');
                this._setTour(3, 'I heard you! ✓', `From now on, say «${this.wakeLabel()}» anytime.`,
                    ['Next', () => this._tourStep(4)]);
                break;
            }
            if (this._visible) this._listen();
            else if (this._homeActive) this._send({type: 'listen'});  // Settings is in front: it listens there
            else this.show(true);
            break;
        case 'dictation':  // voice typing (Windows+H), or the Control Center's Claude bar
            if (this._cc?.heard(msg)) break;
            this._dictation?.update(msg);
            break;
        case 'dictated':
            if (this._cc?.heard(msg)) break;
            this._dictation?.typed(msg.text);
            break;
        case 'speaking':
            this._speaking = msg.on;
            this._syncWorkGlow();
            this._ai?.setState(this._state, msg.on);
            this._glow.setMode(msg.on ? 'speaking' : 'idle');
            this._syncVoice();
            break;
        case 'state':
            this._setState(msg.state);
            break;
        case 'live':  // a live conversation: listening again after the answer, or over
            this._live = !!msg.on;
            this._syncVoice();
            if (msg.bye && this._visible && !this._homeActive) {
                GLib.timeout_add(GLib.PRIORITY_DEFAULT, 700, () => {
                    if (!this._live && this._state !== 'listening') this.hide();
                    return GLib.SOURCE_REMOVE;
                });
            }
            break;
        case 'level':
            this._glow.setLevel(msg.value);
            this._wave?.setLevel(msg.value);
            break;
        case 'heard':
            if (this._tourOn && this._tourAt === 2) {
                if (msg.text) {
                    this._setTour(2, 'I heard you ✓', `«${msg.text}»`, ['Next', () => this._tourStep(3)],
                        ['Try again', () => this._tourStep(2)]);
                } else {
                    this._setTour(2, 'I didn’t hear anything',
                        'Check the microphone in Settings › Sound › Input, then try again.',
                        ['Try again', () => this._tourStep(2)], ['Skip', () => this._tourStep(3)]);
                }
                break;
            }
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
            if (!this._visible && this._homeActive) break;  // asked in Settings
            if (!this._visible) this.show(false);
            else this._showApproval(msg);
            break;
        case 'done':
            this._setAnswer(msg.text);
            if (this._turn && msg.text) {
                this._history.push({q: this._turn.question, a: msg.text});
                this._saveHistory();
            }
            if (!this._visible && !this._homeActive && msg.text) Main.notify('Claude', msg.text);
            break;
        case 'error':
            this._setAnswer(msg.text);
            this._setState('idle');
            if (!this._visible && !this._homeActive) Main.notify('Claude', msg.text);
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
            this._setAnswer('Claude could not start. Update 4lii OS (Settings › Updates) and try again.');
        }
    }

    _startHelper() {
        const python = GLib.find_program_in_path('python3');
        if (!python || !GLib.file_test(HELPER, GLib.FileTest.EXISTS)) {
            this._setAnswer('4lii OS is not installed completely. Run its Setup.sh again.');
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
        if (this._watching) queued.unshift({type: 'watching', on: true});  // a new helper starts not watching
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
