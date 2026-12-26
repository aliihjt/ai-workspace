// The internet and privacy, each a setting of its own and without Claude: another DNS server with one button (dns), the low-data
// mode (lowdata), how much internet was used (netuse), and which app uses the camera or the microphone, and when (sensors).

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gvc from 'gi://Gvc';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as QuickSettings from 'resource:///org/gnome/shell/ui/quickSettings.js';
import * as Volume from 'resource:///org/gnome/shell/ui/status/volume.js';

import {hint} from './hint.js';
import {added, bytes, period, used} from './netdays.js';

const DATA = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace']);
const file = name => GLib.build_filenamev([DATA, name]);
const program = name => GLib.build_filenamev([DATA, 'app', 'system', name]);
const day = () => GLib.DateTime.new_now_local().format('%Y-%m-%d');
const quick = () => Main.panel.statusArea.quickSettings;

const readText = path => {
    try {
        return new TextDecoder().decode(GLib.file_get_contents(path)[1]).trim();
    } catch {
        return '';
    }
};
const readJson = (path, otherwise) => {
    try {
        return JSON.parse(readText(path)) ?? otherwise;
    } catch {
        return otherwise;
    }
};
const writeJson = (path, what) => {
    try {
        GLib.file_set_contents_full(path, JSON.stringify(what), GLib.FileSetContentsFlags.CONSISTENT, 0o600);
    } catch (e) {
        console.error(`AI Workspace: ${path}: ${e.message}`);
    }
};

// ------------------------------------------------------------------ net.py, for both tiles
class Net {
    constructor() {
        this.state = {servers: [], dns: 'auto', low: false, network: ''};
        this._users = new Set();
    }

    join(changed) {
        this._users.add(changed);
        if (this._users.size === 1) {
            this._monitor = Gio.NetworkMonitor.get_default();
            this._id = this._monitor.connect('network-changed', () => this._soon());
        }
        this._soon();
        return () => {
            this._users.delete(changed);
            if (this._users.size) return;
            this._monitor.disconnect(this._id);
            if (this._wait) this._wait = GLib.source_remove(this._wait) && 0;
        };
    }

    _soon() {
        if (this._wait) return;
        this._wait = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, 2, () => {
            this._wait = 0;
            this.run(['state']);
            return GLib.SOURCE_REMOVE;
        });
    }

    run(args, title = 'Internet') {
        let proc;
        try {
            proc = Gio.Subprocess.new(['/usr/bin/python3', '-I', program('net.py'), ...args], Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
        } catch {
            return;
        }
        this.busy = args[0] !== 'state' ? args[0] : this.busy;
        this._tell();
        proc.communicate_utf8_async(null, null, (p, res) => {
            let got = null;
            try {
                got = JSON.parse(p.communicate_utf8_finish(res)[1]);
            } catch {}
            if (args[0] !== 'state') this.busy = '';
            if (got?.error) Main.notify(title, got.error);
            else if (got) this.state = got;
            this._tell();
        });
    }

    _tell() { for (const changed of this._users) changed(); }
}
const net = new Net();

export class Dns {
    constructor(ext) {
        const tile = this._tile = new QuickSettings.QuickMenuToggle({title: 'DNS', iconName: 'network-server-symbolic', toggleMode: false});
        tile.menu.setHeader('network-server-symbolic', 'DNS', 'Who finds the addresses of websites, for this network');
        tile.connect('clicked', () => (net.state.dns === 'auto' ? tile.menu.open() : net.run(['dns', 'auto'], 'DNS')));
        hint(tile, () => (net.state.dns === 'auto' ? 'Another DNS can open sites that do not load, or stop ads' : 'Click for the network’s own again'));
        this._list = new PopupMenu.PopupMenuSection();
        tile.menu.addMenuItem(this._list);
        tile.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        tile.menu.addAction('Another address', () => ext.openHome('internet'));
        quick().menu.addItem(tile);
        this._leave = net.join(() => this._sync());
        this._sync();
    }

