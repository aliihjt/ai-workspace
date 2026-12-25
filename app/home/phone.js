// Settings › Phone: connect an iPhone over Bluetooth, its calls (answer, call, the last ones), its notifications, what it plays,
// and Claude for questions about them. app/phone/phone.py does the work.

import Adw from 'gi://Adw?version=1';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

import {callAbout, callTitle, phoneCall, phoneWords} from '../shell/claude@aiworkspace/phonecalls.js';
import {ClaudeLine} from './askline.js';

const NAME = 'org.aiworkspace.Phone', PATH = '/org/aiworkspace/Phone';
const FEW = 6;
const escape = text => GLib.markup_escape_text(text ?? '', -1);
const bool = on => new GLib.Variant('(b)', [on]);
const read = (text, otherwise) => {
    try {
        return JSON.parse(text);
    } catch {
        return otherwise;
    }
};

function button(icon, tip, run, style = ['flat']) {
    const b = new Gtk.Button({icon_name: icon, tooltip_text: tip, valign: Gtk.Align.CENTER, css_classes: style});
    b.connect('clicked', run);
    return b;
}

// a list that is filled again and again: rows in a group
class List {
    constructor(group) { this._group = group; this._rows = []; this._key = ''; }

    fill(key, rows) {
        if (key === this._key) return;
        this._key = key;
        for (const row of this._rows) this._group.remove(row);
        this._rows = rows();
        for (const row of this._rows) this._group.add(row);
    }
}

