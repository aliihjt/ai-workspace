// The parts of the computer's settings that need more than a switch: Wi-Fi networks, Bluetooth devices, speakers, screens, keyboard
// languages, date and place, notifications of each app, the apps that open your files, printers, your account. Each is a list of groups for a
// page of system.js, filled when the page is seen. They talk to the same system services as GNOME's own window
// (NetworkManager, BlueZ, PipeWire, Mutter, timedated, AccountsService), which ask for the password themselves when it is needed.

import Adw from 'gi://Adw?version=1';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

const SYSTEM = Gio.BusType.SYSTEM, SESSION = Gio.BusType.SESSION;
const esc = text => GLib.markup_escape_text(`${text ?? ''}`, -1);
const HOME = GLib.get_home_dir();

// a program, its words: {ok, out}. input: what it reads (a password never stands in its arguments)
export const sh = (argv, input = null) => new Promise(resolve => {
    try {
        const launcher = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_MERGE | (input === null ? 0 : Gio.SubprocessFlags.STDIN_PIPE)});
        launcher.setenv('LC_ALL', 'C.UTF-8', true);
        const proc = launcher.spawnv(argv);
        proc.communicate_utf8_async(input, null, (p, res) => {
            try {
                const [, out] = p.communicate_utf8_finish(res);
                resolve({ok: p.get_successful(), out: out ?? ''});
            } catch (e) {
                resolve({ok: false, out: e.message});
            }
        });
    } catch (e) {
        resolve({ok: false, out: e.message, missing: true});
    }
});

const bus = type => Gio.bus_get_sync(type, null);
const call = (type, name, path, iface, method, args = null, slow = false) => new Promise((resolve, reject) => {
    try {
        bus(type).call(name, path, iface, method, args, null, Gio.DBusCallFlags.ALLOW_INTERACTIVE_AUTHORIZATION, slow ? 90_000 : 8000, null, (b, res) => {
            try {
                resolve(b.call_finish(res).recursiveUnpack());
            } catch (e) {
                Gio.DBusError.strip_remote_error(e);
                reject(e);
            }
        });
    } catch (e) {
        reject(e);
    }
});

// ---- small pieces
const button = (icon, tip, run, classes = ['flat']) => {
    const b = new Gtk.Button({icon_name: icon, tooltip_text: tip, valign: Gtk.Align.CENTER, css_classes: classes});
    b.connect('clicked', () => run(b));
    return b;
};
const wordsButton = (label, tip, run) => {
    const b = new Gtk.Button({label, tooltip_text: tip, valign: Gtk.Align.CENTER});
    b.connect('clicked', () => run(b));
    return b;
};
const row = (title, subtitle, icon, run = null) => {
    const r = new Adw.ActionRow({title: esc(title), subtitle: esc(subtitle), activatable: !!run});
    if (icon) r.add_prefix(new Gtk.Image({icon_name: icon}));
    if (run) r.connect('activated', () => run(r));
    return r;
};
// pick one of [[value, name]]; done(value)
const pick = (title, subtitle, list, now, done, search = false) => {
    const r = new Adw.ComboRow({title: esc(title), subtitle: esc(subtitle), model: Gtk.StringList.new(list.map(o => o[1])), enable_search: search});
    if (search) r.expression = Gtk.PropertyExpression.new(Gtk.StringObject, null, 'string');
    r.selected = Math.max(0, list.findIndex(o => o[0] === now));
    r.connect('notify::selected', () => list[r.selected] && done(list[r.selected][0], r));
    return r;
};
const ask = (from, heading, body, {label = null, secret = false, yes = 'OK', bad = false} = {}) => new Promise(resolve => {
    const dialog = new Adw.AlertDialog({heading, body});
    const entry = label ? (secret ? new Adw.PasswordEntryRow({title: label, activates_default: true}) : new Adw.EntryRow({title: label, activates_default: true})) : null;
    if (entry) {
        const list = new Gtk.ListBox({selection_mode: Gtk.SelectionMode.NONE, css_classes: ['boxed-list']});
        list.append(entry);
        dialog.extra_child = list;
    }
    dialog.add_response('no', 'Cancel');
    dialog.add_response('yes', yes);
    dialog.default_response = 'yes';
    dialog.set_response_appearance('yes', bad ? Adw.ResponseAppearance.DESTRUCTIVE : Adw.ResponseAppearance.SUGGESTED);
    dialog.connect('response', (_d, answer) => resolve(answer === 'yes' ? entry?.text ?? true : null));
    dialog.present(from.get_root());
    entry?.grab_focus();
});

// a group that is filled again: set(rows)
class List {
    constructor(title, description = '') {
        this.group = new Adw.PreferencesGroup({title: esc(title), description: esc(description), visible: false});
        this._rows = [];
    }

    set(rows) {
        this._rows.forEach(r => this.group.remove(r));
        this._rows = rows;
        rows.forEach(r => this.group.add(r));
        this.group.visible = rows.length > 0;
    }
}

// what follows the page being seen, for lists that may be empty (an empty list is not seen itself)
class Hook {
    constructor() { this.signals = {map: [], unmap: []}; }
    connect(signal, run) { this.signals[signal].push(run); }
}
// the groups on the page, and the hooks tied to it
export function addPanels(page, groups) {
    for (const g of groups) {
        if (!(g instanceof Hook)) page.add(g);
        else for (const [signal, runs] of Object.entries(g.signals)) runs.forEach(run => page.connect(signal, run));
    }
}

