// The modes of the Control Center (controls.js) and Settings: what each one changes. Everything goes back afterwards.
// settings: on/off settings of GNOME; volume, brightness: turned down to this percentage; awake: the screen stays on;
// calm: the rainbow stands still; power: the power profile, when the PC has them.

import GLib from 'gi://GLib';

const BANNERS = ['org.gnome.desktop.notifications', 'show-banners'];
const NIGHT_LIGHT = ['org.gnome.settings-daemon.plugins.color', 'night-light-enabled'];

export const MODES = [
    {id: 'work', name: 'Work', icon: 'folder-documents-symbolic', about: 'No pop-ups; notifications wait in the clock menu',
        settings: [[...BANNERS, false]]},
    {id: 'movie', name: 'Movie', icon: 'video-x-generic-symbolic', about: 'No pop-ups, the screen stays on, true colours',
        settings: [[...BANNERS, false], [...NIGHT_LIGHT, false]], awake: true, calm: true},
    {id: 'game', name: 'Game', icon: 'applications-games-symbolic', about: 'No pop-ups, the screen stays on, full power',
        settings: [[...BANNERS, false]], awake: true, calm: true, power: 'performance'},
    {id: 'sleep', name: 'Sleep', icon: 'weather-clear-night-symbolic', about: 'No pop-ups, warm colours, a dim screen, low sound',
        settings: [[...BANNERS, false], [...NIGHT_LIGHT, true]], volume: 25, brightness: 25, calm: true},
];

// the ones Claude made (`aiw mode make`, quick.py keeps them): [{id, name, about, quiet, night_light, …}]
const MADE = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace', 'modes.json']);
const ICONS = {study: 'accessories-dictionary-symbolic', music: 'audio-x-generic-symbolic', talk: 'audio-input-microphone-symbolic',
    travel: 'airplane-mode-symbolic', read: 'x-office-document-symbolic', make: 'applications-graphics-symbolic', rest: 'weather-clear-night-symbolic'};

export function madeModes() {
    try {
        const list = JSON.parse(new TextDecoder().decode(GLib.file_get_contents(MADE)[1]));
        return list.filter(m => /^my-[a-z0-9-]+$/.test(m.id)).map(m => ({
            id: m.id, name: String(m.name), about: String(m.about), icon: ICONS[m.icon] ?? 'starred-symbolic',
            settings: [...m.quiet ? [[...BANNERS, false]] : [], ...['on', 'off'].includes(m.night_light) ? [[...NIGHT_LIGHT, m.night_light === 'on']] : []],
            awake: !!m.awake, calm: !!m.calm,
            ...['performance', 'balanced', 'power-saver'].includes(m.power) ? {power: m.power} : {},
            ...m.volume < 100 ? {volume: m.volume} : {}, ...m.brightness < 100 ? {brightness: Math.max(10, m.brightness)} : {},
        }));
    } catch {
        return [];
    }
}

export const allModes = () => [...MODES, ...madeModes()];
