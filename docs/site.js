// The theme picker (the picture of the desktop and the colours of the page) and the Copy button.
const THEMES = {aurora: 'Aurora', ocean: 'Ocean', sunset: 'Sunset', rain: 'Rainy night', rose: 'Rose', forest: 'Forest', day: 'Bright day'};
const root = document.documentElement, shot = document.getElementById('shot'), box = document.getElementById('themes');

const saved = () => {
    try {
        return localStorage.getItem('theme');
    } catch {
        return null;  // a browser that keeps nothing
    }
};

function choose(id, keep) {
    const next = new Image();
    // the page changes together with the picture, not before it
    const show = () => {
        if (box.querySelector(':checked')?.value !== id) return;
        shot.srcset = next.srcset;
        shot.src = next.src;
        shot.alt = shot.alt.replace(/in the .*? theme/, `in the ${THEMES[id]} theme`);
        root.dataset.theme = id;
        document.querySelector('meta[name=theme-color]').content = getComputedStyle(root).getPropertyValue('--bg').trim();
    };
    next.sizes = shot.sizes;
    next.srcset = `img/${id}-800.webp 800w, img/${id}.webp 1600w`;
    next.src = `img/${id}.webp`;
    next.decode().then(show, show);
    if (!keep) return;
    try {
        localStorage.setItem('theme', id);
    } catch {}
}

const first = THEMES[saved()] ? saved() : 'sunset';
for (const [id, name] of Object.entries(THEMES)) {
    const label = document.createElement('label'), input = document.createElement('input'), dot = new Image(38, 38);
    Object.assign(input, {type: 'radio', name: 'theme', value: id, checked: id === first});
    input.addEventListener('change', () => choose(id, true));
    Object.assign(dot, {src: `img/${id}-dot.webp`, alt: ''});
    label.append(input, dot, name);
    box.append(label);
}
if (first !== 'sunset') choose(first, false);

const copy = document.getElementById('copy'), line = document.getElementById('line');
copy.addEventListener('click', async () => {
    try {
        await navigator.clipboard.writeText(line.textContent);
        copy.textContent = 'Copied';
    } catch {
        getSelection().selectAllChildren(line);
        copy.textContent = 'Selected: press Ctrl+C';
    }
    setTimeout(() => (copy.textContent = 'Copy the line'), 2500);
});