// fill now, each time the page is seen, and every few seconds while it is (seconds = 0: not)
const watch = (widget, fill, seconds = 0) => {
    let timer = 0;
    widget.connect('map', () => {
        fill();
        if (seconds && !timer) {
            timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, seconds, () => {
                fill();
                return GLib.SOURCE_CONTINUE;
            });
        }
    });
    widget.connect('unmap', () => {
        if (timer) GLib.source_remove(timer);
        timer = 0;
    });
};

// ------------------------------------------------------------------ Wi-Fi, VPN, proxy
// nmcli -t writes a:b\:c:d
const cells = line => line.split(/(?<!\\):/).map(c => c.replace(/\\(.)/g, '$1'));

function network() {
    const top = new Adw.PreferencesGroup({visible: false}), anchor = new Hook(), nets = new List('Wi-Fi networks'), wired = new List('Cable, VPN and phone');
    const said = row('', '', 'dialog-information-symbolic');
    top.add(said);
    const say = (title, about = '') => {
        said.title = esc(title);
        said.subtitle = esc(about);
        top.visible = !!title;
    };
    let busy = false, known = new Map();
    const act = async (words, argv, input) => {
        busy = true;
        say(words);
        const got = await sh(argv, input);
        busy = false;
        say(got.ok ? '' : 'That didn’t work', got.ok ? '' : /secrets|802-11-wireless-security|psk|password/i.test(got.out) ? 'Most likely the password is not right.' : got.out.trim().split('\n').pop().replace(/^Error: /, ''));
        fill();
        return got.ok;
    };
    const join = async ({ssid, secure, enterprise}) => {
        if (known.has(ssid)) {
            await act(`Connecting to ${ssid}…`, ['nmcli', 'connection', 'up', 'uuid', known.get(ssid)]);
            return;
        }
        if (enterprise) {
            openGnome('wifi');
            return;
        }
        let password = null;
        if (secure && !(password = await ask(proxy, ssid, 'The password of this Wi-Fi network.', {label: 'Password', secret: true, yes: 'Connect'}))) return;
        const ok = await act(`Connecting to ${ssid}…`, ['nmcli', '--ask', 'device', 'wifi', 'connect', ssid], secure ? `${password}\n` : '');
        if (!ok) {  // a wrong password is not kept
            const made = (await sh(['nmcli', '-t', '-f', 'NAME,UUID', 'connection'])).out.split('\n').map(cells).find(c => c[0] === ssid && !known.has(ssid));
            if (made) await sh(['nmcli', 'connection', 'delete', 'uuid', made[1]]);
        }
    };
    async function fill() {
        if (busy) return;
        const [wifi, all] = await Promise.all([sh(['nmcli', '-t', '-f', 'IN-USE,SSID,SIGNAL,SECURITY', 'device', 'wifi', 'list', '--rescan', 'auto']), sh(['nmcli', '-t', '-f', 'NAME,UUID,TYPE,ACTIVE', 'connection'])]);
        if (busy) return;
        if (all.missing) {
            say('NetworkManager is not on this PC');
            return;
        }
        const saved = all.out.split('\n').filter(Boolean).map(cells);
        known = new Map(saved.filter(c => c[2] === '802-11-wireless').map(c => [c[0], c[1]]));
        const best = new Map();
        for (const [use, ssid, signal, security] of (wifi.ok ? wifi.out : '').split('\n').filter(Boolean).map(cells)) {
            const one = {ssid, on: use === '*', signal: Number(signal), secure: !!security && security !== '--', enterprise: /802\.1X/.test(security ?? '')};
            if (ssid && (!best.has(ssid) || one.on || (!best.get(ssid).on && one.signal > best.get(ssid).signal))) best.set(ssid, one);
        }
        nets.set([...best.values()].sort((a, b) => b.on - a.on || known.has(b.ssid) - known.has(a.ssid) || b.signal - a.signal).slice(0, 25).map(n => {
            const level = n.signal > 75 ? 'excellent' : n.signal > 50 ? 'good' : n.signal > 25 ? 'ok' : 'weak';
            const r = row(n.ssid, [n.on && 'Connected', !n.on && known.has(n.ssid) && 'Saved', !n.secure && 'Open: others can read along'].filter(Boolean).join(', '), `network-wireless-signal-${level}-symbolic`, n.on ? null : () => join(n));
            if (n.secure) r.add_suffix(new Gtk.Image({icon_name: 'network-wireless-encrypted-symbolic', css_classes: ['dim-label'], tooltip_text: 'It has a password'}));
            if (n.on) r.add_suffix(wordsButton('Disconnect', 'Leave this network', () => act('Disconnecting…', ['nmcli', 'connection', 'down', 'uuid', known.get(n.ssid) ?? n.ssid])));
            if (known.has(n.ssid)) {
                r.add_suffix(button('user-trash-symbolic', 'Forget this network and its password', async () => {
                    if (await ask(proxy, `Forget ${n.ssid}?`, 'You need its password to connect again.', {yes: 'Forget', bad: true})) act('Forgetting it…', ['nmcli', 'connection', 'delete', 'uuid', known.get(n.ssid)]);
                }));
            }
            return r;
        }));
        const others = saved.filter(c => ['802-3-ethernet', 'vpn', 'wireguard', 'bluetooth', 'gsm'].includes(c[2])).map(([name, uuid, type, active]) => {
            const r = new Adw.SwitchRow({title: esc(name), subtitle: {'802-3-ethernet': 'Cable', vpn: 'VPN', wireguard: 'VPN (WireGuard)', bluetooth: 'Internet of a phone', gsm: 'Mobile internet'}[type], active: active === 'yes'});
            r.connect('notify::active', () => act(r.active ? 'Connecting…' : 'Disconnecting…', ['nmcli', 'connection', r.active ? 'up' : 'down', 'uuid', uuid]));
            if (type === 'vpn' || type === 'wireguard') {
                r.add_suffix(button('user-trash-symbolic', 'Remove this VPN', async () => {
                    if (await ask(proxy, `Remove ${name}?`, 'You need its file to add it again.', {yes: 'Remove', bad: true})) act('Removing it…', ['nmcli', 'connection', 'delete', 'uuid', uuid]);
                }));
            }
            return r;
        });
        const add = row('Add a VPN from a file', 'A .conf (WireGuard) or .ovpn (OpenVPN) file', 'list-add-symbolic', () => new Gtk.FileDialog({title: 'VPN file'}).open(proxy.get_root(), null, (d, res) => {
            try {
                const path = d.open_finish(res).get_path();
                act('Adding it…', ['nmcli', 'connection', 'import', 'type', /\.ovpn$/i.test(path) ? 'openvpn' : 'wireguard', 'file', path]);
            } catch {}
        }));
        wired.set([...others, add]);
    }
    watch(anchor, fill, 12);
    // proxy
    const proxy = new Adw.PreferencesGroup({title: 'Proxy', description: 'For programs that open the internet through another address, like a VPN app on this PC.'});
    const main = new Gio.Settings({schema_id: 'org.gnome.system.proxy'}), socks = new Gio.Settings({schema_id: 'org.gnome.system.proxy.socks'}), web = ['http', 'https'].map(k => new Gio.Settings({schema_id: `org.gnome.system.proxy.${k}`}));
    const host = new Adw.EntryRow({title: 'Address, like 127.0.0.1:2080', show_apply_button: true, text: socks.get_string('host') ? `${socks.get_string('host')}:${socks.get_int('port')}` : web[0].get_string('host') ? `${web[0].get_string('host')}:${web[0].get_int('port')}` : ''});
    const mode = main.get_string('mode') === 'none' ? 'off' : main.get_string('mode') === 'auto' ? 'auto' : socks.get_string('host') ? 'socks' : 'http';
    let kind = mode;
    const save = () => {
        const [, name, port] = host.text.trim().match(/^(.+):(\d{1,5})$/) ?? [];
        host.visible = kind === 'socks' || kind === 'http';
        if (kind === 'off' || kind === 'auto') {
            main.set_string('mode', kind === 'off' ? 'none' : 'auto');
            return;
        }
        if (!name || Number(port) > 65535) return;
        for (const s of [socks, ...web]) {
            const mine = (s === socks) === (kind === 'socks');
            s.set_string('host', mine ? name : '');
            s.set_int('port', mine ? Number(port) : 0);
        }
        main.set_string('mode', 'manual');
    };
    const list = [['off', 'Off'], ['socks', 'SOCKS'], ['http', 'HTTP'], ...mode === 'auto' ? [['auto', 'Automatic (a file)']] : []];
    proxy.add(pick('Proxy', '', list, mode, v => {
        kind = v;
        save();
    }));
    host.visible = mode === 'socks' || mode === 'http';
    host.connect('apply', save);
    proxy.add(host);
    return [anchor, top, nets.group, wired.group, proxy, bluetooth()].flat();
}