    _sync() {
        const {dns, servers, network} = net.state, now = servers.find(s => s.id === dns);
        this._tile.checked = dns !== 'auto';
        this._tile.subtitle = net.busy === 'dns' ? 'Changing…' : !network ? 'No network' : dns === 'auto' ? 'Automatic' : now?.name ?? dns;
        const shape = servers.map(s => s.id).join();
        if (shape !== this._shape) {
            this._shape = shape;
            this._list.removeAll();
            this._items = [['auto', 'Automatic', 'The network’s own'], ...servers.map(s => [s.id, s.name, s.about])].map(([id, name, about]) => {
                const item = new PopupMenu.PopupMenuItem(`${name}: ${about.charAt(0).toLowerCase()}${about.slice(1)}`);
                item.connect('activate', () => net.run(['dns', id], 'DNS'));
                this._list.addMenuItem(item);
                return [id, item];
            });
        }
        for (const [id, item] of this._items ?? []) item.setOrnament(id === dns ? PopupMenu.Ornament.CHECK : PopupMenu.Ornament.NONE);
    }

    set(id) { net.run(['dns', id], 'DNS'); }

    destroy() {
        this._leave();
        this._tile.menu.destroy();
        this._tile.destroy();
    }
}

export class LowData {
    constructor() {
        const tile = this._tile = new QuickSettings.QuickToggle({title: 'Low data', iconName: 'network-cellular-signal-weak-symbolic', toggleMode: false});
        tile.connect('clicked', () => this.set(!net.state.low));
        hint(tile, 'For slow or costly internet: updates and cloud files wait until you turn it off');
        quick().menu.addItem(tile);
        this._leave = net.join(() => this._sync());
        this._sync();
    }

    get on() { return net.state.low; }

    set(on) { net.run(['low', on ? 'on' : 'off'], 'Low data'); }

    _sync() {
        this._tile.checked = net.state.low;
        this._tile.subtitle = net.busy === 'low' ? 'Changing…' : net.state.low ? 'Updates and cloud wait' : 'Off';
    }

    destroy() {
        this._leave();
        this._tile.destroy();
    }
}

// ------------------------------------------------------------------ how much internet
const LOOK_S = 300, KEEP = 400;
const CARDS = '/sys/class/net';

export class NetUse {
    constructor(ext) {
        const tile = this._tile = new QuickSettings.QuickToggle({title: 'Internet use', iconName: 'network-transmit-receive-symbolic', toggleMode: false});
        tile.connect('clicked', () => ext.openHome('internet'));
        hint(tile, 'Each day, and how much of your package is left');
        quick().menu.addItem(tile);
        this._use = readJson(file('netuse.json'), {});
        this._use.days ??= {};
        this.look();
        this._timer = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, LOOK_S, () => {
            this.look();
            return GLib.SOURCE_CONTINUE;
        });
        this._openId = quick().menu.connect('open-state-changed', (_m, open) => open && this.look());
    }

    // only real cards: what goes through a VPN goes through one of them too
    _counts() {
        const out = {};
        try {
            for (const info of Gio.File.new_for_path(CARDS).enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null)) {
                const name = info.get_name(), at = `${CARDS}/${name}`;
                if (!GLib.file_test(`${at}/device`, GLib.FileTest.EXISTS) && !/^(bnep|ppp)/.test(name)) continue;
                out[name] = ['rx_bytes', 'tx_bytes'].map(n => Number(readText(`${at}/statistics/${n}`)) || 0);
            }
        } catch {}
        return out;
    }

    look() {
        const boot = readText('/proc/sys/kernel/random/boot_id'), now = this._counts(), use = this._use, today = day();
        // the first look ever starts at 0; after a restart all of the counters is new
        const last = use.boot === boot ? use.last : use.boot ? Object.fromEntries(Object.keys(now).map(c => [c, [0, 0]])) : null;
        const [down, up] = added(last, now), before = use.days[today] ?? [0, 0];
        use.boot = boot;
        use.last = {...use.boot === boot ? use.last : {}, ...now};
        use.days[today] = [before[0] + down, before[1] + up];
        for (const old of Object.keys(use.days).sort().slice(0, -KEEP)) delete use.days[old];
        if (down || up || !this._saved) writeJson(file('netuse.json'), use);
        this._saved = true;
        const limit = readJson(file('netlimit.json'), {}), {from, left} = period(limit, today), sum = used(use, from);
        this._tile.subtitle = limit.gb ? `${bytes(sum)} of ${limit.gb} GB` : `${bytes(use.days[today][0] + use.days[today][1])} today`;
        this._warn(limit, sum, from, left);
    }

    _warn(limit, sum, from, left) {
        if (!limit.gb) return;
        const part = sum / (limit.gb * 1e9), step = part >= 1 ? 100 : part >= 0.8 ? 80 : 0;
        const said = readJson(file('netwarned.json'), {});
        if (!step || (said.from === from && said.gb === limit.gb && said.step >= step)) return;
        writeJson(file('netwarned.json'), {from, gb: limit.gb, step});
        Main.notify(step === 100 ? 'Your internet package is used up' : `${Math.round(part * 100)}% of your internet package is used`,
            `${bytes(sum)} of ${limit.gb} GB. ${left === 1 ? 'One day' : `${left} days`} to go. “Low data” in the Control Center makes updates and cloud files wait.`);
    }

    destroy() {
        this.look();
        GLib.source_remove(this._timer);
        quick().menu.disconnect(this._openId);
        this._tile.destroy();
    }
}

