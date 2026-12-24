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
    ['cloud', 'Cloud files', 'folder-remote-symbolic', 'onedrive google drive dropbox nextcloud mega pcloud'],
    ['safety', 'Sign-in and backup', 'dialog-password-symbolic', 'fingerprint face password timeshift snapshot restore go back'],
    ['updates', 'Updates', 'software-update-available-symbolic', 'new version'],
    ['about', 'About 4lii OS', 'help-about-symbolic', 'version processor memory boot logo'],
];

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
const UNITS = {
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

export function convert(text) {
    const m = /^(-?\d+(?:\.\d+)?)\s*(\S+?)\s+(?:in|to|as|=)\s+(\S+)$/i.exec(latinDigits(text).replace(/,(?=\d{3})/g, '').trim());
    if (!m) return null;
    const n = Number(m[1]), from = m[2].toLowerCase(), to = m[3].toLowerCase();
    const say = (value, unit) => `${Number(value.toPrecision(7)).toLocaleString('en-US', {maximumFractionDigits: 6})} ${unit}`;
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
