// "4lii's Taste": every setting of Claude in the desktop, shared by the extension (extension.js), the settings
// window (prefs.js), the assistant and `aiw set`. Stored as one "key=value" per line.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

export const SETTINGS_FILE = GLib.build_filenamev([GLib.get_user_config_dir(), 'aiworkspace', 'settings']);

export const DEFAULTS = {
    enabled: 'on', hold: 'on', wake: 'on', speak: 'on', screen: 'on', glow: 'on', autolisten: 'on',
    selection: 'on', memory: 'on', bridge: 'on', files: 'on', history: 'on', search: 'on', aiindicator: 'on',
    rainbowmenus: 'on', rainbowwork: 'on', rainbowaccent: 'on', rainbowapps: 'on', macbar: 'on', smartmenu: 'on',
    maclook: 'on', macdock: 'on', maccc: 'on', clipboard: 'on', dictation: 'on', live: 'on', notifications: 'on',
    holdtime: 'normal', voice: 'auto', answers: 'short', hearing: 'accurate', hearlang: 'auto', rainbowmotion: 'gentle',
    access: 'smart', wakeword: 'hey', wakesense: 'normal',
};

export const CHOICES = {
    holdtime: [['short', 'Short'], ['normal', 'Normal'], ['long', 'Long']],
    voice: [['auto', 'Automatic'], ['fa', 'Persian'], ['en', 'English']],
    answers: [['short', 'Short'], ['detailed', 'Detailed']],
    hearing: [['accurate', 'Accurate'], ['fast', 'Fast']],
    hearlang: [['auto', 'Automatic'], ['fa', 'Persian'], ['en', 'English']],
    rainbowmotion: [['gentle', 'Gentle'], ['lively', 'Lively'], ['active', 'Only when Claude works']],
    access: [['smart', 'Smart'], ['ask', 'Ask first'], ['full', 'Full access']],
    wakeword: [['hey', 'Hey Claude'], ['claude', 'Claude'], ['computer', 'Computer'], ['jarvis', 'Jarvis']],
    wakesense: [['easy', 'Easy'], ['normal', 'Normal'], ['strict', 'Strict']],
};

