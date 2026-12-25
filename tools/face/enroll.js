// for tools/face-test.py: teaches Gaze a face over D-Bus and shows the camera the head turn it asks for.   gjs -m enroll.js USER NAME FOLDER
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const [user, name, dir] = ARGV, bus = Gio.DBus.system, loop = new GLib.MainLoop(null, false);
const N = 'com.gundulabs.Gaze', PATH = '/com/gundulabs/Gaze', OTHER = {left: 'right', right: 'left', up: 'down', down: 'up', straight: 'straight'}, STEPS = {left: 14, right: 14};
const call = (method, args) => bus.call_sync(N, PATH, N, method, args, null, 0, 30000, null);
let last = '', pose = 'straight', n = 0, shown = '';
const show = () => {  // a stronger turn each time, and the other way round too
    const steps = STEPS[pose] ?? 3, file = `${dir}/${n % (2 * steps) < steps ? pose : OTHER[pose]}-${n % steps}.jpg`;
    shown = file.split('/').pop();
    n++;
    GLib.spawn_command_line_sync(`cp ${file} ${dir}/now.new`);
    GLib.rename(`${dir}/now.new`, `${dir}/now.jpg`);
    return true;
};
bus.signal_subscribe(N, N, null, PATH, null, 0, (b, s, p, i, signal, args) => {
    if (signal === 'PreviewFrame') return;
    const v = args.recursiveUnpack(), line = JSON.stringify([signal, ...v.slice(0, 5)]);
    if (line !== last) print(`${last = line}  ${shown}`);
    if (signal !== 'EnrollStatus') return;
    const asked = /look-(\w+)/.exec(v[4])?.[1];
    if (asked && asked !== pose) {
        pose = asked;
        n = 0;
        show();
    }
    if (v[3]) loop.quit();
});
show();
GLib.timeout_add(0, 1500, show);
GLib.timeout_add_seconds(0, 180, () => loop.quit());
call('Claim', new GLib.Variant('(s)', [user]));
call('EnrollStart', new GLib.Variant('(s)', [name]));
loop.run();
try {
    call('EnrollStop', null);
} catch { /* it stopped by itself */ }
call('Release', null);
