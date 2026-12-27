// The pictures of the boot screen in the theme's colour, for Plymouth's own "two-step" look (boot.sh installs them).
// gjs -m draw.js FOLDER #colour   → sign, spinner, the password field for encrypted disks, and 4lii.plymouth
// gjs -m draw.js FOLDER #colour menu   → only the sign as 4lii.png, small, for the start menu of the ISO (make-iso.sh)

// gjs -m draw.js FOLDER #colour signs  → sign.svg, the sign in all sizes and the name, for the system's own places (names.py)

import Cairo from 'cairo';
import System from 'system';

import Gdk from 'gi://Gdk?version=4.0';
import GdkPixbuf from 'gi://GdkPixbuf';
import GLib from 'gi://GLib';

import {logo, mix} from '../shell/claude@aiworkspace/colours.js';

const [OUT, COLOUR, ONLY] = System.programArgs;
const APP = GLib.path_get_dirname(GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]));
const asset = name => GLib.build_filenamev([APP, 'assets', name]);
const FRAMES = 30;

function picture(name, w, h, paint) {
    const surface = new Cairo.ImageSurface(Cairo.Format.ARGB32, w, h), cr = new Cairo.Context(surface);
    cr.setSourceRGB(1, 1, 1);
    cr.setLineCap(Cairo.LineCap.ROUND);
    paint(cr);
    surface.flush();
    surface.writeToPNG(GLib.build_filenamev([OUT, `${name}.png`]));
    cr.$dispose();
}

function place(cr, file, x, y, size = -1) {
    const pixbuf = GdkPixbuf.Pixbuf.new_from_file_at_scale(file, size, size, true);
    Gdk.cairo_set_source_pixbuf(cr, pixbuf, Math.round(x - pixbuf.width / 2), y);
    cr.paint();
}

function box(cr, x, y, w, h, r) {
    cr.newPath();
    cr.arc(x + w - r, y + r, r, -Math.PI / 2, 0);
    cr.arc(x + w - r, y + h - r, r, 0, Math.PI / 2);
    cr.arc(x + r, y + h - r, r, Math.PI / 2, Math.PI);
    cr.arc(x + r, y + r, r, Math.PI, 1.5 * Math.PI);
    cr.closePath();
}

GLib.mkdir_with_parents(OUT, 0o755);
const sign = GLib.build_filenamev([OUT, 'sign.svg']);
GLib.file_set_contents(sign, logo(new TextDecoder().decode(GLib.file_get_contents(asset('4lii.svg'))[1]), COLOUR, 'rounded'));
if (ONLY === 'menu') {
    picture('4lii', 32, 32, cr => place(cr, sign, 16, 0, 32));
    GLib.unlink(sign);
    System.exit(0);
}
if (ONLY === 'signs') {
    for (const size of [16, 24, 32, 48, 64, 96, 512, 1024]) picture(`sign-${size}`, size, size, cr => place(cr, sign, size / 2, 0, size));
    const white = new TextDecoder().decode(GLib.file_get_contents(asset('4lii-login.svg'))[1]);
    for (const [name, colour] of [['name-light', '#ffffff'], ['name-dark', '#1d2a3a']]) {
        const file = GLib.build_filenamev([OUT, 'name.svg']);
        GLib.file_set_contents(file, white.replaceAll('#fff', colour));
        picture(name, 254, 128, cr => place(cr, file, 127, 26, 220));
        GLib.unlink(file);
    }
    System.exit(0);
}
picture('watermark', 200, 202, cr => {
    place(cr, sign, 100, 0, 128);
    place(cr, asset('4lii-name.svg'), 100, 148);
});
GLib.unlink(sign);

for (let i = 0; i < FRAMES; i++) {
    const at = i / FRAMES * 2 * Math.PI;
    picture(`throbber-${`${i + 1}`.padStart(4, '0')}`, 40, 40, cr => {
        cr.setLineWidth(3.5);
        cr.setSourceRGBA(1, 1, 1, 0.18);
        cr.arc(20, 20, 15, 0, 2 * Math.PI);
        cr.stroke();
        cr.setSourceRGB(1, 1, 1);
        cr.arc(20, 20, 15, at, at + 1.5);
        cr.stroke();
    });
}
// the password of an encrypted disk is asked here
picture('entry', 300, 40, cr => {
    box(cr, 1, 1, 298, 38, 14);
    cr.setSourceRGBA(1, 1, 1, 0.14);
    cr.fillPreserve();
    cr.setSourceRGBA(1, 1, 1, 0.45);
    cr.setLineWidth(1.5);
    cr.stroke();
});
picture('bullet', 12, 12, cr => {
    cr.arc(6, 6, 4, 0, 2 * Math.PI);
    cr.fill();
});
picture('lock', 40, 40, cr => {
    box(cr, 9, 18, 22, 16, 4);
    cr.fill();
    cr.setLineWidth(3);
    cr.arc(20, 17, 7, Math.PI, 0);
    cr.stroke();
});
picture('capslock', 24, 24, cr => {
    cr.moveTo(12, 3);
    cr.lineTo(21, 13);
    cr.lineTo(3, 13);
    cr.closePath();
    cr.fill();
    box(cr, 8, 16, 8, 4, 1.5);
    cr.fill();
});
picture('keyboard', 28, 20, cr => {
    box(cr, 1, 2, 26, 16, 4);
    cr.setLineWidth(1.6);
    cr.stroke();
    for (const [x, y] of [[6, 7], [11, 7], [16, 7], [21, 7]]) {
        cr.arc(x, y, 1.1, 0, 2 * Math.PI);
        cr.fill();
    }
    cr.moveTo(8, 13);
    cr.lineTo(20, 13);
    cr.stroke();
});

const back = `0x${mix(COLOUR, '#101015', 0.24).slice(1)}`;
const wait = 'UseEndAnimation=false';
const busy = (id, title) => `[${id}]\nSuppressMessages=true\nProgressBarShowPercentComplete=true\nUseProgressBar=true\nTitle=${title}\nSubTitle=Do not turn off your computer\n`;
GLib.file_set_contents(GLib.build_filenamev([OUT, '4lii.plymouth']), `[Plymouth Theme]
Name=4lii OS
Description=The sign of 4lii OS in the colour of the theme
ModuleName=two-step

[two-step]
Font=Ubuntu 12
TitleFont=Ubuntu Light 30
ImageDir=/usr/share/plymouth/themes/4lii
DialogHorizontalAlignment=.5
DialogVerticalAlignment=.75
TitleHorizontalAlignment=.5
TitleVerticalAlignment=.12
HorizontalAlignment=.5
VerticalAlignment=.75
WatermarkHorizontalAlignment=.5
WatermarkVerticalAlignment=.42
Transition=none
TransitionDuration=0.0
BackgroundStartColor=${back}
BackgroundEndColor=${back}
ProgressBarBackgroundColor=0x606060
ProgressBarForegroundColor=0xffffff
MessageBelowAnimation=true

[boot-up]
${wait}

[shutdown]
${wait}

[reboot]
${wait}

${[busy('updates', 'Installing updates…'), busy('system-upgrade', 'Upgrading the system…'), busy('firmware-upgrade', 'Upgrading firmware…')].join('\n')}`);
