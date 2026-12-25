// The Persian calendar: months, holidays and occasions, all worked out here, without the internet. No screen in it, so Node can test it.
// Holidays by the moon follow when the new moon can be seen from Iran; the official calendar can differ by a day, and it says so.

const DAY = 864e5, noon = date => new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12);
const format = new Intl.DateTimeFormat('en-u-ca-persian-nu-latn', {day: 'numeric', month: 'numeric', year: 'numeric'});
export const MONTHS = ['Farvardin', 'Ordibehesht', 'Khordad', 'Tir', 'Mordad', 'Shahrivar', 'Mehr', 'Aban', 'Azar', 'Dey', 'Bahman', 'Esfand'];
export const WEEK = ['Sa', 'Su', 'Mo', 'Tu', 'We', 'Th', 'Fr'];

export function persian(date) {
    const p = format.formatToParts(date), get = type => Number(p.find(x => x.type === type).value);
    return [get('year'), get('month'), get('day')];
}

export const plus = (date, days) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days, 12);

// the month `date` is in, or `by` months later: {year, month, days: [Date]}
export function monthOf(date, by = 0) {
    let first = plus(date, 1 - persian(date)[2]);
    for (; by > 0; by--) first = plus(first, monthOf(first).days.length);
    for (; by < 0; by++) {
        const last = plus(first, -1);
        first = plus(last, 1 - persian(last)[2]);
    }
    const [year, month] = persian(first), days = [first];
    while (persian(plus(first, days.length))[1] === month) days.push(plus(first, days.length));
    return {year, month, days};
}

// ------------------------------------------------------------------ the moon
// the k-th new moon since January 2000 (Meeus, Astronomical Algorithms, the terms over a minute)
function newMoon(k) {
    const T = k / 1236.85, rad = Math.PI / 180, s = Math.sin, E = 1 - 0.002516 * T;
    const M = (2.5534 + 29.1053567 * k) * rad, m = (201.5643 + 385.81693528 * k + 0.0107582 * T * T) * rad,
        F = (160.7108 + 390.67050284 * k - 0.0016118 * T * T) * rad, O = (124.7746 - 1.56375588 * k) * rad;
    const day = 2451550.09766 + 29.530588861 * k + 0.00015437 * T * T - 0.4072 * s(m) + 0.17241 * E * s(M) + 0.01608 * s(2 * m) + 0.01039 * s(2 * F) +
        0.00739 * E * s(m - M) - 0.00514 * E * s(m + M) + 0.00208 * E * E * s(2 * M) - 0.00111 * s(m - 2 * F) - 0.00057 * s(m + 2 * F) - 0.00017 * s(O);
    return (day - 2440587.5) * DAY - 69e3;
}

const FIRST = 327, YEAR = 1448;      // the new moon of June 2026 began Muharram 1448
const SEEN = 15 * 36e5;              // how old the moon must be at sunset to be seen
const OFFICIAL = new Map([[327, 20620]]);  // first days that Iran's calendar has otherwise (days since 1970): 16 June 2026

// the first day of the k-th moon month, in days since 1970
function moonStart(k) {
    if (OFFICIAL.has(k)) return OFFICIAL.get(k);
    const born = newMoon(k), day = Math.floor(born / DAY);
    for (let d = day; ; d++) if (d * DAY + 14.83 * 36e5 - born >= SEEN) return d + 1;  // sunset in Tehran, about
}

// [year, month, day, how many days the month has]
export function moon(date) {
    const today = Math.round(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY);
    let k = Math.round((today * DAY - newMoon(0)) / (29.530588861 * DAY)) + 1;
    while (moonStart(k) > today) k--;
    const n = k - FIRST;
    return [YEAR + Math.floor(n / 12), ((n % 12) + 12) % 12 + 1, today - moonStart(k) + 1, moonStart(k + 1) - moonStart(k)];
}

// ------------------------------------------------------------------ the days
const SUN = {  // month-day: name; * = a holiday
    '1-1': '*Nowruz', '1-2': '*Nowruz holiday', '1-3': '*Nowruz holiday', '1-4': '*Nowruz holiday', '1-12': '*Islamic Republic Day', '1-13': '*Nature Day (Sizdah Bedar)',
    '1-25': 'Attar Day', '2-1': 'Saadi Day', '2-12': 'Teachers’ Day', '2-25': 'Ferdowsi and Persian Language Day', '2-28': 'Khayyam Day', '3-14': '*Death of Khomeini', '3-15': '*Uprising of 15 Khordad',
    '4-13': 'Tirgan', '5-17': 'Journalists’ Day', '6-1': 'Avicenna and Doctors’ Day', '6-5': 'Razi and Pharmacists’ Day', '6-27': 'Poetry and Shahriar Day', '7-8': 'Rumi Day', '7-16': 'Mehregan', '7-20': 'Hafez Day',
    '8-7': 'Cyrus Day', '9-16': 'Students’ Day', '9-30': 'Yalda night', '11-10': 'Sadeh', '11-22': '*Revolution Day', '12-5': 'Sepandarmazgan and Engineers’ Day', '12-15': 'Tree Planting Day', '12-29': '*Oil Nationalisation Day', '12-30': '*Last day of the year',
};
const MOON = {
    '1-9': 'Tasua', '1-10': 'Ashura', '2-20': 'Arbaeen', '2-28': 'Death of the Prophet and of Imam Hasan', '2-last': 'Martyrdom of Imam Reza', '3-8': 'Martyrdom of Imam Askari', '3-17': 'Birthday of the Prophet and of Imam Sadiq',
    '6-3': 'Martyrdom of Fatima', '7-13': 'Birthday of Imam Ali (Fathers’ Day)', '7-27': 'Mab’ath', '8-15': 'Birthday of Imam Mahdi', '9-21': 'Martyrdom of Imam Ali', '10-1': 'Eid al-Fitr', '10-2': 'Eid al-Fitr holiday',
    '10-25': 'Martyrdom of Imam Sadiq', '12-10': 'Eid al-Adha', '12-18': 'Eid al-Ghadir',
};
const MOON_DAYS = {'6-20': 'Mothers’ Day', '9-1': 'Ramadan begins'};  // no holiday

// [{name, off: a holiday, moon: it can move by a day}]
export function occasions(date) {
    const [, month, day] = persian(date), [, m, d, length] = moon(date), found = [];
    const sun = SUN[`${month}-${day}`];
    if (sun) found.push({name: sun.replace('*', ''), off: sun.startsWith('*'), moon: false});
    // the last Tuesday evening of the year
    if (date.getDay() === 2 && persian(plus(date, 8))[1] === 1 && month === 12) found.push({name: 'Chaharshanbe Suri tonight', off: false, moon: false});
    for (const key of [`${m}-${d}`, ...d === length ? [`${m}-last`] : []]) {
        if (MOON[key]) found.push({name: MOON[key], off: true, moon: true});
        if (MOON_DAYS[key]) found.push({name: MOON_DAYS[key], off: false, moon: true});
    }
    return found;
}

export const isOff = date => date.getDay() === 5 || occasions(date).some(o => o.off);

// the next days with a name: [[Date, occasion]]
export function coming(date, count = 3) {
    const found = [];
    for (let i = 1; i < 120 && found.length < count; i++) {
        const day = plus(date, i);
        for (const o of occasions(day)) if (o.off) found.push([day, o]);
    }
    return found.slice(0, count);
}
export {noon};
