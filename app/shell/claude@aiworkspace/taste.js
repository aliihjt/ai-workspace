// "4lii's Taste": every setting of Claude in the desktop, shared by the extension (extension.js), the settings
// window (prefs.js), the assistant and `aiw set`. Stored as one "key=value" per line.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {THEMES, isTheme, madeThemes} from './themes.js';

export const SETTINGS_FILE = GLib.build_filenamev([GLib.get_user_config_dir(), 'aiworkspace', 'settings']);

export const DEFAULTS = {
    enabled: 'on', hold: 'on', wake: 'on', speak: 'on', screen: 'on', glow: 'on', autolisten: 'on',
    selection: 'on', memory: 'on', bridge: 'on', files: 'on', history: 'on', search: 'on', aiindicator: 'on',
    rainbowmenus: 'on', rainbowwork: 'on', rainbowapps: 'on', appicons: 'on', macbar: 'on', smartmenu: 'on',
    maclook: 'on', macdock: 'on', maccc: 'on', clipboard: 'on', dictation: 'on', live: 'on', notifications: 'on',
    center: 'on', snap: 'on', switcher: 'on', osd: 'on', lock: 'on', preview: 'on', theme: 'own',
    shots: 'on', appvolume: 'on', sysmon: 'on', modes: 'on', autodark: 'off',
    widgets: 'on', langpill: 'on', emoji: 'on', screenkeys: 'on', restore: 'on', floating: 'on', splash: 'on',
    corners: 'on', cornertl: 'windows', cornertr: 'none', cornerbl: 'none', cornerbr: 'desktop', stage: 'off', captions: 'on', filetools: 'on',
    suggest: 'on', gametile: 'on', fpsshow: 'off', fpslimit: '0',
    phone: 'on', phonenotify: 'on', phonecalls: 'on', phonemedia: 'on', phonesound: 'off', dns: 'on', lowdata: 'on', netuse: 'on', sensors: 'on', photosearch: 'on', tidy: 'on', island: 'on', standby: 'on', sounds: 'on', focus: 'on', eyebreaks: 'off', screentime: 'on', persiancal: 'on', screentools: 'on', windowtools: 'on', awake: 'on', sets: 'on', snippets: 'on', phonecode: 'on', phonelock: 'off', phonebattery: 'on', phonepause: 'on', aiphone: 'on', aikeys: 'on', readaloud: 'on', aitranslate: 'on', aierror: 'on', aifolder: 'on', recall: 'off',
    aiwriting: 'on', aishots: 'on', aisystem: 'on', aimodes: 'on', aicontrol: 'on', ainote: 'on', airestore: 'on',
    aifind: 'on', ainames: 'on', aicaptions: 'on', aigames: 'on',
    recorder: 'on', studio: 'on', aireply: 'on', aistudio: 'on', plans: 'on', aiplans: 'on', aiguide: 'on', aipractice: 'on', shelf: 'on', gestures: 'on', softwindows: 'on', scrolllevels: 'on', findpointer: 'on', livewall: 'off', wplans: 'on', wcountdown: 'on', wprices: 'on', wmusic: 'on', wphoto: 'off', locked: 'on', guest: 'on', asklock: 'on', aiplayer: 'on', aibrowser: 'on', aimail: 'on', aiphotos: 'on', aidocuments: 'on', ainotes: 'on', aicalc: 'on', airecordings: 'on', ownapps: 'on', aibuttons: 'on', aicenter: 'on', aiwindows: 'on', aipreview: 'on', ailock: 'on',
    holdtime: 'normal', voice: 'auto', answers: 'short', iconshape: 'rounded', hearing: 'accurate', hearlang: 'auto',
    access: 'smart', wakeword: 'hey', wakesense: 'normal',
};

const CORNER = [['none', 'Nothing'], ['windows', 'All windows'], ['desktop', 'Show the desktop'], ['menu', 'The menu'], ['claude', 'Claude'], ['lock', 'Lock the screen']];

