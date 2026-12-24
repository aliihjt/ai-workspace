// Settings › Sign-in and backup: sign in with a finger, and the system as it was on an earlier day (Timeshift). Both belong to the
// system: this page shows how they stand and opens the system's own window, which asks for the password itself.

import Adw from 'gi://Adw?version=1';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

import {ClaudeLine} from './askline.js';

const FPRINT = 'net.reactivated.Fprint';

function row(group, title, subtitle, icon = '') {
    const r = new Adw.ActionRow({title, subtitle});
    r.subtitle_lines = 0;
    if (icon) r.add_prefix(new Gtk.Image({icon_name: icon}));
    group.add(r);
    return r;
}

function clickable(r, run) {
    r.activatable = true;
    r.add_suffix(new Gtk.Image({icon_name: 'go-next-symbolic', css_classes: ['dim-label']}));
    r.connect('activated', run);
    return r;
}

// the store shows the app; the person installs it there
function getApp(run, name) {
    const store = [['gnome-software', `--search=${name}`], ['snap-store']].find(([app]) => GLib.find_program_in_path(app));
    return store ? run(store) : false;
}

export class SafetyPage {
    constructor(run) {
        this._run = run;
        this.widget = new Adw.PreferencesPage();

        const back = new Adw.PreferencesGroup({title: 'Go back in time', description: 'A picture of the system, kept on the disk. If an update or an app breaks something, the PC goes back to that day. Your own files are left alone.'});
        this._shift = row(back, 'System snapshots', 'Looking…', 'document-open-recent-symbolic');
        this._go = new Gtk.Button({valign: Gtk.Align.CENTER, visible: false});
        this._go.connect('clicked', () => this._clicked?.());
        this._shift.add_suffix(this._go);
        this._how = row(back, 'The first time', '1. Choose RSYNC and your disk.  2. Choose Daily, keep 3.  3. Leave your home folder out, as it suggests.  4. Click Create for the first one.');
        row(back, 'If the PC does not start any more', 'Start it from the USB stick you installed it with, open Timeshift there and choose Restore.');
        this.widget.add(back);

        const claude = new ClaudeLine({key: 'aisystem', title: 'Something stopped working? Say what', task: 'changed',
            description: 'Claude looks at what was updated lately and says what is probably the reason. It changes nothing.',
            data: wish => ({wish, snapshots: this._shift.subtitle}), done: ({text}) => [text, []]});
        if (claude.widget) this.widget.add(claude.widget);

        const sign = new Adw.PreferencesGroup({title: 'Sign in without typing'});
        this._finger = row(sign, 'Fingerprint', 'Looking…', 'dialog-password-symbolic');
        this._open = new Gtk.Button({label: 'Set up', valign: Gtk.Align.CENTER, visible: false});
        this._open.connect('clicked', () => run(['gnome-control-center', 'system', 'users']));
        this._finger.add_suffix(this._open);
        row(sign, 'Face', 'Not in this version. The face programs for Linux are not made for this system yet, and a mistake in one can lock you out of your PC.', 'camera-web-symbolic');
        clickable(row(sign, 'Your password', 'Change it, or your picture', 'system-users-symbolic'), () => run(['gnome-control-center', 'system', 'users']));
        this.widget.add(sign);
    }

    open() {
        this._lookShift();
        this._lookFinger();
    }

    _lookShift() {
        const there = !!GLib.find_program_in_path('timeshift-launcher') || !!GLib.find_program_in_path('timeshift');
        this._how.visible = there;
        this._go.visible = true;
        if (there) {
            let days = '';
            try {
                const conf = JSON.parse(new TextDecoder().decode(GLib.file_get_contents('/etc/timeshift/timeshift.json')[1]));
                days = [['schedule_boot', 'at every start'], ['schedule_hourly', 'every hour'], ['schedule_daily', 'every day'], ['schedule_weekly', 'every week'], ['schedule_monthly', 'every month']]
                    .filter(([key]) => `${conf[key]}` === 'true').map(([, words]) => words).join(', ');
                this._shift.subtitle = days ? `On: ${days}` : 'It is here, but takes no snapshots by itself yet';
            } catch {
                this._shift.subtitle = 'Timeshift is here. It asks for your password.';
            }
            this._go.label = 'Open';
            this._clicked = () => this._run([GLib.find_program_in_path('timeshift-launcher') ? 'timeshift-launcher' : 'timeshift-gtk']);
        } else {
            this._shift.subtitle = 'Needs Timeshift, a free app from the system’s own store. Install it there, then come back here.';
            this._go.label = 'Get Timeshift';
            this._clicked = () => {
                if (!getApp(this._run, 'timeshift')) this._shift.subtitle = 'No app store was found on this PC.';
            };
        }
    }

    // fprintd knows the reader and the fingers; it starts by itself when it is asked
    _lookFinger() {
        const ask = (path, iface, method, args, done) => Gio.DBus.system.call(FPRINT, path, iface, method, args, null, Gio.DBusCallFlags.NONE, 5000, null, (bus, res) => {
            try {
                done(bus.call_finish(res).deepUnpack()[0], null);
            } catch (e) {
                done(null, e.message);
            }
        });
        ask('/net/reactivated/Fprint/Manager', `${FPRINT}.Manager`, 'GetDevices', null, devices => {
            this._open.visible = !!devices?.length;
            if (!devices?.length) {
                this._finger.subtitle = devices ? 'No fingerprint reader was found on this PC, or Linux does not know it.' : 'This system has no fingerprint service.';
                return;
            }
            ask(devices[0], `${FPRINT}.Device`, 'ListEnrolledFingers', new GLib.Variant('(s)', [GLib.get_user_name()]), fingers => {
                this._finger.subtitle = fingers?.length ? `On, with ${fingers.length === 1 ? '1 finger' : `${fingers.length} fingers`}` : 'There is a reader. Teach it your finger: Set up › Fingerprint Login.';
                this._open.label = fingers?.length ? 'Change' : 'Set up';
            });
        });
    }
}
