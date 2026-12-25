// The person's own browser, but with an empty folder for the guest: how to start it. No screen in it, so Node can test it.

const CHROMIUM = /chrom|brave|edge|vivaldi|opera/i, FIREFOX = /firefox|librewolf|zen/i;
export const NAME = '4lii-guest';

// {argv, folder}, or null for a browser that cannot do it. A flatpak and a snap may only write in their own places.
export function guestBrowser(command, id, home, cache) {
    const firefox = FIREFOX.test(id), words = command.split(' ').filter(w => w && !/^(%|@@)/.test(w));
    if (!words.length || (!firefox && !CHROMIUM.test(id))) return null;
    const flat = /(^|\/)flatpak$/.test(words[0]) ? id.replace(/\.desktop$/, '') : '', snap = /\/snap\/bin\/([\w-]+)/.exec(command)?.[1] ?? '';
    const folder = `${flat ? `${home}/.var/app/${flat}/cache` : snap ? `${home}/snap/${snap}/common` : cache}/${NAME}`;
    return {folder, argv: [...words, ...firefox ? ['--new-instance', '--profile', folder] : [`--user-data-dir=${folder}`, '--no-first-run', '--no-default-browser-check', '--password-store=basic']]};
}