// The settings window: pages › groups › rows [key, title, subtitle]
export const PAGES = [
    {title: 'Simple', icon: 'emblem-default-symbolic', simple: true, groups: [
        {title: 'Most used', rows: [
            ['speak', 'Talk back', 'Claude says its answers out loud'],
            ['live', 'Live conversation', 'After answering out loud, Claude listens again so you can talk back. Say “thanks” to finish.'],
            ['wake', 'Wake word', 'Call Claude with your voice, without touching anything'],
            ['wakeword', 'Say', 'Hey Claude, Claude, Computer or Jarvis'],
            ['access', 'Claude’s freedom', 'Ask first: Claude asks before every change. Smart: everyday things without asking.'],
            ['maclook', 'Mac look', 'A dark macOS-style look for apps, and the Mac cursor'],
            ['macdock', 'Dock at the bottom', 'Your apps in a Mac dock. Zorin’s taskbar steps aside while it’s on.'],
        ]},
    ]},
    {title: 'Claude', icon: 'starred-symbolic', groups: [
        {title: 'Calling Claude', rows: [
            ['hold', 'Hold the Windows key', 'Hold it and talk; let go and Claude answers. A tap opens the menu; Windows+E and other shortcuts never open Claude.'],
            ['holdtime', 'Hold time'],
            ['wake', 'Wake word', 'Heard on this PC only, nothing is sent'],
            ['wakeword', 'Say', 'The word that calls Claude'],
            ['wakesense', 'Sensitivity', 'Easy: wakes even when you say it quietly, sometimes by mistake. Strict: only when it’s clear.'],
            ['search', 'Search from the menu', '“Ask Claude: …” in the search results'],
            ['files', 'Right-click a file', 'Files › Scripts › Ask Claude'],
        ]},
        {title: 'Tools', rows: [
            ['clipboard', 'Clipboard history', 'Windows+V: the last 30 things you copied. Forgotten when you lock or log out.'],
            ['dictation', 'Voice typing',
                'Windows+H: speak, and your words are typed where the cursor is, in any app. Heard on this PC only.'],
        ]},
        {title: 'Voice', rows: [
            ['autolisten', 'Listen when it opens'],
            ['hearing', 'Hearing', 'Accurate understands Persian better'],
            ['hearlang', 'I speak'],
            ['speak', 'Talk back'],
            ['live', 'Live conversation', 'After a spoken answer Claude listens again. Silence or “thanks” ends it.'],
            ['voice', 'Claude’s voice'],
        ]},
    ]},
    {title: 'Privacy', icon: 'security-high-symbolic', groups: [
        {title: 'What Claude can use', rows: [
            ['screen', 'See the screen', 'A picture of the screen when you call Claude'],
            ['selection', 'Selected text', 'Text you selected goes with your question'],
            ['memory', 'Remember me', 'What you ask it to remember, in ~/AI/memory.md'],
            ['notifications', 'Notifications', '“What did I miss?”: Claude sums up the notifications waiting for you, and tells you when many came while you were away'],
            ['bridge', 'Shared memory (AI Bridge)', 'Uses and adds to the memory your other AIs share (Claude account connector)'],
            ['access', 'Claude’s freedom',
                'Smart: everyday things and your own files without asking. Disks and the admin password stay off limits.'],
            ['answers', 'Answers'],
        ]},
    ]},
    {title: 'Look', icon: 'applications-graphics-symbolic', groups: [
        {title: 'Rainbow', rows: [
            ['glow', 'Glowing edges on the panel'],
            ['rainbowmenus', 'Menus and notifications'],
            ['rainbowwork', 'Screen edges while Claude works'],
            ['rainbowaccent', 'Buttons, switches and sliders'],
            ['rainbowapps', 'In apps too', 'A still rainbow; apps pick it up the next time they open'],
            ['rainbowmotion', 'Motion'],
        ]},
        {title: 'Mac style', rows: [
            ['maclook', 'Mac look', 'A dark macOS-style look for apps, and the Mac cursor'],
            ['macdock', 'Dock at the bottom', 'Right-click an app in the dock to keep it there or remove it'],
            ['macbar', 'Top bar like macOS'],
            ['maccc', 'Control Center like macOS', 'The top-right menu as Mac-style modules. More controls opens GNOME’s.'],
        ]},
        {title: 'Look and panel', rows: [
            ['aiindicator', 'Show AI in the top bar'],
            ['smartmenu', 'Smart menu', 'Tap the Windows key. Off: the tap opens Zorin’s menu'],
            ['history', 'Keep history', 'The last 30 questions and answers, between log-ins'],
        ]},
    ]},
];

// one tap sets many options at once (the Simple page); voice and hold time stay as they are
const PRESET_KEYS = ['hold', 'wake', 'speak', 'live', 'notifications', 'screen', 'selection', 'memory', 'bridge', 'files', 'search', 'history', 'autolisten',
    'glow', 'rainbowmenus', 'rainbowwork', 'rainbowaccent', 'rainbowapps', 'rainbowmotion', 'aiindicator',
    'smartmenu', 'macbar', 'maclook', 'macdock', 'answers', 'access'];
export const PRESETS = {
    simple: Object.fromEntries(PRESET_KEYS.map(k => [k, DEFAULTS[k]]).concat([
        ['wake', 'off'], ['speak', 'off'], ['live', 'off'], ['screen', 'off'], ['selection', 'off'], ['rainbowmenus', 'off'],
        ['rainbowaccent', 'off'], ['rainbowapps', 'off'], ['access', 'ask']])),
    balanced: Object.fromEntries(PRESET_KEYS.map(k => [k, DEFAULTS[k]])),
    everything: Object.fromEntries(PRESET_KEYS.map(k => [k, k in CHOICES ? DEFAULTS[k] : 'on']).concat([
        ['answers', 'detailed'], ['rainbowmotion', 'lively'], ['access', 'smart']])),
};
export const PRESET_NAMES = [['simple', 'Simple', 'The basics: hold the Windows key, type or talk, Claude asks first'],
    ['balanced', 'Balanced', 'Recommended: voice, Hey Claude, the screen and a gentle rainbow'],
    ['everything', 'Everything', 'Every feature on, livelier rainbow, longer answers']];

