// The Control Center: GNOME's own top-right menu, laid out like the one of a phone. Controls of three sizes on pages, sliders,
// what plays, a gallery to add more, and every switch of 4lii OS. It is still GNOME's menu: its tiles stay in there, unseen,
// and ours show them and press them, so what GNOME (or another extension) adds keeps working. Off (`maccc`): GNOME's own look.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {ask} from './ai.js';
import {hint} from './hint.js';
import {allModes} from './modes.js';
import {CHOICES, PAGES} from './taste.js';

const FILE = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace', 'control-center.json']);
const COLUMNS = 4, CELL = 74, GAP = 12, HOLD_MS = 450, MOVE_MS = 180;
const CONNECT = ['wifi', 'bluetooth', 'airplane', 'wired', 'vpn', 'phone', 'modem', 'hotspot'];
const SWITCHES = new Set(['wifi', 'bluetooth', 'airplane', 'night', 'dark', 'rotate', 'captions']);  // tiles that only go on and off
const SHAPES = {s: [1, 1], m: [2, 1], l: [2, 2], v: [1, 2], w: [4, 2], b: [4, 1]};  // columns, rows
const panel = () => Main.panel.statusArea.quickSettings;

// the pages at the first start; [control, size]. A control that is new in an update joins its page by itself.
const START = [
    ['Favourites', 'starred-symbolic', [['ai', 'b'], ['connect', 'l'], ['media', 'l'], ['volume', 'v'], ['brightness', 'v'], ['mode', 'm'], ['dnd', 's'], ['dark', 's'],
        ['phone', 'm'], ['screenshot', 's'], ['record', 's'], ['clipboard', 's'], ['night', 's'], ['captions', 's'], ['keyboard', 's'], ['awake', 's'], ['focus', 's']]],
    ['Sound', 'audio-volume-high-symbolic', [['media', 'w'], ['volume', 'v'], ['microphone', 'v'], ['appvolume', 'm'], ['captions', 'm'], ['set:phonesound', 'm'], ['set:osd', 'm']]],
    ['Connections', 'network-wireless-symbolic', [['wifi', 'm'], ['bluetooth', 'm'], ['wired', 'm'], ['vpn', 'm'], ['airplane', 'm'], ['modem', 'm'], ['dns', 'm'], ['lowdata', 'm'], ['netuse', 'm'], ['location', 's'], ['sensors', 's']]],
    ['iPhone', 'phone-symbolic', [['phone', 'w'], ['hotspot', 'm'], ['phonescreen', 'm'], ['phonephotos', 'm'], ['set:phonelock', 'm'], ['set:phonenotify', 's'], ['set:phonecalls', 's'],
        ['set:phonemedia', 's'], ['set:phonesound', 's'], ['set:phonecode', 's'], ['set:phonebattery', 's'], ['set:phonepause', 's']]],
    ['Tools', 'applications-utilities-symbolic', [['ai', 'b'], ['claude', 'm'], ['missed', 'm'], ['dictate', 's'], ['area', 's'], ['translate', 's'], ['whatserror', 's'], ['keyboard', 's'], ['readaloud', 's'], ['studio', 's'], ['shop', 's'], ['week', 's'], ['guide', 'm'], ['practice', 'm'], ['shelf', 's'], ['locked', 's'], ['guest', 's'], ['player', 's'], ['browser', 's'], ['mail', 's'], ['gallery', 's'], ['documents', 's'], ['notes', 's'], ['calculator', 's'], ['clock', 's'], ['camera', 's'], ['askfolder', 's'], ['seen', 's'], ['emoji', 's'], ['note', 's'], ['arrange', 's'], ['snap', 's'], ['clipboard', 's'],
        ['screenshot', 's'], ['words', 's'], ['colour', 's'], ['ontop', 's'], ['mini', 's'], ['snippets', 's'], ['photos', 's'], ['tidy', 's'], ['twice', 's'], ['sets', 'm'], ['awake', 'm'], ['focus', 'm'], ['standby', 's'], ['screentime', 's'], ['stage', 'm'], ['sysmon', 'm'], ['game', 'm'], ['power', 'm'], ['plans', 's'], ['set:widgets', 's'], ['set:floating', 's'], ['set:corners', 's'], ['set:suggest', 's']]],
];

// a sign and a short name for a setting as a control (else its page's sign and its own name)
const FACES = {
    hold: ['input-keyboard'], wake: ['audio-input-microphone', 'Wake word'], history: ['document-open-recent', 'Keep chats'], aibuttons: ['view-app-grid', 'Buttons in the dock'],
    aicenter: ['preferences-system-notifications', 'Sum up news'], aiwindows: ['view-grid', 'Place windows'], aipreview: ['view-reveal', 'Sum up files'], aiwriting: ['document-edit', 'Writing help'],
    aishots: ['applets-screenshooter', 'Read pictures'], aisystem: ['computer', 'PC advice'], aimodes: ['emblem-system', 'Modes by words'], aicontrol: ['preferences-system', 'Claude in here'], aifind: ['system-search', 'Find by words'],
    ainames: ['document-edit', 'Name files'], aicaptions: ['media-view-subtitles', 'Sum up sound'], aigames: ['applications-games', 'Game advice'], aiphone: ['phone', 'Phone help'],
    ainote: ['accessories-text-editor', 'Note help'], airestore: ['document-open-recent'], ailock: ['system-lock-screen', 'Lock line'], search: ['system-search', 'In the search'], files: ['folder', 'In Files'],
    aiindicator: ['starred', 'In the top bar'], autolisten: ['audio-input-microphone', 'Listen at once'], speak: ['audio-speakers', 'Talk back'], live: ['chat-message-new', 'Live talk'],
    dictation: ['audio-input-microphone', 'Voice typing'], screen: ['view-reveal', 'See the screen'], selection: ['edit-select-all', 'Selected text'], notifications: ['preferences-system-notifications', 'Read news'],
    memory: ['user-bookmarks'], bridge: ['emblem-shared', 'AI Bridge'], center: ['x-office-calendar', 'Clock menu'], widgets: ['view-app-grid', 'Widgets'], osd: ['multimedia-volume-control', 'Level pop-ups'],
    lock: ['system-lock-screen', 'Lock look'], suggest: ['dialog-information', 'Suggestions'], floating: ['view-more-horizontal', 'Floating buttons'], emoji: ['face-smile'], langpill: ['preferences-desktop-locale', 'Show language'],
    modes: ['emblem-default'], appvolume: ['audio-volume-medium', 'App volume'], captions: ['media-view-subtitles'], gametile: ['applications-games'], fpsshow: ['power-profile-performance', 'Game numbers'],
    sysmon: ['computer'], phone: ['phone', 'iPhone'], phonenotify: ['preferences-system-notifications', 'Phone news'], phonecalls: ['call-start', 'Phone calls'], phonemedia: ['emblem-music', 'Phone music'],
    phonesound: ['audio-speakers', 'Phone sound here'], phonecode: ['edit-copy', 'Copy codes'], phonelock: ['system-lock-screen', 'Auto-lock'],
    screenkeys: ['input-keyboard', 'Screen keyboard'], aikeys: ['starred', 'Keyboard help'],
    recorder: ['media-record', 'Recorder'],
    studio: ['image-x-generic', 'Ready to post'],
    aireply: ['mail-reply-sender', 'Ready replies'],
    aistudio: ['starred', 'Posts with Claude'],
    plans: ['x-office-calendar', 'Plans'],
    aiplans: ['x-office-calendar', 'Plan with Claude'],
    aiguide: ['find-location-symbolic', 'Show me how'],
    aipractice: ['audio-input-microphone-symbolic', 'Practice'],
    shelf: ['folder-download', 'Shelf'],
    gestures: ['input-mouse', 'Draw a line'],
    softwindows: ['focus-windows', 'Soft windows'],
    scrolllevels: ['audio-volume-high', 'Scroll sound'],
    findpointer: ['input-mouse', 'Find pointer'],
    livewall: ['preferences-desktop-wallpaper', 'Live wallpaper'],
    wplans: ['x-office-calendar', 'Plans widget'],
    wcountdown: ['alarm', 'Countdown'],
    wprices: ['accessories-calculator', 'Prices'],
    wmusic: ['audio-x-generic', 'Music widget'],
    wphoto: ['image-x-generic', 'Photo frame'],
    locked: ['system-lock-screen', 'Locked folder'],
    guest: ['avatar-default', 'Guest mode'],
    asklock: ['system-lock-screen', 'Ask when locked'],
    aiplayer: ['starred', 'Song lists'],
    aibrowser: ['starred', 'Web pages'],
    aimail: ['mail-unread', 'Emails'],
    aiphotos: ['image-x-generic', 'Photos'],
    aidocuments: ['x-office-document', 'Documents'],
    ainotes: ['document-edit', 'Notes'],
    aicalc: ['accessories-calculator', 'Sums'],
    airecordings: ['audio-input-microphone', 'Recordings'],
    ownapps: ['view-grid', 'Our apps'],
    readaloud: ['audio-speakers', 'Read aloud button'], aitranslate: ['preferences-desktop-locale', 'Translate screen'], aierror: ['dialog-warning', 'Explain errors'], aifolder: ['folder-open', 'Ask folders'], recall: ['document-open-recent', 'Screen memory'],
    dns: ['network-server', 'DNS button'], lowdata: ['network-cellular-signal-weak', 'Low data'], netuse: ['network-transmit-receive', 'Count internet'], sensors: ['camera-web', 'Camera watch'], photosearch: ['image-x-generic', 'Photos in search'], tidy: ['folder-download', 'Tidy reminder'],
    island: ['view-more-horizontal', 'Live capsule'], standby: ['preferences-desktop-screensaver', 'Big clock'], sounds: ['weather-showers', 'Sounds'], focus: ['preferences-system-time', 'Focus timer'], eyebreaks: ['view-reveal', 'Eye breaks'], screentime: ['x-office-calendar', 'Screen time'], persiancal: ['x-office-calendar', 'Persian calendar'],
    screentools: ['color-select', 'Words and colours'], windowtools: ['view-pin', 'Window tools'], awake: ['weather-clear', 'Keep awake'], sets: ['view-grid', 'App sets'], snippets: ['insert-text', 'Snippets'],
    phonebattery: ['battery-caution', 'Phone battery low'], phonepause: ['media-playback-pause', 'Pause for calls'], snap: ['view-dual', 'Layouts'], switcher: ['view-paged', 'Big Alt+Tab'], filetools: ['folder', 'File tools'], preview: ['view-reveal'],
    restore: ['document-open-recent', 'Carry on'], shots: ['camera-photo', 'Shot buttons'], clipboard: ['edit-paste', 'Keep copies'], corners: ['view-fullscreen'], macdock: ['go-bottom', 'Dock'], macbar: ['go-top', 'Mac bar'],
    smartmenu: ['view-app-grid'], autodark: ['weather-clear-night', 'Dark at night'], splash: ['start-here'], maclook: ['preferences-desktop-appearance'], appicons: ['applications-graphics', 'One icon style'],
    rainbowapps: ['applications-graphics', 'Apps match'], rainbowmenus: ['view-restore', 'Menu edges'], glow: ['starred', 'Panel edges'], rainbowwork: ['content-loading', 'Work edges'],
};

