// The computer's own settings, as pages of the one Settings app (home.js): what people change most is right here; the
// rest of each subject opens in GNOME's own window ("All … settings"), which knows the hardware. Everything here is a
// normal GNOME setting (gsettings) or a switch of NetworkManager / GNOME's own radio switches: no password is needed.
// A setting this computer does not have is left out.

import Adw from 'gi://Adw?version=1';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

const UI = 'org.gnome.desktop.interface', A11Y = 'org.gnome.desktop.a11y', NOTE = 'org.gnome.desktop.notifications';
const MOUSE = 'org.gnome.desktop.peripherals.mouse', PAD = 'org.gnome.desktop.peripherals.touchpad';
const KEYS = 'org.gnome.desktop.peripherals.keyboard', POWER = 'org.gnome.settings-daemon.plugins.power';
const COLOR = 'org.gnome.settings-daemon.plugins.color', PRIVACY = 'org.gnome.desktop.privacy', SOUND = 'org.gnome.desktop.sound';
const minutes = list => list.map(m => [m * 60, m ? (m < 60 ? `${m} minutes` : m === 60 ? '1 hour' : `${m / 60} hours`) : 'Never']);
const NM = ['system', 'org.freedesktop.NetworkManager', '/org/freedesktop/NetworkManager', 'org.freedesktop.NetworkManager'];
const RADIO = ['session', 'org.gnome.SettingsDaemon.Rfkill', '/org/gnome/SettingsDaemon/Rfkill', 'org.gnome.SettingsDaemon.Rfkill'];

