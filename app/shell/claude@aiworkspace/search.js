// What the menu's search knows besides apps: every setting, units ("5 km in miles") and all files of the home folder.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {PAGES} from './taste.js';

const FIND = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace', 'app', 'system', 'find.py']);

// pages of Settings [id, title, icon, words]; the settings of 4lii's Taste are added from taste.js
export const PLACES = [
    ['network', 'Wi-Fi and Bluetooth', 'network-wireless-symbolic', 'internet vpn proxy hotspot airplane headphones'],
    ['display', 'Display', 'video-display-symbolic', 'screen resolution night light text size scale'],
    ['sound', 'Sound', 'audio-volume-high-symbolic', 'speakers microphone volume'],
    ['notify', 'Notifications', 'preferences-system-notifications-symbolic', 'do not disturb'],
    ['power', 'Power and battery', 'battery-good-symbolic', 'sleep suspend'],
    ['mouse', 'Mouse and touchpad', 'input-mouse-symbolic', 'speed scroll tap'],
    ['keyboard', 'Keyboard and language', 'input-keyboard-symbolic', 'persian english layout'],
    ['time', 'Date and time', 'preferences-system-time-symbolic', 'clock time zone'],
    ['access', 'Accessibility', 'preferences-desktop-accessibility-symbolic', 'zoom contrast pointer size'],
    ['privacy', 'Privacy', 'security-high-symbolic', 'camera location lock'],
    ['more', 'Apps, printers, accounts', 'view-more-symbolic', 'users password sharing'],
    ['themes', 'Themes', 'applications-graphics-symbolic', 'wallpaper colour color background'],
    ['tools', 'Tools', 'applications-utilities-symbolic', 'clipboard screenshot modes emoji'],
    ['customize', 'Customize', 'document-edit-symbolic', 'change undo'],
    ['memory', 'Memory', 'user-bookmarks-symbolic', 'remember'],
    ['health', 'This PC', 'computer-symbolic', 'health storage disk space startup apps'],
    ['games', 'Games', 'applications-games-symbolic', 'steam proton windows game fps frame limit graphics card driver nvidia remote play gamepad'],
    ['phone', 'Phone', 'phone-symbolic', 'iphone bluetooth calls call notifications contacts connect pair mobile answer ring'],
    ['plans', 'Plans', 'x-office-calendar-symbolic', 'calendar task tasks todo to-do reminder event appointment birthday agenda week review'],
    ['files', 'Files', 'folder-symbolic', 'photo search ask folder documents seen before tidy downloads duplicates twice'],
    ['internet', 'Internet use', 'network-transmit-receive-symbolic', 'package data dns low data gigabytes'],
    ['cloud', 'Cloud files', 'folder-remote-symbolic', 'onedrive google drive dropbox nextcloud mega pcloud'],
    ['safety', 'Sign-in and backup', 'dialog-password-symbolic', 'fingerprint face password timeshift snapshot restore go back'],
    ['updates', 'Updates', 'software-update-available-symbolic', 'new version'],
    ['about', 'About 4lii OS', 'help-about-symbolic', 'version processor memory boot logo'],
];

