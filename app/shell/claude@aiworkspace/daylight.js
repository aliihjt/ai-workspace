// Light by day, dark by night: is the sun up where this PC is? The place is the weather's city (its coordinates are
// kept with the weather); without it, day is from 7:00 to 19:00. No Shell or GTK here: Settings uses it too.

import GLib from 'gi://GLib';

const WEATHER = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace', 'weather.json']);
const RAD = Math.PI / 180;

// how high the sun is, in degrees (the usual short formulas, good to a fraction of a degree)
export function sunHeight(date, lat, lon) {
    const days = date.getTime() / 86400000 - 10957.5;  // since noon, 1 January 2000
    const mean = (357.529 + 0.98560028 * days) * RAD;
    const along = (280.459 + 0.98564736 * days + 1.915 * Math.sin(mean) + 0.020 * Math.sin(2 * mean)) * RAD;
    const tilt = 23.439 * RAD;
    const up = Math.asin(Math.sin(tilt) * Math.sin(along));
    const across = Math.atan2(Math.cos(tilt) * Math.sin(along), Math.cos(along));
    const turn = (280.46061837 + 360.98564736629 * days + lon) * RAD - across;
    return Math.asin(Math.sin(lat * RAD) * Math.sin(up) + Math.cos(lat * RAD) * Math.cos(up) * Math.cos(turn)) / RAD;
}

export function isNight(date = new Date()) {
    let lat, lon;
    try {
        ({lat, lon} = JSON.parse(new TextDecoder().decode(GLib.file_get_contents(WEATHER)[1])));
    } catch {}
    if (Number.isFinite(lat) && Number.isFinite(lon)) return sunHeight(date, lat, lon) < -0.833;  // the sun has set
    return date.getHours() < 7 || date.getHours() >= 19;
}
