// Settings › Sign-in and backup: sign in with a finger or your face, and the system as it was on an earlier day (Timeshift). Both belong to the
// system: this page shows how they stand and opens the system's own window, which asks for the password itself.

import Adw from 'gi://Adw?version=1';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

import {ClaudeLine} from './askline.js';

const AIW = GLib.build_filenamev([GLib.get_home_dir(), '.local', 'bin', 'aiw']);
const FPRINT = 'net.reactivated.Fprint';

// the face: a program (Gaze) that `aiw face` puts in and takes out, with the password, in a terminal that says what happens
const FACE_KEY = 'enable-face-authentication';
const exists = path => GLib.file_test(path, GLib.FileTest.EXISTS);
const faceOn = () => exists('/etc/pam.d/gdm-face') && exists('/var/lib/4lii-os-face');
const faceLogin = () => exists('/etc/dconf/db/gdm.d/95-4lii-face');
const lockSettings = () => {  // looked up each time: it comes and goes while Settings is open
    const schema = Gio.SettingsSchemaSource.new_from_directory('/usr/share/glib-2.0/schemas', null, false).lookup('org.gnome.shell.extensions.gaze', false);
    return schema ? new Gio.Settings({settings_schema: schema}) : null;
};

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
        this._face = row(sign, 'Face', 'Looking…', 'camera-web-symbolic');
        this._faceGo = new Gtk.Button({valign: Gtk.Align.CENTER});
        this._faceGo.connect('clicked', () => run([AIW, 'face', 'window', faceOn() ? 'off' : 'on']));
        this._face.add_suffix(this._faceGo);
        this._teach = clickable(row(sign, 'Your face', '', 'avatar-default-symbolic'), () => run(['gaze-gui']));
        this._faceLock = new Adw.SwitchRow({title: 'On the lock screen', subtitle: 'Look at the camera to unlock', icon_name: 'system-lock-screen-symbolic'});
        this._faceLock.connect('notify::active', () => {
            const lock = lockSettings();
            if (lock && lock.get_boolean(FACE_KEY) !== this._faceLock.active) lock.set_boolean(FACE_KEY, this._faceLock.active);
        });
        sign.add(this._faceLock);
        this._faceLogin = clickable(row(sign, 'On the log-in screen', '', 'system-log-out-symbolic'), () => run([AIW, 'face', 'window', 'login', faceLogin() ? 'off' : 'on']));
        this._face.connect('state-flags-changed', () => this._lookFace());  // back from the terminal or the face program
        clickable(row(sign, 'Your password', 'Change it, or your picture', 'system-users-symbolic'), () => run(['gnome-control-center', 'system', 'users']));
        this.widget.add(sign);
    }

    open() {
        this._lookFace();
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

    _lookFace() {
        const on = faceOn(), was = this._faceWas;
        this._faceGo.label = on ? 'Remove' : 'Set up';
        for (const r of [this._teach, this._faceLock, this._faceLogin]) r.visible = on;
        if (!on) {
            this._face.subtitle = exists('/dev/video0') ? 'Your face opens the lock screen; your password always works too. A good photo of you may trick it, so a fingerprint is safer.'
                : 'No camera was found on this PC. Some laptops have a key or a slider that switches it on.';
            this._faceGo.sensitive = exists('/dev/video0');
            this._faceWas = false;
            return;
        }
        this._faceGo.sensitive = true;
        this._face.subtitle = 'On. Your password always works too.';
        if (was !== true) this._faceLock.active = lockSettings()?.get_boolean(FACE_KEY) ?? false;
        this._faceLogin.subtitle = faceLogin() ? 'On. Click to ask for the password there again.' : 'Off. Try your face on the lock screen first, then click to use it here too.';
        this._faceWas = true;
        Gio.DBus.system.call('com.gundulabs.Gaze', '/com/gundulabs/Gaze', 'com.gundulabs.Gaze', 'HasEnrolledFaces', new GLib.Variant('(s)', [GLib.get_user_name()]),
            null, Gio.DBusCallFlags.NONE, 5000, null, (bus, res) => {
                let knows = null;
                try {
                    [knows] = bus.call_finish(res).deepUnpack();
                } catch { /* the program is still starting */ }
                this._teach.subtitle = knows ? 'It knows your face. Click to change it or add another look, like glasses.'
                    : knows === false ? 'Not yet: click to teach it your face' : 'Click to teach it your face';
            });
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