// What the desktop can do, found by what the person wants (all the words are there, or most of a sentence): [run, setting it
// needs, title, about, icon, words]. run: an action, or an `aiw` command
export const FEATURES = [
    [['rename'], 'filetools', 'Rename many files at once', 'Select them in Files, right-click › Scripts', 'document-edit-symbolic', 'rename files names many batch photos number together change name'],
    [['send'], 'filetools', 'Send files to a phone or PC', 'Over your Wi-Fi, with LocalSend', 'send-to-symbolic', 'send share transfer copy move photo file phone iphone android mobile airdrop localsend'],
    ['captions', 'captions', 'Live captions', 'What the PC plays, as text; Claude sums it up', 'media-view-subtitles-symbolic', 'subtitle subtitles caption captions text of video sound film movie translate persian summary sum up cannot hear'],
    ['note', 'widgets', 'New note', 'On the desktop', 'accessories-text-editor-symbolic', 'sticky note notes write down memo reminder paper'],
    ['stage', '', 'Stage Manager', 'One window at a time', 'view-dual-symbolic', 'stage manager focus one window too many windows tidy messy'],
    ['snap', 'snap', 'Windows side by side', 'Pick a place for a window', 'view-dual-symbolic', 'split screen two windows side by side half layout snap'],
    [['home', 'tools'], '', 'Get the stock apps', 'Telegram, VS Code and a photo editor, one click each', 'system-software-install-symbolic', 'install apps app store telegram vscode code editor photoshop photopea photo editing get download software'],
    ['clipboard', 'clipboard', 'Things you copied', 'Paste one again', 'edit-paste-symbolic', 'copied copy paste clipboard history before old'],
    ['dictate', 'dictation', 'Speak instead of typing', 'Your words are typed', 'audio-input-microphone-symbolic', 'voice typing speak dictate dictation write talk microphone'],
    ['controls', 'maccc', 'Change the Control Center', 'Move, size, add and take away its controls', 'emblem-system-symbolic', 'control center centre quick settings toggles switches customize arrange move add buttons top right menu'],
    ['photos', '', 'Find a photo by what is in it', 'Without the internet', 'image-x-generic-symbolic', 'photo photos picture search find image of dog beach what is in it gallery'],
    ['tidy', '', 'Tidy up Downloads', 'A folder for each kind of file', 'folder-download-symbolic', 'tidy clean downloads folder sort files organize order mess'],
    ['twice', '', 'Files that are there twice', 'Free some space', 'edit-copy-symbolic', 'duplicate duplicates twice same files copies free space clean disk'],
    ['netuse', 'netuse', 'Internet use', 'Each day, and your package', 'network-transmit-receive-symbolic', 'internet use usage data traffic gigabyte package quota how much limit'],
    ['lowdata', 'lowdata', 'Low data', 'Updates and cloud files wait', 'network-cellular-signal-weak-symbolic', 'low data saver slow internet save traffic metered pause updates'],
    [['home', 'internet'], 'dns', 'Change the DNS', 'For sites that do not open, or against ads', 'network-server-symbolic', 'dns shecan electro cloudflare adguard block ads blocked site filter'],
    ['translate', 'aitranslate', 'Translate a part of the screen', 'Draw a box; Claude translates it', 'preferences-desktop-locale-symbolic', 'translate translation persian farsi english language screen game picture sign foreign'],
    ['whatserror', 'aierror', 'What does this error mean?', 'Draw a box around the message', 'dialog-warning-symbolic', 'error message problem failed what does it mean explain warning wrong'],
    ['record', 'recorder', 'Record the screen', 'With your voice, the PC’s sound and you in a circle; click again to stop', 'media-record-symbolic', 'record screen recording video capture camera voice tutorial film loom obs'],
    ['studio', 'studio', 'Make pictures ready to post', 'Background, Instagram sizes, your logo, subtitles, smaller files', 'image-x-generic-symbolic', 'instagram post story reel background remove logo watermark resize subtitles caption compress smaller video photo pdf cut trim'],
    ['shop', 'aireply', 'Your prices and rules', 'Claude answers customers from them: select a message and click Reply', 'mail-reply-sender-symbolic', 'customer reply answer message price shop sell instagram direct telegram dm'],
    ['week', 'plans', 'Your week', 'What got done, screen time, what comes next', 'document-open-recent-symbolic', 'weekly review week summary look back progress plan next week'],
    ['guide', 'aiguide', 'Show me how', 'Claude points at the button to press, step by step', 'find-location-symbolic', 'how do i where is button help step guide show me چطور کجاست راهنما نشون بده'],
    ['practice', 'aipractice', 'English practice', 'Speak with Claude and be corrected gently', 'audio-input-microphone-symbolic', 'language learn english speak practise conversation زبان انگلیسی تمرین مکالمه'],
    ['shelf', 'shelf', 'Shelf', 'Files wait here while you go somewhere else', 'folder-download-symbolic', 'shelf keep files drag drop hold collect basket قفسه فایل'],
    ['locked', 'locked', 'Locked folder', 'Opens with its password; click again to lock it', 'system-lock-screen-symbolic', 'locked folder private secret password vault hide encrypt safe قفل پوشه رمز مخفی خصوصی'],
    ['guest', 'guest', 'Guest mode', 'Someone else uses this PC for a moment; your things are away', 'avatar-default-symbolic', 'guest mode friend child lend someone else hide private مهمان دوست بچه خصوصی'],
    ['player', 'enabled', 'Player', 'Your music and videos', 'multimedia-player-symbolic', 'music video song film movie play mp3 album listen watch player'],
    ['browser', 'enabled', 'Browser', 'Websites, with Claude beside the page', 'web-browser-symbolic', 'browser internet web website chrome chromium page read site open'],
    ['mail', 'enabled', 'Mail', 'Your email, with Claude when you ask', 'mail-unread-symbolic', 'email mail inbox gmail icloud message letter send write answer'],
    ['gallery', 'enabled', 'Photos', 'All your pictures; crop, turn, light and colour', 'image-x-generic-symbolic', 'photos pictures images gallery album crop rotate edit photo filter view عکس گالری'],
    ['documents', 'enabled', 'Documents', 'Read PDFs, mark them, ask Claude', 'x-office-document-symbolic', 'pdf document read book highlight mark annotate reader paper print سند کتاب'],
    ['notes', 'enabled', 'Notes', 'Write something down; text files too', 'document-edit-symbolic', 'notes note write text editor txt list checklist memo journal یادداشت متن'],
    ['calculator', 'enabled', 'Calculator', 'Sums, units and money', 'accessories-calculator-symbolic', 'calculator calculate sum math percent convert units currency dollar toman ماشین حساب'],
    ['clock', 'enabled', 'Clock', 'Alarms, timers, stopwatch, other cities', 'alarm-symbolic', 'clock alarm wake timer stopwatch world time zone city ring ساعت زنگ تایمر'],
    ['camera', 'enabled', 'Camera', 'Photos, videos and sound recordings', 'camera-photo-symbolic', 'camera photo selfie webcam video record voice memo sound recorder microphone دوربین ضبط صدا'],
    ['readaloud', 'readaloud', 'Read the selected text aloud', 'Persian and English; again to stop', 'audio-speakers-symbolic', 'read aloud speak text to speech listen article voice out loud'],
    ['askfolder', 'aifolder', 'Ask your documents', 'An answer with the file and page', 'folder-open-symbolic', 'ask folder pdf documents question answer study book lecture contract find in files'],
    ['seen', '', 'What was on the screen before', 'The screen memory', 'document-open-recent-symbolic', 'seen before yesterday that site page history recall rewind remember screen memory saw'],
    ['sensors', 'sensors', 'Who used the camera and microphone', 'And when', 'camera-web-symbolic', 'camera microphone privacy who used spy watch list webcam'],
    ['sound', 'sounds', 'Background sounds', 'Rain, sea, wind, fire or a café', 'weather-showers-symbolic', 'rain sea wind fire cafe noise sound sleep relax study white noise background nature'],
    ['focus', 'focus', 'Focus timer', 'Work without pop-ups, then a break', 'preferences-system-time-symbolic', 'focus timer pomodoro study work concentrate break'],
    ['screentime', 'screentime', 'Screen time', 'How long each app was used', 'x-office-calendar-symbolic', 'screen time usage how long apps used hours today'],
    ['standby', 'standby', 'Big clock', 'The time over the whole screen', 'preferences-desktop-screensaver-symbolic', 'big clock standby screensaver full screen time'],
    ['words', 'screentools', 'Copy words from the screen', 'From a picture or a video, English and Persian', 'format-text-rich-symbolic', 'ocr copy text words from picture image photo video screen scan read'],
    ['colour', 'screentools', 'Pick a colour', 'From anywhere on the screen', 'color-select-symbolic', 'color colour picker pick hex rgb code eyedropper'],
    ['ontop', 'windowtools', 'Keep this window on top', 'Above the others', 'view-pin-symbolic', 'always on top pin window above stay front'],
    ['mini', 'windowtools', 'A small video in the corner', 'A live copy of the window', 'view-paged-symbolic', 'picture in picture pip small video window corner float mini watch while working'],
    ['awake', 'awake', 'Keep the PC awake', 'No sleep, no dark screen', 'weather-clear-symbolic', 'awake no sleep screen off dark caffeine stay on download presentation'],
    ['saveset', 'sets', 'Open several apps together', 'Save the windows that are open now', 'view-grid-symbolic', 'apps together layout workspace save set open windows group'],
    ['snippets', 'snippets', 'Type a long text with a short word', 'Your snippets', 'insert-text-symbolic', 'snippet snippets shortcut text expand address signature phrase template'],
    ['keyboard', 'screenkeys', 'Keyboard on the screen', 'Move it anywhere; type or speak', 'input-keyboard-symbolic', 'on screen keyboard virtual keyboard osk touch type with mouse broken keyboard persian letters'],
    ['emoji', 'emoji', 'Emoji', 'Pick one, and it is typed', 'face-smile-symbolic', 'emoji smiley sticker face heart'],
    ['screenshot', '', 'Take a screenshot', 'Or record the screen', 'applets-screenshooter-symbolic', 'screenshot picture photo of screen record video capture'],
    [['home', 'tools'], '', 'A website as an app', 'Its own window and icon', 'web-browser-symbolic', 'website site web app shortcut open like app instagram youtube whatsapp'],
    [['home', 'phone'], 'phone', 'Your iPhone on this PC', 'Notifications, calls and music over Bluetooth', 'phone-symbolic', 'connect pair iphone phone mobile notifications calls call answer ring dial number bluetooth who called missed'],
    ['phonescreen', 'phone', 'The iPhone’s screen on this PC', 'In a window, over your Wi-Fi', 'video-display-symbolic', 'iphone screen mirror mirroring airplay show phone display cast'],
    ['phonephotos', 'phone', 'Bring the photos of the iPhone', 'New ones, over the cable', 'camera-photo-symbolic', 'iphone photos pictures videos import copy transfer cable camera'],
    [['phone', 'internet', 'on'], 'phone', 'Use the iPhone’s internet', 'Over Bluetooth', 'network-cellular-symbolic', 'hotspot tethering iphone internet mobile data no wifi share phone'],
    [['home', 'cloud'], '', 'Cloud files in Files', 'OneDrive, Dropbox, Google Drive…', 'folder-remote-symbolic', 'cloud onedrive dropbox google drive nextcloud mega sync online files'],
    [['home', 'games'], '', 'Play Windows games', 'With Steam', 'applications-games-symbolic', 'play run windows games game steam fps exe console gamepad'],
    [['home', 'safety'], '', 'Go back to an earlier day', 'If an update broke something', 'document-open-recent-symbolic', 'go back undo update broke broken stopped working bluetooth restore snapshot backup earlier yesterday'],
    [['home', 'health', 'storage'], '', 'Free some space', 'What fills the disk, and what can go', 'drive-harddisk-symbolic', 'disk full space free clean storage delete junk cache'],
    [['home', 'health', 'health'], '', 'Why is my PC slow?', 'A quick check', 'computer-symbolic', 'slow hot loud noise fan freeze freezing lag check problem health'],
    ['mode-sleep', 'modes', 'Easier on the eyes at night', 'Warm colours, a dim screen', 'weather-clear-night-symbolic', 'night eyes dark warm sleep late bright tired'],
    ['mode-work', 'modes', 'No pop-ups', 'While you work or call', 'notifications-disabled-symbolic', 'quiet silent no notifications popups pop-ups meeting call focus disturb'],
];
const SMALL = new Set(['how', 'to', 'do', 'i', 'a', 'an', 'the', 'my', 'can', 'is', 'in', 'on', 'of', 'from', 'with', 'want', 'and', 'for', 'me', 'it', 'this', 'at', 'as', 'why', 'all']);