const settingsOf = schema => (Gio.SettingsSchemaSource.get_default().lookup(schema, true) ? new Gio.Settings({schema_id: schema}) : null);
const ROWS = () => PAGES.flatMap(p => p.groups.flatMap(g => g.rows.map(row => [p, g, ...row])));

// ------------------------------------------------------------------ what a control is: {title, group, icon, sizes, there(), get(), press(), more()}
export class Controls {
    constructor(ext) {
        this.ext = ext;
        this._all = new Map();
        const q = panel();
        const net = q._network, item = part => q[part]?.quickSettingsItems[0];
        const tile = (id, title, icon, group, find) => this.add(id, {title, icon, group, tile: find});
        tile('wifi', 'Wi-Fi', 'network-wireless-symbolic', 'Connections', () => net?._wirelessToggle);
        tile('wired', 'Cable', 'network-wired-symbolic', 'Connections', () => net?._wiredToggle);
        tile('modem', 'Mobile internet', 'network-cellular-symbolic', 'Connections', () => net?._modemToggle);
        tile('bttether', 'Phone internet', 'network-cellular-symbolic', 'Connections', () => net?._btToggle);
        tile('vpn', 'VPN', 'network-vpn-symbolic', 'Connections', () => net?._vpnToggle);
        tile('bluetooth', 'Bluetooth', 'bluetooth-active-symbolic', 'Connections', () => item('_bluetooth'));
        tile('airplane', 'Airplane mode', 'airplane-mode-symbolic', 'Connections', () => item('_rfkill'));
        tile('night', 'Night Light', 'night-light-symbolic', 'Screen', () => item('_nightLight'));
        tile('dark', 'Dark style', 'dark-mode-symbolic', 'Screen', () => item('_darkMode'));
        tile('power', 'Power mode', 'power-profile-balanced-symbolic', 'This PC', () => item('_powerProfiles'));
        tile('rotate', 'Auto-rotate', 'rotation-allowed-symbolic', 'Screen', () => item('_autoRotate'));
        for (const [id, title, icon, group, key] of [['mode', 'Mode', 'emblem-default-symbolic', 'This PC', 'modes'], ['phone', 'iPhone', 'phone-symbolic', 'Connections', 'phone'],
            ['awake', 'Keep awake', 'weather-clear-symbolic', 'This PC', 'awake'], ['sets', 'App sets', 'view-grid-symbolic', 'Tools', 'sets'],
            ['dns', 'DNS', 'network-server-symbolic', 'Connections', 'dns'], ['lowdata', 'Low data', 'network-cellular-signal-weak-symbolic', 'Connections', 'lowdata'], ['netuse', 'Internet use', 'network-transmit-receive-symbolic', 'Connections', 'netuse'],
            ['sounds', 'Background sound', 'weather-showers-symbolic', 'Sound', 'sounds'], ['focus', 'Focus timer', 'preferences-system-time-symbolic', 'Tools', 'focus'],
            ['game', 'Game', 'applications-games-symbolic', 'This PC', 'gametile'], ['captions', 'Captions', 'media-view-subtitles-symbolic', 'Sound', 'captions'],
            ['sysmon', 'System', 'computer-symbolic', 'This PC', 'sysmon']]) tile(id, title, icon, group, () => ext[`_part_${key}`]?._tile);

        this.add('ai', {title: 'Tell Claude', about: 'Type or say what to change: “quieter, darker, no pop-ups”', icon: ext.claudeIcon(), group: 'Claude', sizes: ['b'], build: 'ai',
            there: () => ext.canAI('aicontrol')});
        this.add('connect', {title: 'Connections', icon: 'network-wireless-symbolic', group: 'Connections', sizes: ['l', 'w'], build: 'connect',
            there: () => CONNECT.some(id => this.get(id).there())});
        this.add('media', {title: 'What plays', icon: 'audio-x-generic-symbolic', group: 'Sound', sizes: ['l', 'w'], build: 'media'});
        const slider = (id, title, icon, group, find) => this.add(id, {title, icon, group, sizes: ['v'], build: 'slider', slider: find, there: () => !!find()?.visible,
            more: () => (find().menuEnabled ? find().menu : null)});
        slider('volume', 'Volume', 'audio-volume-high-symbolic', 'Sound', () => q._volumeOutput?._output);
        slider('microphone', 'Microphone', 'audio-input-microphone-symbolic', 'Sound', () => q._volumeInput?._input);
        slider('brightness', 'Brightness', 'display-brightness-symbolic', 'Screen', () => item('_brightness'));
        this.add('appvolume', {title: 'App volume', icon: 'audio-volume-medium-symbolic', group: 'Sound', there: () => ext.conf.appvolume === 'on' && !!q._volumeOutput?._output,
            words: () => (ext._part_appvolume?._rows?.size ? `${ext._part_appvolume._rows.size} playing` : 'Nothing plays'), open: () => q._volumeOutput._output.menu});

        this._toggle('dnd', 'Do Not Disturb', 'notifications-disabled-symbolic', 'This PC', 'org.gnome.desktop.notifications', 'show-banners', true);
        this._toggle('location', 'Location', 'location-services-active-symbolic', 'Connections', 'org.gnome.system.location', 'enabled');
        this._toggle('contrast', 'High contrast', 'preferences-desktop-accessibility-symbolic', 'Accessibility', 'org.gnome.desktop.a11y.interface', 'high-contrast');
        this.add('keyboard', {title: 'Screen keyboard', about: 'It floats: type with the mouse or a finger, or speak', icon: 'input-keyboard-symbolic', group: 'Tools', closes: true, there: () => !!ext._part_screenkeys,
            get: () => ({on: ext._part_screenkeys.visible}), press: () => ext._part_screenkeys.toggle()});
        // GNOME's own one, only while ours is off: one keyboard, not two
        if (ext.conf.screenkeys !== 'on') this._toggle('osk', 'Keyboard on the screen', 'input-keyboard-symbolic', 'Accessibility', 'org.gnome.desktop.a11y.applications', 'screen-keyboard-enabled');
        this._toggle('magnifier', 'Zoom', 'zoom-in-symbolic', 'Accessibility', 'org.gnome.desktop.a11y.applications', 'screen-magnifier-enabled');
        this._toggle('reader', 'Screen reader', 'audio-speakers-symbolic', 'Accessibility', 'org.gnome.desktop.a11y.applications', 'screen-reader-enabled');
        this._toggle('sticky', 'Sticky keys', 'input-keyboard-symbolic', 'Accessibility', 'org.gnome.desktop.a11y.keyboard', 'stickykeys-enable');
        this._toggle('percent', 'Battery percentage', 'battery-good-symbolic', 'This PC', 'org.gnome.desktop.interface', 'show-battery-percentage');
        this._toggle('animations', 'Animations', 'view-paged-symbolic', 'Screen', 'org.gnome.desktop.interface', 'enable-animations');
        this._toggle('events', 'Sounds of the system', 'preferences-system-notifications-symbolic', 'Sound', 'org.gnome.desktop.sound', 'event-sounds');
        const text = settingsOf('org.gnome.desktop.interface');
        this.add('largetext', {title: 'Large text', icon: 'zoom-in-symbolic', group: 'Accessibility', get: () => ({on: text.get_double('text-scaling-factor') > 1.01}),
            press: () => text.set_double('text-scaling-factor', text.get_double('text-scaling-factor') > 1.01 ? 1 : 1.25)});

        const phone = () => ext._part_phone;
        this.add('hotspot', {title: 'Phone internet', about: 'Over Bluetooth, for when there is no Wi-Fi. It is slower, and uses the phone’s data.', icon: 'network-cellular-symbolic', group: 'Connections', there: () => !!phone()?._state.phone,
            get: () => ({on: phone()._state.internet === 'on', words: phone()._state.internet === 'busy' ? 'Connecting…' : undefined}), press: () => phone().tools.internet(phone()._state.internet !== 'on')});
        this.add('phonescreen', {title: 'Phone screen', about: 'The iPhone’s screen in a window, over your Wi-Fi (AirPlay)', icon: 'video-display-symbolic', group: 'Connections', there: () => !!phone(),
            get: () => ({on: phone().tools.running('screen'), words: phone().tools.words('screen') || undefined}), press: () => phone().tools.screen()});
        this.add('phonephotos', {title: 'Phone photos', about: 'New photos and videos of an iPhone on the cable, to Pictures', icon: 'camera-photo-symbolic', group: 'Connections', there: () => !!phone(),
            get: () => ({on: phone().tools.running('photos'), words: phone().tools.words('photos') || undefined}), press: () => phone().tools.photos()});

        const act = (id, title, icon, group, name, setting = null) => this.add(id, {title, icon, group, closes: true, there: () => !setting || ext.conf[setting] === 'on',
            press: () => ext.Action(name)});
        this.add('claude', {title: 'Ask Claude', icon: ext.claudeIcon(), group: 'Claude', closes: true, there: () => ext.conf.enabled === 'on', press: () => ext.show(ext.voiceFirst())});
        act('missed', 'Missed news', 'preferences-system-notifications-symbolic', 'Claude', 'missed', 'enabled');
        act('area', 'Ask about an area', 'view-fullscreen-symbolic', 'Claude', 'area', 'enabled');
        act('translate', 'Translate an area', 'preferences-desktop-locale-symbolic', 'Claude', 'translate', 'aitranslate');
        act('whatserror', 'What does it mean?', 'dialog-warning-symbolic', 'Claude', 'whatserror', 'aierror');
        act('askfolder', 'Ask a folder', 'folder-open-symbolic', 'Claude', 'askfolder', 'aifolder');
        act('studio', 'Ready to post', 'image-x-generic-symbolic', 'Tools', 'studio', 'studio');
        act('shop', 'Shop notes', 'mail-reply-sender-symbolic', 'Claude', 'shop', 'aireply');
        act('plans', 'Plans', 'x-office-calendar-symbolic', 'Tools', 'plans', 'plans');
        act('week', 'Your week', 'document-open-recent-symbolic', 'Tools', 'week', 'plans');
        act('guide', 'Show me how', 'find-location-symbolic', 'Claude', 'guide', 'aiguide');
        act('practice', 'English practice', 'audio-input-microphone-symbolic', 'Claude', 'practice', 'aipractice');
        act('shelf', 'Shelf', 'folder-download-symbolic', 'Tools', 'shelf', 'shelf');
        act('locked', 'Locked folder', 'system-lock-screen-symbolic', 'Tools', 'locked', 'locked');
        act('guest', 'Guest mode', 'avatar-default-symbolic', 'Tools', 'guest', 'guest');
        act('player', 'Player', 'multimedia-player-symbolic', 'Tools', 'player', null);
        act('browser', 'Browser', 'web-browser-symbolic', 'Tools', 'browser', null);
        act('mail', 'Mail', 'mail-unread-symbolic', 'Tools', 'mail', null);
        act('gallery', 'Photos', 'image-x-generic-symbolic', 'Tools', 'gallery', null);
        act('documents', 'Documents', 'x-office-document-symbolic', 'Tools', 'documents', null);
        act('notes', 'Notes', 'document-edit-symbolic', 'Tools', 'notes', null);
        act('calculator', 'Calculator', 'accessories-calculator-symbolic', 'Tools', 'calculator', null);
        act('clock', 'Clock', 'alarm-symbolic', 'Tools', 'clock', null);
        act('camera', 'Camera', 'camera-photo-symbolic', 'Tools', 'camera', null);
        act('seen', 'Seen before', 'document-open-recent-symbolic', 'Tools', 'seen');
        this.add('readaloud', {title: 'Read aloud', about: 'The text you selected', icon: 'audio-speakers-symbolic', group: 'Tools', closes: true, there: () => !!ext._part_readaloud,
            get: () => ({on: ext._part_readaloud.reading}), press: () => ext._part_readaloud.toggle()});
        this.add('record', {title: 'Record the screen', about: 'The screen, a part or a window; again to stop', icon: 'media-record-symbolic', group: 'Tools', closes: true, there: () => !!ext._part_recorder,
            get: () => ({on: ext._part_recorder.on}), press: () => ext._part_recorder.toggle()});
        act('arrange', 'Claude places windows', 'view-grid-symbolic', 'Claude', 'arrange', 'aiwindows');
        act('dictate', 'Voice typing', 'audio-input-microphone-symbolic', 'Tools', 'dictate', 'dictation');
        act('clipboard', 'Things you copied', 'edit-paste-symbolic', 'Tools', 'clipboard', 'clipboard');
        act('emoji', 'Emoji', 'face-smile-symbolic', 'Tools', 'emoji', 'emoji');
        act('note', 'New note', 'accessories-text-editor-symbolic', 'Tools', 'note', 'widgets');
        act('snap', 'Windows side by side', 'view-dual-symbolic', 'Tools', 'snap', 'snap');
        act('photos', 'Find a photo', 'image-x-generic-symbolic', 'Tools', 'photos');
        act('tidy', 'Tidy Downloads', 'folder-download-symbolic', 'Tools', 'tidy');
        act('twice', 'Files twice', 'edit-copy-symbolic', 'Tools', 'twice');
        act('sensors', 'Who used the camera', 'camera-web-symbolic', 'This PC', 'sensors', 'sensors');
        act('standby', 'Big clock', 'preferences-desktop-screensaver-symbolic', 'This PC', 'standby', 'standby');
        act('screentime', 'Screen time', 'x-office-calendar-symbolic', 'This PC', 'screentime', 'screentime');
        act('words', 'Words from the screen', 'format-text-rich-symbolic', 'Tools', 'words', 'screentools');
        act('colour', 'Pick a colour', 'color-select-symbolic', 'Tools', 'colour', 'screentools');
        act('snippets', 'Snippets', 'insert-text-symbolic', 'Tools', 'snippets', 'snippets');
        const tools = () => ext._part_windowtools;
        this.add('ontop', {title: 'Always on top', about: 'The window you use stays above the others', icon: 'view-pin-symbolic', group: 'Tools', there: () => !!tools(), get: () => ({on: tools().above}), press: () => tools().onTop()});
        this.add('mini', {title: 'Small window', about: 'A live copy of the window in a corner, for a video while you work', icon: 'view-paged-symbolic', group: 'Tools', there: () => !!tools(), get: () => ({on: tools().small}),
            press: () => (tools().small ? tools().close() : tools().shrink())});
        act('screenshot', 'Screenshot or recording', 'applets-screenshooter-symbolic', 'Tools', 'screenshot');
        this.add('stage', {title: 'Stage Manager', icon: 'view-dual-symbolic', group: 'Tools', get: () => ({on: ext.conf.stage === 'on'}), press: () => ext.Action('stage')});

        // every on/off setting of 4lii's Taste can be a control too
        const known = new Set(['stage', 'maccc']);
        for (const [page, , key, title, about] of ROWS()) {
            if (key in CHOICES || known.has(key)) continue;
            const [icon, short] = FACES[key] ?? [];
            this.add(`set:${key}`, {title: short ?? title, about: short ? `${title}. ${about ?? ''}` : about, icon: icon ? `${icon}-symbolic` : page.icon, page: page.id, group: `Switches: ${page.title}`, get: () => ({on: ext.conf[key] === 'on'}),
                press: () => ext.setSetting(key, ext.conf[key] === 'on' ? 'off' : 'on')});
        }
    }

