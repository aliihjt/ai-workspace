// Counting for Calculator, without a screen (tested in Node): what a person types, with Persian digits too, → a number.
// Our own reader, never eval. "200 + 10%" is 220, like on a phone; "20% of 300", "2(3+4)", "5!", "sin(30)" work too.

const NAMES = {pi: Math.PI, 'π': Math.PI, e: Math.E, tau: 2 * Math.PI};
const round = n => (Math.abs(n) < 1e-14 ? 0 : n);
const toRad = (x, deg) => (deg ? x * Math.PI / 180 : x);
const FUNCTIONS = {
    sqrt: Math.sqrt, '√': Math.sqrt, cbrt: Math.cbrt, abs: Math.abs, ln: Math.log, log: Math.log10, log2: Math.log2, exp: Math.exp,
    round: Math.round, floor: Math.floor, ceil: Math.ceil,
    sin: (x, deg) => round(Math.sin(toRad(x, deg))), cos: (x, deg) => round(Math.cos(toRad(x, deg))),
    tan: (x, deg) => (Math.abs(Math.cos(toRad(x, deg))) < 1e-14 ? NaN : round(Math.tan(toRad(x, deg)))),
    asin: (x, deg) => (deg ? Math.asin(x) * 180 / Math.PI : Math.asin(x)), acos: (x, deg) => (deg ? Math.acos(x) * 180 / Math.PI : Math.acos(x)),
    atan: (x, deg) => (deg ? Math.atan(x) * 180 / Math.PI : Math.atan(x)),
};

export const plain = text => text.replace(/[۰-۹]/g, d => d.charCodeAt(0) - 0x6f0).replace(/[٠-٩]/g, d => d.charCodeAt(0) - 0x660)
    .replace(/٫/g, '.').replace(/[٬،]/g, ',').replace(/٪/g, '%').replace(/[×✕]/g, '*').replace(/÷/g, '/').replace(/[−–]/g, '-').replace(/²/g, '^2').replace(/³/g, '^3');

function factorial(n) {
    if (!Number.isInteger(n) || n < 0 || n > 170) return NaN;
    let r = 1;
    for (let i = 2; i <= n; i++) r *= i;
    return r;
}

function parts(text) {
    const out = [];
    const clean = plain(text).toLowerCase().replace(/,(?=\d{3}(?!\d))/g, '');
    const next = /\s*(?:(\d+\.?\d*(?:e[+-]?\d+)?|\.\d+(?:e[+-]?\d+)?)|(\*\*|[-+*/^()!%])|([π√]|log2|[a-z]+))/y;
    while (next.lastIndex < clean.trimEnd().length) {
        const m = next.exec(clean);
        if (!m) return null;
        out.push(m[1] !== undefined ? {n: Number(m[1])} : {s: m[2] === '**' ? '^' : m[2] ?? m[3]});
    }
    return out;
}

// → a number, or null when it can't be counted (yet)
export function count(text, {deg = true, last = 0} = {}) {
    const list = parts(text);
    if (!list?.length) return null;
    let at = 0;
    const is = s => list[at]?.s === s;
    const take = s => is(s) && ++at;
    const fail = () => {
        throw new SyntaxError('sum');
    };
    // percent keeps its sign until it is known what it is a percent of
    const sum = () => {
        let left = product();
        for (;;) {
            const sign = take('+') ? 1 : take('-') ? -1 : 0;
            if (!sign) return left.v;
            const right = product();
            left = {v: left.v + sign * (right.percent ? left.v * right.v : right.v)};
        }
    };
    const product = () => {
        let left = signed();
        for (;;) {
            if (take('*') || take('of')) left = {v: left.v * signed().v};
            else if (take('/')) {
                const by = signed().v;
                left = {v: by === 0 ? NaN : left.v / by};
            } else if (take('mod')) left = {v: left.v % signed().v};
            else if (list[at]?.s !== undefined && (list[at].s === '(' || /^[a-zπ√]/.test(list[at].s)) && !['of', 'mod'].includes(list[at].s)) left = {v: left.v * power().v};  // 2(3+4), 2π
            else return left;
        }
    };
    const signed = () => {
        if (take('-')) {
            const x = signed();
            return {...x, v: -x.v};
        }
        return take('+') ? signed() : power();
    };
    const power = () => {
        const base = after();
        return take('^') ? {v: base.v ** signed().v} : base;
    };
    const after = () => {
        let x = {v: atom()};
        for (;;) {
            if (take('!')) x = {v: factorial(x.v)};
            else if (take('%')) x = {v: x.v / 100, percent: true};
            else return x;
        }
    };
    const atom = () => {
        const p = list[at++];
        if (!p) fail();
        if (p.n !== undefined) return p.n;
        if (p.s === '(') {
            const v = sum();
            if (!take(')') && at < list.length) fail();  // the last ) may be left out
            return v;
        }
        if (p.s === 'ans') return last;
        if (Object.hasOwn(NAMES, p.s)) return NAMES[p.s];
        if (Object.hasOwn(FUNCTIONS, p.s)) return FUNCTIONS[p.s](is('(') ? atom() : power().v, deg);
        return fail();
    };
    try {
        const v = sum();
        return at === list.length && Number.isFinite(v) ? v : null;
    } catch {
        return null;
    }
}

// 1234567.891 → 1,234,567.891; 0.1 + 0.2 → 0.3
export function say(n) {
    if (n === null) return '';
    const v = Number(n.toPrecision(12));
    if (v !== 0 && (Math.abs(v) >= 1e15 || Math.abs(v) < 1e-9)) return String(v).replace('e+', 'e');
    const [whole, rest] = v.toFixed(Math.max(0, Math.min(12, 11 - Math.floor(Math.log10(Math.abs(v) || 1))))).split('.');
    const tail = rest?.replace(/0+$/, '');
    return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (tail ? `.${tail}` : '');
}
