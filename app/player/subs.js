// Subtitles (.srt, .vtt) and song words (.lrc) → [[from, to, text], …] in seconds. No screen here: tested in Node.
const clock = t => t.trim().replace(',', '.').split(':').reduce((sum, part) => sum * 60 + Number(part), 0);

export function parseSubs(text) {
    const out = [];
    for (const block of text.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n').split(/\n\s*\n/)) {
        const lines = block.split('\n'), i = lines.findIndex(l => l.includes('-->'));
        if (i < 0) continue;
        const [from, to] = lines[i].split('-->').map(t => clock(t.trim().split(/\s+/)[0]));
        const words = lines.slice(i + 1).join('\n').replace(/<[^>]*>|\{\\[^}]*\}/g, '')
            .replace(/&(amp|lt|gt|nbsp);/g, (_m, n) => ({amp: '&', lt: '<', gt: '>', nbsp: ' '})[n]).trim();
        if (words && from >= 0 && to > from) out.push([from, to, words]);
    }
    return out.sort((a, b) => a[0] - b[0]);
}

export function parseWords(text) {
    const at = [];
    for (const line of text.replace(/^\ufeff/, '').split(/\r?\n/)) {
        const words = line.replace(/\[[^\]]*\]/g, '').trim();
        for (const m of line.matchAll(/\[(\d+:\d+(?:[.:]\d+)?)\]/g)) at.push([clock(m[1].replace(/:(\d+)$/, (x, n) => m[1].split(':').length > 2 ? `.${n}` : x)), words]);
    }
    at.sort((a, b) => a[0] - b[0]);
    return at.map(([from, words], i) => [from, at[i + 1]?.[0] ?? from + 10, words]);
}

// what is said at this moment (several lines may overlap)
export function wordsAt(subs, time) {
    return subs.filter(([from, to]) => from <= time && time < to).map(s => s[2]).join('\n');
}

export function long(seconds) {
    const s = Math.max(0, Math.round(seconds || 0)), h = Math.floor(s / 3600);
    const two = n => `${n}`.padStart(2, '0');
    return h ? `${h}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`;
}
