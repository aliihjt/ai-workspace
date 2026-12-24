// Icons for all apps in one design: a rounded tile (or a circle) in the theme's colour with the app's own white sign on it; an app without
// such a sign keeps its picture, on a light tile. gjs -m icons.js NAME BASE #colour rounded|circle  → ~/.local/share/icons/NAME
// Drawn from what is installed, so new apps get one too (extension.js runs it again); nothing is downloaded and no file of
// an app is touched. Folders get the colour too. BASE is the icon theme from before: everything else stays from it.

import Cairo from 'cairo';
import System from 'system';

import Gdk from 'gi://Gdk?version=4.0';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {mix} from '../shell/claude@aiworkspace/colours.js';

const SIZES = [48, 96, 256];
const [NAME, BASE, COLOUR, SHAPE] = System.programArgs;
const DATA_DIRS = [GLib.get_user_data_dir(), ...GLib.get_system_data_dirs()];
const ASSETS = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace', 'app', 'assets']);
const OUT = GLib.build_filenamev([GLib.get_user_data_dir(), 'icons', NAME]);
// apps whose own sign has another name
const SIGNS = {
    'org.gnome.Terminal': 'utilities-terminal', 'org.gnome.Settings': 'emblem-system', 'preferences-system': 'emblem-system',
    'update-manager': 'software-update-available', 'software-properties': 'application-x-addon', 'org.gnome.Software': 'system-software-install',
    'zorin-appearance': 'applications-graphics', 'zorin-connect': 'phone', 'org.gnome.DiskUtility': 'drive-harddisk', 'gparted': 'drive-harddisk',
    'nvidia-settings': 'video-display', 'jockey': 'application-x-firmware', 'ibus-setup': 'input-keyboard', 'org.gnome.Shell.Extensions': 'application-x-addon',
    'applets-screenshooter': 'camera-photo', 'org.gnome.Tour': 'help-browser', 'gnome-language-selector': 'preferences-desktop-locale',
    'preferences-desktop-locale': 'preferences-desktop-locale', 'printer': 'printer', 'accessories-calculator': 'accessories-calculator',
    'org.gnome.Cheese': 'camera-photo', 'org.gnome.Rhythmbox3': 'audio-x-generic', 'rhythmbox': 'audio-x-generic', 'evolution': 'mail-unread',
};

const text = path => {
    try {
        return new TextDecoder().decode(GLib.file_get_contents(path)[1]);
    } catch {
        return '';
    }
};

function* files(dir, depth = 0) {
    let list;
    try {
        list = Gio.File.new_for_path(dir).enumerate_children('standard::name,standard::type', Gio.FileQueryInfoFlags.NONE, null);
    } catch {
        return;
    }
    for (let info = list.next_file(null); info; info = list.next_file(null)) {
        const path = GLib.build_filenamev([dir, info.get_name()]);
        if (info.get_file_type() !== Gio.FileType.DIRECTORY) yield path;
        else if (depth < 4) yield* files(path, depth + 1);
    }
}

// name → the best picture of it: a drawing (svg) first, then the biggest
function pictures() {
    const order = [], seen = new Set();
    const add = theme => {
        if (!theme || seen.has(theme)) return;
        seen.add(theme);
        order.push(theme);
        for (const dir of DATA_DIRS)
            for (const parent of /^Inherits=(.*)$/m.exec(text(GLib.build_filenamev([dir, 'icons', theme, 'index.theme'])))?.[1].split(',') ?? [])
                if (parent.trim() !== 'hicolor') add(parent.trim());
    };
    add(BASE);
    add('Adwaita');
    order.push('hicolor');
    const best = new Map();
    const take = (path, rank) => {
        const [, name, type] = /([^/]+)\.(svg|png)$/.exec(path) ?? [];
        if (!name) return;
        const size = type === 'svg' ? 1000 : Number(/\/(\d+)(?:x\d+)?(?:@\d)?\//.exec(path)?.[1] ?? 32);
        const old = best.get(name);
        // a theme's own picture wins, unless it is a small one
        const score = Math.min(size, 128) * 100 - rank * 10 + (type === 'svg' ? 5 : 0) + size / 1000;
        if (!old || score > old.score) best.set(name, {path, score});
    };
    order.forEach((theme, rank) => {
        for (const dir of DATA_DIRS) for (const path of files(GLib.build_filenamev([dir, 'icons', theme]))) take(path, rank);
    });
    for (const dir of DATA_DIRS) for (const path of files(GLib.build_filenamev([dir, 'pixmaps']))) take(path, order.length);
    return best;
}

function appIcons() {
    const out = new Set();
    for (const dir of DATA_DIRS) {
        for (const path of files(GLib.build_filenamev([dir, 'applications']))) {
            if (!path.endsWith('.desktop')) continue;
            // the app's own name for its icon; a path to a file cannot be replaced by a theme
            const icon = /^Icon=(.+)$/m.exec(text(path))?.[1].trim().replace(/\.(png|svg|xpm)$/, '');
            if (icon && !icon.includes('/') && !icon.endsWith('-symbolic') && !icon.startsWith('aiworkspace')) out.add(icon);
        }
    }
    return out;
}

const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);