// row: [kind, where, key, title, subtitle, options]   kind: on | off (the setting is the opposite) | pick | slide | radio
// open: GNOME's own pages for the rest [panel, title, subtitle]
export const SYSTEM = [
    {id: 'network', title: 'Wi-Fi and Bluetooth', icon: 'network-wireless-symbolic', about: 'Internet, Bluetooth, VPN', rows: [
        ['radio', NM, 'WirelessEnabled', 'Wi-Fi', 'Off: no wireless internet'],
        ['radio', RADIO, 'BluetoothAirplaneMode', 'Bluetooth', 'Headphones, keyboards, phones', true],
        ['radio', RADIO, 'AirplaneMode', 'Airplane mode', 'Turns all of them off at once'],
    ], open: [['wifi', 'Choose a Wi-Fi network', 'Networks, passwords, hotspot'], ['bluetooth', 'Bluetooth devices', 'Connect or remove a device'],
        ['network', 'Cable, VPN and proxy', 'Wired internet, VPN, proxy']]},
    {id: 'display', title: 'Display', icon: 'video-display-symbolic', about: 'Text size, night light, screens', rows: [
        ['slide', UI, 'text-scaling-factor', 'Text size', '1 is the normal size', [0.8, 1.6, 0.05, 2]],
        ['on', COLOR, 'night-light-enabled', 'Night light', 'Warmer colours, easier on the eyes'],
        ['on', COLOR, 'night-light-schedule-automatic', 'From sunset to sunrise', 'Off: the hours you choose in all display settings'],
        ['slide', COLOR, 'night-light-temperature', 'How warm', 'Lower is warmer', [1700, 4700, 100, 0]],
        ['on', UI, 'enable-animations', 'Animations', 'Off: windows and menus appear at once'],
    ], open: [['display', 'Screens and resolution', 'Resolution, scale, more than one screen, refresh rate']]},
    {id: 'sound', title: 'Sound', icon: 'audio-volume-high-symbolic', about: 'Speakers, microphone, sounds', rows: [
        ['on', SOUND, 'event-sounds', 'System sounds', 'A sound for alerts'],
        ['on', SOUND, 'input-feedback-sounds', 'Sounds while clicking and typing', ''],
        ['on', SOUND, 'allow-volume-above-100-percent', 'Louder than 100%', 'For quiet videos; it may sound rough'],
    ], open: [['sound', 'Speakers and microphone', 'Choose and test them, balance, alert sound']]},
    {id: 'notify', title: 'Notifications', icon: 'preferences-system-notifications-symbolic', about: 'What may pop up', rows: [
        ['off', NOTE, 'show-banners', 'Do not disturb', 'They wait quietly in the clock menu'],
        ['on', NOTE, 'show-in-lock-screen', 'On the lock screen', 'Off: nobody reads them while the PC is locked'],
    ], open: [['notifications', 'Notifications of each app', 'Which apps may show them']]},
    {id: 'power', title: 'Power and battery', icon: 'battery-good-symbolic', about: 'Sleep, screen off, battery', rows: [
        ['pick', 'org.gnome.desktop.session', 'idle-delay', 'Turn the screen off after', '', minutes([1, 2, 3, 5, 10, 15, 30, 0])],
        ['on', POWER, 'idle-dim', 'Dim the screen first', ''],
        ['pick', POWER, 'sleep-inactive-battery-timeout', 'Sleep on battery after', '', minutes([10, 15, 20, 30, 60, 120]), 'sleep-inactive-battery-type'],
        ['pick', POWER, 'sleep-inactive-ac-timeout', 'Sleep when plugged in after', '', minutes([15, 20, 30, 60, 120]), 'sleep-inactive-ac-type'],
        ['pick', POWER, 'power-button-action', 'The power button', '', [['suspend', 'Sleep'], ['interactive', 'Asks to turn off'], ['hibernate', 'Hibernate'], ['nothing', 'Nothing']]],
        ['on', UI, 'show-battery-percentage', 'Battery percentage in the top bar', ''],
        ['on', POWER, 'power-saver-profile-on-low-battery', 'Save power when the battery is low', ''],
    ], open: [['power', 'All power settings', 'Power profile, battery health']]},
    {id: 'mouse', title: 'Mouse and touchpad', icon: 'input-mouse-symbolic', about: 'Speed, tap, scrolling', rows: [
        ['slide', MOUSE, 'speed', 'Mouse speed', '', [-1, 1, 0.1, 1]],
        ['on', MOUSE, 'natural-scroll', 'Mouse: scrolling moves the page', 'Like on a phone'],
        ['slide', PAD, 'speed', 'Touchpad speed', '', [-1, 1, 0.1, 1]],
        ['on', PAD, 'tap-to-click', 'Tap to click', ''],
        ['on', PAD, 'natural-scroll', 'Touchpad: scrolling moves the page', 'Like on a phone'],
        ['on', PAD, 'disable-while-typing', 'Touchpad off while you type', ''],
        ['on', UI, 'locate-pointer', 'Show the pointer with the Ctrl key', ''],
    ], open: [['mouse', 'All mouse and touchpad settings', 'Left-handed, two fingers, a place to test']]},
    {id: 'keyboard', title: 'Keyboard and language', icon: 'input-keyboard-symbolic', about: 'Languages, typing', rows: [
        ['on', KEYS, 'repeat', 'Holding a key repeats it', ''],
        ['on', 'org.gnome.desktop.input-sources', 'per-window', 'Each window keeps its own keyboard language', ''],
    ], open: [['keyboard', 'Keyboard languages', 'Add or remove a keyboard, special characters'], ['system region', 'Language and region', 'Words, dates and numbers of the system']]},
    {id: 'time', title: 'Date and time', icon: 'preferences-system-time-symbolic', about: 'Clock, time zone', rows: [
        ['pick', UI, 'clock-format', 'Clock', '', [['24h', '24 hours'], ['12h', 'AM / PM']]],
        ['on', UI, 'clock-show-weekday', 'Day of the week in the top bar', ''],
        ['on', UI, 'clock-show-date', 'Date in the top bar', ''],
        ['on', UI, 'clock-show-seconds', 'Seconds in the top bar', ''],
        ['on', 'org.gnome.desktop.calendar', 'show-weekdate', 'Week numbers in the calendar', ''],
    ], open: [['system datetime', 'Set the time and the time zone', '']]},
    {id: 'access', title: 'Accessibility', icon: 'preferences-desktop-accessibility-symbolic', about: 'Easier to see, hear and type', rows: [
        ['on', `${A11Y}.interface`, 'high-contrast', 'High contrast', ''],
        ['pick', UI, 'cursor-size', 'Pointer size', '', [[24, 'Normal'], [32, 'Medium'], [48, 'Large'], [64, 'Larger'], [96, 'Largest']]],
        ['on', `${A11Y}.applications`, 'screen-magnifier-enabled', 'Zoom', 'Makes the screen bigger around the pointer'],
        ['on', `${A11Y}.applications`, 'screen-reader-enabled', 'Screen reader', 'Reads the screen aloud'],
        ['on', `${A11Y}.applications`, 'screen-keyboard-enabled', 'Keyboard on the screen', 'Comes by itself when you click in a text field'],
        ['on', `${A11Y}.keyboard`, 'stickykeys-enable', 'Sticky keys', 'Press Shift, Ctrl or Alt first, then the other key'],
        ['on', 'org.gnome.desktop.wm.preferences', 'visual-bell', 'Flash the screen for alerts', ''],
    ], open: [['universal-access', 'All accessibility settings', '']]},
    {id: 'privacy', title: 'Privacy', icon: 'security-high-symbolic', about: 'Lock, camera, microphone, traces', rows: [
        ['on', 'org.gnome.desktop.screensaver', 'lock-enabled', 'Lock when the screen turns off', 'Your password is needed after that'],
        ['off', PRIVACY, 'disable-camera', 'Apps may use the camera', ''],
        ['off', PRIVACY, 'disable-microphone', 'Apps may use the microphone', ''],
        ['on', 'org.gnome.system.location', 'enabled', 'Apps may ask where you are', ''],
        ['on', PRIVACY, 'remember-recent-files', 'Remember recent files', ''],
        ['on', PRIVACY, 'remove-old-trash-files', 'Empty old files from the trash', ''],
        ['on', PRIVACY, 'remove-old-temp-files', 'Delete old temporary files', ''],
    ], open: [['privacy', 'All privacy settings', '']]},
    {id: 'more', title: 'Apps, printers, accounts', icon: 'view-more-symbolic', about: 'Everything else of the system', rows: [],
        open: [['applications', 'Apps', 'What each app may do, and which one opens your files'], ['printers', 'Printers', ''],
            ['online-accounts', 'Online accounts', 'Mail, calendar and files in the cloud'], ['sharing', 'Sharing', 'Files and media with other devices'],
            ['system users', 'Your account and password', 'Picture, password, other people on this PC'], ['multitasking', 'Windows and workspaces', ''],
            ['search', 'Search', 'What the search looks in'], ['color', 'Screen colour profiles', '']]},
];