    _toggle(id, title, icon, group, schema, key, turned = false) {
        const settings = settingsOf(schema);
        if (!settings?.settings_schema.has_key(key)) return;
        this.add(id, {title, icon, group, get: () => ({on: settings.get_boolean(key) !== turned}), press: () => settings.set_boolean(key, !settings.get_boolean(key))});
    }

    add(id, spec) {
        if (spec.tile) {
            const find = spec.tile;
            Object.assign(spec, {
                there: () => !!find()?.visible,
                get: () => {
                    const t = find();
                    return {on: t.checked, title: t.title, words: t.subtitle, gicon: t.gicon, icon: t.icon_name};
                },
                press: () => {
                    const t = find();
                    if (t.toggle_mode) t.checked = !t.checked;
                    t.emit('clicked', 1);
                },
                more: () => (find().menu && find().menu_enabled !== false && find().menu.box.get_n_children() ? find().menu : null),
            });
        }
        this._all.set(id, {id, sizes: ['s', 'm', 'l'], there: () => true, get: () => ({on: false}), ...spec});
    }

    get(id) { return this._all.get(id); }

    // What Claude may change here: switches, levels, the mode, tools to open. Never what Claude himself may see or do
    // (Privacy, Claude’s freedom), nor this panel. Each: what it is for him, and set(value) here
    forClaude(here) {
        const ext = this.ext, list = [];
        const level = id => {
            const slider = this.get(id).slider().slider;
            list.push({id, title: this.get(id).title, kind: 'level', now: Math.round(slider.value * 100), set: v => (slider.value = v / 100)});
        };
        for (const [id, c] of this.others()) {
            if (!c.there() || ['ai', 'connect', 'media', 'set:aicontrol'].includes(id) || c.page === 'privacy') continue;
            if (c.build === 'slider') level(id);
            else if (id === 'mode') {
                list.push({id, title: 'Mode: many settings at once', options: ['off', ...allModes().map(m => m.id)], now: ext._part_modes.id ?? 'off', set: v => ext.Action(`mode-${v}`)});
            } else if (c.closes) list.push({id, title: c.title, kind: 'open', set: () => {
                panel().menu.close();
                c.press();
            }});
            else if (!c.tile || SWITCHES.has(id)) {
                if (c.open) continue;
                list.push({id, title: c.title, about: c.about, now: c.get().on ? 'on' : 'off', set: v => c.get().on === (v === 'on') || c.press()});
            } else list.push({id, title: c.title, options: ['add', 'remove'], now: '-', set: () => {}});
        }
        for (const [page, , key, title] of ROWS()) {
            if (page.id === 'privacy' || key === 'access' || !(key in CHOICES)) continue;
            list.push({id: `choice:${key}`, title, options: CHOICES[key].map(([v]) => v), now: ext.conf[key], set: v => ext.setSetting(key, CHOICES[key].find(([o]) => o.toLowerCase() === v)[0])});
        }
        return list.map(c => ({...c, here: here.includes(c.id)}));
    }

