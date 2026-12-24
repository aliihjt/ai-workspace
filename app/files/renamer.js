// The new names for many files, from a few rules. No screen in here: rename.js shows them, the tests read them.

const split = name => {
    const m = /^(.+?)(\.tar\.\w+|\.[^.\s]{1,8})?$/.exec(name);
    return [m?.[1] ?? name, m?.[2] ?? ''];
};
const title = text => text.toLowerCase().replace(/(^|[\s_\-([])(\p{L})/gu, (_a, before, letter) => before + letter.toUpperCase());

// Claude's names have no ending: each file keeps its own
export const withEndings = (names, made) => names.map((name, i) => (made[i] ? made[i] + split(name)[1] : name));

// rules: {find, put, before, after, number: '' | 'end' | 'start' | 'only', from, letters: '' | 'small' | 'big' | 'title', spaces}
export function newNames(names, rules) {
    const digits = Math.max(2, String((rules.from ?? 1) + names.length - 1).length);
    return names.map((name, i) => {
        let [stem, type] = split(name);
        if (rules.find) stem = stem.split(rules.find).join(rules.put ?? '');
        if (rules.spaces) stem = stem.replace(/[_\s]+/g, ' ').trim();
        if (rules.letters === 'small') stem = stem.toLowerCase();
        if (rules.letters === 'big') stem = stem.toUpperCase();
        if (rules.letters === 'title') stem = title(stem);
        const n = String((rules.from ?? 1) + i).padStart(digits, '0');
        if (rules.number === 'only') stem = n;
        stem = `${rules.before ?? ''}${stem}${rules.after ?? ''}`;
        if (rules.number === 'start') stem = `${n} ${stem}`;
        if (rules.number === 'end') stem = `${stem} ${n}`;
        return stem.trim() + type;
    });
}

// what is wrong with a list of new names: '' when nothing. others: names in the folder that are not being renamed
export function trouble(names, others = []) {
    const seen = new Set(others);
    for (const name of names) {
        if (!name || name.startsWith('.') || name === '..') return 'A name would be empty or hidden.';
        if (name.includes('/')) return 'A name can’t have / in it.';
        if (new TextEncoder().encode(name).length > 255) return 'A name would be too long.';
        if (seen.has(name)) return `Two files would be called “${name}”. Add a number.`;
        seen.add(name);
    }
    return '';
}
