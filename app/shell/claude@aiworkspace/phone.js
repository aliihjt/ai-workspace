// The iPhone in the desktop: a card for a call (answer, decline, talk here or on the phone, keypad) and a tile in the Control
// Center. app/phone/phone.py does the work and sends its state; its notifications and what it plays come as GNOME's own.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as QuickSettings from 'resource:///org/gnome/shell/ui/quickSettings.js';

import {hint} from './hint.js';
import {PhoneTools} from './phonetools.js';
import {PHONE_SET, callAbout, callTitle, phoneCall, phoneWords} from './phonecalls.js';

const NAME = 'org.aiworkspace.Phone', PATH = '/org/aiworkspace/Phone';
const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '0', '#'];

export class Phone {
    constructor(ext) {
        this._ext = ext;
        this._state = {};
        this._timers = new Map();
        this._starts = 0;
        this.tools = new PhoneTools(ext);
        const panel = Main.panel.statusArea.quickSettings;
        if (panel) {
            const tile = this._tile = new QuickSettings.QuickMenuToggle({title: 'iPhone', iconName: 'phone-symbolic', toggleMode: false, visible: false});
            tile.connect('clicked', () => {
                Main.panel.closeQuickSettings();
                ext.openHome('phone');
            });
            hint(tile, () => (this._near ? 'Calls and notifications of the iPhone' : 'The iPhone is not here. It comes back by itself when it is near.'));
            this._recent = new PopupMenu.PopupMenuSection();
            tile.menu.addMenuItem(this._recent);
            tile.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
            this._connect = tile.menu.addAction('Connect now', () => phoneCall('Connect'));
            tile.menu.addAction('Calls and notifications', () => ext.openHome('phone'));
            tile.menu.connect('open-state-changed', (_m, open) => open && this._fill());
            panel.menu.addItem(tile);
        }
        this._changed = Gio.DBus.session.signal_subscribe(NAME, NAME, 'Changed', PATH, null, Gio.DBusSignalFlags.NONE,
            (_b, _s, _p, _i, _n, args) => this._got(args.deepUnpack()[0]));
        this._copies = Gio.DBus.session.signal_subscribe(NAME, NAME, 'Copy', PATH, null, Gio.DBusSignalFlags.NONE,
            (_b, _s, _p, _i, _n, args) => this.tools.copy(args.deepUnpack()[0]));
        // the service starts by itself when it is asked something: only when there is a phone, and again after an update of it
        // a notification that comes during a call: the card makes room for it
        this._banners = Main.messageTray._bannerBin;
        this._bannerIds = this._banners ? ['child-added', 'child-removed'].map(s => this._banners.connect(s, () => this._later('place', 60, () => this._place()))) : [];
        this._watch = Gio.bus_watch_name(Gio.BusType.SESSION, NAME, Gio.BusNameWatcherFlags.NONE, null, () => {
            this._got('{}');
            if (GLib.file_test(PHONE_SET, GLib.FileTest.EXISTS) && this._starts++ < 6) this._later('start', this._starts * 2500 - 1500, () => this._ask());
        });
    }