const schemas = {};
function settings(id, key) {
    if (!(id in schemas)) schemas[id] = Gio.SettingsSchemaSource.get_default().lookup(id, true) ? new Gio.Settings({schema_id: id}) : null;
    return schemas[id]?.settings_schema.has_key(key) ? schemas[id] : null;
}

function openPanel(row, panel) {
    try {
        Gio.Subprocess.new(['gnome-control-center', ...panel.split(' ')], Gio.SubprocessFlags.STDERR_SILENCE);
    } catch {
        row.subtitle = 'GNOME’s settings are not installed on this PC.';
    }
}

// a switch that lives in a system service, not in a settings file; hidden while the service is not there
function radio(row, [bus, name, path, iface], key, opposite) {
    row.visible = false;
    let mine = false;
    Gio.DBusProxy.new_for_bus(bus === 'system' ? Gio.BusType.SYSTEM : Gio.BusType.SESSION, Gio.DBusProxyFlags.DO_NOT_AUTO_START, null,
        name, path, iface, null, (_o, res) => {
            let proxy;
            try {
                proxy = Gio.DBusProxy.new_for_bus_finish(res);
            } catch {
                return;
            }
            row._proxy = proxy;  // lives as long as its row
            const show = () => {
                const value = proxy.get_cached_property(key)?.unpack();
                // no Bluetooth in this computer: no switch for it
                row.visible = value !== undefined &&
                    !(key.startsWith('Bluetooth') && proxy.get_cached_property('BluetoothHasAirplaneMode')?.unpack() === false);
                mine = true;
                if (value !== undefined) row.active = value !== !!opposite;
                mine = false;
            };
            proxy.connect('g-properties-changed', show);
            proxy.connect('notify::g-name-owner', show);
            row.connect('notify::active', () => {
                if (mine) return;
                proxy.call('org.freedesktop.DBus.Properties.Set', new GLib.Variant('(ssv)', [iface, key, GLib.Variant.new_boolean(row.active !== !!opposite)]),
                    Gio.DBusCallFlags.NONE, 5000, null, (p, r) => {
                        try {
                            p.call_finish(r);
                        } catch {
                            show();
                        }
                    });
            });
            show();
        });
}