export class PhonePage {
    constructor(run, taste) {
        this._taste = taste;
        this._state = {};
        this._calls = [];
        this._notes = [];
        this._all = {};
        this.widget = new Adw.PreferencesPage();
        const add = (options, ...rows) => {
            const group = new Adw.PreferencesGroup(options);
            for (const row of rows) group.add(row);
            this.widget.add(group);
            return group;
        };

        // ---- no phone yet
        const connect = new Gtk.Button({label: 'Connect an iPhone', css_classes: ['suggested-action', 'pill'], halign: Gtk.Align.CENTER});
        connect.connect('clicked', () => this._ask('Pair'));
        this._welcome = new Adw.StatusPage({icon_name: 'phone-symbolic', title: 'Your iPhone on this PC', child: connect,
            description: 'Its notifications, its calls and what it plays, over Bluetooth. No app on the phone, no internet, nothing leaves the two.'});
        this._welcome.add_css_class('compact');
        this._first = add({}, this._welcome);

        // ---- pairing, step by step
        const stop = new Gtk.Button({label: 'Stop', valign: Gtk.Align.CENTER});
        stop.connect('clicked', () => this._ask('StopPairing'));
        this._steps = add({title: 'Now on the iPhone', header_suffix: stop});
        const step = (n, title, subtitle) => {
            const row = new Adw.ActionRow({title, subtitle});
            row.subtitle_lines = 0;
            row.add_prefix(new Gtk.Label({label: `${n}`, css_classes: ['aiw-step'], valign: Gtk.Align.CENTER}));
            this._steps.add(row);
            return row;
        };
        step(1, 'Open Settings › Bluetooth', 'Turn Bluetooth on and keep that page open');
        this._tap = step(2, 'Tap this PC under “Other Devices”', '');
        step(3, 'Compare the code', 'It comes here and on the iPhone. The same? Pair on both.');
        step(4, 'Allow the notifications', 'The iPhone asks “Allow notifications to be shown?”. Without it, only calls and media work.');

        const yes = new Gtk.Button({label: 'It is the same', css_classes: ['suggested-action'], valign: Gtk.Align.CENTER});
        const no = new Gtk.Button({label: 'It is not', valign: Gtk.Align.CENTER});
        yes.connect('clicked', () => this._ask('Confirm', bool(true)));
        no.connect('clicked', () => this._ask('Confirm', bool(false)));
        this._code = new Adw.ActionRow({title: ''});
        this._code.add_css_class('aiw-code');
        this._code.add_suffix(no);
        this._code.add_suffix(yes);
        this._compare = add({title: 'Is this the code on the iPhone?'}, this._code);

        this._error = new Adw.ActionRow({});
        this._error.subtitle_lines = 0;
        this._error.add_prefix(new Gtk.Image({icon_name: 'dialog-warning-symbolic'}));
        this._problem = add({}, this._error);

        // ---- the phone
        this._phone = new Adw.ActionRow({title: 'iPhone'});
        this._phone.subtitle_lines = 0;
        this._phone.add_prefix(new Gtk.Image({icon_name: 'phone-symbolic', pixel_size: 32}));
        this._again = new Gtk.Button({label: 'Connect now', valign: Gtk.Align.CENTER});
        this._again.connect('clicked', () => this._ask('Connect'));
        this._phone.add_suffix(this._again);
        this._call = new Adw.ActionRow({visible: false});
        this._call.add_prefix(new Gtk.Image({icon_name: 'call-start-symbolic'}));
        this._answer = button('call-start-symbolic', 'Answer here', () => this._ask('Answer'), ['circular', 'suggested-action']);
        this._call.add_suffix(button('call-stop-symbolic', 'Hang up or decline', () => this._ask('HangUp'), ['circular', 'destructive-action']));
        this._call.add_suffix(this._answer);
        this._music = new Adw.ActionRow({visible: false});
        this._music.add_prefix(new Gtk.Image({icon_name: 'audio-x-generic-symbolic'}));
        const media = what => () => this._ask('Media', new GLib.Variant('(s)', [what]));
        this._music.add_suffix(button('media-skip-backward-symbolic', 'Previous', media('previous')));
        this._play = button('media-playback-start-symbolic', 'Play or pause on the iPhone', media('toggle'));
        this._music.add_suffix(this._play);
        this._music.add_suffix(button('media-skip-forward-symbolic', 'Next', media('next')));
        this._have = [add({}, this._phone, this._call, this._music)];

        const claude = new ClaudeLine({key: 'aiphone', title: 'Ask about your phone: “Who called me today?”', task: 'phone',
            data: wish => ({wish, ...this._given()}), done: got => this._answered(got)});
        if (claude.widget) {
            this.widget.add(claude.widget);
            this._have.push(claude.widget);
        }

        // ---- calls
        this._number = new Adw.EntryRow({title: 'Call a number or a name', show_apply_button: true, input_purpose: Gtk.InputPurpose.PHONE});
        this._number.add_prefix(new Gtk.Image({icon_name: 'input-dialpad-symbolic'}));
        this._number.connect('apply', () => this._dial(this._number.text));
        this._people = new Adw.ActionRow({visible: false});
        const clear = button('user-trash-symbolic', 'Forget the calls on this PC. The iPhone keeps its own list.', () => this._ask('ClearRecent', null, () => this._look()));
        const callGroup = add({title: 'Calls', header_suffix: clear}, this._number, this._people);
        this._callList = new List(callGroup);
        this._have.push(callGroup);

        // ---- notifications
        const tools = new Gtk.Box({spacing: 6});
        if (claude.widget) {
            const sum = new Gtk.Button({valign: Gtk.Align.CENTER, child: new Adw.ButtonContent({icon_name: 'starred-symbolic', label: 'Sum up'}),
                tooltip_text: 'Claude reads these and says what matters'});
            sum.connect('clicked', () => claude.ask('Sum up my notifications and missed calls: what matters first.'));
            tools.append(sum);
            this._sum = sum;
        }
        tools.append(button('user-trash-symbolic', 'Clear this list. The iPhone keeps them.', () => this._ask('ClearNotifications', null, () => this._look())));
        const noteGroup = add({title: 'Notifications', description: 'New ones also come on the screen and under the clock. This list is only kept until you log out.', header_suffix: tools});
        this._noteList = new List(noteGroup);
        this._have.push(noteGroup);

        // ---- its internet, its screen, its photos
        this._net = new Gtk.Button({label: 'Use it', valign: Gtk.Align.CENTER});
        this._net.connect('clicked', () => this._ask('Internet', bool(this._state.internet !== 'on')));
        this._netRow = new Adw.ActionRow({title: 'Its internet', subtitle: 'For when there is no Wi-Fi: over Bluetooth, slower, with the phone’s data. On the iPhone first: Settings › Personal Hotspot › Allow Others to Join.'});
        const tool = (icon, title, subtitle, label, name) => {
            const row = new Adw.ActionRow({title, subtitle}), b = new Gtk.Button({label, valign: Gtk.Align.CENTER});
            b.connect('clicked', () => run([GLib.build_filenamev([GLib.get_home_dir(), '.local', 'bin', 'aiw']), 'do', name]));
            row.add_suffix(b);
            row.add_prefix(new Gtk.Image({icon_name: icon}));
            row.subtitle_lines = 0;
            return row;
        };
        this._netRow.subtitle_lines = 0;
        this._netRow.add_prefix(new Gtk.Image({icon_name: 'network-cellular-symbolic'}));
        this._netRow.add_suffix(this._net);
        add({title: 'More from it'}, this._netRow,
            tool('video-display-symbolic', 'Its screen in a window', 'Over your Wi-Fi (AirPlay), with UxPlay: about 20 MB the first time. Click again to stop.', 'Show or stop', 'phonescreen'),
            tool('camera-photo-symbolic', 'Its new photos', 'Plug it in and unlock it. They are copied to Pictures › iPhone, by month; the iPhone keeps its own.', 'Bring them', 'phonephotos'));

        // ---- what it may do
        const forget = new Gtk.Button({label: 'Forget', valign: Gtk.Align.CENTER, css_classes: ['destructive-action']});
        let sure = false;
        forget.connect('clicked', () => {
            if (!sure) {
                sure = true;
                forget.label = 'Forget it, really';
                return;
            }
            sure = false;
            forget.label = 'Forget';
            this._ask('Forget');
        });
        const lose = new Adw.ActionRow({title: 'Forget this iPhone', subtitle: 'Its calls and contacts leave this PC. On the iPhone: Settings › Bluetooth › ⓘ next to this PC › Forget This Device.'});
        lose.subtitle_lines = 0;
        lose.add_suffix(forget);
        this._have.push(add({title: 'What comes here'},
            taste.row('phonenotify', 'Notifications', 'Nothing comes? On the iPhone: Settings › Bluetooth › ⓘ next to this PC › Share System Notifications.'),
            taste.row('phonecalls', 'Calls', 'Answer, call and talk with the microphone and speakers of this PC'),
            taste.row('phonemedia', 'What it plays', 'Title and buttons where this PC shows its own music'),
            taste.row('phonesound', 'Its music from these speakers', 'The iPhone then shows this PC as a speaker. The sound stops for a second when you change this.'),
            taste.row('phonecode', 'Copy codes with one button', 'A message with a log-in code gets a “Copy” button'),
            taste.row('phonepause', 'Pause for calls', 'What plays on this PC stops for a call, and goes on after it'),
            taste.row('phonebattery', 'Say when its battery is low', 'Once, at 20%'),
            taste.row('phonelock', 'Lock when it goes away', 'You leave with the iPhone: this PC warns, then locks')),
        add({}, lose));

        this.widget.connect('map', () => this._listen());
        this.widget.connect('unmap', () => this._deaf());
        this._show();
    }