// ------------------------------------------------------------------ Bluetooth: BlueZ, with our own agent for the codes
const AGENT = `<node><interface name="org.bluez.Agent1"><method name="Release"/><method name="Cancel"/>
<method name="RequestPinCode"><arg type="o" direction="in"/><arg type="s" direction="out"/></method>
<method name="DisplayPinCode"><arg type="o" direction="in"/><arg type="s" direction="in"/></method>
<method name="RequestPasskey"><arg type="o" direction="in"/><arg type="u" direction="out"/></method>
<method name="DisplayPasskey"><arg type="o" direction="in"/><arg type="u" direction="in"/><arg type="q" direction="in"/></method>
<method name="RequestConfirmation"><arg type="o" direction="in"/><arg type="u" direction="in"/></method>
<method name="RequestAuthorization"><arg type="o" direction="in"/></method>
<method name="AuthorizeService"><arg type="o" direction="in"/><arg type="s" direction="in"/></method></interface></node>`;

function bluetooth() {
    const here = new List('Bluetooth devices'), found = new List('Found near you', 'Turn on pairing on the device. For an iPhone use Settings › Phone.');
    const AT = '/org/aiworkspace/SettingsAgent', bluez = (path, iface, method, args, slow) => call(SYSTEM, 'org.bluez', path, `org.bluez.${iface}`, method, args, slow);
    let adapter = null, looking = false, note = '', agent = null, waiting = new Set();
    const pair = async path => {
        waiting.add(path);
        fill();
        try {
            if (!agent) {
                agent = Gio.DBusExportedObject.wrapJSObject(AGENT, {
                    Release() {}, Cancel() {}, RequestPinCode: () => '0000', RequestPasskey: () => 0,
                    DisplayPinCode: (_d, code) => ((note = `Type ${code} on the device, then Enter.`), fill()),
                    DisplayPasskey: (_d, code) => ((note = `Type ${String(code).padStart(6, '0')} on the device, then Enter.`), fill()),
                    async RequestConfirmationAsync([, code], invocation) {
                        if (await ask(here.group, 'Is it the same number?', `${String(code).padStart(6, '0')} should be on the device too.`, {yes: 'Yes, connect'})) invocation.return_value(null);
                        else invocation.return_dbus_error('org.bluez.Error.Rejected', 'no');
                    },
                    async RequestAuthorizationAsync(_a, invocation) {
                        if (await ask(here.group, 'Connect this device?', '', {yes: 'Connect'})) invocation.return_value(null);
                        else invocation.return_dbus_error('org.bluez.Error.Rejected', 'no');
                    },
                    AuthorizeService() {},
                });
                agent.export(bus(SYSTEM), AT);
                await bluez('/org/bluez', 'AgentManager1', 'RegisterAgent', new GLib.Variant('(os)', [AT, 'KeyboardDisplay']));
            }
            await bluez(path, 'Device1', 'Pair', null, true);
            await call(SYSTEM, 'org.bluez', path, 'org.freedesktop.DBus.Properties', 'Set', new GLib.Variant('(ssv)', ['org.bluez.Device1', 'Trusted', GLib.Variant.new_boolean(true)]));
            note = '';
            await bluez(path, 'Device1', 'Connect', null, true);
        } catch (e) {
            note = /AlreadyExists/.test(e.message) ? '' : `That didn’t work. Bring the device closer, turn pairing on again and try once more. (${e.message})`;
        }
        waiting.delete(path);
        fill();
    };
    const link = async (path, on) => {
        waiting.add(path);
        fill();
        note = '';
        await bluez(path, 'Device1', on ? 'Connect' : 'Disconnect', null, true).catch(() => (note = 'It did not answer. Is it on, and near this PC?'));
        waiting.delete(path);
        fill();
    };
    async function fill() {
        let objects = {};
        try {
            [objects] = await call(SYSTEM, 'org.bluez', '/', 'org.freedesktop.DBus.ObjectManager', 'GetManagedObjects');
        } catch {}
        adapter = Object.keys(objects).find(p => objects[p]['org.bluez.Adapter1']) ?? null;
        const on = adapter && objects[adapter]['org.bluez.Adapter1'].Powered;
        looking = !!on && objects[adapter]['org.bluez.Adapter1'].Discovering;
        const devices = Object.entries(objects).filter(([, o]) => o['org.bluez.Device1']).map(([path, o]) => ({path, ...o['org.bluez.Device1'], battery: o['org.bluez.Battery1']?.Percentage}));
        here.set(!on ? [] : [...note ? [row(note, '', 'dialog-information-symbolic')] : [], ...devices.filter(d => d.Paired).sort((a, b) => b.Connected - a.Connected).map(d => {
            const r = row(d.Alias, waiting.has(d.path) ? 'One moment…' : [d.Connected ? 'Connected' : 'Not connected', d.battery !== undefined && `battery ${d.battery}%`].filter(Boolean).join(', '), `${d.Icon ?? 'bluetooth-active'}-symbolic`);
            r.add_suffix(wordsButton(d.Connected ? 'Disconnect' : 'Connect', '', () => link(d.path, !d.Connected)));
            r.add_suffix(button('user-trash-symbolic', 'Forget this device', async () => {
                if (await ask(here.group, `Forget ${d.Alias}?`, 'You have to pair it again to use it.', {yes: 'Forget', bad: true})) await bluez(adapter, 'Adapter1', 'RemoveDevice', new GLib.Variant('(o)', [d.path])).catch(() => {});
                fill();
            }));
            return r;
        }), row(looking ? 'Looking for devices…' : 'Add a device', looking ? 'Click to stop' : 'Headphones, speakers, keyboards, mice', 'list-add-symbolic', async () => {
            await bluez(adapter, 'Adapter1', looking ? 'StopDiscovery' : 'StartDiscovery').catch(() => {});
            fill();
        })]);
        found.set(looking || waiting.size ? devices.filter(d => !d.Paired && d.Name).sort((a, b) => (b.RSSI ?? -200) - (a.RSSI ?? -200)).slice(0, 20).map(d => {
            const r = row(d.Alias, waiting.has(d.path) ? 'Connecting…' : '', `${d.Icon ?? 'bluetooth-active'}-symbolic`);
            r.add_suffix(wordsButton('Connect', '', () => pair(d.path)));
            return r;
        }) : []);
    }
    const holder = here.group;
    const anchor = new Hook();
    watch(anchor, fill, 4);
    anchor.connect('unmap', () => looking && bluez(adapter, 'Adapter1', 'StopDiscovery').catch(() => {}));
    return [anchor, holder, found.group];
}