export const CHOICES = {
    fpslimit: [['0', 'No limit'], ...['30', '40', '60', '75', '90', '120', '144', '165'].map(n => [n, `${n} frames a second`])],
    cornertl: CORNER, cornertr: CORNER, cornerbl: CORNER, cornerbr: CORNER,
    holdtime: [['short', 'Short'], ['normal', 'Normal'], ['long', 'Long']],
    voice: [['auto', 'Automatic'], ['fa', 'Persian'], ['en', 'English']],
    iconshape: [['rounded', 'Rounded'], ['circle', 'Circle']],
    answers: [['short', 'Short'], ['detailed', 'Detailed']],
    hearing: [['accurate', 'Accurate'], ['fast', 'Fast']],
    hearlang: [['auto', 'Automatic'], ['fa', 'Persian'], ['en', 'English']],
    access: [['smart', 'Smart'], ['ask', 'Ask first'], ['full', 'Full access']],
    wakeword: [['hey', 'Hey Claude'], ['claude', 'Claude'], ['computer', 'Computer'], ['jarvis', 'Jarvis']],
    get theme() { return [...THEMES, ...madeThemes()].map(t => [t.id, t.name]); },  // Claude makes new ones
    wakesense: [['easy', 'Easy'], ['normal', 'Normal'], ['strict', 'Strict']],
};

