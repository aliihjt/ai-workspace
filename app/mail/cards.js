// The people of Mail, without a screen (tested in Node): vCards, as phones and other apps write them, and finding somebody.

const text = v => v.replace(/\\n/gi, ' ').replace(/\\([,;:\\])/g, '$1').trim();

function quoted(v) {  // the old way of phones: =D8=B3…
    const bytes = [];
    for (let i = 0; i < v.length; i++) {
        if (v[i] === '=' && /^[0-9a-f]{2}$/i.test(v.slice(i + 1, i + 3))) {
            bytes.push(parseInt(v.slice(i + 1, i + 3), 16));
            i += 2;
        } else {
            bytes.push(...new TextEncoder().encode(v[i]));
        }
    }
    return new TextDecoder().decode(new Uint8Array(bytes));
}

// a .vcf file › [{name, emails, phones, note}]
export function readCards(file) {
    const lines = file.replace(/\r\n?/g, '\n').replace(/=\n(?=[^\n]*)/g, m => (/QUOTED-PRINTABLE/i.test(file) ? '' : m)).replace(/\n[ \t]/g, '').split('\n');
    const out = [];
    let now = null;
    for (const line of lines) {
        const m = /^(?:[\w-]+\.)?([A-Za-z-]+)((?:;[^:]*)?):(.*)$/.exec(line);
        if (!m) continue;
        const [, field, how, raw] = m, key = field.toUpperCase(), v = /QUOTED-PRINTABLE/i.test(how) ? quoted(raw) : raw;
        if (key === 'BEGIN') now = {name: '', emails: [], phones: [], note: ''};
        else if (!now) continue;
        else if (key === 'FN') now.name = text(v);
        else if (key === 'N' && !now.name) now.name = v.split(/(?<!\\);/).slice(0, 2).reverse().map(text).filter(Boolean).join(' ');
        else if (key === 'EMAIL' && v.includes('@')) now.emails.push(text(v));
        else if (key === 'TEL') now.phones.push(text(v).replace(/^tel:/i, ''));
        else if (key === 'NOTE') now.note = text(v);
        else if (key === 'END') {
            now.name ||= now.emails[0] ?? now.phones[0] ?? '';
            if (now.name && (now.emails.length || now.phones.length)) out.push(clean(now));
            now = null;
        }
    }
    return out;
}

export function writeCards(people) {
    const safe = v => v.replace(/([\\,;])/g, '\\$1').replace(/\s*\n\s*/g, '\\n');
    return people.map(p => ['BEGIN:VCARD', 'VERSION:3.0', `FN:${safe(p.name)}`, `N:${safe(p.name)};;;;`, ...p.emails.map(e => `EMAIL:${safe(e)}`), ...p.phones.map(t => `TEL:${safe(t)}`), ...p.note ? [`NOTE:${safe(p.note)}`] : [], 'END:VCARD', ''].join('\r\n')).join('');
}

const list = v => [...new Set((Array.isArray(v) ? v : []).map(x => String(x).trim()).filter(Boolean))].slice(0, 20);
export const clean = p => ({name: String(p?.name ?? '').trim().slice(0, 120), emails: list(p?.emails), phones: list(p?.phones), note: String(p?.note ?? '').trim().slice(0, 2000)});
const sort = people => people.sort((a, b) => a.name.localeCompare(b.name));

// more people into the list: the same address, or the same name and number, is the same person
export function merge(people, more) {
    const out = people.map(clean), digits = t => t.replace(/\D/g, '').slice(-9);
    let added = 0;
    for (const p of more.map(clean)) {
        const old = out.find(o => o.emails.some(e => p.emails.some(x => x.toLowerCase() === e.toLowerCase())) || (o.name === p.name && (!p.phones.length || !o.phones.length || o.phones.some(t => p.phones.some(x => digits(x) === digits(t))))));
        if (old) {
            old.emails = list([...old.emails, ...p.emails.filter(x => !old.emails.some(e => e.toLowerCase() === x.toLowerCase()))]);
            old.phones = list([...old.phones, ...p.phones.filter(x => !old.phones.some(t => digits(t) === digits(x)))]);
            old.note ||= p.note;
        } else {
            out.push(p);
            added++;
        }
    }
    return {people: sort(out), added};
}

// while an address is written: the people that fit its last word
export function fitting(people, field, most = 6) {
    const word = field.split(/[,;]/).at(-1).trim().toLowerCase();
    if (word.length < 2 || /@[^@]+\.\w{2,}$/.test(word)) return [];
    return people.flatMap(p => p.emails.map(address => ({name: p.name, address})))
        .filter(p => p.name.toLowerCase().split(/\s+/).some(w => w.startsWith(word)) || p.name.toLowerCase().startsWith(word) || p.address.toLowerCase().startsWith(word)).slice(0, most);
}

// that person in the place of the last word
export function put(field, {name, address}) {
    const before = field.split(/([,;])/).slice(0, -1).join('').trim();
    const who = name && name !== address ? `${/[",;<>@()]/.test(name) ? `"${name.replace(/["\\]/g, '')}"` : name} <${address}>` : address;
    return `${before ? `${before} ` : ''}${who}, `;
}