// ------------------------------------------------------------------ sound: PipeWire through pactl
function sound() {
    const out = new Adw.PreferencesGroup({title: 'Speakers and headphones'}), mic = new Adw.PreferencesGroup({title: 'Microphone'});
    const made = {};
    let mine = false;
    for (const [group, kind, plural, name] of [[out, 'sink', 'sinks', 'Sound comes from'], [mic, 'source', 'sources', 'Microphone']]) {
        const choose = new Adw.ComboRow({title: name});
        const level = new Gtk.Scale({adjustment: new Gtk.Adjustment({lower: 0, upper: 100, step_increment: 5}), draw_value: true, digits: 0, value_pos: Gtk.PositionType.LEFT, width_request: 240, valign: Gtk.Align.CENTER});
        const mute = new Gtk.ToggleButton({icon_name: kind === 'sink' ? 'audio-volume-muted-symbolic' : 'microphone-disabled-symbolic', valign: Gtk.Align.CENTER, css_classes: ['flat'], tooltip_text: 'Mute'});
        const loud = new Adw.ActionRow({title: 'Volume'});
        loud.add_suffix(level);
        loud.add_suffix(mute);
        choose.connect('notify::selected', () => {
            const picked = made[kind]?.list[choose.selected];
            if (mine || !picked) return;
            sh(['pactl', `set-default-${kind}`, picked.name]).then(() => (picked.port ? sh(['pactl', `set-${kind}-port`, picked.name, picked.port]) : null)).then(fill);
        });
        level.connect('value-changed', () => !mine && sh(['pactl', `set-${kind}-volume`, `@DEFAULT_${kind.toUpperCase()}@`, `${Math.round(level.get_value())}%`]));
        mute.connect('toggled', () => !mine && sh(['pactl', `set-${kind}-mute`, `@DEFAULT_${kind.toUpperCase()}@`, mute.active ? '1' : '0']));
        group.add(choose);
        group.add(loud);
        made[kind] = {choose, level, mute, plural, group, list: [], shape: ''};
    }
    const test = row('Test them', 'A short sound', 'media-playback-start-symbolic', () => sh(['/usr/bin/python3', '-c', `import math,struct,subprocess
r=48000;d=b"".join(struct.pack("<hh",*( (int(9000*math.sin(2*math.pi*(523 if i<r//2 else 659)*i/r)*min(1,(i%(r//2))/900,(r//2-i%(r//2))/9000)) if (side==0)==(i<r//2) else 0) for side in (0,1))) for i in range(r))
subprocess.run(["paplay","--raw","--rate=48000","--channels=2","--format=s16le"],input=d)`]));
    test.subtitle = 'First left, then right';
    out.add(test);
    async function fill() {
        const info = await sh(['pactl', '-f', 'json', 'info']);
        let base = {};
        try {
            base = JSON.parse(info.out);
        } catch {}
        for (const [kind, m] of [['sink', made.sink], ['source', made.source]]) {
            let all = [];
            try {
                all = JSON.parse((await sh(['pactl', '-f', 'json', 'list', m.plural])).out).filter(s => !s.name.endsWith('.monitor'));
            } catch {}
            // one line for each thing you can plug in, and none for what is not plugged in
            const list = all.flatMap(s => {
                const ports = (s.ports ?? []).filter(p => p.availability !== 'not available');
                return ports.length ? ports.map(p => ({name: s.name, port: p.name, words: `${p.description}, ${s.description}`, now: s.active_port === p.name, of: s})) : [{name: s.name, words: s.description, now: true, of: s}];
            });
            m.group.visible = list.length > 0;
            const shape = JSON.stringify(list.map(l => l.words));
            mine = true;
            if (shape !== m.shape) {
                m.shape = shape;
                m.choose.model = Gtk.StringList.new(list.map(l => l.words));
            }
            m.list = list;
            const now = list.findIndex(l => l.name === base[`default_${kind}_name`] && l.now);
            if (now >= 0) {
                m.choose.selected = now;
                const volume = parseInt(Object.values(list[now].of.volume ?? {})[0]?.value_percent ?? '0', 10);
                if (Math.abs(m.level.get_value() - volume) >= 1) m.level.set_value(volume);
                m.mute.active = list[now].of.mute;
            }
            mine = false;
        }
    }
    const anchor = new Hook();
    watch(anchor, fill, 3);
    return [anchor, out, mic];
}