// The settings page in Settings: categories on the front page › groups › rows [key, title, subtitle]
export const PAGES = [
    {id: 'claude', title: 'Claude', about: 'How you call it, how it answers', icon: 'starred-symbolic', groups: [
        {title: 'Windows key', rows: [
            ['hold', 'Hold to talk', 'Hold it and talk; let go and Claude answers. A tap opens the menu; Windows+E and other shortcuts never open Claude.'],
            ['holdtime', 'Hold time', 'How long you hold the key before Claude starts to listen'],
        ]},
        {title: 'Wake word', rows: [
            ['wake', 'Listen for the wake word', 'Call Claude without touching anything. Heard on this PC only, nothing is sent.'],
            ['wakeword', 'Say', 'The words that call Claude'],
            ['wakesense', 'Sensitivity', 'Easy: wakes even when you say it quietly, sometimes by mistake. Strict: only when it’s clear.'],
        ]},
        {title: 'Answers', rows: [
            ['answers', 'Length', 'Short: a sentence or two. Detailed: with the reasons and steps.'],
            ['history', 'Keep history', 'The last 30 questions and answers, between log-ins'],
        ]},
        {title: 'Inside our apps', rows: [
            ['aiphotos', 'Photos', 'In Photos: ask about a picture, or say how it should look. Only that picture, after a click; a copy is changed, never yours.'],
            ['aidocuments', 'Documents', 'In Documents: sum up a PDF, explain a page, or ask, with the page of the answer. Its words are sent, only after a click.'],
            ['ainotes', 'Notes', 'In Notes: fix, shorten, translate or go on with a note, and make plans from it. Only the open note, after a click.'],
            ['aicalc', 'Sums in words', 'In Calculator: “15% off 2,400,000 plus 9% tax”. Claude writes the sum, the calculator counts it.'],
            ['airecordings', 'Recordings', 'In Camera: sum up what was said in a recording. It becomes words on this PC; only the words are sent, after a click.'],
        ]},
        {title: 'Inside the desktop', rows: [
            ['aimail', 'Emails', 'In Mail: sum up a message, what it says in Persian, or a text for an answer. Only after a click, only that message, and only you send.'],
            ['aibrowser', 'Beside a website', 'In Browser: sum up the page, what it says in Persian, or your own question. The words of the page are sent only when you click.'],
            ['aiplayer', 'Lists of songs', 'In Player’s search: “calm songs for working”. Claude chooses from the names of your songs, never the songs themselves.'],
            ['asklock', 'Ask Claude on the lock screen', 'Short questions: the time, the weather, anything general. It sees nothing of yours there, and what needs the PC waits until you unlock.'],
            ['aiguide', 'Show me how', 'Say what you want to do, and Claude puts a frame around the button to press, step by step. You press it yourself'],
            ['aipractice', 'English practice', 'Speak English with Claude: he talks at your level and corrects you gently'],
            ['aiplans', 'Plans', 'Select a text and click “To-do”: Claude finds what is to do and when. In Settings › Plans: planning in your words, and a look back at your week.'],
            ['aistudio', 'Pictures and videos', 'In “Ready to post or send”: say how you want it, the text of the post, subtitles put right or in Persian. Claude gets one small picture or the words, when you ask.'],
            ['aireply', 'Replies to customers', 'Select a message: “Reply” gives three answers from your own prices and rules (Settings › Tools). You choose, and you send.'],
            ['aibuttons', 'Buttons in the dock', 'One click: arrange windows, ask about the screen, voice typing, clipboard, emoji, brief me'],
            ['aicenter', 'Notifications', 'Click the clock: “Brief me”, and “Sum up” for each app. They are sent to Claude only when you click.'],
            ['aiwindows', 'Windows', 'Tell Claude how to place your windows: the first button of the tools in the dock.'],
            ['aipreview', 'Quick preview', 'Space on a file: a summary, a simple explanation, Persian, or your own question'],
            ['aiwriting', 'Writing', 'Where you type or select text: Claude writes, fixes, translates and explains. Also emoji that fit your words.'],
            ['aitranslate', 'Translate the screen', 'Draw a box around anything: other languages come in Persian, Persian comes in English. Claude gets a picture of the box.'],
            ['aierror', 'Error messages', '“What does it mean?” on a message that something went wrong: what it is, and what to do'],
            ['aifolder', 'Ask a folder', 'Settings › Files: a question about your PDFs and documents. Claude gets the pieces that fit, and says which file and page.'],
            ['aikeys', 'Keyboard on the screen', 'Three ways to go on with your sentence, and “fix it”. Claude gets the text before the cursor when you click, never from password fields.'],
            ['aishots', 'Screenshots', 'Ask about one, take the words out of it, or hide the private parts by itself'],
            ['aisystem', 'This PC', 'What makes it slow, which files can go, which startup apps you need, what an update broke. Claude only advises; you click.'],
            ['aicontrol', 'Control Center', 'Type or say it in the Control Center: “quieter, darker, no pop-ups”. Claude gets the names of the controls and how they are now.'],
            ['aimodes', 'Modes and sound', 'New modes from your words, and “music quieter” for the volume of each app'],
            ['aifind', 'Find a file by what it is', 'In the menu’s search: “the contract from last month”. Only your words are sent; the search is on this PC.'],
            ['ainames', 'Names of files', 'Rename files: say how, and see the new names first. Claude gets the names and dates, never what is in the files.'],
            ['aicaptions', 'Captions', 'Sum up what was said, or the last minutes in Persian. The words are sent only when you click.'],
            ['aigames', 'Games', 'Settings › Games: whether a game runs well on this PC, and what makes it better'],
            ['aiphone', 'Phone', 'Settings › Phone: who called, what the notifications say, summed up when you ask'],
            ['ainote', 'Note on the desktop', 'Tidy it up, or make reminders from the times in it'],
            ['airestore', 'Where was I?', 'After a restart: what you were doing. For this, the titles of your windows are kept on this PC.'],
            ['ailock', 'Lock screen line', 'A line about the day’s weather. Written a few times a day while you use the PC; nothing personal.'],
        ]},
        {title: 'Also find Claude in', rows: [
            ['search', 'Search', '“Ask Claude: …” in the search results'],
            ['files', 'Files', 'Right-click a file › Scripts › Ask Claude'],
            ['aiindicator', 'Top bar', 'A small AI mark that shows when Claude is working'],
        ]},
    ]},
    {id: 'voice', title: 'Voice', about: 'Hearing, talking back, voice typing', icon: 'audio-input-microphone-symbolic', groups: [
        {title: 'Hearing', rows: [
            ['autolisten', 'Listen when it opens', 'Off: Claude opens with the keyboard instead'],
            ['hearlang', 'I speak', 'Pick one if Claude often hears the wrong language'],
            ['hearing', 'Hearing', 'Accurate understands Persian better'],
        ]},
        {title: 'Talking', rows: [
            ['speak', 'Talk back', 'Claude says its answers out loud'],
            ['readaloud', 'Read aloud', 'A small button at a selected text reads it to you, Persian and English, on this PC. Works without Claude.'],
            ['voice', 'Claude’s voice', 'Automatic: the same language as the answer'],
            ['live', 'Live conversation', 'After a spoken answer Claude listens again. Silence or “thanks” ends it.'],
        ]},
        {title: 'Typing', rows: [
            ['dictation', 'Voice typing',
                'The microphone next to the cursor and in the dock: speak, and your words are typed where the cursor is, in any app. Heard on this PC only.'],
        ]},
    ]},
    {id: 'privacy', title: 'Privacy', about: 'What Claude can see, remember and do', icon: 'security-high-symbolic', groups: [
        {title: 'Claude can do', rows: [
            ['access', 'Claude’s freedom',
                'Ask first: asks before every change. Smart: everyday things and your own files without asking. Disks and the admin password stay off limits.'],
        ]},
        {title: 'Claude can see', rows: [
            ['screen', 'The screen', 'A picture of the screen when you call Claude'],
            ['selection', 'Selected text', 'Text you selected goes with your question'],
            ['notifications', 'Notifications', '“What did I miss?”: Claude sums up what is waiting, and tells you when many came while you were away'],
        ]},
        {title: 'This PC can remember', rows: [
            ['recall', 'Screen memory', 'Finds “that site I saw yesterday”: the words of the window in front, with a small picture, only on this PC, for 14 days. Settings › Files › Seen before'],
        ]},
        {title: 'Claude can remember', rows: [
            ['memory', 'Remember me', 'What you ask it to remember, in ~/AI/memory.md'],
            ['bridge', 'Shared memory (AI Bridge)', 'Uses and adds to the memory your other AIs share (Claude account connector)'],
        ]},
    ]},
    {id: 'desktop', title: 'Desktop', about: 'Notifications, windows, typing, lock screen', icon: 'video-display-symbolic', weather: true, groups: [
        {title: 'Notifications and plans', rows: [
            ['center', 'Widgets and grouped notifications', 'Click the clock: weather, battery, the Persian date, and notifications by app'],
            ['plans', 'Plans and tasks', 'Your own calendar in the clock menu: write “Dentist tomorrow 16:30” and it reminds you. All of them, and your week, in Settings › Plans.'],
            ['osd', 'Volume and brightness', 'Small pop-ups above the dock, with the percentage. You can also ask Claude: “volume 40”.'],
            ['island', 'Live capsule', 'What goes on now, small in the top bar: a call, a timer, a download, music. Click it for its buttons.'],
            ['lock', 'Lock screen', 'A clear wallpaper, a big clock, the weather, the battery and the sign of 4lii OS'],
            ['standby', 'Big clock when you are away', 'After 3 minutes: the time, both dates, the weather and the music, until you touch something or the screen goes dark'],
            ['persiancal', 'Persian calendar', 'The clock menu shows the Persian month with holidays and occasions; one button shows the other calendar'],
        ]},
        {title: 'On the desktop', rows: [
            ['widgets', 'Widgets on the desktop', 'Behind the windows: the time and both dates, the weather, notes and a timer. Drag the clock to move them; each new note has its own place.'],
            ['wplans', 'Widget: today’s plans', 'What is to do today, on the desktop'],
            ['wcountdown', 'Widget: days until', 'Counts the days to Nowruz, or to a day you choose'],
            ['wprices', 'Widget: currency and gold', 'Dollar, euro, gold and the Emami coin in toman, from tgju.org, every 20 minutes'],
            ['wmusic', 'Widget: music', 'The song that plays, while something plays'],
            ['wphoto', 'Widget: photo frame', 'Your own pictures, from the Pictures folder, a new one every ten minutes'],
            ['livewall', 'Live wallpaper', 'The wallpaper moves as slowly as clouds. It rests behind windows, on the battery, and when nobody is there.'],
        ]},
        {title: 'Typing and floating buttons', rows: [
            ['suggest', 'Suggestions', 'A feature offers itself when it helps, with one small button. At most one in 10 minutes; one you ignore three times stays away. Off and on again brings them all back.'],
            ['floating', 'Floating buttons', 'They come where you need them, in any app: emoji, voice and clipboard while you type, copy and Ask Claude on selected text, places after you move a window.'],
            ['emoji', 'Emoji picker', 'The smiley next to the cursor and in the dock: search in English or Persian, click one and it is typed'],
            ['screenkeys', 'Keyboard on the screen', 'It floats: move it, make it bigger, Persian and English, or speak instead. In the Control Center; on a touch screen it comes by itself'],
            ['langpill', 'Show the language', 'A quick sign in the middle of the screen when the keyboard changes, like EN'],
        ]},
        {title: 'Control Center', rows: [
            ['maccc', 'Control Center like on a phone', 'The top-right menu with controls you can move, size and add, on pages. Off: the plain one.'],
            ['modes', 'Modes', 'Work, Movie, Game and Sleep: notifications, sound, light and power together. Everything goes back afterwards.'],
            ['appvolume', 'Volume of each app', 'The arrow next to the volume slider, while something plays'],
            ['captions', 'Captions', 'Live captions: what the PC plays, as text on the screen. Heard on this PC only, never the microphone.'],
            ['gametile', 'Game tile', 'There while a game is open: pause it, pause it and sleep, speed and heat, frame limit'],
            ['fpsshow', 'Speed and heat on a game', 'Frames a second, heat and use, in a corner of the game (Settings › Games)'],
            ['fpslimit', 'Frame limit for games', 'Fewer frames: a cooler, quieter PC'],
            ['sysmon', 'System', 'Processor, memory, heat and internet speed, and a button to close a heavy app. It looks only while the menu is open.'],
        ]},
        {title: 'iPhone', rows: [
            ['phone', 'iPhone on this PC', 'Over Bluetooth, set up in Settings › Phone. Off: this PC leaves the phone alone.'],
            ['phonenotify', 'Its notifications', 'They come like the ones of this PC, under the clock too. Closing one with its button clears it on the phone.'],
            ['phonecalls', 'Its calls', 'A card at the top: answer, decline, talk on this PC or on the phone'],
            ['phonemedia', 'What it plays', 'Title and buttons under the clock, on the lock screen and on the media keys'],
            ['phonesound', 'Its music from these speakers', 'This PC is then a speaker for the iPhone'],
            ['phonecode', 'Copy codes with one button', 'A message with a log-in code gets a “Copy” button'],
            ['phonepause', 'Pause for calls', 'What plays on this PC stops for a call, and goes on after it'],
            ['phonebattery', 'Say when its battery is low', 'Once, at 20%'],
            ['phonelock', 'Lock when it goes away', 'You leave with the iPhone: this PC warns, then locks. It comes back unlocked only with your password.'],
        ]},
        {title: 'Windows and the mouse', rows: [
            ['snap', 'Window layouts', 'Move a window and buttons for its place appear; or drag it to the top. When the system’s own tiling is on, it does the dragging.'],
            ['windowtools', 'On top, or small in a corner', 'Move a window: buttons keep it above the others, or show a live copy in a corner. A browser’s small video stays on top by itself.'],
            ['softwindows', 'Soft windows', 'Windows open gently, and go into their icon in the dock when you put them away'],
            ['gestures', 'Draw with the right button', 'Hold the right button on a window’s title bar and draw a line: back, forward, full size, put away, close. Hold it still to see them all.'],
            ['findpointer', 'Find the pointer', 'Shake the mouse, and a big pointer shows where it is'],
            ['scrolllevels', 'Scroll on the top bar', 'The volume; on the left half, the brightness'],
            ['switcher', 'Alt+Tab with pictures', 'See the windows themselves. W closes the chosen one.'],
            ['stage', 'Stage Manager', 'The window you use in the middle, the others as small pictures at the left. Click one to change places.'],
            ['sets', 'App sets', 'Apps that open together, each window in its place. In the Control Center: save what is open, open it again.'],
            ['restore', 'Carry on after a restart', 'The apps that were open come back, each window in its place. Pages and documents depend on the app.'],
        ]},
        {title: 'Files', rows: [
            ['shelf', 'Shelf', 'Drag files to the right edge of the screen: they wait there until you drag them out somewhere else'],
            ['preview', 'Quick preview', 'Press Space on a file in Files to see it without opening it'],
            ['filetools', 'More for files', 'Right-click files › Scripts: rename many at once, or send them to a phone or PC on your Wi-Fi'],
            ['tidy', 'Tidy Downloads', 'A line with a button when Downloads is full of files; you choose what moves where'],
            ['photosearch', 'Find photos by what is in them', 'In the menu’s search: “dog on the beach”. It works without the internet; Settings › Files gets it ready'],
        ]},
        {title: 'Small tools', rows: [
            ['shots', 'After a screenshot', 'A small picture in the corner: draw on it, hide a part, cut it, show the file or delete it'],
            ['screentools', 'Words and colours from the screen', 'Copy the words in a picture or video (English and Persian, read on this PC), or the colour of any point'],
            ['clipboard', 'Clipboard history', 'The last 30 things you copied, one click to paste. Forgotten when you lock or log out.'],
            ['snippets', 'Snippets', 'A short word becomes a longer text, like “;addr” your address. Make them in Settings › Tools.'],
            ['awake', 'Keep awake', 'In the Control Center: no sleep and no dark screen, for a time or until you turn it off'],
        ]},
        {title: 'Your time', rows: [
            ['focus', 'Focus timer', 'In the Control Center: work without pop-ups, then a break, and again'],
            ['eyebreaks', 'Rest for the eyes', 'After each 20 minutes at the screen: 20 seconds to look far away'],
            ['screentime', 'Screen time', 'How long you use each app, in Settings › This PC. Only this PC knows it.'],
            ['sounds', 'Background sounds', 'In the Control Center: rain, sea, wind, fire or a café, made on this PC'],
        ]},
        {title: 'Internet and privacy', rows: [
            ['guest', 'Guest mode', 'For lending this PC for a moment: only a clean browser, a calculator and games. Your windows, chats and notifications are away; ending it asks for the password.'],
            ['locked', 'Locked folder', 'A folder with its own password, encrypted. It locks itself with the screen. Made in Settings › Privacy.'],
            ['sensors', 'Camera and microphone', 'Says when an app uses the camera, and keeps a list of who used both, in Settings › Privacy'],
            ['netuse', 'Internet use', 'How much each day, and a warning before your package is used up'],
            ['lowdata', 'Low data', 'In the Control Center: updates and cloud files wait, for slow or costly internet'],
            ['dns', 'DNS button', 'In the Control Center: another DNS server with one click, and back'],
        ]},
        {title: 'Pictures, videos and messages', rows: [
            ['studio', 'Ready to post or send', 'Right-click pictures, videos or PDFs › Scripts: take the background away, sizes for Instagram, your logo, cutting, subtitles, smaller files. All on this PC.'],
            ['recorder', 'Screen recorder', 'A bar that records the screen, a part or a window, with your voice, the PC’s sound and you in a circle; then cut it or add subtitles'],
        ]},
        {title: 'Hot corners', rows: [
            ['corners', 'Hot corners', 'Rest the pointer in a corner of the screen for a moment. Not in full-screen apps.'],
            ['cornertl', 'Top left', 'What it does'],
            ['cornertr', 'Top right', 'What it does'],
            ['cornerbl', 'Bottom left', 'What it does'],
            ['cornerbr', 'Bottom right', 'What it does; show the desktop: the second time, the windows come back'],
        ]},
        {title: 'Dock, bar and menu', rows: [
            ['macdock', 'Dock at the bottom', 'Right-click an app in the dock to keep it there or remove it. The system’s taskbar steps aside while it’s on.'],
            ['macbar', 'Top bar like macOS', 'The 4lii menu and the name of the app you are using, at the top left'],
            ['smartmenu', 'Smart menu', 'Tap the Windows key. Off: the tap opens the system’s own menu'],
        ]},
    ]},
    {id: 'look', title: 'Look', about: 'Themes, app icons, Mac style, edges', icon: 'applications-graphics-symbolic', groups: [
        {title: 'Style', rows: [
            ['theme', 'Theme', 'Wallpaper, icons and one colour for everything. See them on the Themes page.'],
            ['autodark', 'Light by day, dark by night', 'Changes at sunrise and sunset of your city. The Mac look, which is dark, is then for the night.'],
            ['splash', 'Start screen', 'The sign of 4lii OS after you log in, while the desktop gets ready'],
            ['maclook', 'Mac look', 'A dark macOS-style look for apps, and the Mac cursor'],
        ]},
        {title: 'Apps', rows: [
            ['ownapps', 'Our apps instead of the system’s', 'Photos, Documents, Notes, Calculator, Clock, Camera, Player, Mail and Browser. The system’s own leave the app menu; off brings them back.'],
            ['appicons', 'One design for all app icons', 'Rounded icons in the colour of the theme. New apps get one too.'],
            ['iconshape', 'Shape of the icons', 'Rounded corners, or full circles'],
            ['rainbowapps', 'Apps match the desktop', 'Files, Contacts, Calculator and the others: the theme’s colour, soft tint and round corners. They pick it up the next time they open.'],
        ]},
        {title: 'Edges in the theme’s colour', rows: [
            ['rainbowmenus', 'Menus and notifications', 'A soft edge around them'],
            ['glow', 'Claude’s panel', 'The screen’s edges glow while Claude is open'],
            ['rainbowwork', 'While Claude works', 'So you can see it is busy after you close it'],
        ]},
    ]},
];

