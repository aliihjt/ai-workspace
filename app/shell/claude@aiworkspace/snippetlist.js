// The list of snippets and what one becomes: for the shell and for Settings.

import GLib from 'gi://GLib';

export const SNIPPETS = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace', 'snippets.json']);

export function readSnippets() {
    try {
        const list = JSON.parse(new TextDecoder().decode(GLib.file_get_contents(SNIPPETS)[1]));
        return list.filter(s => typeof s?.key === 'string' && typeof s.text === 'string' && goodKey(s.key) && s.text);
    } catch {
        return [];
    }
}

export function writeSnippets(list) {
    GLib.file_set_contents_full(SNIPPETS, JSON.stringify(list), GLib.FileSetContentsFlags.CONSISTENT, 0o600);
}

// one word of 2 to 30 letters or signs
export const goodKey = key => /^\S{2,30}$/u.test(key);

// before: all that stands before the cursor. A snippet's word with a space or a new line after it › {length to take away, text}
export function expand(before, list, now = GLib.DateTime.new_now_local()) {
    const m = /(?:^|\s)(\S{2,30})(\s)$/u.exec(before);
    const found = m && list.find(s => s.key === m[1]);
    if (!found) return null;
    const text = found.text.replaceAll('{date}', now.format('%Y-%m-%d')).replaceAll('{time}', now.format('%H:%M'));
    return {length: [...m[1]].length + 1, text: text + m[2]};
}
