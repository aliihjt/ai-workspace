// Your plans and tasks: what one is, on which day it is, when it reminds, and the day and time in “Dentist tomorrow 16:30”.
// No screen and no files in it, so Node can test it. plans.js shows them in the clock menu, app/home/plans.js in Settings.
// One: {id, text, day: 'YYYY-MM-DD' or '', time: 'HH:MM' or '', repeat: '' | day | week | month | year | yearly, before: minutes, done: when, told}

import {monthOf, noon, persian, plus} from './persian.js';

export const REPEATS = [['', 'Once'], ['day', 'Every day'], ['week', 'Every week'], ['month', 'Every month (Persian date)'], ['year', 'Every year (Persian date)'], ['yearly', 'Every year (Gregorian date)']];
export const BEFORE = [[0, 'At that time'], [10, '10 minutes before'], [60, 'One hour before'], [1440, 'One day before']];
const two = n => String(n).padStart(2, '0');
export const key = date => `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
export const dateOf = day => new Date(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)), 12);
export const goodDay = day => /^\d{4}-\d\d-\d\d$/.test(day ?? '') && key(dateOf(day)) === day;
export const goodTime = time => /^([01]\d|2[0-3]):[0-5]\d$/.test(time ?? '');

// what came from a file, Claude or a person: only good plans go in
export function clean(p) {
    const text = String(p?.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
    if (!text) return null;
    const day = goodDay(p.day) ? p.day : '', time = day && goodTime(p.time) ? p.time : '';
    return {id: String(p.id ?? '') || `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`, text, day, time, repeat: day && REPEATS.some(r => r[0] === p.repeat) ? p.repeat : '',
        before: BEFORE.some(b => b[0] === p.before) ? p.before : 0, done: Number(p.done) || 0, told: String(p.told ?? '')};
}

// is it on this day?
export function isOn(p, date) {
    if (!p.day) return false;
    const day = key(date);
    if (day === p.day) return true;
    if (!p.repeat || day < p.day) return false;
    const first = dateOf(p.day);
    if (p.repeat === 'day') return true;
    if (p.repeat === 'week') return first.getDay() === date.getDay();
    if (p.repeat === 'yearly') {
        const leap = first.getMonth() === 1 && first.getDate() === 29 && plus(date, 1).getDate() === 1 && date.getMonth() === 1;
        return first.getMonth() === date.getMonth() && first.getDate() === date.getDate() || leap;
    }
    const [, m, d] = persian(first), [, month, dd] = persian(date);
    if (p.repeat === 'year' && m !== month) return false;
    // the 31st in a month of 30 days: its last day
    return d === dd || (d > dd && dd === monthOf(date).days.length);
}

const order = (a, b) => (a.time || '24').localeCompare(b.time || '24') || a.text.localeCompare(b.text);
export const onDay = (all, date) => all.filter(p => !p.done && isOn(p, date)).sort(order);
export const waiting = all => all.filter(p => !p.done && !p.day);
export const late = (all, now) => all.filter(p => !p.done && !p.repeat && p.day && p.day < key(now)).sort((a, b) => a.day.localeCompare(b.day) || order(a, b));

// the next days that have something: [[Date, [plans]]]
export function coming(all, from, days = 60, most = 12) {
    const found = [];
    for (let i = 1; i <= days && found.length < most; i++) {
        const date = plus(from, i), here = onDay(all, date).filter(p => p.repeat !== 'day');
        if (here.length) found.push([date, here]);
    }
    return found;
}

// ticked: it is done; one that repeats goes on to its next day
export function tick(p, now) {
    if (!p.repeat) return {...p, done: p.done ? 0 : now.getTime()};
    for (let i = 1, from = p.day > key(now) ? dateOf(p.day) : noon(now); i < 800; i++) if (isOn(p, plus(from, i))) return {...p, day: key(plus(from, i)), last: now.getTime()};
    return p;
}

// when it tells: at its time, or at 9 in the morning; `before` minutes earlier. → {at: ms, mark} of its first day that was not told yet
export function telling(p, now) {
    if (p.done || !p.day) return null;
    for (let i = -1, today = noon(now); i <= 400; i++) {
        const date = plus(today, i), mark = `${key(date)} ${p.time}`;
        if (!isOn(p, date) || p.told >= mark) continue;
        const [h, m] = (p.time || '09:00').split(':').map(Number);
        return {at: new Date(date.getFullYear(), date.getMonth(), date.getDate(), h, m).getTime() - p.before * 6e4, mark, date};
    }
    return null;
}

// ------------------------------------------------------------------ a day and a time in words
const DAYS = [['sunday', 'sun', 'یکشنبه', 'یک‌شنبه', 'یک شنبه'], ['monday', 'mon', 'دوشنبه', 'دو‌شنبه', 'دو شنبه'], ['tuesday', 'tue', 'سه‌شنبه', 'سه شنبه', 'سهشنبه'], ['wednesday', 'wed', 'چهارشنبه', 'چهار‌شنبه', 'چهار شنبه'],
    ['thursday', 'thu', 'پنجشنبه', 'پنج‌شنبه', 'پنج شنبه'], ['friday', 'fri', 'جمعه'], ['saturday', 'sat', 'شنبه']];
const MONTHS_EN = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTHS_FA = [['farvardin', 'فروردین'], ['ordibehesht', 'اردیبهشت'], ['khordad', 'خرداد'], ['tir', 'تیر'], ['mordad', 'مرداد'], ['shahrivar', 'شهریور'], ['mehr', 'مهر'], ['aban', 'آبان'], ['azar', 'آذر'], ['dey', 'دی'], ['bahman', 'بهمن'], ['esfand', 'اسفند']];
const START = '(?:^|(?<=[\\s,،]))', END = '(?=$|[\\s,،.!؟?])';

export function read(words, now = new Date()) {
    let text = ` ${words} `.replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d)).replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).trim();
    const today = noon(now);
    let date = null, time = '', repeat = '';
    const take = (pattern, use) => {
        const m = text.match(new RegExp(`${START}${pattern}${END}`, 'iu'));
        if (!m || use(m) === false) return false;
        text = `${text.slice(0, m.index)} ${text.slice(m.index + m[0].length)}`.replace(/\s+/g, ' ').trim();
        return true;
    };
    const clock = (h, m, part) => {
        h = Number(h);
        m = Number(m ?? 0);
        if (/^p|عصر|شب|ظهر/i.test(part ?? '') && h < 12) h += 12;
        if (/^a|صبح/i.test(part ?? '') && h === 12) h = 0;
        if (h > 23 || m > 59) return false;
        time = `${two(h)}:${two(m)}`;
        return true;
    };
    take('(?:at |ساعت )?(\\d{1,2})[:.](\\d\\d) ?(am|pm|صبح|ظهر|عصر|شب)?', m => clock(m[1], m[2], m[3])) || take('(?:at )?(\\d{1,2}) ?(am|pm)', m => clock(m[1], 0, m[2])) ||
        take('ساعت (\\d{1,2}) ?(صبح|ظهر|بعد ?از ?ظهر|عصر|شب)?', m => clock(m[1], 0, m[2])) || take('at (\\d{1,2})', m => clock(Number(m[1]) < 8 ? Number(m[1]) + 12 : m[1], 0));
    take('(?:every day|daily|هر روز)', () => (repeat = 'day'));
    take('(?:every month|monthly|هر ماه|ماهانه)', () => (repeat = 'month'));
    take('(?:every year|yearly|هر سال|سالانه)', () => (repeat = 'year'));
    take('(?:every week|weekly|هر هفته|هفتگی)', () => (repeat = 'week'));
    const weekday = (every, names, i) => take(`${every}(?:${names.join('|')})`, () => {
        date = plus(today, (i - today.getDay() + 7) % 7 || 7);
    });
    const order = DAYS.map((names, i) => [names, i]);  // «شنبه» last: it is inside the others
    if (order.some(([names, i]) => weekday('(?:every |هر )', names, i))) repeat = 'week';
    if (!date) {
        take('(?:the day after tomorrow|پس‌فردا|پس فردا|پسفردا)', () => (date = plus(today, 2))) || take('(?:tomorrow|tmrw|فردا)', () => (date = plus(today, 1))) || take('(?:today|امروز)', () => (date = today)) ||
            take('(?:tonight|امشب)', () => {
                date = today;
                time ||= '20:00';
            }) || take('in (\\d{1,3}) days?', m => (date = plus(today, Number(m[1])))) || take('(\\d{1,3}) روز دیگر?ه?', m => (date = plus(today, Number(m[1])))) || take('(?:next week|هفته بعد|هفتهٔ بعد|هفته دیگه)', () => (date = plus(today, 7))) ||
            order.some(([names, i]) => weekday('(?:on |next )?', names, i));
    }
    if (!date) take('(\\d{4})-(\\d{1,2})-(\\d{1,2})', m => {
        const day = `${m[1]}-${two(m[2])}-${two(m[3])}`;
        if (!goodDay(day)) return false;
        date = dateOf(day);
        return true;
    });
    const near = (test, most) => {  // the next day that fits
        for (let i = 0; i < most; i++) if (test(plus(today, i))) return plus(today, i);
        return null;
    };
    if (!date) take(`(?:on )?(\\d{1,2})(?:st|nd|rd|th)? (${MONTHS_FA.flat().join('|')})`, m => {
        const month = MONTHS_FA.findIndex(n => n.includes(m[2].toLowerCase())) + 1;
        return !!(date = near(d => persian(d)[1] === month && persian(d)[2] === Number(m[1]), 1500));
    });
    if (!date) take(`(?:on )?(\\d{1,2})(?:st|nd|rd|th)? (${MONTHS_EN.join('|')})[a-z]*`, m => !!(date = near(d => d.getMonth() === MONTHS_EN.indexOf(m[2].toLowerCase()) && d.getDate() === Number(m[1]), 1500))) ||
        take(`(?:on )?(${MONTHS_EN.join('|')})[a-z]* (\\d{1,2})(?:st|nd|rd|th)?`, m => !!(date = near(d => d.getMonth() === MONTHS_EN.indexOf(m[1].toLowerCase()) && d.getDate() === Number(m[2]), 1500)));
    if (!date && (time || repeat)) {
        const passed = time && time <= `${two(now.getHours())}:${two(now.getMinutes())}`;
        date = plus(today, passed ? 1 : 0);
    }
    text = text.replace(/^[\s,،:–-]+|[\s,،:–-]+$/g, '').replace(/^(?:remind me to|remind me|یادم بنداز(?: که)?|یادآوری کن(?: که)?) /i, '');
    return {text: text || words.trim(), day: date ? key(date) : '', time, repeat};
}