function makeRow([kind, where, key, title, subtitle, options, typeKey]) {
    if (kind === 'radio') {
        const row = new Adw.SwitchRow({title, subtitle});
        radio(row, where, key, options);
        return row;
    }
    const set = settings(where, key);
    if (!set) return null;
    if (kind === 'on' || kind === 'off') {
        const row = new Adw.SwitchRow({title, subtitle});
        set.bind(key, row, 'active', kind === 'off' ? Gio.SettingsBindFlags.INVERT_BOOLEAN : Gio.SettingsBindFlags.DEFAULT);
        return row;
    }
    if (kind === 'slide') {
        const [lower, upper, step, digits] = options;
        const type = set.get_value(key).get_type_string();
        const row = new Adw.ActionRow({title, subtitle});
        const slider = new Gtk.Scale({adjustment: new Gtk.Adjustment({lower, upper, step_increment: step, page_increment: step * 2}),
            digits, draw_value: lower >= 0, value_pos: Gtk.PositionType.LEFT, width_request: 240, valign: Gtk.Align.CENTER});
        const read = () => slider.set_value(set.get_value(key).unpack());
        read();
        set.connect(`changed::${key}`, () => Math.abs(slider.get_value() - set.get_value(key).unpack()) > step / 2 && read());
        // saved a moment after the slider stops: a new text size at every step would shake the whole screen
        let timer = 0;
        slider.connect('value-changed', () => {
            if (timer) GLib.source_remove(timer);
            timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 350, () => {
                timer = 0;
                const value = Math.round(slider.get_value() / step) * step;
                if (Math.abs(value - set.get_value(key).unpack()) > step / 10) set.set_value(key, new GLib.Variant(type, type === 'd' ? value : Math.round(value)));
                return GLib.SOURCE_REMOVE;
            });
        });
        row.add_suffix(slider);
        return row;
    }
    // pick one; typeKey: "never" is a second setting there (what happens after that time)
    const type = set.get_value(key).get_type_string();
    const list = typeKey ? [...options, [null, 'Never']] : [...options];
    const now = () => (typeKey && set.get_string(typeKey) === 'nothing' ? null : set.get_value(key).unpack());
    if (!list.some(([v]) => v === now())) list.push([now(), typeof now() === 'number' ? `${Math.round(now() / 60)} minutes` : `${now()}`]);
    const row = new Adw.ComboRow({title, subtitle, model: Gtk.StringList.new(list.map(([, name]) => name))});
    let mine = false;
    const show = () => {
        mine = true;
        const i = list.findIndex(([v]) => v === now());
        if (i >= 0) row.selected = i;
        mine = false;
    };
    show();
    set.connect(`changed::${key}`, show);
    if (typeKey) set.connect(`changed::${typeKey}`, show);
    row.connect('notify::selected', () => {
        const value = list[row.selected]?.[0];
        if (mine || value === undefined || value === now()) return;
        if (value !== null) set.set_value(key, new GLib.Variant(type, value));
        if (typeKey) set.set_string(typeKey, value === null ? 'nothing' : 'suspend');
    });
    return row;
}

export function systemPage(page, extra = null) {
    const widget = new Adw.PreferencesPage();
    const rows = page.rows.map(makeRow).filter(Boolean);
    if (rows.length) {
        const group = new Adw.PreferencesGroup();
        rows.forEach(row => group.add(row));
        widget.add(group);
    }
    const more = new Adw.PreferencesGroup({title: rows.length ? 'More' : ''});
    for (const [panel, title, subtitle] of page.open) {
        const row = new Adw.ActionRow({title, subtitle, activatable: true});
        row.add_suffix(new Gtk.Image({icon_name: 'go-next-symbolic', css_classes: ['dim-label']}));
        row.connect('activated', () => openPanel(row, panel));
        more.add(row);
    }
    if (extra) widget.add(extra);
    widget.add(more);
    return widget;
}

// the words the search in the sidebar looks through
export const wordsOf = page => [page.title, page.about, ...page.rows.flatMap(r => [r[3], r[4]]), ...page.open.flat()].join(' ').toLowerCase();
