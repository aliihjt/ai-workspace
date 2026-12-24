// Settings › Games: Steam (Windows games run through its Proton), full screen, the numbers on a game, the frame limit, playing on
// another screen, and the driver of the graphics card. app/system/games.py does the work; nothing here needs a password.

import Adw from 'gi://Adw?version=1';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

import {ClaudeLine} from './askline.js';

const APP = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace', 'app']);
const GAMES = ['python3', '-I', GLib.build_filenamev([APP, 'system', 'games.py'])];
const HEALTH = ['python3', '-I', GLib.build_filenamev([APP, 'assistant', 'health.py']), '--json'];
const AIW = GLib.build_filenamev([GLib.get_home_dir(), '.local', 'bin', 'aiw']);
const GB = 1024 ** 3;
const escape = text => GLib.markup_escape_text(text ?? '', -1);

const read = out => {
    try {
        return JSON.parse(out);
    } catch {
        return null;
    }
};

function link(group, title, subtitle, run) {
    const row = new Adw.ActionRow({title, subtitle, activatable: true});
    row.subtitle_lines = 0;
    row.add_suffix(new Gtk.Image({icon_name: 'go-next-symbolic', css_classes: ['dim-label']}));
    row.connect('activated', run);
    group.add(row);
    return row;
}

export class GamesPage {
    constructor(run, taste, action) {
        this._run = run;
        this._taste = taste;
        this.widget = new Adw.PreferencesPage();
        const web = address => () => run(['xdg-open', address]);

        const steam = new Adw.PreferencesGroup({title: 'Steam',
            description: 'The game store. Windows games run here too, by themselves, with Steam’s own Proton. Some online games with an anti-cheat do not.'});
        this._steam = new Adw.ActionRow({title: 'Steam', subtitle: 'Looking…'});
        this._steam.subtitle_lines = 0;
        this._spinner = new Gtk.Spinner({valign: Gtk.Align.CENTER, visible: false});
        this._button = new Gtk.Button({valign: Gtk.Align.CENTER, visible: false, css_classes: ['suggested-action']});
        this._button.connect('clicked', () => this._clicked?.());
        this._steam.add_suffix(this._spinner);
        this._steam.add_suffix(this._button);
        steam.add(this._steam);
        this._needSteam = [
            link(steam, 'Game Mode, full screen', 'Steam like on a console, for a gamepad and a TV. No pop-ups, full power; turn the mode off in the Control Center.', () => {
                action('mode-game')();
                this._games('open', 'big');
            }),
        ];
        link(steam, 'Does my game run?', 'Look it up on protondb.com', web('https://www.protondb.com/'));
        this.widget.add(steam);

        const claude = new ClaudeLine({key: 'aigames', title: 'Ask about a game: “Is my PC good enough for GTA V?”', task: 'game',
            data: wish => ({wish, facts: this._facts()}),
            done: ({text, limit, numbers}) => {
                const set = (key, value) => () => run([AIW, 'set', key, value], () => this._taste.sync());
                return [text, [...limit >= 0 ? [[limit ? `Limit to ${limit} frames` : 'No frame limit', set('fpslimit', `${limit}`)]] : [],
                    ...numbers ? [['Show speed and heat', set('fpsshow', 'on')]] : []]];
            }});
        if (claude.widget) this.widget.add(claude.widget);

        const inside = new Adw.PreferencesGroup({title: 'While you play'});
        this._numbers = taste.row('fpsshow', 'Speed and heat on the game', 'Frames a second, heat and use of the graphics card and processor');
        inside.add(this._numbers);
        inside.add(taste.row('fpslimit', 'Frame limit', 'Fewer frames: a cooler, quieter PC. It also changes while a game is open.'));
        inside.add(taste.row('gametile', 'Game tile in the Control Center', 'There while a game is open: pause it, or pause it and put the PC to sleep. Offline games go on where they were.'));
        this.widget.add(inside);

        const away = new Adw.PreferencesGroup({title: 'Play on another screen', description: 'Steam Remote Play: the game runs on this PC, you play on a phone, a tablet, a TV or another PC.'});
        this._needSteam.push(link(away, '1. Turn it on', 'Steam’s settings open: choose Remote Play there', () => this._games('open', 'settings')));
        link(away, '2. Get Steam Link on the other device', 'Free. On the same Wi-Fi it finds this PC by itself. The page also has it for Android without a store.', web('https://store.steampowered.com/remoteplay'));
        this.widget.add(away);

        const card = new Adw.PreferencesGroup({title: 'Graphics card'});
        this._card = new Adw.ActionRow({title: 'Driver', subtitle: 'Looking…'});
        this._card.subtitle_lines = 0;
        card.add(this._card);
        this._drivers = link(card, 'Choose the driver', 'The system’s own window. It asks for your password. Take the one marked “tested”, then restart.', () => {
            const found = [['software-properties-gtk', '--open-tab=4'], ['zorin-additional-drivers'], ['software-properties-qt']].find(([app]) => GLib.find_program_in_path(app));
            if (!found || !run(found)) this._drivers.subtitle = 'This PC has no window for drivers.';
        });
        this._prime = link(card, 'Which card does the work', '', () => run(['nvidia-settings']));
        this._prime.visible = false;
        this.widget.add(card);
        this.widget.connect('unmap', () => this._stopWatching());
    }

