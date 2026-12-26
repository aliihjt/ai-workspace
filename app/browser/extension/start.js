const ENGINES = {
    duck: ['DuckDuckGo', 'https://duckduckgo.com/?q='], google: ['Google', 'https://www.google.com/search?q='],
    bing: ['Bing', 'https://www.bing.com/search?q='], zarebin: ['Zarebin', 'https://zarebin.ir/search?q='],
};
const $ = id => document.getElementById(id);

for (const [id, [name]] of Object.entries(ENGINES)) $('engine').append(new Option(name, id));
chrome.storage.local.get({engine: 'duck'}).then(({engine}) => ($('engine').value = ENGINES[engine] ? engine : 'duck'));
$('engine').addEventListener('change', () => {
    chrome.storage.local.set({engine: $('engine').value});
    $('words').focus();
});

$('search').addEventListener('submit', event => {
    event.preventDefault();
    const words = $('words').value.trim();
    if (!words) return;
    const address = /^https?:\/\/\S+$/i.test(words) ? words : /^[^\s/?#]+\.[^\s/?#.]{2,}([/?#]\S*)?$/.test(words) || /^localhost(:\d+)?(\/\S*)?$/.test(words) ? `https://${words}`.replace('https://localhost', 'http://localhost') : '';
    location.href = address || ENGINES[$('engine').value][1] + encodeURIComponent(words);
});

chrome.topSites.get(sites => {
    const shown = sites.filter(s => /^https?:/.test(s.url) && !/webstore/.test(s.url)).slice(0, 12);
    $('empty').hidden = shown.length > 0;
    for (const {url, title} of shown) {
        const a = document.createElement('a'), tile = document.createElement('span'), img = document.createElement('img'), name = document.createElement('b');
        a.href = url;
        a.title = title || url;
        img.src = chrome.runtime.getURL(`/_favicon/?pageUrl=${encodeURIComponent(url)}&size=64`);
        img.alt = '';
        name.textContent = title?.split(/ [|·–—-] /)[0] || new URL(url).hostname.replace(/^www\./, '');
        tile.append(img);
        a.append(tile, name);
        $('sites').append(a);
    }
});
