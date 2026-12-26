// Claude beside the page. The page's words are read and sent only when someone asks here: never by themselves.
const $ = id => document.getElementById(id);
const LABELS = {summary: 'Sum up this page', persian: 'What does it say, in Persian?', simple: 'Explain it simply'};
let before = [], page = null, busy = false;

const current = async () => (await chrome.tabs.query({active: true, lastFocusedWindow: true}))[0] ?? (await chrome.tabs.query({active: true, currentWindow: true}))[0];

// runs in the page: the selected words, or what can be read on it
function words() {
    const picked = String(getSelection()).trim();
    if (picked.length > 1) return {text: picked, picked: true};
    const main = document.querySelector('article, main, [role=main]')?.innerText ?? '';
    return {text: main.length > 600 ? main : document.body?.innerText ?? '', picked: false};
}

async function look() {
    const tab = await current();
    let site = '';
    try {
        site = new URL(tab.url).hostname.replace(/^www\./, '');
    } catch {}
    const web = /^https?:/.test(tab?.url ?? '');
    if (page?.url !== tab?.url) {
        before = [];
        $('talk').replaceChildren();
    }
    page = {id: tab?.id, url: tab?.url, title: tab?.title ?? '', site, web};
    $('title').textContent = web ? page.title || site : 'No page here';
    $('about').textContent = web ? site : 'Open a website, then ask about it.';
    enable();
}

function enable() {
    document.querySelectorAll('button:not(.copy), textarea').forEach(b => (b.disabled = busy || !page?.web));
}

function say(text, css = '') {
    const p = document.createElement('p');
    p.dir = 'auto';
    p.className = css;
    p.textContent = text;
    $('talk').append(p);
    p.scrollIntoView({block: css === 'asked' ? 'start' : 'nearest'});
    return p;
}

async function ask(kind, question = '') {
    if (busy || !page?.web) return;
    busy = true;
    enable();
    const from = page;
    let read = {text: '', picked: false};
    try {
        read = (await chrome.scripting.executeScript({target: {tabId: from.id}, func: words}))[0].result;
    } catch {}
    const shown = question || (read.picked ? LABELS[kind].replace('this page', 'the selected words') : LABELS[kind]);
    say(shown, 'asked');
    const wait = say('Reading…', 'wait');
    let got;
    if (!read.text.trim()) got = {ok: false, error: 'There are no words to read on this page.'};
    else {
        try {
            got = await chrome.runtime.sendNativeMessage('org.aiworkspace.claude', {kind, question, title: from.title, site: from.site, text: read.text.slice(0, 60000), before});
        } catch {
            got = {ok: false, error: 'Claude can’t be reached. Close the browser and open it again.'};
        }
    }
    busy = false;
    enable();
    if (page.url !== from.url) return;  // they went on to another page
    wait.remove();
    if (!got?.ok) {
        say(got?.error ?? 'That didn’t work. Try again.', 'wrong');
        return;
    }
    say(got.text);
    before = [...before, {question: shown, answer: got.text}].slice(-4);
    const copy = document.createElement('button');
    copy.className = 'copy';
    copy.textContent = 'Copy';
    copy.onclick = async () => {
        await navigator.clipboard.writeText(got.text);
        copy.textContent = 'Copied';
    };
    $('talk').append(copy);
}

$('quick').addEventListener('click', event => event.target.dataset.kind && ask(event.target.dataset.kind));
$('ask').addEventListener('submit', event => {
    event.preventDefault();
    const text = $('words').value.trim();
    if (!text || busy) return;
    $('words').value = '';
    ask('question', text);
});
$('words').addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        $('ask').requestSubmit();
    }
});
chrome.tabs.onActivated.addListener(look);
chrome.tabs.onUpdated.addListener((_id, change, tab) => tab.active && (change.url || change.title) && look());
look();