    open() { this._taste.sync(); }

    // only while the page is open
    _listen() {
        if (this._id) return;
        this._id = Gio.DBus.session.signal_subscribe(NAME, NAME, 'Changed', PATH, null, Gio.DBusSignalFlags.NONE,
            (_b, _s, _p, _i, _n, args) => this._got(args.deepUnpack()[0]));
        phoneCall('State', null, (text, error) => {
            if (text) this._got(text);
            else this._got(JSON.stringify({error: `The phone part did not start. ${error}`}));
        });
    }

    _deaf() {
        if (this._id) Gio.DBus.session.signal_unsubscribe(this._id);
        this._id = 0;
        if (this._wait) GLib.source_remove(this._wait);
        this._wait = 0;
    }

    _ask(method, args = null, done = null) {
        phoneCall(method, args, (text, error) => {
            if (error) this._say(error);
            else done?.(text);
        }, 60000);
    }

    _say(text) {
        this._problem.visible = !!text;
        this._error.title = escape(text);
    }

    _got(text) {
        this._state = read(text, {});
        this._show();
        if (this._wait) GLib.source_remove(this._wait);
        // the lists: a moment later, once for many changes
        this._wait = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
            this._wait = 0;
            this._look();
            return GLib.SOURCE_REMOVE;
        });
    }

    _look() {
        if (!this._state.phone) return;
        phoneCall('Recent', null, text => {
            this._calls = read(text, []);
            this._lists();
        });
        phoneCall('Notifications', null, text => {
            this._notes = read(text, []);
            this._lists();
        });
    }

    _show() {
        const s = this._state, set = !!s.phone, pairing = s.pairing !== null && s.pairing !== undefined;
        this._first.visible = !set && !pairing && !s.confirm;
        this._steps.visible = pairing && !s.confirm;
        this._tap.subtitle = escape(`Its name is “${s.pc ?? ''}”. It can take half a minute to appear.`);
        this._compare.visible = !!s.confirm;
        if (s.confirm) {
            this._code.title = escape(s.confirm.code ? `${s.confirm.code.slice(0, 3)} ${s.confirm.code.slice(3)}` : 'No code');
            this._code.subtitle = escape(s.confirm.name);
        }
        this._say(s.error || (s.lost ? 'The iPhone and this PC do not know each other any more. Forget it below and connect it again.' : s.bluetooth === 'none' ? 'No Bluetooth was found in this PC.' : ''));
        for (const group of this._have) group.visible = set;
        this._netRow.visible = set;
        if (!set) return;
        const near = s.notifications || s.calls || s.media;
        this._phone.title = escape(s.phone.name);
        const parts = [['notifications', 'notifications'], ['calls', 'calls'], ['media', 'media']].filter(([k]) => s[k]).map(([, w]) => w);
        this._phone.subtitle = escape(near ? [phoneWords(s), s.operator, `connected for ${parts.join(', ')}`].filter(Boolean).join(' · ')
            : s.bluetooth === 'on' ? 'Not here now. It connects by itself when it is near and its Bluetooth is on.' : phoneWords(s));
        this._again.visible = !near;
        this._call.visible = !!s.call;
        if (s.call) {
            this._call.title = escape(callTitle(s.call));
            const ringing = ['incoming', 'waiting'].includes(s.call.state);
            this._call.subtitle = {incoming: 'Is calling', waiting: 'Another call', held: 'On hold', active: s.here ? 'You talk on this PC' : 'You talk on the iPhone'}[s.call.state] ?? 'Calling…';
            this._answer.visible = ringing;
        }
        this._net.label = {on: 'Stop', busy: 'Connecting…'}[s.internet] ?? 'Use it';
        this._net.sensitive = s.internet !== 'busy';
        this._number.sensitive = !!s.calls && !s.call;
        const m = s.music;
        this._music.visible = !!m;
        if (m) {
            this._music.title = escape(m.title);
            this._music.subtitle = escape([m.artist, m.app].filter(Boolean).join(' · '));
            this._play.icon_name = m.playing ? 'media-playback-pause-symbolic' : 'media-playback-start-symbolic';
        }
        this._lists();
    }

    _more(rows, what, items) {
        if (items.length <= FEW) return rows;
        const row = new Adw.ActionRow({title: this._all[what] ? 'Show less' : `Show all ${items.length}`, activatable: true});
        row.connect('activated', () => {
            this._all[what] = !this._all[what];
            this._lists();
        });
        return [...rows, row];
    }

    _lists() {
        const few = (what, items) => (this._all[what] ? items : items.slice(0, FEW));
        this._callList.fill(JSON.stringify([this._calls, this._state.calls, !!this._state.call, this._all.calls]), () => {
            if (!this._calls.length) return [new Adw.ActionRow({title: 'No calls yet', subtitle: 'They are listed from now on. Older ones come too if the iPhone allows it: Settings › Bluetooth › ⓘ › Sync Contacts.'})];
            return this._more(few('calls', this._calls).map(call => {
                const kind = call.out ? 'You called' : call.missed ? 'Missed' : call.seconds ? 'Answered' : 'Incoming';
                const time = call.seconds ? `${Math.floor(call.seconds / 60)}:${`${call.seconds % 60}`.padStart(2, '0')}` : '';
                const row = new Adw.ActionRow({title: escape(callTitle(call)), subtitle: escape([kind, callAbout(call), time, call.name ? call.number : ''].filter(Boolean).join(' · '))});
                row.add_prefix(new Gtk.Image({icon_name: call.out ? 'call-outgoing-symbolic' : call.missed ? 'call-missed-symbolic' : 'call-incoming-symbolic'}));
                if (call.number) {
                    const again = button('call-start-symbolic', `Call ${callTitle(call)}`, () => this._dial(call.number));
                    again.sensitive = !!this._state.calls && !this._state.call;
                    row.add_suffix(again);
                }
                return row;
            }), 'calls', this._calls);
        });
        if (this._sum) this._sum.sensitive = this._notes.length > 0;
        this._noteList.fill(JSON.stringify([this._notes, this._all.notes]), () => {
            if (!this._notes.length) return [new Adw.ActionRow({title: 'None yet'})];
            return this._more(few('notes', this._notes).map(n => {
                const row = new Adw.ActionRow({title: escape(n.title || n.app), subtitle: escape(`${n.app} · ${callAbout(n)}\n${n.text}`)});
                row.subtitle_lines = 4;
                if (n.code) row.add_suffix(button('edit-copy-symbolic', `Copy ${n.code}`, () => row.get_clipboard().set(n.code)));
                if (n.live && n.no) row.add_suffix(button('edit-clear-symbolic', `${n.no} on the iPhone too`, () => this._ask('Act', new GLib.Variant('(ub)', [n.uid, false]))));
                return row;
            }), 'notes', this._notes);
        });
    }

    // a number is called; a name is looked for in the calls we know (and the contacts the iPhone gave)
    _dial(text) {
        const wish = text.trim();
        if (!wish) return;
        this._say('');
        this._ask('Find', new GLib.Variant('(s)', [wish]), found => {
            const people = read(found, []);
            const go = number => {
                this._people.visible = false;
                this._number.text = '';
                this._ask('Call', new GLib.Variant('(s)', [number]));
            };
            if (people.length === 1 && !people[0].name) {
                go(people[0].number);
                return;
            }
            const best = people[0];
            this._people.visible = true;
            this._people.title = escape(best ? best.name : 'Nobody with this name was found');
            this._people.subtitle = escape(best ? `${best.number}${people.length > 1 ? ` · also: ${people.slice(1).map(p => p.name).join(', ')}` : ''}` : 'Write the number');
            if (this._goButton) this._people.remove(this._goButton);
            this._goButton = null;
            if (!best) return;
            this._goButton = new Gtk.Button({label: 'Call', valign: Gtk.Align.CENTER, css_classes: ['suggested-action']});
            this._goButton.connect('clicked', () => go(best.number));
            this._people.add_suffix(this._goButton);
        });
    }

    // ---- Claude: what it gets, and a button when it found whom to call. It never calls by itself.
    _given() {
        const s = this._state;
        return {calls: this._calls.slice(0, 60), notifications: this._notes.slice(0, 80),
            now: [s.phone?.name, phoneWords(s), s.music && `${s.music.playing ? 'plays' : 'paused'}: ${s.music.title}, ${s.music.artist} (${s.music.app})`].filter(Boolean).join('; ')};
    }

    _answered({text, number, name}) {
        return [text, number && this._state.calls && !this._state.call ? [[`Call ${name || number}`, () => this._ask('Call', new GLib.Variant('(s)', [number]))]] : []];
    }
}
