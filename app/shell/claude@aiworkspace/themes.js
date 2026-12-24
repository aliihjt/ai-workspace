// Themes: wallpaper, light or dark, colours and icons change together with one click (Settings › Themes, `aiw set theme`).
// Shared by the extension (which applies them) and Settings (which shows them). No Shell or GTK imports here.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const DATA = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace']);
export const WALLPAPERS = GLib.build_filenamev([DATA, 'app', 'assets', 'wallpapers']);
export const MADE = GLib.build_filenamev([DATA, 'themes']);  // the ones Claude made: ID.json + ID.png (theme/make.js)

// color: the theme's one colour, for everything on the screen (colours.js); accent: the Zorin look and folders that fit it
export const THEMES = [
    {id: 'own', name: 'Your own', about: 'The wallpaper and colours you had before'},
    {id: 'aurora', name: 'Aurora', about: 'Northern lights', scheme: 'dark', accent: 'Purple', color: '#7a6bff'},
    {id: 'ocean', name: 'Ocean', about: 'Deep, calm blue', scheme: 'dark', accent: 'Blue', color: '#1f86d8'},
    {id: 'sunset', name: 'Sunset', about: 'Warm evening light', scheme: 'dark', accent: 'Orange', color: '#ee6a45'},
    {id: 'rain', name: 'Rainy night', about: 'City lights through the rain', scheme: 'dark', accent: 'Blue', color: '#5f86d6'},
    {id: 'rose', name: 'Rose', about: 'Soft pink', scheme: 'dark', accent: 'Purple', color: '#e05297'},
    {id: 'forest', name: 'Forest', about: 'Quiet green', scheme: 'dark', accent: 'Green', color: '#2b9a63'},
    {id: 'day', name: 'Bright day', about: 'Light and airy', scheme: 'light', accent: 'Blue', color: '#3f7ff0'},
];

const isMade = id => /^my-[a-z0-9-]+$/.test(id);

function readMade(id) {
    try {
        const t = JSON.parse(new TextDecoder().decode(GLib.file_get_contents(GLib.build_filenamev([MADE, `${id}.json`]))[1]));
        return t.id === id && /^#[0-9a-f]{6}$/.test(t.colors[0]) ? {...t, color: t.colors[0]} : null;
    } catch {
        return null;
    }
}

export function madeThemes() {
    const out = [];
    try {
        const list = Gio.File.new_for_path(MADE).enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
        for (let info = list.next_file(null); info; info = list.next_file(null)) {
            const id = info.get_name().replace(/\.json$/, '');
            const theme = isMade(id) ? readMade(id) : null;
            if (theme) out.push(theme);
        }
    } catch {}
    return out.sort((a, b) => a.name.localeCompare(b.name));
}

export const isTheme = id => THEMES.some(t => t.id === id) || (isMade(id) && !!readMade(id));
export const findTheme = id => THEMES.find(t => t.id === id) ?? (isMade(id) ? readMade(id) : null) ?? THEMES[0];
export const wallpaper = id => (isMade(id) ? GLib.build_filenamev([MADE, `${id}.png`]) : GLib.build_filenamev([WALLPAPERS, `${id}.jpg`]));

// the first installed look among these names (gtk themes or icon themes), or null
export function installed(kind, names) {
    const bases = [GLib.get_user_data_dir(), GLib.build_filenamev([GLib.get_home_dir(), `.${kind}`]), ...GLib.get_system_data_dirs()];
    for (const name of names) {
        for (const base of bases) {
            const dir = base.endsWith(`.${kind}`) ? [base, name] : [base, kind, name];
            if (GLib.file_test(GLib.build_filenamev([...dir, 'index.theme']), GLib.FileTest.EXISTS)) return name;
        }
    }
    return null;
}

export const rgbOf = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
