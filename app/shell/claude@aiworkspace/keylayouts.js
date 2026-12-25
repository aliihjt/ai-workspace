// The keys of the keyboard on the screen (screenkeys.js), without a screen: also read by the tests in Node.
// A letter key: [what it types, with Shift, the key at that place on a real keyboard (for Ctrl+C and the like)].

const row = (plain, shifted, codes) => [...plain].map((c, i) => [c, [...shifted][i], codes[i]]);
const from = (first, n) => Array.from({length: n}, (_, i) => first + i);
export const HALF_SPACE = '\u200c';

export const LAYOUTS = {
    en: {
        name: 'English', sources: /^(us|gb|ca|au|latin)/, add: 'us',
        rows: [
            row('1234567890', '!@#$%^&*()', from(2, 10)),
            row('qwertyuiop', 'QWERTYUIOP', from(16, 10)),
            row('asdfghjkl', 'ASDFGHJKL', from(30, 9)),
            row('zxcvbnm', 'ZXCVBNM', from(44, 7)),
        ],
        ends: [[',', ';', 51], ['.', '?', 52]],
    },
    fa: {
        name: 'Persian', sources: /^ir/, add: 'ir',
        rows: [
            row('۱۲۳۴۵۶۷۸۹۰', '!٬٫﷼٪×،*)(', from(2, 10)),
            row('ضصثقفغعهخحجچ', '\u0652\u064c\u064d\u064b\u064f\u0650\u064e\u0651][}{', from(16, 12)),
            row('شسیبلاتنمکگ', 'ؤئيإأآة»«:؛', from(30, 11)),
            row('ظطزژرذدپو', 'كٓءژٰ\u0654؛؟!', [44, 45, 46, 46, 47, 48, 49, 50, 51]),
        ],
        ends: [['،', '؛', 51], ['.', '؟', 52]],
    },
};

// the signs page: the same in both languages
export const SIGNS = [
    row('1234567890', '1234567890', from(2, 10)),
    row('@#$%&-+()/', '€£¥°•–±<>\\', Array(10).fill(0)),
    row('*"\':;!?_=', '×“”…¶¡¿|~', Array(9).fill(0)),
    row('{}[]«»^`', '©®™§←→↑↓', Array(8).fill(0)),
];

// the ISO letters have marks that sit on a letter: shown on a circle, or they can't be seen
export const face = c => (c === HALF_SPACE ? 'half space' : /\p{M}/u.test(c) ? `◌${c}` : c);

// which language is this keyboard of the system? '' = another one
export const languageOf = xkb => Object.keys(LAYOUTS).find(l => LAYOUTS[l].sources.test(xkb ?? '')) ?? '';

// after a full stop, or where nothing is written: the next English letter is a big one
export const startsSentence = before => !before.trim() || /[.!?]\s+$|\n\s*$/.test(before);

// what goes in when a way to go on is chosen: with a space only where one is missing
export function joined(before, words) {
    words = words.trim();
    return `${before && !/[\s\u200c(«“"]$/.test(before) && !/^[.,!?،؛؟:;)»]/.test(words) ? ' ' : ''}${words} `;
}