    // tiles that GNOME or another extension has in the menu and nobody here knows
    others() {
        const known = new Set([...this._all.values()].map(c => c.tile?.()).filter(Boolean));
        for (const t of panel().menu._grid.get_children()) {
            if (known.has(t) || typeof t.title !== 'string' || !t.title || t._aiwOwn) continue;
            const id = `other:${t.title}`;
            if (this._all.get(id)?.tile() === t) continue;
            this.add(id, {title: t.title, icon: 'application-x-addon-symbolic', group: 'More', tile: () => (panel()?.menu._grid.contains(t) ? t : null)});
        }
        return this._all;
    }
}

// ------------------------------------------------------------------ one control on a page
const label = (text, style, wrap = false) => {
    const l = new St.Label({text, style_class: style, x_expand: true, y_align: Clutter.ActorAlign.CENTER});
    l.clutter_text.ellipsize = wrap ? Pango.EllipsizeMode.NONE : Pango.EllipsizeMode.END;
    l.clutter_text.line_wrap = wrap;
    return l;
};
const setIcon = (icon, state, spec) => {
    const gicon = state.gicon ?? (state.icon || typeof spec.icon === 'string' ? null : spec.icon);
    if (gicon) icon.gicon = gicon;
    else if (icon.icon_name !== (state.icon || spec.icon)) icon.icon_name = state.icon || spec.icon;
};

class Tile {
    constructor(cc, spec, size) {
        Object.assign(this, {cc, spec, size});
        this.actor = new St.Button({style_class: `aiw-cc-tile aiw-cc-${size}`, can_focus: true, x_expand: true, y_expand: true,
            button_mask: St.ButtonMask.ONE | St.ButtonMask.THREE});
        this._icon = new St.Icon({style_class: 'aiw-cc-icon', x_align: size === 's' ? Clutter.ActorAlign.CENTER : Clutter.ActorAlign.START, y_align: Clutter.ActorAlign.CENTER, x_expand: size === 's'});
        const box = new St.BoxLayout({vertical: size === 'l', style_class: 'aiw-cc-in', x_expand: true, y_expand: true});
        box.add_child(this._icon);
        if (size !== 's') {
            const words = new St.BoxLayout({vertical: true, x_expand: true, y_expand: true, y_align: size === 'l' ? Clutter.ActorAlign.END : Clutter.ActorAlign.CENTER});
            this._title = label('', 'aiw-cc-title', size === 'l');
            this._words = label('', 'aiw-cc-words');
            words.add_child(this._title);
            words.add_child(this._words);
            box.add_child(words);
        }
        this.actor.set_child(box);
        this.actor.connect('clicked', (_b, button) => {
            if (cc.editing) return;
            if (button === 3 || this._held) this.held();
            else this.press();
            this._held = false;
        });
        // holding it opens more, as on a phone
        this.actor.connect('notify::pressed', () => {
            if (this._wait) GLib.source_remove(this._wait);
            this._wait = 0;
            if (!this.actor.pressed || cc.editing || !(this.spec.page || this.spec.more?.())) return;
            this._wait = GLib.timeout_add(GLib.PRIORITY_DEFAULT, HOLD_MS, () => {
                this._wait = 0;
                this._held = true;
                this.actor.fake_release();
                this._held = false;
                this.held();
                return GLib.SOURCE_REMOVE;
            });
        });
        this.actor.connect('destroy', () => this._wait && GLib.source_remove(this._wait));
        hint(this.actor, () => {
            const s = this.state(), name = s.title || spec.title;
            return `${name}${s.words ? `: ${s.words}` : ''}${spec.more?.() ? '  ·  hold for more' : spec.page ? '  ·  hold for its settings' : ''}`;
        });
        this.sync();
    }

    state() { return this.spec.there() ? {words: this.spec.words?.(), ...this.spec.get()} : {on: false}; }

    press() {
        const {spec, cc} = this;
        if (spec.open) {
            cc.openMenu(spec.open(), spec.title);
            return;
        }
        if (spec.closes) cc.close();
        const page = cc.at;
        spec.press();
        // a tile of GNOME can open its own menu instead (the networks to choose from)
        if (page === cc.at) cc.refresh();
    }

    held() {
        const menu = this.spec.more?.();
        if (menu) this.cc.openMenu(menu, this.spec.title);
        else if (this.spec.page) this.cc.go(() => this.cc.ext.openHome('taste', this.spec.page));
    }

    sync() {
        const s = this.state();
        this.actor[s.on ? 'add_style_class_name' : 'remove_style_class_name']('aiw-cc-on');
        setIcon(this._icon, s, this.spec);
        this.actor.accessible_name = s.title || this.spec.title;
        if (!this._title) return;
        const title = s.title || this.spec.title, words = s.words || (this.spec.closes || this.spec.open ? '' : s.on ? 'On' : 'Off');
        if (this._title.text !== title) this._title.text = title;
        if (this._words.text !== words) this._words.text = words;
        this._words.visible = !!words;
    }
}

// Wi-Fi, Bluetooth and the others in one piece; the wide one says what they are connected to
class ConnectCard {
    constructor(cc, spec, size) {
        this.actor = new St.Widget({style_class: 'aiw-cc-card', layout_manager: new Clutter.GridLayout({row_homogeneous: true, column_homogeneous: true, row_spacing: 10 * cc.scale, column_spacing: 10 * cc.scale}), x_expand: true, y_expand: true});
        this._cc = cc;
        this._size = size;
        this.sync();
    }

    sync() {
        const cc = this._cc, w = this._size === 'w';
        const ids = CONNECT.filter(id => cc.controls.get(id).there()).slice(0, 4);
        if (this._ids !== ids.join()) {
            this._ids = ids.join();
            this.actor.destroy_all_children();
            const few = ids.length < 3, wide = w || few;  // one or two: under each other, with their names
            this._tiles = ids.map((id, i) => {
                const t = new Tile(cc, cc.controls.get(id), wide ? 'm' : 's');
                t.actor.add_style_class_name('aiw-cc-inner');
                this.actor.layout_manager.attach(t.actor, few && !w ? 0 : i % 2, few && !w ? i : Math.floor(i / 2), 1, 1);
                return t;
            });
        }
        this._tiles.forEach(t => t.sync());
    }
}

