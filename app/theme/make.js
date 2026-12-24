// Paints a theme that Claude described (quick.py theme) and keeps it: gjs -m make.js SPEC.json → prints its id.
// The wallpaper is drawn here with Cairo, so nothing is downloaded. Started by `aiw theme make "words"`.

import Cairo from 'cairo';
import System from 'system';

import GLib from 'gi://GLib';

import {MADE, rgbOf} from '../shell/claude@aiworkspace/themes.js';

const W = 2560, H = 1440;

function paint(spec, path) {
    const surface = new Cairo.ImageSurface(Cairo.Format.RGB24, W, H);
    const cr = new Cairo.Context(surface);
    const random = GLib.Rand.new_with_seed([...spec.name].reduce((n, c) => (n * 31 + c.codePointAt(0)) >>> 0, 7));
    const fill = pattern => {
        cr.setSource(pattern);
        cr.paint();
    };
    const sky = new Cairo.LinearGradient(0, 0, 0, H);
    sky.addColorStopRGB(0, ...rgbOf(spec.top));
    sky.addColorStopRGB(1, ...rgbOf(spec.bottom));
    fill(sky);
    if (spec.extra === 'stars') {
        for (let i = 0; i < 260; i++) {
            const y = random.double() ** 1.6 * H * 0.7;
            cr.setSourceRGBA(1, 1, 1, random.double_range(0.15, 0.85) * (1 - y / H));
            cr.arc(random.double() * W, y, random.double_range(0.7, 2.3), 0, 2 * Math.PI);
            cr.fill();
        }
    }
    for (const {x, y, size, color, strength} of spec.lights) {
        const r = Math.max(0.04, size) * H, light = new Cairo.RadialGradient(x * W, y * H, 0, x * W, y * H, r);
        const c = rgbOf(color);
        for (let i = 0; i <= 10; i++) light.addColorStopRGBA(i / 10, ...c, strength * (1 - i / 10) ** 2);
        fill(light);
    }
    for (const {height, color, strength} of spec.waves) {
        const p = [0, 1, 2].map(() => random.double() * 6.28);
        const crest = u => H * (height + 0.05 * Math.sin(u * 4.2 + p[0]) + 0.026 * Math.sin(u * 8.5 + p[1]) + 0.01 * Math.sin(u * 17 + p[2]));
        cr.newPath();
        cr.moveTo(0, H);
        for (let x = 0; x <= W; x += 8) cr.lineTo(x, crest(x / W));
        cr.lineTo(W, H);
        cr.closePath();
        const wave = new Cairo.LinearGradient(0, H * (height - 0.08), 0, H);
        const c = rgbOf(color);
        wave.addColorStopRGBA(0, ...c.map(v => v + (1 - v) * 0.12), strength);
        wave.addColorStopRGBA(1, ...c.map(v => v * 0.8), strength * 0.75);
        cr.setSource(wave);
        cr.fill();
    }
    if (spec.extra === 'rain') {
        cr.setLineWidth(1.6);
        for (let i = 0; i < 800; i++) {
            const x = random.double() * W, y = random.double() * H, n = random.double_range(12, 55);
            cr.setSourceRGBA(1, 1, 1, random.double_range(0.05, 0.22));
            cr.moveTo(x, y);
            cr.lineTo(x - n * 0.08, y + n);
            cr.stroke();
        }
    }
    surface.writeToPNG(path);
    cr.$dispose();
}

const spec = JSON.parse(new TextDecoder().decode(GLib.file_get_contents(System.programArgs[0])[1]));
GLib.mkdir_with_parents(MADE, 0o755);
const words = spec.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'theme';
let id = `my-${words}`;
for (let n = 2; GLib.file_test(GLib.build_filenamev([MADE, `${id}.json`]), GLib.FileTest.EXISTS); n++) id = `my-${words}-${n}`;
paint(spec, GLib.build_filenamev([MADE, `${id}.png`]));
const {name, about, scheme, accent, colors} = spec;
GLib.file_set_contents(GLib.build_filenamev([MADE, `${id}.json`]), JSON.stringify({id, name, about, scheme, accent, colors}));
print(id);