// ------------------------------------------------------------------ screens: Mutter
function display() {
    const list = new List('Screens', 'After a change the desktop asks if you want to keep it, and goes back by itself if you say nothing.');
    const MUTTER = ['org.gnome.Mutter.DisplayConfig', '/org/gnome/Mutter/DisplayConfig', 'org.gnome.Mutter.DisplayConfig'];
    const anchor = new Hook();
    const TURN = [[0, 'Normal'], [1, 'Turned left'], [2, 'Upside down'], [3, 'Turned right']];
    async function fill() {
        let state;
        try {
            state = await call(SESSION, ...MUTTER, 'GetCurrentState');
        } catch {
            return;
        }
        const [serial, monitors, logical, props] = state;
        const screens = monitors.map(([[connector, vendor, product, number], modes, about]) => {
            const at = logical.find(l => l[5].some(m => m[0] === connector)), now = modes.find(m => m[6]['is-current']) ?? modes.find(m => m[6]['is-preferred']) ?? modes[0];
            return {connector, name: about['display-name'] ?? `${vendor} ${product} ${number}`, modes, on: !!at, x: at?.[0] ?? 1e9, y: at?.[1] ?? 0, scale: at?.[2] ?? now[4], turn: at?.[3] ?? 0, main: at?.[4] ?? false, mode: now};
        }).sort((a, b) => a.x - b.x || a.y - b.y);
        const apply = async () => {
            const on = screens.filter(s => s.on);
            if (!on.some(s => s.main)) on[0].main = true;
            let x = 0;
            const places = on.map(s => {
                const size = s.turn % 2 ? s.mode[2] : s.mode[1], k = props['layout-mode'] === 2 ? 1 : s.scale;
                const place = [x, 0, s.scale, s.turn, s.main, [[s.connector, s.mode[0], {}]]];
                x += Math.round(size / k);
                return place;
            });
            try {
                await call(SESSION, ...MUTTER, 'ApplyMonitorsConfig', new GLib.Variant('(uua(iiduba(ssa{sv}))a{sv})', [serial, 2, places, props['layout-mode'] ? {'layout-mode': new GLib.Variant('u', props['layout-mode'])} : {}]));
            } catch (e) {
                list.group.description = esc(`That is not possible here: ${e.message}`);
            }
            GLib.timeout_add(GLib.PRIORITY_DEFAULT, 600, () => {
                fill();
                return GLib.SOURCE_REMOVE;
            });
        };
        const rows = screens.map((s, i) => {
            const r = new Adw.ExpanderRow({title: esc(s.name), subtitle: s.on ? `${s.mode[1]} × ${s.mode[2]}, ${Math.round(s.mode[3])} Hz${s.main && screens.length > 1 ? ', main screen' : ''}` : 'Off', expanded: screens.length === 1});
            r.add_prefix(new Gtk.Image({icon_name: 'video-display-symbolic'}));
            const sizes = [...new Map(s.modes.map(m => [`${m[1]} × ${m[2]}`, `${m[1]} × ${m[2]}`])).entries()], size = `${s.mode[1]} × ${s.mode[2]}`;
            const same = s.modes.filter(m => `${m[1]} × ${m[2]}` === size);
            r.add_row(pick('Resolution', '', sizes, size, v => {
                s.mode = s.modes.filter(m => `${m[1]} × ${m[2]}` === v).sort((a, b) => b[3] - a[3])[0];
                if (!s.mode[5].some(k => Math.abs(k - s.scale) < 0.01)) s.scale = s.mode[4];
                apply();
            }));
            if (same.length > 1) {
                r.add_row(pick('Pictures a second', 'More is smoother', same.map(m => [m[0], `${m[3].toFixed(2)} Hz`]), s.mode[0], v => {
                    s.mode = s.modes.find(m => m[0] === v);
                    apply();
                }));
            }
            const near = s.mode[5].reduce((a, b) => (Math.abs(b - s.scale) < Math.abs(a - s.scale) ? b : a), s.mode[5][0] ?? 1);
            if (s.mode[5].length > 1) {
                r.add_row(pick('Size of everything', '', s.mode[5].map(k => [k, `${Math.round(k * 100)}%`]), near, v => {
                    s.scale = v;
                    apply();
                }));
            }
            r.add_row(pick('Direction', '', TURN, s.turn, v => {
                s.turn = v;
                apply();
            }));
            if (screens.length > 1) {
                if (s.on && !s.main) {
                    r.add_row(row('Make it the main screen', 'The top bar and the dock go there', 'starred-symbolic', () => {
                        screens.forEach(o => (o.main = o === s));
                        apply();
                    }));
                }
                if (s.on && i > 0) {
                    r.add_row(row('Move it to the left', `It is now to the right of ${screens[i - 1].name}`, 'go-previous-symbolic', () => {
                        screens.splice(i, 1);
                        screens.splice(i - 1, 0, s);
                        apply();
                    }));
                }
                if (!s.on || screens.filter(o => o.on).length > 1) {
                    r.add_row(row(s.on ? 'Turn this screen off' : 'Turn this screen on', '', 'system-shutdown-symbolic', () => {
                        s.on = !s.on;
                        if (!s.on) s.main = false;
                        apply();
                    }));
                }
            }
            return r;
        });
        list.set(rows);
    }
    watch(anchor, fill);
    return [anchor, list.group];
}