export function findFeatures(query, conf, most = 3) {
    const words = query.toLowerCase().split(/[^\p{L}\p{N}-]+/u).filter(w => w && !SMALL.has(w));
    if (!words.length || query.trim().length < 3) return [];
    return FEATURES.filter(([, setting]) => !setting || conf[setting] === 'on').map(([run, , title, about, icon, more]) => {
        const all = `${title} ${more}`.toLowerCase().split(/[^\p{L}\p{N}-]+/u);
        const hits = words.filter(w => w.length > 1 && all.some(x => x.startsWith(w))).length;
        return {run, title, about, icon, hits, good: hits / words.length};
    }).filter(f => (words.length === 1 ? f.good === 1 : f.hits >= 2 && f.good >= 0.5)).sort((a, b) => b.hits - a.hits).slice(0, most);
}

export function findSettings(query, most = 4) {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const all = [...PLACES.map(([id, title, icon, more]) => ({title, about: 'Settings', icon, open: [id], text: `${title} ${more}`})),
        ...PAGES.flatMap(p => p.groups.flatMap(g => g.rows.map(([, title, about]) =>
            ({title, about: `Settings › 4lii’s Taste › ${p.title}`, icon: p.icon, open: ['taste', p.id], text: `${title} ${g.title}`, more: about}))))];
    const has = text => words.every(w => text.toLowerCase().includes(w));
    // the name first, then what it is about
    return [...all.filter(s => has(s.text)), ...all.filter(s => !has(s.text) && query.length > 3 && has(`${s.text} ${s.more ?? ''}`))].slice(0, most);
}

