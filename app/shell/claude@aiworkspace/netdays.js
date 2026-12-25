// The internet package: which days count, and how much of it is used. Without a screen, so it is tested in Node.
// use = {days: {'2026-12-25': [down, up]}}, limit = {gb, days, from} (gb 0: no package)

const DAY = 864e5;
const at = key => {
    const [y, m, d] = key.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
};
const key = t => new Date(t).toISOString().slice(0, 10);

export function period(limit, today) {
    const days = Math.max(1, limit?.days || 30);
    if (!limit?.gb || !limit.from) return {from: key(at(today) - 29 * DAY), left: 0};
    const gone = Math.floor((at(today) - at(limit.from)) / DAY), start = at(limit.from) + Math.max(0, Math.floor(gone / days)) * days * DAY;
    return {from: key(start), left: Math.round((start + days * DAY - at(today)) / DAY)};
}

export function used(use, from) {
    return Object.entries(use?.days ?? {}).reduce((sum, [day, [down, up]]) => (day >= from ? sum + down + up : sum), 0);
}

// what the counters of the network cards add since the last look; after a restart they begin again at 0
export function added(last, now) {
    const sum = [0, 0];
    for (const [card, counts] of Object.entries(now))
        counts.forEach((n, i) => (sum[i] += last?.[card] === undefined ? 0 : n >= last[card][i] ? n - last[card][i] : n));
    return sum;
}

export const bytes = b => (b >= 1e12 ? `${(b / 1e12).toFixed(2)} TB` : b >= 1e10 ? `${Math.round(b / 1e9)} GB` : b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.round(b / 1e6)} MB`);