// ------------------------------------------------------------------ keyboard languages
function keyboard() {
    const list = new List('Keyboard languages', 'The first one is used when the PC starts. Change between them with the button in the top bar.');
    const set = new Gio.Settings({schema_id: 'org.gnome.desktop.input-sources'});
    const all = [];
    const more = import('gi://GnomeDesktop?version=4.0').then(({default: GnomeDesktop}) => {
        const info = new GnomeDesktop.XkbInfo();
        for (const id of info.get_all_layouts()) {
            const [ok, name] = info.get_layout_info(id);
            if (ok) all.push([id, name]);
        }
        all.sort((a, b) => a[1].localeCompare(b[1]));
    }).catch(() => {});
    const read = () => set.get_value('sources').deepUnpack();
    const save = sources => set.set_value('sources', new GLib.Variant('a(ss)', sources));
    const fill = () => {
        const now = read(), rows = now.map(([type, id], i) => {
            const r = row(all.find(a => a[0] === id)?.[1] ?? id, type === 'xkb' ? '' : 'Input method', 'input-keyboard-symbolic');
            if (i) {
                r.add_suffix(button('go-up-symbolic', 'Earlier in the list', () => {
                    now.splice(i, 1);
                    now.splice(i - 1, 0, [type, id]);
                    save(now);
                }));
            }
            if (now.length > 1) r.add_suffix(button('user-trash-symbolic', 'Remove it', () => save(now.filter((_n, n) => n !== i))));
            return r;
        });
        if (all.length) {
            const add = pick('Add a language', 'Type to search', [['', 'Choose…'], ...all.filter(a => !now.some(n => n[1] === a[0]))], '', id => id && save([...now, ['xkb', id]]), true);
            rows.push(add);
        }
        list.set(rows);
    };
    set.connect('changed::sources', fill);
    more.then(fill);
    list.group._keep = set;
    return [list.group];
}

// ------------------------------------------------------------------ date, time zone, language, formats
const TIMED = ['org.freedesktop.timedate1', '/org/freedesktop/timedate1'];
const get = (type, name, path, iface, key) => call(type, name, path, 'org.freedesktop.DBus.Properties', 'Get', new GLib.Variant('(ss)', [iface, key])).then(r => r[0]);