    _later(name, ms, f) {
        if (this._timers.get(name)) GLib.source_remove(this._timers.get(name));
        this._timers.set(name, GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
            this._timers.set(name, 0);
            f();
            return GLib.SOURCE_REMOVE;
        }));
    }

    _ask() { phoneCall('State', null, text => this._gone || (text && this._got(text))); }

    get _near() { return !!(this._state.notifications || this._state.calls || this._state.media); }

    _got(text) {
        if (this._gone) return;
        try {
            this._state = JSON.parse(text);
        } catch {
            return;
        }
        const s = this._state;
        if (this._tile) {
            this._tile.visible = !!s.phone;
            this._tile.title = s.phone?.name ?? 'iPhone';
            this._tile.subtitle = phoneWords(s);
            this._tile.checked = this._near;
            this._tile.menu.setHeader('phone-symbolic', s.phone?.name ?? 'iPhone', [phoneWords(s), s.operator].filter(Boolean).join(' · '));
            this._connect.visible = !this._near;
        }
        this._syncCall();
        if (s.bluetooth) this.tools.seen(s);
        this._ext._cc?.refresh();
    }

    // the last calls, one click to call back
    _fill() {
        phoneCall('Recent', null, text => {
            if (this._gone) return;
            this._recent.removeAll();
            let calls = [];
            try {
                calls = JSON.parse(text);
            } catch {}
            for (const call of calls.slice(0, 5)) {
                const item = new PopupMenu.PopupImageMenuItem(`${callTitle(call)}   ${callAbout(call)}`, call.out ? 'call-outgoing-symbolic' : call.missed ? 'call-missed-symbolic' : 'call-incoming-symbolic');
                item.setSensitive(!!(call.number && this._state.calls));
                item.connect('activate', () => this.dial(call.number));
                this._recent.addMenuItem(item);
            }
            if (!calls.length) this._recent.addMenuItem(new PopupMenu.PopupMenuItem('No calls yet', {reactive: false}));
        });
    }

    dial(number) {
        phoneCall('Call', new GLib.Variant('(s)', [number]), (_got, error) => error && Main.notify('iPhone', error));
    }

    // ---- the card of a call
    _syncCall() {
        const call = this._state.call;
        if (!call) {
            this._closeCard();
            return;
        }
        const ringing = ['incoming', 'waiting'].includes(call.state);
        const kind = ringing ? call.state : 'call';
        if (this._kind !== kind) this._build(kind);
        this._who.text = call.name || call.number || 'Unknown number';
        this._about.text = this._words();
        this._later('second', 1000, () => this._tick());
        if (ringing) return;
        const {here, muted} = this._state;
        this._mute.child.icon_name = muted ? 'microphone-disabled-symbolic' : 'audio-input-microphone-symbolic';
        this._mute.reactive = this._mute.can_focus = here;
        this._mute.opacity = here ? 255 : 110;
        if (muted) this._mute.add_style_class_name('aiw-accent');
        else this._mute.remove_style_class_name('aiw-accent');
        this._here.child.icon_name = here ? 'computer-symbolic' : 'phone-symbolic';
        this._place();
    }

    _tick() {
        const call = this._state.call;
        if (!this._card || !call?.since) return;  // nothing to count yet
        const words = this._words();
        if (this._about.text !== words) this._about.text = words;
        this._later('second', 1000, () => this._tick());
    }

    _words() {
        const {call, here} = this._state, more = call.name && call.number ? ` · ${call.number}` : '';
        if (call.state === 'incoming') return `iPhone is ringing${more}`;
        if (call.state === 'waiting') return `Another call${more}`;
        if (call.state === 'held') return 'On hold';
        if (!call.since) return `Calling…${more}`;
        const s = Math.max(0, Math.round(Date.now() / 1000 - call.since));
        const time = `${s >= 3600 ? `${Math.floor(s / 3600)}:` : ''}${`${Math.floor(s / 60) % 60}`.padStart(s >= 3600 ? 2 : 1, '0')}:${`${s % 60}`.padStart(2, '0')}`;
        return `${time} · ${here ? 'on this PC' : 'on the iPhone'}`;
    }

    _button(row, icon, words, run, style = '') {
        const b = new St.Button({style_class: `aiw-round aiw-phone-button ${style}`, can_focus: true, accessible_name: typeof words === 'function' ? words() : words,
            child: new St.Icon({icon_name: icon, icon_size: 18}), y_align: Clutter.ActorAlign.CENTER});
        b.connect('clicked', run);
        row.add_child(hint(b, words));
        return b;
    }

    _build(kind) {
        this._closeCard(true);
        this._kind = kind;
        const card = this._card = new St.BoxLayout({vertical: true, style_class: `aiw-popup aiw-phone${this._ext.isLight() ? ' aiw-light' : ''}`, reactive: true, opacity: 0});
        const row = new St.BoxLayout({style_class: 'aiw-phone-row'});
        row.add_child(new St.Icon({icon_name: 'avatar-default-symbolic', icon_size: 30, style_class: 'aiw-phone-face', y_align: Clutter.ActorAlign.CENTER}));
        const names = new St.BoxLayout({vertical: true, x_expand: true, y_align: Clutter.ActorAlign.CENTER, style_class: 'aiw-phone-names'});
        this._who = new St.Label({style_class: 'aiw-phone-who'});
        this._about = new St.Label({style_class: 'aiw-phone-about'});
        for (const label of [this._who, this._about]) {
            label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
            names.add_child(label);
        }
        row.add_child(names);
        card.add_child(row);
        if (kind === 'call') {
            this._mute = this._button(row, 'audio-input-microphone-symbolic', () => (this._state.muted ? 'They can’t hear you. Click to speak again.' : 'Mute: they can’t hear you'),
                () => phoneCall('Mute', new GLib.Variant('(b)', [!this._state.muted])));
            this._button(row, 'input-dialpad-symbolic', 'Keypad', () => {
                this._pad.visible = !this._pad.visible;
                this._place();
            });
            this._here = this._button(row, 'computer-symbolic', () => (this._state.here ? 'You talk on this PC. Click for the iPhone.' : 'You talk on the iPhone. Click for this PC.'),
                () => phoneCall('Here', new GLib.Variant('(b)', [!this._state.here])));
            this._button(row, 'call-stop-symbolic', 'Hang up', () => phoneCall('HangUp'), 'aiw-phone-end');
            const pad = this._pad = new St.Widget({visible: false, x_align: Clutter.ActorAlign.CENTER, style_class: 'aiw-phone-pad',
                layout_manager: new Clutter.GridLayout({column_spacing: 6, row_spacing: 6, column_homogeneous: true})});
            KEYS.forEach((key, i) => {
                const b = new St.Button({style_class: 'aiw-round aiw-phone-key', label: key, can_focus: true, accessible_name: key});
                b.connect('clicked', () => phoneCall('Tone', new GLib.Variant('(s)', [key])));
                pad.layout_manager.attach(b, i % 3, Math.floor(i / 3), 1, 1);
            });
            card.add_child(pad);
        } else {
            const waiting = kind === 'waiting';
            this._button(row, 'call-stop-symbolic', 'Decline', () => phoneCall('HangUp'), 'aiw-phone-end');
            this._button(row, 'call-start-symbolic', waiting ? 'Answer. The first call waits.' : 'Answer here', () => phoneCall(waiting ? 'Swap' : 'Answer'), 'aiw-accent');
        }
        Main.layoutManager.addTopChrome(card);  // a call is worth a full-screen app's top
        this._place();
        card.ease({opacity: 255, duration: 160});
    }

    _place() {
        if (!this._card) return;
        const area = Main.layoutManager.getWorkAreaForMonitor(Main.layoutManager.primaryIndex), [, w] = this._card.get_preferred_width(-1);
        this._card.set_position(Math.round(area.x + (area.width - w) / 2), area.y + 14 + (this._banners?.get_n_children() ? this._banners.get_preferred_height(-1)[1] : 0));
        this._card.get_parent()?.set_child_above_sibling(this._card, null);
    }

    _closeCard(now = false) {
        const card = this._card;
        this._card = this._kind = null;
        if (this._timers.get('second')) GLib.source_remove(this._timers.get('second'));
        this._timers.set('second', 0);
        if (!card) return;
        card.reactive = false;
        if (now) card.destroy();
        else card.ease({opacity: 0, duration: 140, onStopped: () => card.destroy()});
    }

    sync() { this._got(JSON.stringify(this._state)); }

    destroy() {
        this._gone = true;
        this._closeCard(true);
        for (const id of this._timers.values()) if (id) GLib.source_remove(id);
        this.tools.destroy();
        Gio.DBus.session.signal_unsubscribe(this._changed);
        Gio.DBus.session.signal_unsubscribe(this._copies);
        Gio.bus_unwatch_name(this._watch);
        for (const id of this._bannerIds) this._banners.disconnect(id);
        this._tile?.menu.destroy();
        this._tile?.destroy();
        this._tile = null;
    }
}
