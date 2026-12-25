// $DATA/plans.json: read, changed and watched by the desktop, Settings and `aiw plan` (planlist.js knows what a plan is).

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {clean, telling} from './planlist.js';

const FILE = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace', 'plans.json']);
const KEEP_DONE_MS = 60 * 864e5;

export function readPlans() {
    try {
        return JSON.parse(new TextDecoder().decode(GLib.file_get_contents(FILE)[1])).map(p => ({...clean(p), last: p.last})).filter(p => p.id);
    } catch {
        return [];
    }
}

// change(all) → the new list; read again each time, as another window may have written
export function changePlans(change) {
    const all = change(readPlans()).filter(p => !p.done || Date.now() - p.done < KEEP_DONE_MS);
    GLib.file_set_contents_full(FILE, JSON.stringify(all, null, 1), GLib.FileSetContentsFlags.CONSISTENT, 0o600);
    return all;
}

// what is over already does not tell at once
const quiet = p => {
    const t = telling(p, new Date());
    return t && t.at <= Date.now() ? {...p, told: t.mark} : p;
};
export const addPlans = plans => changePlans(all => [...all, ...plans.map(clean).filter(Boolean).map(quiet)]);
export const setPlan = plan => changePlans(all => all.map(p => (p.id === plan.id ? {...quiet(clean(plan)), last: plan.last} : p)));
export const dropPlan = id => changePlans(all => all.filter(p => p.id !== id));

export function watchPlans(run) {
    const watch = Gio.File.new_for_path(FILE).monitor(Gio.FileMonitorFlags.WATCH_MOVES, null);
    watch.connect('changed', (_w, _f, _o, event) => [Gio.FileMonitorEvent.CHANGES_DONE_HINT, Gio.FileMonitorEvent.RENAMED, Gio.FileMonitorEvent.CREATED, Gio.FileMonitorEvent.MOVED_IN, Gio.FileMonitorEvent.DELETED].includes(event) && run());
    return watch;
}