function tile(cr, s, from, to) {
    const m = s / 16, a = m, b = s - m, r = SHAPE === 'circle' ? (b - a) / 2 : s * 0.29;
    cr.newPath();
    cr.arc(b - r, a + r, r, -Math.PI / 2, 0);
    cr.arc(b - r, b - r, r, 0, Math.PI / 2);
    cr.arc(a + r, b - r, r, Math.PI / 2, Math.PI);
    cr.arc(a + r, a + r, r, Math.PI, 1.5 * Math.PI);
    cr.closePath();
    const g = new Cairo.LinearGradient(0, a, s * 0.35, b);
    g.addColorStopRGB(0, ...rgb(from));
    g.addColorStopRGB(1, ...rgb(to));
    cr.setSource(g);
    cr.fill();
}

// folders keep their shape and get the theme's colour
function tint(source, s, path) {
    const picture = GdkPixbuf.Pixbuf.new_from_file_at_scale(source, s, s, true);
    const shape = new Cairo.ImageSurface(Cairo.Format.ARGB32, s, s), on = new Cairo.Context(shape);
    Gdk.cairo_set_source_pixbuf(on, picture, Math.round((s - picture.width) / 2), Math.round((s - picture.height) / 2));
    on.paint();
    on.$dispose();
    const surface = new Cairo.ImageSurface(Cairo.Format.ARGB32, s, s), cr = new Cairo.Context(surface);
    cr.setSourceSurface(shape, 0, 0);
    cr.paint();
    cr.setOperator(Cairo.Operator.HSL_COLOR);
    cr.setSourceRGB(...rgb(COLOUR));
    cr.maskSurface(shape, 0, 0);
    surface.flush();
    surface.writeToPNG(path);
    cr.$dispose();
}

function draw(source, sign, s, path) {
    const inner = Math.round(s * (sign ? 0.48 : SHAPE === 'circle' ? 0.54 : 0.58));
    const picture = GdkPixbuf.Pixbuf.new_from_file_at_scale(source, inner, inner, true);
    const surface = new Cairo.ImageSurface(Cairo.Format.ARGB32, s, s), cr = new Cairo.Context(surface);
    if (sign) tile(cr, s, mix(COLOUR, '#ffffff', 0.84), mix(COLOUR, '#000000', 0.80));
    else tile(cr, s, '#ffffff', mix(COLOUR, '#ffffff', 0.22));
    const x = Math.round((s - picture.width) / 2), y = Math.round((s - picture.height) / 2);
    if (sign) {  // only its shape, in white
        const shape = new Cairo.ImageSurface(Cairo.Format.ARGB32, s, s), on = new Cairo.Context(shape);
        Gdk.cairo_set_source_pixbuf(on, picture, x, y);
        on.paint();
        on.$dispose();
        cr.setSourceRGB(1, 1, 1);
        cr.maskSurface(shape, 0, 0);
    } else {
        Gdk.cairo_set_source_pixbuf(cr, picture, x, y);
        cr.paint();
    }
    surface.flush();
    surface.writeToPNG(path);
    cr.$dispose();
}

