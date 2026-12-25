// Talking to the iPhone's service (app/phone/phone.py) and saying what it tells in words. For the shell and for Settings.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const NAME = 'org.aiworkspace.Phone', PATH = '/org/aiworkspace/Phone';
export const PHONE_SET = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace', 'phone', 'phone.json']);

// phoneCall('Call', variant, (text, error) => …): starts the service when it is not there
export function phoneCall(method, args = null, done = null, wait = 25000) {
    Gio.DBus.session.call(NAME, PATH, NAME, method, args, null, Gio.DBusCallFlags.NONE, wait, null, (bus, res) => {
        try {
            const got = bus.call_finish(res).deepUnpack();
            done?.(got[0] ?? '', '');
        } catch (e) {
            if (Gio.DBusError.is_remote_error(e)) Gio.DBusError.strip_remote_error(e);
            done?.('', e.message);
        }
    });
}

export function phoneWords(s) {
    if (!s.phone) return '';
    if (s.bluetooth !== 'on') return 'Bluetooth is off';
    if (!s.notifications && !s.calls && !s.media) return s.near ? 'Connecting…' : 'Not here now';
    return s.battery === null || s.battery === undefined ? 'Connected' : `Battery ${s.battery}%`;
}

export const callTitle = c => c.name || c.number || 'Unknown number';

export function callAbout(c) {
    const at = GLib.DateTime.new_from_unix_local(c.at), now = GLib.DateTime.new_now_local();
    const days = Math.floor((GLib.DateTime.new_local(now.get_year(), now.get_month(), now.get_day_of_month(), 0, 0, 0).to_unix() - c.at) / 86400) + 1;
    return days <= 0 ? at.format('%H:%M') : days === 1 ? `Yesterday ${at.format('%H:%M')}` : at.format(days < 7 ? '%A %H:%M' : '%-d %b');
}
