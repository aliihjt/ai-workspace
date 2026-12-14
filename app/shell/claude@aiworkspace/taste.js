// "4lii's Taste": every setting of Claude in the desktop, shared by the extension (extension.js), the settings
// window (prefs.js), the assistant and `aiw set`. Stored as one "key=value" per line.

import GLib from 'gi://GLib';

export const SETTINGS_FILE = GLib.build_filenamev([GLib.get_user_config_dir(), 'aiworkspace', 'settings']);

export const DEFAULTS = {
    enabled: 'on', hold: 'on', wake: 'on', speak: 'on', screen: 'on', glow: 'on', autolisten: 'on',
    selection: 'on', memory: 'on', files: 'on', history: 'on', search: 'on', aiindicator: 'on',
    rainbowmenus: 'on', rainbowwork: 'on', rainbowaccent: 'on', rainbowapps: 'on', macbar: 'on', smartmenu: 'on',
    holdtime: 'normal', voice: 'auto', answers: 'short', hearing: 'accurate', hearlang: 'auto', rainbowmotion: 'gentle',
    access: 'smart',
};

export const CHOICES = {
    holdtime: [['short', 'Short'], ['normal', 'Normal'], ['long', 'Long']],
    voice: [['auto', 'Automatic'], ['fa', 'Persian · فارسی'], ['en', 'English']],
    answers: [['short', 'Short'], ['detailed', 'Detailed']],
    hearing: [['accurate', 'Accurate'], ['fast', 'Fast']],
    hearlang: [['auto', 'Automatic'], ['fa', 'Persian · فارسی'], ['en', 'English']],
    rainbowmotion: [['gentle', 'Gentle'], ['lively', 'Lively'], ['active', 'Only when Claude works']],
    access: [['smart', 'Smart'], ['ask', 'Ask first'], ['full', 'Full access']],
};

// The settings window: pages › groups › rows [key, title, subtitle]
export const PAGES = [
    {title: 'Claude', icon: 'starred-symbolic', groups: [
        {title: 'Calling Claude', rows: [
            ['hold', 'Hold the Windows key', 'Hold it, then let go. A tap opens the menu; Windows+E and other shortcuts never open Claude.'],
            ['holdtime', 'Hold time'],
            ['wake', 'Say “Hey Claude”', 'Heard on this PC only, nothing is sent'],
            ['search', 'Search from the menu', '“Ask Claude: …” in the search results'],
            ['files', 'Right-click a file', 'Files › Scripts › Ask Claude'],
        ]},
        {title: 'Voice', rows: [
            ['autolisten', 'Listen when it opens'],
            ['hearing', 'Hearing', 'Accurate understands Persian better'],
            ['hearlang', 'I speak'],
            ['speak', 'Talk back'],
            ['voice', 'Claude’s voice'],
        ]},
    ]},
    {title: 'Privacy', icon: 'security-high-symbolic', groups: [
        {title: 'What Claude can use', rows: [
            ['screen', 'See the screen', 'A picture of the screen when you call Claude'],
            ['selection', 'Selected text', 'Text you selected goes with your question'],
            ['memory', 'Remember me', 'What you ask it to remember, in ~/AI/memory.md'],
            ['access', 'Claude’s freedom',
                'Smart: everyday things and your own files without asking. Disks and the admin password stay off limits.'],
            ['answers', 'Answers'],
        ]},
    ]},
    {title: 'Look', icon: 'applications-graphics-symbolic', groups: [
        {title: 'Rainbow · رنگین‌کمان', rows: [
            ['glow', 'Glowing edges on the panel'],
            ['rainbowmenus', 'Menus and notifications'],
            ['rainbowwork', 'Screen edges while Claude works'],
            ['rainbowaccent', 'Buttons, switches and sliders'],
            ['rainbowapps', 'In apps too', 'Apps pick it up the next time they open'],
            ['rainbowmotion', 'Motion'],
        ]},
        {title: 'Look and panel', rows: [
            ['aiindicator', 'Show AI in the top bar'],
            ['smartmenu', 'Smart menu', 'Tap the Windows key. Off: the tap opens Zorin’s menu'],
            ['macbar', 'Top bar like macOS'],
            ['history', 'Keep history', 'The last 30 questions and answers, between log-ins'],
        ]},
    ]},
];

// buttons in the settings window (run by the extension over D-Bus: Action)
export const ACTIONS = [
    ['tour', 'Welcome tour · آشنایی', 'Show me around again'],
    ['new', 'New conversation · گفتگوی تازه', 'Claude starts fresh'],
    ['clearhistory', 'Clear history', 'Remove old questions and answers from the panel'],
    ['forget', 'Forget what Claude remembers', 'Empties ~/AI/memory.md'],
    ['update', 'Update AI Workspace', 'Get the newest version now'],
];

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
