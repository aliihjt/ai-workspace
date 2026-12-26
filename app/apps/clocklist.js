// Times for Clock, without a screen (tested in Node): when an alarm rings next, and words like "7:30 every day" or "in 25 minutes".

export const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const NAMES = [['sunday', 'یکشنبه', 'یک‌شنبه'], ['monday', 'دوشنبه'], ['tuesday', 'سه‌شنبه', 'سه شنبه', 'سهشنبه'], ['wednesday', 'چهارشنبه'],
    ['thursday', 'پنجشنبه', 'پنج‌شنبه', 'پنج شنبه'], ['friday', 'جمعه'], ['saturday', 'شنبه']];
const two = n => String(n).padStart(2, '0');
export const digits = text => text.replace(/[۰-۹]/g, d => d.charCodeAt(0) - 0x6f0).replace(/[٠-٩]/g, d => d.charCodeAt(0) - 0x660);

export function clean(a) {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(a?.time ?? '') || !/^[\w-]{1,40}$/.test(a.id ?? '')) return null;
    return {id: a.id, time: a.time, days: [...new Set(a.days ?? [])].filter(d => Number.isInteger(d) && d >= 0 && d < 7).sort(), name: String(a.name ?? '').replace(/[\r\n]/g, ' ').slice(0, 80), on: a.on !== false};
}

// the next time it rings, a Date
export function next(alarm, now) {
    const [h, m] = alarm.time.split(':').map(Number);
    for (let i = 0; i < 8; i++) {
        const at = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i, h, m);
        if (at > now && (!alarm.days.length || alarm.days.includes(at.getDay()))) return at;
    }
    return null;
}

export function days(list) {
    const s = [...list].sort().join('');
    return s === '' ? 'Once' : s === '0123456' ? 'Every day' : s === '0136' || s === '01236' ? 'Working days in Iran' : s === '12345' ? 'Monday to Friday' : list.map(d => DAYS[d]).join(', ');
}

export function until(at, now) {
    const min = Math.max(1, Math.round((at - now) / 60000)), d = Math.floor(min / 1440), h = Math.floor(min % 1440 / 60), m = min % 60;
    return `in ${[d && `${d} day${d > 1 ? 's' : ''}`, h && `${h} h`, !d && m && `${m} min`].filter(Boolean).join(' ')}`;
}

export const watch = (ms, tenths = false) => {
    const s = Math.floor(ms / 1000), h = Math.floor(s / 3600);
    return `${h ? `${h}:` : ''}${h ? two(Math.floor(s % 3600 / 60)) : Math.floor(s / 60)}:${two(s % 60)}${tenths ? `.${Math.floor(ms % 1000 / 100)}` : ''}`;
};

// "25 minutes", "1h 30m", "۱۰ دقیقه" → seconds; "7:30", "۶ صبح" → an alarm; null when it is neither
export function understand(text, now) {
    const written = digits(text).replace(/\s+/g, ' ').trim(), t = written.toLowerCase();
    let seconds = 0;
    const rest = t.replace(/(\d+(?:\.\d+)?)\s*(hours?|hrs?|h|ساعت|minutes?|mins?|m|دقیقه|seconds?|secs?|s|ثانیه)(?![\p{L}\d:])/gu, (_all, n, unit) => {
        seconds += Number(n) * (/^(h|ساعت)/.test(unit) ? 3600 : /^(m|دقیقه)/.test(unit) ? 60 : 1);
        return ' ';
    });
    if (seconds && !/\d/.test(rest)) return seconds < 86400 ? {timer: Math.round(seconds), name: name(rest, written)} : null;
    const m = /(?:^|\s)([01]?\d|2[0-3])(?::([0-5]\d))?\s*(am|pm|صبح|ظهر|عصر|شب)?(?=\s|$|,)/u.exec(t);
    if (!m || (!m[2] && !m[3] && !/^\d+$/.test(t) && !/ساعت|\bat\b|wake|alarm/.test(t))) return null;
    let h = Number(m[1]);
    if (/pm|عصر|شب|ظهر/.test(m[3] ?? '') && h < 12 && !(m[3] === 'ظهر' && h > 10)) h += 12;
    if (h === 12 && /am|شب/.test(m[3] ?? '')) h = 0;
    let left = t.replace(m[0], ' '), on = [];
    if (/every ?day|daily|هر روز/.test(left)) on = [0, 1, 2, 3, 4, 5, 6];
    else {
        // the longer names first: شنبه is inside all others
        for (const [d, w] of NAMES.flatMap((list, d) => list.map(w => [d, w])).sort((a, b) => b[1].length - a[1].length)) {
            if (left.includes(w)) {
                on.push(d);
                left = left.replaceAll(new RegExp(`${w}s?`, 'g'), ' ');
            }
        }
    }
    const at = clean({id: 'x', time: `${two(h)}:${m[2] ?? '00'}`, days: on, name: name(left, written)});
    return at && next(at, now) ? {alarm: at} : null;
}
// the words that are left, with the capitals they were written with
const name = (text, written) => text.replace(/(?<![\p{L}])(every ?day|daily|every|wake me( up)?|set an?|alarm|timer|at|in|for|on|and|هر روز|هر|ساعت|بیدارم کن|زنگ|در|و|تا|دیگه|دیگر)(?![\p{L}])/gu, ' ').replace(/[،,.]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80).split(' ').map(w => written.split(/[\s،,.]+/).find(x => x.toLowerCase() === w) ?? w).join(' ');
