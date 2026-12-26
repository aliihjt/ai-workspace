// The parts of Mail without a screen (tested in Node): times, addresses, answers, mailto: links, links in a text.

export function shortTime(seconds, now = new Date()) {
    if (!seconds) return '';
    const d = new Date(seconds * 1000), day = t => new Date(t.getFullYear(), t.getMonth(), t.getDate());
    const days = Math.round((day(now) - day(d)) / 86400000);
    if (days <= 0 && days > -2) return d.toLocaleTimeString('en-GB', {hour: '2-digit', minute: '2-digit'});
    if (days === 1) return 'Yesterday';
    if (days > 0 && days < 7) return d.toLocaleDateString('en-GB', {weekday: 'long'});
    return d.toLocaleDateString('en-GB', d.getFullYear() === now.getFullYear() ? {day: 'numeric', month: 'short'} : {day: 'numeric', month: 'short', year: 'numeric'});
}
export const longTime = seconds => seconds ? new Date(seconds * 1000).toLocaleString('en-GB', {weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit'}) : '';

export const nameOf = who => who?.name || who?.address || 'Unknown';
// "Sara" <s@x.y>, with quotes where the name needs them
export const written = who => who.name && who.name !== who.address ? `${/^[\p{L}\p{N} '._-]+$/u.test(who.name) ? who.name : `"${who.name.replace(/["\\]/g, '')}"`} <${who.address}>` : who.address;

// an answer to a message: who gets it, the subject, the old words below. all = everyone who got it, without us
export function answer(message, us, all = false) {
    const me = us.toLowerCase(), first = message.reply?.length ? message.reply : [message.from];
    const mine = message.from.address.toLowerCase() === me;  // to go on after our own message
    const to = (mine ? message.to : first).filter(p => p.address);
    const had = new Set([me, ...to.map(p => p.address.toLowerCase())]);
    const cc = all ? [...message.to, ...message.cc].filter(p => !had.has(p.address.toLowerCase()) && had.add(p.address.toLowerCase())) : [];
    return {
        to: to.map(written).join(', '), cc: cc.map(written).join(', '),
        subject: /^\s*(re|پاسخ)\s*:/i.test(message.subject) ? message.subject : `Re: ${message.subject}`,
        text: `\n\n${nameOf(message.from)}, ${longTime(message.date)}:\n${message.text.slice(0, 50000).split('\n').map(l => `> ${l}`.trimEnd()).join('\n')}`,
        message_id: message.message_id, references: message.references,
    };
}

export function forward(message) {
    return {
        to: '', cc: '', subject: /^\s*fwd?\s*:/i.test(message.subject) ? message.subject : `Fwd: ${message.subject}`,
        text: `\n\n---- Forwarded message ----\nFrom: ${written(message.from)}\nDate: ${longTime(message.date)}\nSubject: ${message.subject}\n\n${message.text}`,
    };
}

// mailto:a@b.c?subject=…&body=… : only these parts; a website never attaches a file
export function mailto(link) {
    const [, to = '', rest = ''] = /^mailto:([^?]*)\??(.*)$/is.exec(link) ?? [];
    const plain = s => {
        try {
            return decodeURIComponent(s);
        } catch {
            return s;
        }
    };
    const got = {to: plain(to), cc: '', bcc: '', subject: '', text: ''};
    for (const pair of rest.split('&')) {
        const i = pair.indexOf('='), key = pair.slice(0, i).toLowerCase(), value = plain(pair.slice(i + 1)).replace(/\r/g, '');
        if (i < 1) continue;
        if (key === 'to') got.to = [got.to, value].filter(Boolean).join(', ');
        else if (key === 'cc' || key === 'bcc' || key === 'subject') got[key] = value.replace(/\n/g, ' ');
        else if (key === 'body') got.text = value;
    }
    return got;
}

const safe = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
// a text as Pango markup, with links that can be clicked; the title shows the real address
export function linked(text) {
    let out = '', at = 0;
    for (const m of text.matchAll(/https?:\/\/[^\s<>"'()«»]+[^\s<>"'()«».,;:!?،؛]/g)) {
        out += `${safe(text.slice(at, m.index))}<a href="${safe(m[0])}" title="${safe(m[0])}">${safe(m[0].length > 70 ? `${m[0].slice(0, 67)}…` : m[0])}</a>`;
        at = m.index + m[0].length;
    }
    return out + safe(text.slice(at));
}

// an HTML message for the web view: nothing is fetched from anywhere, unless the pictures were asked for
export const closed = (html, pictures) => `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; form-action 'none'; img-src data:${pictures ? ' https: http:' : ''}">` +
    `<meta name="referrer" content="no-referrer"><style>html{background:#fff;color:#222;font:15px/1.5 Inter,Vazirmatn,sans-serif}body{margin:16px}img{max-width:100%;height:auto}</style>${html}`;

// what helps someone sign in: these providers want a password made only for apps
export function appPassword(address) {
    const domain = address.trim().toLowerCase().split('@')[1] ?? '';
    if (/^(gmail|googlemail)\.com$/.test(domain)) return ['Gmail wants a password made only for this app (16 letters). Two-step sign-in has to be on.', 'https://myaccount.google.com/apppasswords'];
    if (/^(icloud|me|mac)\.com$/.test(domain)) return ['iCloud wants a password made only for this app: Sign-In and Security › App-Specific Passwords.', 'https://account.apple.com/account/manage'];
    if (/^(yahoo|ymail|aol)\.com$/.test(domain)) return ['Yahoo and AOL want a password made only for this app: Security › App passwords.', 'https://login.yahoo.com/account/security'];
    if (/^(outlook|hotmail|live|msn)\.com$/.test(domain)) return ['Microsoft doesn’t let other apps sign in with a password. Open Outlook in Browser instead.', 'https://outlook.live.com'];
    return null;
}
