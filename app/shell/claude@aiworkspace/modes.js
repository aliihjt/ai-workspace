// The modes of the Control Center (controls.js) and AI Home: what each one changes. Everything goes back afterwards.
// settings: on/off settings of GNOME; volume, brightness: turned down to this percentage; awake: the screen stays on;
// calm: the rainbow stands still; power: the power profile, when the PC has them.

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