// ---- units: [how many of the first one it is, names…]
export const UNITS = {
    length: [[1, 'm', 'meter', 'meters', 'metre', 'metres'], [1000, 'km', 'kilometer', 'kilometers', 'kilometre', 'kilometres'], [0.01, 'cm', 'centimeter', 'centimeters'],
        [0.001, 'mm', 'millimeter', 'millimeters'], [1609.344, 'mile', 'miles', 'mi'], [0.9144, 'yard', 'yards', 'yd'], [0.3048, 'foot', 'feet', 'ft'], [0.0254, 'inch', 'inches', 'in']],
    weight: [[1, 'g', 'gram', 'grams'], [1000, 'kg', 'kilo', 'kilos', 'kilogram', 'kilograms'], [0.001, 'mg', 'milligram', 'milligrams'], [1e6, 'ton', 'tons', 'tonne', 'tonnes'],
        [453.59237, 'pound', 'pounds', 'lb', 'lbs'], [28.349523125, 'ounce', 'ounces', 'oz']],
    volume: [[1, 'l', 'liter', 'liters', 'litre', 'litres'], [0.001, 'ml', 'milliliter', 'milliliters'], [3.785411784, 'gallon', 'gallons', 'gal'], [0.2365882365, 'cup', 'cups']],
    time: [[1, 's', 'sec', 'second', 'seconds'], [60, 'min', 'minute', 'minutes'], [3600, 'h', 'hour', 'hours'], [86400, 'day', 'days'], [604800, 'week', 'weeks'], [31557600, 'year', 'years']],
    data: [[1, 'b', 'byte', 'bytes'], [1e3, 'kb', 'kilobyte', 'kilobytes'], [1e6, 'mb', 'megabyte', 'megabytes'], [1e9, 'gb', 'gigabyte', 'gigabytes'], [1e12, 'tb', 'terabyte', 'terabytes'],
        [1024, 'kib'], [1048576, 'mib'], [1073741824, 'gib'], [1099511627776, 'tib']],
    speed: [[1, 'm/s'], [1 / 3.6, 'km/h', 'kmh', 'kph'], [0.44704, 'mph'], [1852 / 3600, 'knot', 'knots']],
    area: [[1, 'm2', 'm²'], [1e6, 'km2', 'km²'], [10000, 'hectare', 'hectares', 'ha'], [4046.8564224, 'acre', 'acres'], [0.09290304, 'ft2', 'ft²']],
};
const HEAT = {c: 'c', '°c': 'c', celsius: 'c', f: 'f', '°f': 'f', fahrenheit: 'f', k: 'k', kelvin: 'k'};