// which preset the settings match now (null: your own mix)
export function currentPreset(conf) {
    for (const [name, preset] of Object.entries(PRESETS)) {
        if (Object.entries(preset).every(([k, v]) => conf[k] === v)) return name;
    }
    return null;
}

// buttons in the settings window (run by the extension over D-Bus: Action)
export const ACTIONS = [
    ['tour', 'Welcome tour', 'Show me around again'],
    ['waketest', 'Test “Hey Claude”', 'Checks the microphone and shows what Claude hears'],
    ['health', 'PC health check', 'Claude looks at memory, disk, heat and the NVIDIA driver, and says what to fix'],
    ['missed', 'What did I miss?', 'Claude sums up the notifications waiting for you'],
    ['new', 'New conversation', 'Claude starts fresh'],
    ['clearhistory', 'Clear history', 'Remove old questions and answers from the panel'],
    ['forget', 'Forget what Claude remembers', 'Empties ~/AI/memory.md'],
    ['update', 'Update AI Workspace', 'Get the newest version now'],
];

// "Customize your OS how you want": ideas to tap (each one is asked like a typed request)
export const CUSTOMIZE_IDEAS = [
    'Make the text bigger', 'Turn on dark mode', 'Night light in the evening', 'Show seconds on the clock',
    'Show the weekday on the clock', 'Show battery percentage', 'Make the mouse faster',
    'Don’t dim the screen so soon',
];

// the changes Claude made there (aiw tweak set): one file each, undone with `aiw tweak undo ID|all`
export const TWEAKS_DIR = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace', 'tweaks']);

export function readTweaks() {
    const out = [];
    try {
        const dir = Gio.File.new_for_path(TWEAKS_DIR);
        const list = dir.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
        for (let info = list.next_file(null); info; info = list.next_file(null)) {
            const id = info.get_name();
            if (!id.startsWith('tweak-')) continue;
            const [ok, bytes] = GLib.file_get_contents(GLib.build_filenamev([TWEAKS_DIR, id]));
            if (!ok) continue;
            const [date, what, schema, key, old, now] = new TextDecoder().decode(bytes).split('\n');
            out.push({id, date, what, schema, key, old, now});
        }
    } catch {}
    return out.sort((a, b) => (a.id < b.id ? 1 : -1));  // newest first
}

export function readSettings() {
    const conf = {...DEFAULTS};
    try {
        const [ok, bytes] = GLib.file_get_contents(SETTINGS_FILE);
        if (ok) {
            for (const line of new TextDecoder().decode(bytes).split('\n')) {
                const i = line.indexOf('=');
                if (i < 0) continue;
                const key = line.slice(0, i).trim();
                const value = line.slice(i + 1).trim().toLowerCase();
                if (key in DEFAULTS) conf[key] = ['off', '0', 'no', 'false'].includes(value) ? 'off' : value;
            }
        }
    } catch {}
    for (const [key, options] of Object.entries(CHOICES)) {
        if (!options.some(([v]) => v === conf[key])) conf[key] = DEFAULTS[key];
    }
    return conf;
}

export function writeSettings(conf) {
    GLib.mkdir_with_parents(GLib.path_get_dirname(SETTINGS_FILE), 0o700);
    const text = Object.entries(conf).map(([k, v]) => `${k}=${v}`).join('\n') + '\n';
    GLib.file_set_contents(SETTINGS_FILE, text);
}

// a value the settings may hold for this key
export function validValue(key, value) {
    if (!(key in DEFAULTS)) return false;
    if (key in CHOICES) return CHOICES[key].some(([v]) => v === value);
    return value === 'on' || value === 'off';
}
