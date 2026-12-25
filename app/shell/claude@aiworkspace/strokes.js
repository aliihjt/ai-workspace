// Reading lines and shakes from the pointer's places. No screen in it, so Node can test it.

// 'left', 'down right', … or '' : at most two straight parts, the small bends left out
export function readStroke(points, least = 45) {
    const parts = [];
    let [fx, fy] = points[0];
    for (const [x, y] of points) {
        const dx = x - fx, dy = y - fy;
        if (Math.hypot(dx, dy) < 18) continue;
        const way = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up', size = Math.hypot(dx, dy), last = parts.at(-1);
        if (last?.way === way) last.size += size;
        else parts.push({way, size});
        [fx, fy] = [x, y];
    }
    const all = [];
    for (const p of parts.filter(q => q.size >= least)) if (all.at(-1) !== p.way) all.push(p.way);
    return all.length > 2 ? '' : all.join(' ');
}

// [[x, y, ms]]: fast, left and right again and again
export function shaken(past) {
    let turns = 0, way = 0, run = 0, all = 0;
    for (let i = 1; i < past.length; i++) {
        const dx = past[i][0] - past[i - 1][0];
        if (!dx) continue;
        all += Math.abs(dx);
        if (Math.sign(dx) === way) {
            run += Math.abs(dx);
            continue;
        }
        if (run > 60) turns++;
        way = Math.sign(dx);
        run = Math.abs(dx);
    }
    return turns >= 3 && all > 700;
}