function time() {
    const list = new List('Date and time zone');
    const anchor = new Hook();
    let filled = false;
    watch(anchor, async () => {
        if (filled) return;
        try {
            const [zone, auto] = await Promise.all([get(SYSTEM, ...TIMED, TIMED[0], 'Timezone'), get(SYSTEM, ...TIMED, TIMED[0], 'NTP')]);
            const zones = (await sh(['timedatectl', 'list-timezones'])).out.split('\n').filter(z => z.includes('/'));
            filled = true;
            if (!zones.includes(zone)) zones.unshift(zone);
            const set = (method, args, r, back) => call(SYSTEM, ...TIMED, TIMED[0], method, args, true).catch(e => {
                r.subtitle = esc(e.message);
                back?.();
            });
            const ntp = new Adw.SwitchRow({title: 'Set the time by itself', subtitle: 'From the internet', active: auto});
            ntp.connect('notify::active', () => set('SetNTP', new GLib.Variant('(bb)', [ntp.active, true]), ntp));
            const own = new Adw.EntryRow({title: 'Or set it yourself, like 2026-12-25 14:30', show_apply_button: true});
            own.connect('apply', () => {
                const [, y, mo, d, h, mi] = (own.text.match(/^(\d{4})-(\d\d?)-(\d\d?) (\d\d?):(\d\d)$/) ?? []).map(Number);
                const when = y ? GLib.DateTime.new_local(y, mo, d, h, mi, 0) : null;
                if (when) set('SetTime', new GLib.Variant('(xbb)', [when.to_unix() * 1_000_000, false, true]), ntp);
                else ntp.subtitle = 'Write it like 2026-12-25 14:30.';
            });
            ntp.bind_property('active', own, 'visible', 6);  // SYNC_CREATE | INVERT_BOOLEAN
            list.set([pick('Time zone', 'Type to search', zones.map(z => [z, z.replace(/_/g, ' ')]), zone, (z, r) => set('SetTimezone', new GLib.Variant('(sb)', [z, true]), r), true), ntp, own]);
        } catch {}
    });
    return [anchor, list.group];
}

const ACCOUNTS = ['org.freedesktop.Accounts', '/org/freedesktop/Accounts'];
const me = () => call(SYSTEM, ...ACCOUNTS, ACCOUNTS[0], 'FindUserByName', new GLib.Variant('(s)', [GLib.get_user_name()])).then(r => r[0]);
const user = (path, method, args) => call(SYSTEM, ACCOUNTS[0], path, 'org.freedesktop.Accounts.User', method, args, true);

function language() {
    const list = new List('Language and formats', 'Of the system and its apps. Everything of 4lii OS is in English.');
    const anchor = new Hook();
    let filled = false;
    watch(anchor, async () => {
        if (filled) return;
        const {default: GnomeDesktop} = await import('gi://GnomeDesktop?version=4.0').catch(() => ({}));
        const have = (await sh(['locale', '-a'])).out.split('\n').filter(l => /^[a-z]{2,3}_[A-Z]{2}\.utf-?8$/i.test(l)).map(l => l.replace(/\.utf8$/i, '.UTF-8'));
        if (!have.length) return;
        filled = true;
        const name = (l, country) => (country ? GnomeDesktop?.get_country_from_locale(l, null) : GnomeDesktop?.get_language_from_locale(l, null)) ?? l;
        const path = await me().catch(() => null), now = path ? await get(SYSTEM, ACCOUNTS[0], path, 'org.freedesktop.Accounts.User', 'Language').catch(() => '') : '';
        const region = new Gio.Settings({schema_id: 'org.gnome.system.locale'});
        const rows = [];
        const lang = now || GLib.getenv('LANG') || have[0];
        if (path) {
            rows.push(pick('Language', 'After you log out and in', [...have.includes(lang) ? [] : [[lang, name(lang)]], ...have.map(l => [l, name(l)])], lang,
                (l, r) => user(path, 'SetLanguage', new GLib.Variant('(s)', [l])).catch(e => (r.subtitle = esc(e.message)))));
        }
        rows.push(pick('Dates and numbers', 'Like in…', [['', 'The same as the language'], ...have.map(l => [l, name(l, true)])], region.get_string('region'), l => region.set_string('region', l)));
        if (GLib.find_program_in_path('gnome-language-selector')) rows.push(row('Add a language to the system', 'It is loaded from Ubuntu’s servers', 'list-add-symbolic', () => sh(['gnome-language-selector'])));
        list.group._keep = region;
        list.set(rows);
    });
    return [anchor, list.group];
}

// ------------------------------------------------------------------ notifications of each app
function notify() {
    const list = new List('Each app', 'Off: this app shows nothing any more.');
    const main = new Gio.Settings({schema_id: 'org.gnome.desktop.notifications'}), anchor = new Hook();
    watch(anchor, () => list.set(main.get_strv('application-children').map(id => {
        const s = Gio.Settings.new_with_path('org.gnome.desktop.notifications.application', `/org/gnome/desktop/notifications/application/${id}/`);
        const app = Gio.DesktopAppInfo.new(s.get_string('application-id') || `${id}.desktop`);
        if (!app || app.get_nodisplay()) return null;
        const r = new Adw.SwitchRow({title: esc(app.get_display_name())});
        r.add_prefix(new Gtk.Image({gicon: app.get_icon() ?? new Gio.ThemedIcon({name: 'application-x-executable'}), pixel_size: 28}));
        s.bind('enable', r, 'active', Gio.SettingsBindFlags.DEFAULT);
        r._keep = s;
        return r;
    }).filter(Boolean).sort((a, b) => a.title.localeCompare(b.title))));
    return [anchor, list.group];
}

// ------------------------------------------------------------------ power: the profile
function power() {
    const list = new List('Speed or battery'), anchor = new Hook();
    const AT = ['net.hadess.PowerProfiles', '/net/hadess/PowerProfiles'], NAMES = {'power-saver': 'Save power', balanced: 'Balanced', performance: 'Fast'};
    watch(anchor, async () => {
        try {
            const [now, all] = await Promise.all([get(SYSTEM, ...AT, AT[0], 'ActiveProfile'), get(SYSTEM, ...AT, AT[0], 'Profiles')]);
            list.set([pick('This PC is', 'Fast needs more power and is warmer', all.map(p => [p.Profile, NAMES[p.Profile] ?? p.Profile]).reverse(), now,
                v => call(SYSTEM, ...AT, 'org.freedesktop.DBus.Properties', 'Set', new GLib.Variant('(ssv)', [AT[0], 'ActiveProfile', new GLib.Variant('s', v)])).catch(() => {}))]);
        } catch {}
    });
    return [anchor, list.group];
}