const best = pictures();
const dirOf = (s, kind = 'apps') => GLib.build_filenamev([OUT, `${s}x${s}`, kind]);
for (const s of SIZES) for (const kind of ['apps', 'places']) GLib.mkdir_with_parents(dirOf(s, kind), 0o755);
let made = 0;
for (const icon of appIcons()) {
    if (GLib.file_test(GLib.build_filenamev([dirOf(256), `${icon}.png`]), GLib.FileTest.EXISTS)) continue;
    const sign = best.get(`${icon}-symbolic`) ?? best.get(`${SIGNS[icon]}-symbolic`);
    const source = sign ?? best.get(icon);
    if (!source) continue;
    try {
        for (const s of SIZES) draw(source.path, !!sign, s, GLib.build_filenamev([dirOf(s), `${icon}.png`]));
        made++;
    } catch (e) {  // a broken picture: the app keeps its own icon
        for (const s of SIZES) GLib.unlink(GLib.build_filenamev([dirOf(s), `${icon}.png`]));
        printerr(`${icon}: ${e.message}`);
    }
}
for (const [name, {path}] of best) {
    if (!/^(folder|user-home|user-desktop|inode-directory)/.test(name) || /symbolic|saved-search/.test(name) || !/\/(places|mimetypes)\//.test(path) ||
        GLib.file_test(GLib.build_filenamev([dirOf(256, 'places'), `${name}.png`]), GLib.FileTest.EXISTS)) continue;
    try {
        for (const s of SIZES) tint(path, s, GLib.build_filenamev([dirOf(s, 'places'), `${name}.png`]));
        made++;
    } catch {}  // it keeps the one from before
}
// the Trash sits in the dock next to the apps
for (const name of ['user-trash', 'user-trash-full']) {
    const sign = best.get(`${name}-symbolic`) ?? best.get('user-trash-symbolic');
    if (!sign || GLib.file_test(GLib.build_filenamev([dirOf(256, 'places'), `${name}.png`]), GLib.FileTest.EXISTS)) continue;
    for (const s of SIZES) draw(sign.path, true, s, GLib.build_filenamev([dirOf(s, 'places'), `${name}.png`]));
    made++;
}
// where the system shows its own logo: the sign of 4lii OS
const CLASSIC = ['start-here', 'distributor-logo'], LOGO = GLib.get_os_info('LOGO');
const logos = new Set([...CLASSIC, ...(LOGO ? [LOGO, `${LOGO}-text`, `${LOGO}-text-dark`, `${LOGO}-icon`] : []),
    ...[...best.keys()].map(n => n.replace(/-symbolic$/, '')).filter(n => /^(start-here|distributor-logo|(ubuntu|zorin|zorin-os)-(logo|icon))(-|$)/.test(n))]);
const SIGN = [GLib.build_filenamev([GLib.get_user_data_dir(), 'icons', 'hicolor', 'scalable', 'apps', 'aiworkspace-4lii.svg']),
    GLib.build_filenamev([ASSETS, '4lii.svg'])].find(f => GLib.file_test(f, GLib.FileTest.EXISTS));
for (const name of SIGN ? logos : []) {
    if (GLib.file_test(GLib.build_filenamev([dirOf(256), `${name}-symbolic.svg`]), GLib.FileTest.EXISTS)) continue;
    for (const s of SIZES) {
        GdkPixbuf.Pixbuf.new_from_file_at_scale(SIGN, s, s, true).savev(GLib.build_filenamev([dirOf(s), `${name}.png`]), 'png', [], []);
        GLib.file_set_contents(GLib.build_filenamev([dirOf(s), `${name}-symbolic.svg`]), text(GLib.build_filenamev([ASSETS, '4lii-symbolic.svg'])));
    }
    made++;
}
const about = (s, kind) => `[${s}x${s}/${kind}]\nSize=${s}\nMinSize=${{48: 8, 96: 65, 256: 129}[s]}\nMaxSize=${{48: 64, 96: 128, 256: 1024}[s]}\nContext=${kind === 'apps' ? 'Applications' : 'Places'}\nType=Scalable\n`;
if (made || !GLib.file_test(GLib.build_filenamev([OUT, 'index.theme']), GLib.FileTest.EXISTS)) {  // writing it also tells running apps to look again
    GLib.file_set_contents(GLib.build_filenamev([OUT, 'index.theme']), `[Icon Theme]\nName=${NAME}\nComment=AI Workspace: all apps in one design\nHidden=true\n` +
        `Inherits=${BASE},Adwaita,hicolor\nDirectories=${SIZES.flatMap(s => [`${s}x${s}/apps`, `${s}x${s}/places`]).join(',')}\n\n${SIZES.flatMap(s => [about(s, 'apps'), about(s, 'places')]).join('\n')}`);
}
print(made);