// ۱۲ and ١٢ are 12 too
export const latinDigits = text => text.replace(/[۰-۹]/g, d => d.charCodeAt(0) - 0x6f0).replace(/[٠-٩]/g, d => d.charCodeAt(0) - 0x660).replace(/٫/g, '.');

// money, with the last prices the desktop has (prices.py)
const MONEY = {usd: /^(usd|dollars?|\$|دلار)$/i, eur: /^(eur|euros?|€|یورو)$/i, gbp: /^(gbp|pounds?|£|پوند)$/i, aed: /^(aed|dirhams?|درهم)$/i, try: /^(try|liras?|لیر)$/i, coin: /^(coins?|سکه)$/i, toman: /^(tomans?|تومان|تومن)$/i};
export const MONEY_NAMES = [['usd', 'US dollar'], ['toman', 'Toman'], ['eur', 'Euro'], ['gbp', 'Pound'], ['aed', 'Dirham'], ['try', 'Lira'], ['coin', 'Emami coin']];

function money(n, from, to) {
    const kind = w => Object.keys(MONEY).find(k => MONEY[k].test(w)), a = kind(from), b = kind(to);
    if (!a || !b || a === b) return null;
    try {
        const {items, at} = JSON.parse(new TextDecoder().decode(GLib.file_get_contents(GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace', 'prices.json']))[1]));
        const worth = k => (k === 'toman' ? 1 : items[k].toman), value = n * worth(a) / worth(b);
        return `${value.toLocaleString('en-US', {maximumFractionDigits: b === 'toman' ? 0 : 2})} ${b === 'toman' ? 'toman' : b === 'coin' ? 'coins' : b.toUpperCase()}  (${new Date(at * 1000).toLocaleDateString('en-GB', {day: 'numeric', month: 'short'})})`;
    } catch {
        return null;
    }
}

// "$100", "۲۰۰ دلار" and nothing else in it › what it is in toman, or null
export function inToman(text) {
    const m = /^(?:([$€£])\s?(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s?(\S+))$/.exec(latinDigits(text).replace(/,(?=\d{3})/g, '').trim());
    return m && Number(m[2] ?? m[3]) > 0 ? money(Number(m[2] ?? m[3]), (m[1] ?? m[4]).toLowerCase(), 'toman') : null;
}

export function convert(text) {
    const m = /^(-?\d+(?:\.\d+)?)\s*(\S+?)\s+(?:in|to|as|=|به)\s+(\S+)$/i.exec(latinDigits(text).replace(/,(?=\d{3})/g, '').trim());
    if (!m) return null;
    const n = Number(m[1]), from = m[2].toLowerCase(), to = m[3].toLowerCase();
    const say = (value, unit) => `${Number(value.toPrecision(7)).toLocaleString('en-US', {maximumFractionDigits: 6})} ${unit}`;
    const cash = money(n, from, to);
    if (cash) return cash;
    if (HEAT[from] && HEAT[to]) {
        const c = HEAT[from] === 'c' ? n : HEAT[from] === 'f' ? (n - 32) / 1.8 : n - 273.15;
        const value = HEAT[to] === 'c' ? c : HEAT[to] === 'f' ? c * 1.8 + 32 : c + 273.15;
        return say(value, HEAT[to] === 'k' ? 'K' : `°${HEAT[to].toUpperCase()}`);
    }
    for (const units of Object.values(UNITS)) {
        const a = units.find(([, ...names]) => names.includes(from)), b = units.find(([, ...names]) => names.includes(to));
        if (a && b) return say(n * a[0] / b[0], to);
    }
    return null;
}

// all files of the home folder; done([{path, inside}]) once, unless it was cancelled
export function findFiles(query, done) {
    const cancel = new Gio.Cancellable();
    try {
        const proc = Gio.Subprocess.new(['python3', FIND, query], Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
        proc.communicate_utf8_async(null, cancel, (p, res) => {
            let found = [];
            try {
                found = JSON.parse(p.communicate_utf8_finish(res)[1]);
            } catch {}
            if (cancel.is_cancelled()) p.force_exit();
            else done(found);
        });
    } catch (e) {
        console.log(`AI Workspace: search: ${e.message}`);
    }
    return cancel;
}