// ------------------------------------------------------------------ the camera and the microphone
const LOG = 400, DAYS = 30;
const QUIET = /^(parecord|parec|arecord|pw-record|pw-cat|PipeWire ALSA \[(aplay|arecord)\])$/i;  // our own listening and captions (and other tools of the system's sound)
const MIXERS = ['org.gnome.VolumeControl', 'org.PulseAudio.pavucontrol'];
const pretty = name => {
    const app = Gio.AppInfo.get_all().find(a => {
        const program_ = GLib.path_get_basename(a.get_executable() ?? '');
        return program_ && (program_ === name || program_.replace(/-(stable|browser|bin)$/, '') === name.replace(/-(stable|browser|bin)$/, ''));
    });
    return app?.get_display_name() ?? name.charAt(0).toUpperCase() + name.slice(1);
};

export class Sensors {
    constructor(ext) {
        this._ext = ext;
        this._now = new Map();  // 'camera Firefox' → {what, app, from}
        this._log = readJson(file('sensors.json'), []);
        this._mixer = Volume.getMixerControl();
        this._ids = ['stream-added', 'stream-removed', 'state-changed'].map(s => this._mixer.connect(s, () => this._microphone()));
        this._dev = Gio.File.new_for_path('/dev').monitor_directory(Gio.FileMonitorFlags.NONE, null);
        this._dev.connect('changed', (_m, f) => f.get_basename().startsWith('video') && this._watchCamera());
        this._watchCamera();
        this._microphone();
    }

    get using() { return [...this._now.values()]; }

    _watchCamera() {
        if (this._proc || !GLib.file_test('/dev/video0', GLib.FileTest.EXISTS)) return;
        try {
            this._proc = Gio.Subprocess.new(['/usr/bin/python3', '-I', program('sensors.py')], Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
        } catch {
            return;
        }
        const proc = this._proc, lines = new Gio.DataInputStream({base_stream: proc.get_stdout_pipe()});
        const next = () => lines.read_line_async(GLib.PRIORITY_DEFAULT, null, (_s, res) => {
            let line = null;
            try {
                [line] = lines.read_line_finish_utf8(res);
            } catch {}
            if (this._proc !== proc) return;
            if (line === null) {
                this._proc = null;
                this._set('camera', []);
                return;
            }
            try {
                this._set('camera', JSON.parse(line).camera.map(pretty));
            } catch {}
            next();
        });
        next();
    }

    _microphone() {
        const apps = this._mixer.get_streams().filter(s => s instanceof Gvc.MixerSourceOutput && !MIXERS.includes(s.get_application_id()) && !QUIET.test(s.get_name() ?? ''))
            .map(s => s.get_name() || 'An app');
        this._set('microphone', apps);
    }

    _set(what, apps) {
        const now = Math.round(Date.now() / 1000);
        let changed = false;
        for (const app of new Set(apps)) {
            const id = `${what} ${app}`;
            if (this._now.has(id)) continue;
            changed = true;
            this._now.set(id, {what, app, from: now});
            // GNOME shows a sign for the microphone; for a camera it does so only sometimes
            if (what === 'camera') Main.osdWindowManager.show(-1, Gio.icon_new_for_string('camera-web-symbolic'), `${app} uses the camera`, null, null);
        }
        for (const [id, one] of this._now) {
            if (one.what !== what || apps.includes(one.app)) continue;
            changed = true;
            this._now.delete(id);
            this._log.push({...one, to: now});
        }
        if (!changed) return;
        this._log = this._log.filter(o => o.to > now - DAYS * 86400).slice(-LOG);
        writeJson(file('sensors.json'), [...this._log, ...this._now.values()]);  // one without `to` goes on now
        this._ext._part_island?.sync();
    }

    destroy() {
        this._ids.forEach(id => this._mixer.disconnect(id));
        this._dev.cancel();
        const proc = this._proc;
        this._proc = null;
        proc?.get_stdin_pipe().close(null);
        this._set('camera', []);
        this._set('microphone', []);
    }
}
