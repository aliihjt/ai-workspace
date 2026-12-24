// Themes: wallpaper, light or dark, colours and icons change together with one click (AI Home › Themes, `aiw set theme`).
// Shared by the extension (which applies them) and AI Home (which shows them). No Shell or GTK imports here.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const DATA = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace']);
export const WALLPAPERS = GLib.build_filenamev([DATA, 'app', 'assets', 'wallpapers']);
export const MADE = GLib.build_filenamev([DATA, 'themes']);  // the ones Claude made: ID.json + ID.png (theme/make.js)

// accent: the Zorin colour that fits; colors: what the moving edges, switches and sliders are painted with
export const THEMES = [
    {id: 'own', name: 'Your own', about: 'The wallpaper and colours you had before'},
    {id: 'aurora', name: 'Aurora', about: 'Northern lights', scheme: 'dark', accent: 'Purple',
        colors: ['#28e0b0', '#4a9bff', '#7a6bff', '#b04dff', '#4a7bff']},
    {id: 'ocean', name: 'Ocean', about: 'Deep, calm blue', scheme: 'dark', accent: 'Blue',
        colors: ['#1fb6d6', '#38d3e8', '#3f8efc', '#1f8fe5', '#22c1b5']},
    {id: 'sunset', name: 'Sunset', about: 'Warm evening light', scheme: 'dark', accent: 'Orange',
        colors: ['#ff8a4c', '#ffb35c', '#ff5d73', '#e0529c', '#ff7a59']},
    {id: 'rain', name: 'Rainy night', about: 'City lights through the rain', scheme: 'dark', accent: 'Blue',
        colors: ['#5aa9d6', '#7fa8c9', '#ffb35c', '#6f8fd9', '#58c4dc']},
    {id: 'rose', name: 'Rose', about: 'Soft pink', scheme: 'dark', accent: 'Purple',
        colors: ['#ff7fb0', '#ff9ec4', '#e05297', '#c774e8', '#ff6f91']},
    {id: 'forest', name: 'Forest', about: 'Quiet green', scheme: 'dark', accent: 'Green',
        colors: ['#58b07c', '#8fd06a', '#2eb872', '#3fc1a0', '#b5d65c']},
    {id: 'day', name: 'Bright day', about: 'Light and airy', scheme: 'light', accent: 'Blue',
        colors: ['#3f8efc', '#6c7bff', '#b06bf2', '#f0689f', '#39a9e0']},
];

const isMade = id => /^my-[a-z0-9-]+$/.test(id);

function readMade(id) {
    try {
        const t = JSON.parse(new TextDecoder().decode(GLib.file_get_contents(GLib.build_filenamev([MADE, `${id}.json`]))[1]));
        return t.id === id && t.colors.every(c => /^#[0-9a-f]{6}$/.test(c)) ? t : null;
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