// ------------------------------------------------------------------ apps, printers
const OPENS = [['Web pages', ['x-scheme-handler/http', 'x-scheme-handler/https', 'text/html']], ['Mail', ['x-scheme-handler/mailto']], ['Photos', ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/bmp', 'image/tiff']],
    ['Videos', ['video/mp4', 'video/x-matroska', 'video/webm', 'video/quicktime', 'video/x-msvideo']], ['Music', ['audio/mpeg', 'audio/x-vorbis+ogg', 'audio/flac', 'audio/mp4', 'audio/x-wav']], ['PDFs', ['application/pdf']],
    ['Text files', ['text/plain']], ['Calendar files', ['text/calendar']]];

function apps() {
    const opens = new List('Which app opens your files'), printers = new List('Printers', 'Most printers in your network come by themselves.'), anchor = new Hook();
    watch(anchor, async () => {
        opens.set(OPENS.map(([name, types]) => {
            const can = Gio.AppInfo.get_all_for_type(types[0]), now = Gio.AppInfo.get_default_for_type(types[0], false);
            if (!can.length) return null;
            return pick(name, '', can.map(a => [a.get_id(), a.get_display_name()]), now?.get_id(), id => {
                const app = can.find(a => a.get_id() === id);
                for (const type of types) {
                    try {
                        app.set_as_default_for_type(type);
                    } catch {}
                }
            });
        }).filter(Boolean));
        const [some, first] = await Promise.all([sh(['lpstat', '-e']), sh(['lpstat', '-d'])]);
        const names = some.ok ? some.out.split('\n').map(n => n.trim()).filter(n => /^[^\s:]+$/.test(n)) : [], best = first.out.match(/destination: (\S+)/)?.[1];
        printers.set([...names.map(n => {
            const r = row(n.replace(/_+/g, ' '), n === best ? 'Used first' : '', 'printer-symbolic');
            if (n !== best) r.add_suffix(wordsButton('Use first', 'Apps choose this printer by themselves', () => sh(['lpoptions', '-d', n]).then(() => (r.subtitle = 'Used first'))));
            return r;
        }), row('Add a printer', 'One that did not come by itself', 'list-add-symbolic', () => openGnome('printers'))]);
    });
    return [anchor, opens.group, printers.group, account()].flat();
}

// ------------------------------------------------------------------ your account
function account() {
    const group = new Adw.PreferencesGroup({title: 'You'}), picture = new Adw.Avatar({size: 56, text: GLib.get_real_name(), show_initials: true, margin_top: 6, margin_bottom: 6});
    const name = new Adw.EntryRow({title: 'Your name', show_apply_button: true, text: GLib.get_real_name() === 'Unknown' ? '' : GLib.get_real_name()});
    name.add_prefix(picture);
    let path = null;
    const show = async () => {
        try {
            path ??= await me();
            const file = await get(SYSTEM, ACCOUNTS[0], path, 'org.freedesktop.Accounts.User', 'IconFile');
            if (file && GLib.file_test(file, GLib.FileTest.EXISTS)) {
                const {default: Gdk} = await import('gi://Gdk?version=4.0');
                picture.custom_image = Gdk.Texture.new_from_filename(file);
            }
        } catch {
            group.visible = !!path;
        }
    };
    name.connect('apply', () => path && user(path, 'SetRealName', new GLib.Variant('(s)', [name.text.trim()])).then(() => (picture.text = name.text)).catch(() => {}));
    name.add_suffix(button('document-open-symbolic', 'Choose your picture', () => new Gtk.FileDialog({title: 'Your picture', default_filter: new Gtk.FileFilter({mime_types: ['image/png', 'image/jpeg'], name: 'Pictures'})}).open(group.get_root(), null, async (d, res) => {
        try {
            const from = d.open_finish(res).get_path(), {default: GdkPixbuf} = await import('gi://GdkPixbuf');
            const p = GdkPixbuf.Pixbuf.new_from_file_at_scale(from, 512, 512, true), small = GLib.build_filenamev([HOME, '.face']);
            p.savev(small, 'png', [], []);
            if (path) await user(path, 'SetIconFile', new GLib.Variant('(s)', [small]));
            show();
        } catch {}
    })));
    group.add(name);
    watch(group, show);
    return [group];
}

// what only GNOME's own window can do: its page opens in front of ours
export function openGnome(panel) {
    return sh(panel.startsWith('=') ? [panel.slice(1)] : ['gnome-control-center', ...panel.split(' ')]);
}

// page id › its groups; the words the search finds them by
export const PANELS = {
    network: [network, 'choose wi-fi network password hotspot vpn wireguard openvpn cable ethernet proxy socks bluetooth devices headphones pair'], sound: [sound, 'speakers headphones output input microphone test mute volume'],
    display: [display, 'screens monitor resolution scale refresh rate hz rotate main second'], keyboard: [() => [...keyboard(), ...language()], 'keyboard languages layout add remove persian english region formats'],
    time: [time, 'time zone set the clock'], notify: [notify, 'notifications of each app'], power: [power, 'power profile performance balanced'], more: [apps, 'default apps open files browser printers printer add your name picture account'],
};