// one tap sets many options at once (the Simple page); voice and hold time stay as they are
const PRESET_KEYS = ['hold', 'wake', 'speak', 'live', 'notifications', 'screen', 'selection', 'memory', 'bridge', 'files', 'search', 'history', 'autolisten',
    'glow', 'rainbowmenus', 'rainbowwork', 'aiindicator',
    'smartmenu', 'macbar', 'maclook', 'macdock', 'answers', 'access'];
export const PRESETS = {
    simple: Object.fromEntries(PRESET_KEYS.map(k => [k, DEFAULTS[k]]).concat([
        ['wake', 'off'], ['speak', 'off'], ['live', 'off'], ['screen', 'off'], ['selection', 'off'], ['rainbowmenus', 'off'],
        ['access', 'ask']])),
    balanced: Object.fromEntries(PRESET_KEYS.map(k => [k, DEFAULTS[k]])),
    everything: Object.fromEntries(PRESET_KEYS.map(k => [k, k in CHOICES ? DEFAULTS[k] : 'on']).concat([
        ['answers', 'detailed'], ['access', 'smart']])),
};
export const PRESET_NAMES = [['simple', 'Simple', 'The basics: hold the Windows key, type or talk, Claude asks first'],
    ['balanced', 'Balanced', 'Recommended: voice, Hey Claude, and it can see the screen'],
    ['everything', 'Everything', 'Every feature on, longer answers']];

// which preset the settings match now (null: your own mix)
export function currentPreset(conf) {
    for (const [name, preset] of Object.entries(PRESETS)) {
        if (Object.entries(preset).every(([k, v]) => conf[k] === v)) return name;
    }
    return null;
}

// buttons on the settings page (run by the extension over D-Bus: Action). Others have their own place in Settings:
// Tools (area, clipboard, missed), This PC, Chats (clearhistory), Memory (forget), + (new)
export const ACTIONS = [
    ['tour', 'Welcome tour', 'Show me around again'],
    ['waketest', 'Test “Hey Claude”', 'Checks the microphone and shows what Claude hears'],
    ['update', 'Updates', 'New versions of 4lii OS, and what is new'],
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
    for (const key of Object.keys(CHOICES)) {
        if (!validValue(key, conf[key])) conf[key] = DEFAULTS[key];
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
    if (key === 'theme') return isTheme(value);
    if (key in CHOICES) return CHOICES[key].some(([v]) => v === value);
    return value === 'on' || value === 'off';
}