    _games(...args) { this._run([...GAMES, ...args], out => {
        const got = read(out);
        if (got?.error) this._steam.subtitle = escape(got.error);
    }); }

    open() {
        this._taste.sync();  // its rows show the settings as they are now
        this._look();
        this._run(HEALTH, out => {
            this._pc = read(out);
            this._showCard(this._pc?.graphics);
        });
        if (GLib.find_program_in_path('prime-select')) {
            this._run(['prime-select', 'query'], out => {
                const now = {nvidia: 'Always the NVIDIA card: fastest, uses more power', 'on-demand': 'The small card; games use the NVIDIA card', intel: 'Only the small card: the NVIDIA card is off'}[out.trim()];
                this._prime.visible = !!now;
                this._prime.subtitle = `${now ?? ''}. Change it in NVIDIA’s own window › PRIME Profiles.`;
            });
        }
    }

    // what Claude gets to know about this PC
    _facts() {
        const pc = this._pc;
        if (!pc) return '';
        let processor = '';
        try {
            processor = /^model name\s*:\s*(.+)$/m.exec(new TextDecoder().decode(GLib.file_get_contents('/proc/cpuinfo')[1]))?.[1] ?? '';
        } catch {}
        const g = pc.graphics, nv = g?.nvidia;
        return [`Processor: ${processor || 'not known'}, ${pc.cpus} cores`, `Memory: ${Math.round(pc.memory.total / GB)} GB, ${(pc.memory.available / GB).toFixed(1)} GB free`,
            `Graphics: ${nv?.name ?? (g?.cards.join(' and ') || 'not known')}${g?.nvidia_card && !nv ? ', NVIDIA’s own driver is not working' : ''}`,
            ...nv ? [`Card now: ${nv.celsius} °C, ${nv.busy_percent}% busy, driver ${nv.driver}`] : [], `Steam: ${this._steam.subtitle}`,
            ...pc.verdicts.filter(([kind]) => kind !== 'ok').map(([, words]) => words)].join('\n');
    }

    _look() {
        this._run([...GAMES, 'status'], out => {
            const got = read(out) ?? {};
            const busy = got.installing;
            this._spinner.visible = this._spinner.spinning = !!busy;
            this._button.visible = !busy;
            this._button.label = got.steam ? 'Open' : got.flatpak ? 'Get Steam' : 'Open the app store';
            this._clicked = got.steam ? () => this._games('open', 'steam') : got.flatpak ? () => this._install() : () => this._store();
            this._steam.subtitle = escape(busy ? `Downloading, about 1 GB. You can close this window. ${got.last ?? ''}`
                : got.steam ? 'Ready' : /could not/.test(got.last ?? '') ? got.last : got.flatpak ? 'Not on this PC yet. About 1 GB, no password needed.' : 'Get Steam from the app store of this system.');
            for (const row of this._needSteam) row.sensitive = !!got.steam;
            this._numbers.subtitle = got.steam && !got.numbers ? 'Needs the Steam of this page, with its MangoHud part' : 'Frames a second, heat and use of the graphics card and processor';
            this._stopWatching();
            if (busy && this.widget.get_mapped()) {
                this._watch = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 3, () => {
                    this._watch = 0;
                    this._look();
                    return GLib.SOURCE_REMOVE;
                });
            }
        });
    }

    _stopWatching() {
        if (this._watch) GLib.source_remove(this._watch);
        this._watch = 0;
    }

    _install() {
        this._button.visible = false;
        this._run([...GAMES, 'install'], () => this._look());
    }

    _store() {
        const store = ['gnome-software', 'snap-store'].find(app => GLib.find_program_in_path(app));
        if (!store || !this._run([store])) this._steam.subtitle = 'No app store was found on this PC.';
    }

    _showCard(g) {
        if (!g) {
            this._card.subtitle = 'This PC could not be read.';
            return;
        }
        const nv = g.nvidia;
        this._card.title = escape(nv?.name ?? (g.cards.length ? `${[...new Set(g.cards)].join(' and ')} graphics` : 'Graphics'));
        this._card.subtitle = escape(nv ? `NVIDIA’s driver ${nv.driver} works. ${nv.celsius} °C, ${nv.busy_percent}% busy.`
            : g.nvidia_card && g.nvidia_driver ? 'NVIDIA’s driver is there, but the card does not answer. Restart the PC.'
                : g.nvidia_card ? 'NVIDIA’s own driver is not on: games are slow. Choose it below.' : 'The driver is part of the system. Nothing to do.');
        this._drivers.visible = !!g.nvidia_card;
    }
}
