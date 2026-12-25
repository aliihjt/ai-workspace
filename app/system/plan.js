// aiw plan: your plans and tasks from the terminal, and how Claude works with them.
//   aiw plan "Dentist tomorrow 16:30"   |   aiw plan list [DAYS]   |   aiw plan done ID   |   aiw plan remove ID

import {addPlans, changePlans, dropPlan, readPlans} from '../shell/claude@aiworkspace/planfile.js';
import {coming, dateOf, key, late, onDay, read, tick, waiting} from '../shell/claude@aiworkspace/planlist.js';

const {programArgs: args, exit} = await import('system');
const [what = 'list', rest = ''] = args, now = new Date();
const line = (p, day = '') => `${p.id}  ${day || p.day || 'no day'}${p.time ? ` ${p.time}` : ''}${p.repeat ? ` (every ${p.repeat.replace('yearly', 'year')})` : ''}  ${p.text}`;
if (what === 'list') {
    const all = readPlans(), days = Math.min(400, Number(rest) || 14);
    const show = (title, lines) => lines.length && print(`${title}:\n  ${lines.join('\n  ')}`);
    show('Late', late(all, now).map(p => line(p)));
    show('Today', onDay(all, now).map(p => line(p, key(now))));
    show('Coming', coming(all, now, days, 99).flatMap(([date, here]) => here.map(p => line(p, `${key(date)} ${date.toLocaleDateString('en-GB', {weekday: 'short'})}`))));
    show('Without a day', waiting(all).map(p => line(p)));
    if (!all.some(p => !p.done)) print('No plans.');
} else if (what === 'done' || what === 'remove') {
    const plan = readPlans().find(p => p.id === rest);
    if (!plan) {
        print(`No plan ${rest}. See: aiw plan list`);
        exit(1);
    }
    if (what === 'remove') dropPlan(rest);
    else changePlans(all => all.map(p => (p.id === rest ? tick(p, now) : p)));
    print(what === 'remove' ? `Removed: ${plan.text}` : `Done: ${plan.text}`);
} else {
    const plan = read(args.join(' '), now);
    addPlans([plan]);
    const p = readPlans().pop();
    print(`Added: ${line(p)}${p.day ? `  (${dateOf(p.day).toLocaleDateString('en-GB', {weekday: 'long', day: 'numeric', month: 'long'})})` : ''}`);
}