// what plays: every app that says so, the one that plays now first (GNOME's own list of players)
class MediaCard {
    constructor(cc, _spec, size) {
        this._cc = cc;
        this.actor = new St.BoxLayout({style_class: 'aiw-cc-card aiw-cc-media', vertical: true, x_expand: true, y_expand: true});
        const top = new St.BoxLayout({style_class: 'aiw-cc-media-top', x_expand: true, y_expand: true, vertical: size === 'l'});
        this._cover = new St.Icon({style_class: `aiw-cc-cover aiw-cc-cover-${size}`, icon_name: 'audio-x-generic-symbolic', y_align: Clutter.ActorAlign.CENTER, x_align: Clutter.ActorAlign.START});
        const words = new St.BoxLayout({vertical: true, x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        this._title = label('', 'aiw-cc-title');
        this._artist = label('', 'aiw-cc-words');
        words.add_child(this._title);
        words.add_child(this._artist);
        top.add_child(this._cover);
        top.add_child(words);
        const keys = new St.BoxLayout({style_class: 'aiw-cc-keys', x_align: Clutter.ActorAlign.CENTER});
        this._keys = [['media-skip-backward-symbolic', 'Back', p => p.previous()], ['media-playback-start-symbolic', 'Play or pause', p => p.playPause()],
            ['media-skip-forward-symbolic', 'Next', p => p.next()]].map(([icon_name, words_, run]) => {
            const b = new St.Button({style_class: 'aiw-cc-key', child: new St.Icon({icon_name}), can_focus: true, accessible_name: words_});
            hint(b, words_);
            b.connect('clicked', () => this._player && !cc.editing && run(this._player));
            keys.add_child(b);
            return b;
        });
        this.actor.add_child(top);
        this.actor.add_child(keys);
        this.actor.connect('destroy', () => this._watch(null));
        this.sync();
    }

    _watch(player) {
        if (player === this._player) return;
        if (this._player) this._ids.forEach(id => this._player.disconnect(id));
        this._player = player;
        this._ids = player ? ['changed', 'closed'].map(s => player.connect(s, () => this.sync())) : [];
    }

    sync() {
        const players = [...Main.panel.statusArea.dateMenu?._messageList?._mediaSection?._players?.values() ?? []].filter(p => p._playerProxy && p.trackTitle);
        const p = players.find(x => x.status === 'Playing') ?? players[0] ?? null;
        this._watch(p);
        this._title.text = p?.trackTitle ?? 'Nothing plays';
        this._artist.text = p ? p.trackArtists?.join(', ') || p.source?.title || '' : 'Music and videos show up here';
        if (p?.trackCoverUrl) this._cover.gicon = new Gio.FileIcon({file: Gio.File.new_for_uri(p.trackCoverUrl)});
        else this._cover.icon_name = 'audio-x-generic-symbolic';
        const [back, play, next] = this._keys;
        play.child.icon_name = p?.status === 'Playing' ? 'media-playback-pause-symbolic' : 'media-playback-start-symbolic';
        for (const [b, can] of [[back, p?.canGoPrevious], [play, !!p], [next, p?.canGoNext]]) {
            b.reactive = !!can;
            b.opacity = can ? 255 : 90;
        }
    }
}

// a tall slider: drag anywhere on it, or turn the wheel; a click on its sign is mute
class SliderCard {
    constructor(cc, spec) {
        this._spec = spec;
        this._cc = cc;
        this.actor = new St.Widget({style_class: 'aiw-cc-slider', layout_manager: new Clutter.BinLayout(), reactive: true, x_expand: true, y_expand: true,
            accessible_name: spec.title, can_focus: true});
        this._area = new St.DrawingArea({x_expand: true, y_expand: true});
        this._area.connect('repaint', a => this._draw(a));
        this._icon = new St.Icon({style_class: 'aiw-cc-icon', x_expand: true, y_expand: true, x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.END});
        this.actor.add_child(this._area);
        this.actor.add_child(this._icon);
        const item = spec.slider();
        this._item = item;
        this._ids = [item.slider.connect('notify::value', () => this.sync()), item.connect('notify::icon-name', () => this.sync())];
        this._gone = item.connect('destroy', () => (this._item = null));
        this.actor.connect('destroy', () => {
            this._grab?.dismiss();
            if (!this._item) return;
            this._item.slider.disconnect(this._ids[0]);
            this._item.disconnect(this._ids[1]);
            this._item.disconnect(this._gone);
        });
        this.actor.connect('button-press-event', (_a, event) => {
            if (cc.editing || !this._item) return Clutter.EVENT_PROPAGATE;
            if (event.get_button() === 3) {
                this.held();
                return Clutter.EVENT_STOP;
            }
            this._grab = global.stage.grab(this.actor);
            [, this._from] = event.get_coords();
            this._moved = false;
            this._start = this._item.slider.value;
            return Clutter.EVENT_STOP;
        });
        this.actor.connect('motion-event', (_a, event) => {
            if (!this._grab || !this._item) return Clutter.EVENT_PROPAGATE;
            const [, y] = event.get_coords();
            if (!this._moved && Math.abs(y - this._from) < 4) return Clutter.EVENT_STOP;
            this._moved = true;
            this._set(this._start + (this._from - y) / this.actor.height);
            return Clutter.EVENT_STOP;
        });
        this.actor.connect('button-release-event', (_a, event) => {
            if (!this._grab) return Clutter.EVENT_PROPAGATE;
            this._grab.dismiss();
            this._grab = null;
            if (this._moved || !this._item) return Clutter.EVENT_STOP;
            const [, y] = event.get_coords(), [, top] = this.actor.get_transformed_position();
            const at = 1 - (y - top) / this.actor.height;
            if (at < 0.25 && this._item.icon_reactive) this._item.emit('icon-clicked');
            else this._set(at);
            return Clutter.EVENT_STOP;
        });
        this.actor.connect('scroll-event', (_a, event) => {
            const step = {[Clutter.ScrollDirection.UP]: 0.05, [Clutter.ScrollDirection.DOWN]: -0.05}[event.get_scroll_direction()];
            if (step && this._item) this._set(this._item.slider.value + step);
            return Clutter.EVENT_STOP;
        });
        this.actor.connect('key-press-event', (_a, event) => {
            const step = {[Clutter.KEY_Up]: 0.05, [Clutter.KEY_Down]: -0.05}[event.get_key_symbol()];
            if (!step || !this._item || cc.editing) return Clutter.EVENT_PROPAGATE;
            this._set(this._item.slider.value + step);
            return Clutter.EVENT_STOP;
        });
        hint(this.actor, () => `${spec.title}: ${Math.round((this._item?.slider.value ?? 0) * 100)}%${spec.more() ? '  ·  right-click for more' : ''}`);
        this.sync();
    }

    held() {
        const menu = this._spec.more();
        if (menu) this._cc.openMenu(menu, this._spec.title);
    }

    _set(value) { this._item.slider.value = Math.max(0, Math.min(1, value)); }

    sync() {
        if (!this._item) return;
        setIcon(this._icon, {gicon: this._item.gicon, icon: this._item.icon_name}, this._spec);
        if (this._shown === this._item.slider.value) return;
        this._shown = this._item.slider.value;
        this._area.queue_repaint();
    }

    _draw(area) {
        const cr = area.get_context(), [w, h] = area.get_surface_size(), r = Math.min(w / 2, 26 * this._cc.scale);
        const c = this.actor.get_theme_node().get_foreground_color();
        cr.newSubPath();
        cr.arc(w - r, r, r, -Math.PI / 2, 0);
        cr.arc(w - r, h - r, r, 0, Math.PI / 2);
        cr.arc(r, h - r, r, Math.PI / 2, Math.PI);
        cr.arc(r, r, r, Math.PI, 1.5 * Math.PI);
        cr.closePath();
        cr.clip();
        cr.setSourceRGBA(c.red / 255, c.green / 255, c.blue / 255, 1);
        const full = h * (this._item?.slider.value ?? 0);
        cr.rectangle(0, h - full, w, full);
        cr.fill();
        cr.$dispose();
    }
}

// Claude in the panel: type or say what to change here; he does it at once, with Undo. What is not about the panel goes to
// his own window
class ClaudeBar {
    constructor(cc) {
        this._cc = cc;
        const ext = this._ext = cc.ext;
        this.actor = new St.BoxLayout({vertical: true, style_class: 'aiw-cc-card aiw-cc-ai', x_expand: true, y_expand: true});
        const row = new St.BoxLayout({style_class: 'aiw-cc-ai-row aiw-cc-ai-top', x_expand: true});
        row.add_child(new St.Icon({gicon: ext.claudeIcon(), style_class: 'aiw-cc-icon', y_align: Clutter.ActorAlign.CENTER}));
        this._entry = new St.Entry({hint_text: 'Tell Claude: quieter, darker…', style_class: 'aiw-cc-ai-entry', can_focus: true, x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        this._entry.clutter_text.connect('activate', () => this.tell(this._entry.text));
        this._entry.clutter_text.connect('text-changed', () => this._syncKey());
        this._key = cc._round('audio-input-microphone-symbolic', '', () => (this._entry.text.trim() ? this.tell(this._entry.text) : this._talk()));
        hint(this._key, () => (this._entry.text.trim() ? 'Do it' : cc.listening ? 'Listening… click when you are done' : 'Say it'));
        row.add_child(this._entry);
        row.add_child(this._key);
        this.actor.add_child(row);
        this._more = new St.BoxLayout({style_class: 'aiw-cc-ai-row', visible: false, x_expand: true, y_expand: true});
        this._label = label('', 'aiw-cc-ai-words', true);
        this._more.add_child(this._label);
        this._undo = new St.Button({label: 'Undo', style_class: 'aiw-cc-pill', can_focus: true, y_align: Clutter.ActorAlign.CENTER, visible: false});
        this._undo.connect('clicked', () => this._goBack());
        this._more.add_child(hint(this._undo, 'Put back what Claude changed'));
        this.actor.add_child(this._more);
        this.actor.connect('destroy', () => {
            this._gone = true;
            if (cc.bar === this) cc.bar = null;
        });
        cc.bar = this;
        this.sync();
    }

    // what was said last stays while the panel is open, also on another page
    sync() {
        const s = this._cc.said ?? {};
        this._label.text = s.text ?? '';
        this._more.visible = !!s.text;
        this._undo.visible = !!s.back?.length;
        const shape = s.text ? [4, 2] : [4, 1];
        if (this.shape && shape[1] !== this.shape[1]) {
            this.shape = shape;
            this._cc._place(false);
        }
        this._syncKey();
    }

    get wanted() { return this._cc.said?.text ? [4, 2] : [4, 1]; }

    _syncKey() {
        const words = !!this._entry.text.trim();
        this._key.visible = words || this._ext._hasVoice();
        this._key.child.icon_name = words ? 'go-up-symbolic' : 'audio-input-microphone-symbolic';
        this._key[words || this._cc.listening ? 'add_style_class_name' : 'remove_style_class_name']('aiw-cc-on');
    }

    _talk() {
        const cc = this._cc;
        if (cc.listening) {
            this._ext._send({type: 'stop'});
            return;
        }
        cc.listening = true;
        cc.say('Listening…');
        this._ext._send({type: 'dictate'});
    }

    tell(text) {
        const wish = text.trim(), cc = this._cc;
        if (!wish) return;
        this._entry.text = '';
        cc.tell(wish);
    }

    _goBack() { this._cc.undo(); }
}

// ------------------------------------------------------------------ the whole panel
export class ControlCenter {
    constructor(ext) {
        this.ext = ext;
        this.editing = false;
        this.at = 0;
        this._tries = 0;
    }

    enable() {
        if (this._attach()) return;
        // GNOME makes its tiles a moment after the desktop starts
        this._timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 400, () => {
            if (!this._attach() && ++this._tries < 60) return GLib.SOURCE_CONTINUE;
            this._timer = 0;
            return GLib.SOURCE_REMOVE;
        });
    }

    _attach() {
        const q = panel(), menu = q?.menu;
        if (!menu?._grid || !q._backgroundApps) return false;
        this._menu = menu;
        this.scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        this.controls = new Controls(this.ext);
        this._pages = this._load();
        menu.box.add_style_class_name('aiw-cc');
        menu._grid.hide();
        menu._setDimmed = () => {};  // a menu of GNOME opens as a page of its own here: nothing behind it to make dark
        this._root = new St.BoxLayout({vertical: true, style_class: 'aiw-cc-root'});
        this._head = new St.BoxLayout({style_class: 'aiw-cc-head'});
        this._middle = new St.BoxLayout({style_class: 'aiw-cc-middle'});
        this._scroll = new St.ScrollView({style_class: 'aiw-cc-scroll', hscrollbar_policy: St.PolicyType.NEVER, vscrollbar_policy: St.PolicyType.EXTERNAL});
        this._body = new St.BoxLayout({vertical: true, style_class: 'aiw-cc-body'});
        this._scroll[this._scroll.set_child ? 'set_child' : 'add_actor'](this._body);
        this._side = new St.BoxLayout({vertical: true, style_class: 'aiw-cc-side', y_align: Clutter.ActorAlign.START});
        this._detail = new St.BoxLayout({vertical: true, style_class: 'aiw-cc-detail', visible: false});
        this._middle.add_child(this._scroll);
        this._middle.add_child(this._side);
        this._root.add_child(this._head);
        this._root.add_child(this._middle);
        this._root.add_child(this._detail);
        menu.box.insert_child_at_index(this._root, 0);
        this._tiles = [];
        this._openId = menu.connect('open-state-changed', (_m, open) => (open ? this._opened() : this._closed()));
        this._watched = new Map();
        this._menus = new Map();
        return true;
    }

    close() { this._menu.close(); }

    // open, ready to be changed
    change() {
        this._menu.open();
        this._edit(true);
    }

    _opened() {
        this.controls.others();
        const c = this._menu.box.get_theme_node().get_foreground_color();
        this._root[c.red + c.green + c.blue < 380 ? 'add_style_class_name' : 'remove_style_class_name']('aiw-light');
        this.at = 0;
        this.editing = false;
        this._backFromMenu();
        this._show();
        this._watchTiles();
    }

    _closed() {
        this.editing = false;
        this._asking?.cancel();
        this._asking = this.said = null;
        if (this.listening) this.ext._send({type: 'quiet'});
        this.listening = false;
        this._backFromMenu();
        this._unwatch();
        this._clear();
    }

    // GNOME's tiles tell when something changed (another network, Bluetooth off)
    _watchTiles() {
        for (const t of this._menu._grid.get_children()) {
            if (this._watched.has(t) || typeof t.title !== 'string') continue;
            const ids = ['notify::checked', 'notify::subtitle', 'notify::title', 'notify::visible', 'notify::icon-name', 'notify::gicon'].map(s => t.connect(s, () => this.refresh()));
            ids.push(t.connect('destroy', () => {
                this._watched.delete(t);
                this._menus.delete(t.menu);
            }));
            this._watched.set(t, ids);
            // a tile that opens its menu by itself when it is pressed: it opens as a page here too
            if (t.menu) this._menus.set(t.menu, t.menu.connect('open-state-changed', (m, open) => open && !this._own && this.openMenu(m, t.title)));
        }
    }

    _unwatch() {
        for (const [t, ids] of this._watched) ids.forEach(id => t.disconnect(id));
        this._watched.clear();
        for (const [m, id] of this._menus) m.disconnect(id);
        this._menus.clear();
    }

    // once per frame is enough, however many things changed
    refresh() {
        if (this._later || !this._menu?.isOpen) return;
        this._later = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._later = 0;
            if (!this._menu.isOpen || this._own) return GLib.SOURCE_REMOVE;
            if (this._pages[this.at] && !this._gallery && this._list().map(i => i[0]).join() !== this._ids) this._show();
            else this._tiles.forEach(t => t.sync());
            this._rows?.forEach(sync => sync());
            return GLib.SOURCE_REMOVE;
        });
    }

    // ---- Claude in the panel
    say(text, back = null) {
        this.said = text ? {text, back} : null;
        this.bar?.sync();
    }

    tell(wish) {
        const page = this._pages[this.at], list = this.controls.forClaude(page?.items.map(([id]) => id) ?? []);
        this._asking?.cancel();
        this.say('Claude is on it…');
        this._asking = ask('controls', {wish, controls: list.map(({set, ...c}) => c)}, (got, error) => {
            this._asking = null;
            if (!got) this.say(error);
            else if (got.chat) this.go(() => this.ext.Ask(wish));
            else this._do(got, list, page);
        });
    }

    _do(got, list, page) {
        const back = [], was = page?.items.map(i => [...i]);
        for (const {id, value} of got.changes) {
            const c = list.find(x => x.id === id);
            if (!c) continue;
            if (value === 'add' || value === 'remove') {
                if (!page) continue;
                if (value === 'add') page.items.push([id, this.controls.get(id)?.sizes[0] ?? 's']);
                else page.items = page.items.filter(([i]) => i !== id);
                back.push(() => (page.items = was));
                continue;
            }
            c.set(value);
            if (c.kind !== 'open') back.push(() => c.set(c.now));
        }
        if (page) this._save();
        if (!this._menu.isOpen) return;
        this.said = {text: got.say, back};
        this._show();
    }

    undo() {
        for (const f of (this.said?.back ?? []).reverse()) f();
        this._save();
        this.said = {text: 'It is as it was.'};
        this._show();
    }

    // from the assistant while the bar listens: how far it is, or the words. True: they were for the bar
    heard(msg) {
        if (!this.listening) return false;
        if (msg.type === 'dictated') {
            this.listening = false;
            if (msg.text?.trim()) this.tell(msg.text.trim());
            else this.say('I didn’t hear anything.');
        } else if (msg.state === 'transcribing') this.say('Writing it down…');
        else if (msg.state === 'error' || msg.state === 'idle') {
            this.listening = false;
            this.say(msg.state === 'error' ? msg.text || 'The microphone didn’t work.' : '');
        }
        return true;
    }

    syncAI() { this.refresh(); }

    // ---- where everything is
    _load() {
        const start = () => START.map(([title, icon, items]) => ({title, icon, items: items.map(i => [...i])}));
        try {
            const saved = JSON.parse(new TextDecoder().decode(GLib.file_get_contents(FILE)[1]));
            const seen = new Set(saved.seen), pages = start().map((p, i) => ({...p, items: (saved.pages[i] ?? []).filter(([id, size]) => typeof id === 'string' && size in SHAPES)}));
            START.forEach(([, , items], i) => items.forEach(([id, size]) => seen.has(`${i}:${id}`) || pages[i].items[id === 'ai' ? 'unshift' : 'push']([id, size])));
            return pages;
        } catch {
            return start();
        }
    }

    _save() {
        try {
            GLib.file_set_contents(FILE, JSON.stringify({pages: this._pages.map(p => p.items), seen: START.flatMap(([, , items], i) => items.map(([id]) => `${i}:${id}`))}));
        } catch (e) {
            console.error(`AI Workspace: control center: ${e.message}`);
        }
    }

    _list() { return this._pages[this.at].items.filter(([id]) => this.controls.get(id)?.there()); }

    _clear() {
        this._tiles = [];
        this._rows = null;
        this._gallery = false;
        this._ids = null;
        this._body?.destroy_all_children();
    }

    // ---- the buttons at the top and the pages at the side
    _round(icon_name, words, run, style = '') {
        const b = new St.Button({style_class: `aiw-cc-round ${style}`, child: new St.Icon({icon_name}), can_focus: true, accessible_name: words, y_align: Clutter.ActorAlign.CENTER});
        hint(b, words);
        b.connect('clicked', run);
        return b;
    }

    _showHead() {
        this._head.destroy_all_children();
        const system = panel()._system?._systemItem;
        const add = (...a) => this._head.add_child(this._round(...a));
        if (this._pages[this.at]) add(this.editing ? 'object-select-symbolic' : 'list-add-symbolic', this.editing ? 'Done' : 'Change this page: move, size, add, take away', () => this._edit(!this.editing), this.editing ? 'aiw-cc-on' : '');
        const battery = system?.powerToggle;
        if (battery?.visible) {
            const b = new St.Button({style_class: 'aiw-cc-battery', can_focus: true, y_align: Clutter.ActorAlign.CENTER});
            const box = new St.BoxLayout();
            const icon = new St.Icon({style_class: 'aiw-cc-battery-icon'});
            setIcon(icon, {gicon: battery.gicon, icon: battery.icon_name}, {icon: 'battery-good-symbolic'});
            box.add_child(icon);
            box.add_child(new St.Label({text: battery.title ?? '', y_align: Clutter.ActorAlign.CENTER}));
            b.set_child(box);
            hint(b, 'Power and battery');
            b.connect('clicked', () => this.go(() => this.ext.openHome('power')));
            this._head.add_child(b);
        }
        this._head.add_child(new St.Label({text: this.editing ? 'Drag to move' : this._pages[this.at]?.title ?? 'All switches', style_class: 'aiw-cc-name', x_expand: true, x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.CENTER}));
        add('emblem-system-symbolic', 'Settings', () => this.go(() => this.ext.openHome('settings')));
        add('system-lock-screen-symbolic', 'Lock', () => this.go(() => Main.screenShield?.lock(true)));
        if (system?.menu) add('system-shutdown-symbolic', 'Turn off, restart, log out', () => this.openMenu(system.menu, 'Turn off'));
        this._side.destroy_all_children();
        [...this._pages, {title: 'All switches', icon: 'view-list-symbolic'}].forEach((p, i) =>
            this._side.add_child(this._round(p.icon, p.title, () => {
                this.at = i;
                this._show();
            }, `aiw-cc-dot ${i === this.at ? 'aiw-cc-here' : ''}`)));
    }

    go(run) {
        this.close();
        run();
    }

    _show() {
        this._clear();
        if (!this._pages[this.at]) this.editing = false;
        this._showHead();
        const monitor = Main.layoutManager.primaryMonitor;
        this._scroll.style = `max-height: ${Math.round((monitor?.height ?? 900) / this.scale * 0.74)}px;`;
        if (this._pages[this.at]) this._showPage();
        else this._showSwitches();
        this._scroll.vadjustment.value = 0;
    }

    // ---- a page of controls
    _showPage() {
        const s = this.scale;
        this._area = new St.Widget({layout_manager: new Clutter.FixedLayout(), width: (COLUMNS * CELL + (COLUMNS - 1) * GAP) * s});
        this._body.add_child(this._area);
        const items = this._list();
        this._ids = items.map(i => i[0]).join();
        this._tiles = items.map(([id, size], i) => {
            const spec = this.controls.get(id);
            const real = spec.sizes.includes(size) ? size : spec.sizes[0];
            const tile = spec.build === 'ai' ? new ClaudeBar(this) : spec.build === 'connect' ? new ConnectCard(this, spec, real) : spec.build === 'media' ? new MediaCard(this, spec, real)
                : spec.build === 'slider' ? new SliderCard(this, spec) : new Tile(this, spec, real);
            tile.item = items[i];
            tile.shape = tile.wanted ?? SHAPES[real];
            tile.holder = new St.Widget({layout_manager: new Clutter.BinLayout(), x_expand: false});
            tile.holder.add_child(tile.actor);
            if (this.editing) this._editable(tile, spec, real);
            this._area.add_child(tile.holder);
            return tile;
        });
        this._place(false);
        if (!items.length) this._body.add_child(label('Nothing here yet. Press + to add controls.', 'aiw-cc-empty', true));
        if (this.editing) {
            const row = new St.BoxLayout({style_class: 'aiw-cc-foot', x_align: Clutter.ActorAlign.CENTER});
            for (const [words, run] of [['Add a control', () => this._showGallery()], ['As it was at first', () => this._reset()]]) {
                const b = new St.Button({label: words, style_class: 'aiw-cc-pill', can_focus: true});
                b.connect('clicked', run);
                row.add_child(b);
            }
            this._body.add_child(row);
        }
    }

    // each control takes the first place where it fits, from the top
    _place(moves) {
        const s = this.scale, full = [], free = (x, y, [w, h]) => x + w <= COLUMNS && [...Array(h).keys()].every(j => [...Array(w).keys()].every(i => !full[y + j]?.[x + i]));
        let rows = 0;
        for (const t of this._tiles) {
            let x = 0, y = 0;
            while (!free(x, y, t.shape)) if (++x >= COLUMNS) [x, y] = [0, y + 1];
            const [w, h] = t.shape;
            for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) (full[y + j] ??= [])[x + i] = true;
            rows = Math.max(rows, y + h);
            t.cell = [x, y];
            const to = {x: x * (CELL + GAP) * s, y: y * (CELL + GAP) * s};
            t.holder.set_size((w * CELL + (w - 1) * GAP) * s, (h * CELL + (h - 1) * GAP) * s);
            if (t === this._dragged) continue;
            if (moves) t.holder.ease({...to, duration: MOVE_MS, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
            else t.holder.set_position(to.x, to.y);
        }
        this._area.height = Math.max(1, rows * (CELL + GAP) - GAP) * s;
    }

    // ---- changing a page
    _edit(on) {
        this.editing = on;
        this._show();
    }

    _reset() {
        this._pages[this.at].items = START[this.at][2].map(i => [...i]);
        this._save();
        this._show();
    }

    _editable(tile, spec, size) {
        const items = this._pages[this.at].items;
        // over the control, so that nothing in it is pressed by mistake
        const cover = new St.Widget({style_class: 'aiw-cc-cover-edit', reactive: true, x_expand: true, y_expand: true});
        const corner = (icon_name, words, x_align, y_align, run) => {
            const b = new St.Button({style_class: 'aiw-cc-badge', child: new St.Icon({icon_name}), x_expand: true, y_expand: true, x_align, y_align, accessible_name: words, can_focus: true});
            hint(b, words);
            b.connect('clicked', run);
            tile.holder.add_child(b);
        };
        tile.holder.add_child(cover);
        corner('list-remove-symbolic', `Take ${spec.title} away`, Clutter.ActorAlign.START, Clutter.ActorAlign.START, () => {
            items.splice(items.indexOf(tile.item), 1);
            this._save();
            this._show();
        });
        if (spec.sizes.length > 1) {
            corner('view-fullscreen-symbolic', 'Another size', Clutter.ActorAlign.END, Clutter.ActorAlign.END, () => {
                tile.item[1] = spec.sizes[(spec.sizes.indexOf(size) + 1) % spec.sizes.length];
                this._save();
                this._show();
            });
        }
        cover.connect('button-press-event', (_a, event) => {
            this._grab = global.stage.grab(cover);
            const [x, y] = event.get_coords();
            this._dragFrom = [x - tile.holder.x, y - tile.holder.y];
            this._dragged = tile;
            this._area.set_child_above_sibling(tile.holder, null);
            tile.holder.opacity = 210;
            return Clutter.EVENT_STOP;
        });
        cover.connect('motion-event', (_a, event) => {
            if (this._dragged !== tile) return Clutter.EVENT_PROPAGATE;
            const [x, y] = event.get_coords(), step = (CELL + GAP) * this.scale;
            tile.holder.set_position(x - this._dragFrom[0], y - this._dragFrom[1]);
            const cx = Math.round(tile.holder.x / step), cy = Math.round(tile.holder.y / step);
            const over = this._tiles.find(t => t !== tile && cx >= t.cell[0] && cx < t.cell[0] + t.shape[0] && cy >= t.cell[1] && cy < t.cell[1] + t.shape[1]);
            if (!over || over === this._over) {
                if (!over) this._over = null;
                return Clutter.EVENT_STOP;
            }
            this._over = over;
            const to = this._tiles.indexOf(over);
            this._tiles.splice(this._tiles.indexOf(tile), 1);
            this._tiles.splice(to, 0, tile);
            this._place(true);
            return Clutter.EVENT_STOP;
        });
        const drop = () => {
            if (this._dragged !== tile) return;
            this._grab?.dismiss();
            this._grab = this._dragged = this._over = null;
            tile.holder.opacity = 255;
            // the ones that are not there now (no phone, no game) keep their place at the end
            const shown = this._tiles.map(t => t.item);
            items.splice(0, items.length, ...shown, ...items.filter(i => !shown.includes(i)));
            this._save();
            this._place(true);
        };
        cover.connect('button-release-event', () => {
            drop();
            return Clutter.EVENT_STOP;
        });
        cover.connect('destroy', () => {
            if (this._dragged !== tile) return;
            this._grab?.dismiss();
            this._grab = this._dragged = null;
        });
    }

    // ---- everything that can be added
    _showGallery() {
        this._clear();
        this._gallery = true;
        const there = this._pages[this.at].items;
        const [list, search] = this._searchable('Find a control…');
        const groups = new Map();
        for (const c of this.controls.others().values()) {
            if (!groups.has(c.group)) groups.set(c.group, []);
            groups.get(c.group).push(c);
        }
        for (const [group, controls] of groups) {
            const title = label(group, 'aiw-cc-group');
            list.add_child(title);
            const rows = controls.map(c => {
                const row = this._row(c.title, c.about ?? '', c);
                const mark = new St.Icon({style_class: 'aiw-cc-mark', y_align: Clutter.ActorAlign.CENTER});
                const sync = () => (mark.icon_name = there.some(([id]) => id === c.id) ? 'object-select-symbolic' : 'list-add-symbolic');
                sync();
                row.child.add_child(mark);
                row.connect('clicked', () => {
                    const i = there.findIndex(([id]) => id === c.id);
                    if (i < 0) there.push([c.id, c.sizes[0]]);
                    else there.splice(i, 1);
                    this._save();
                    sync();
                });
                list.add_child(row);
                return row;
            });
            search.push([title, rows]);
        }
        const back = new St.Button({label: 'Done', style_class: 'aiw-cc-pill aiw-cc-on', can_focus: true, x_align: Clutter.ActorAlign.CENTER});
        back.connect('clicked', () => this._show());
        this._body.insert_child_at_index(back, 0);
    }

    _searchable(words) {
        const entry = new St.Entry({style_class: 'aiw-popup-entry aiw-cc-find', hint_text: words, can_focus: true, x_expand: true});
        const list = new St.BoxLayout({vertical: true, style_class: 'aiw-cc-list'});
        const groups = [];
        entry.clutter_text.connect('text-changed', () => {
            const want = entry.text.toLowerCase().split(/\s+/).filter(Boolean);
            for (const [title, rows] of groups) {
                for (const row of rows) row.visible = want.every(w => row._text.includes(w) || title.text.toLowerCase().includes(w));
                title.visible = rows.some(r => r.visible);
            }
        });
        this._body.add_child(entry);
        this._body.add_child(list);
        return [list, groups];
    }

    _row(title, about, spec = null) {
        const row = new St.Button({style_class: 'aiw-cc-row', can_focus: true, x_expand: true, accessible_name: title});
        const box = new St.BoxLayout({x_expand: true});
        if (spec) {
            const icon = new St.Icon({style_class: 'aiw-cc-row-icon', y_align: Clutter.ActorAlign.CENTER});
            setIcon(icon, {}, spec);
            box.add_child(icon);
        }
        box.add_child(label(title, 'aiw-cc-row-title'));
        row.set_child(box);
        row._text = `${title} ${about}`.toLowerCase();
        if (about) hint(row, about.length > 110 ? `${about.slice(0, 108)}…` : about);
        return row;
    }

    // ---- every switch and choice of 4lii's Taste
    _showSwitches() {
        const ext = this.ext, [list, search] = this._searchable('Find a switch…');
        this._rows = [];
        for (const page of PAGES) {
            for (const group of page.groups) {
                const title = label(`${page.title} › ${group.title}`, 'aiw-cc-group');
                list.add_child(title);
                search.push([title, group.rows.map(([key, name, about]) => {
                    const row = this._row(name, about);
                    if (key in CHOICES) {
                        const value = new St.Label({style_class: 'aiw-cc-value', y_align: Clutter.ActorAlign.CENTER});
                        const at = () => Math.max(0, CHOICES[key].findIndex(([v]) => v === ext.conf[key]));
                        this._rows.push(() => (value.text = `${CHOICES[key][at()][1]}`));
                        row.connect('clicked', () => ext.setSetting(key, CHOICES[key][(at() + 1) % CHOICES[key].length][0]));
                        row.child.add_child(value);
                    } else {
                        const toggle = new PopupMenu.Switch(ext.conf[key] === 'on');
                        toggle.y_align = Clutter.ActorAlign.CENTER;
                        this._rows.push(() => toggle.state === (ext.conf[key] === 'on') || (toggle.state = ext.conf[key] === 'on'));
                        row.connect('clicked', () => {
                            // this very panel: closed first, or it goes away under the pointer
                            if (key === 'maccc') this.close();
                            ext.setSetting(key, ext.conf[key] === 'on' ? 'off' : 'on');
                        });
                        row.child.add_child(toggle);
                    }
                    list.add_child(row);
                    return row;
                })]);
            }
        }
        this._rows.forEach(sync => sync());
    }

    // ---- a menu of GNOME's (networks, devices, turn off) as a page of its own
    openMenu(menu, title) {
        if (!menu || this._own) return;
        this._own = {menu, constraint: menu.actor.get_constraints()[0]};
        if (this._own.constraint) this._own.constraint.enabled = false;
        menu.actor.get_parent()?.remove_child(menu.actor);
        const top = new St.BoxLayout({style_class: 'aiw-cc-head'});
        top.add_child(this._round('go-previous-symbolic', 'Back', () => menu.close(false)));
        top.add_child(new St.Label({text: title, style_class: 'aiw-cc-name', x_expand: true, x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.CENTER}));
        this._detail.destroy_all_children();
        this._detail.add_child(top);
        this._detail.add_child(menu.actor);
        this._head.hide();
        this._middle.hide();
        this._detail.show();
        this._own.id = menu.connect('open-state-changed', (_m, open) => open || this._backFromMenu());
        if (!menu.isOpen) menu.open(false);
        for (const a of [menu.actor, menu.box]) a.remove_all_transitions();
        menu.actor.height = -1;
        menu.box.opacity = 255;
    }

    _backFromMenu() {
        const own = this._own;
        if (own) {
            this._own = null;
            own.menu.disconnect(own.id);
            if (own.menu.isOpen) own.menu.close(false);
            own.menu.box.remove_all_transitions();
            own.menu.actor.remove_all_transitions();
            own.menu.actor.hide();
            own.menu.actor.height = -1;
            this._detail.remove_child(own.menu.actor);
            this._menu._overlay.add_child(own.menu.actor);
            if (own.constraint) own.constraint.enabled = true;
        }
        this._detail.hide();
        this._detail.destroy_all_children();
        this._head.show();
        this._middle.show();
        if (own) this.refresh();
    }

    disable() {
        if (this._timer) GLib.source_remove(this._timer);
        if (this._later) GLib.source_remove(this._later);
        this._timer = this._later = 0;
        if (!this._menu) return;
        this._menu.disconnect(this._openId);
        this._closed();
        this._root.destroy();
        delete this._menu._setDimmed;
        this._menu._grid.show();
        this._menu.box.remove_style_class_name('aiw-cc');
        this._menu = null;
    }
}
