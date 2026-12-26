// Passwords in the system's own keyring (org.freedesktop.secrets: GNOME Keyring), over the session bus.
// It opens with the log-in password; when it is closed, the system asks for it in its own window.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const NAME = 'org.freedesktop.secrets', ROOT = '/org/freedesktop/secrets', I = 'org.freedesktop.Secret.';
const mine = address => ({'xdg:schema': 'org.aiworkspace.Mail', address});

const call = (path, iface, method, args, reply) => new Promise((yes, no) => {
    Gio.DBus.session.call(NAME, path, iface, method, args, reply ? new GLib.VariantType(reply) : null, Gio.DBusCallFlags.NONE, 20000, null, (bus, res) => {
        try {
            yes(bus.call_finish(res).deepUnpack());
        } catch (e) {
            no(e);
        }
    });
});

// the system's own window (unlock, or a password for a new keyring) › true when the person agreed
const prompt = path => path === '/' ? Promise.resolve(true) : new Promise((yes, no) => {
    const id = Gio.DBus.session.signal_subscribe(NAME, `${I}Prompt`, 'Completed', path, null, Gio.DBusSignalFlags.NONE, (...a) => {
        Gio.DBus.session.signal_unsubscribe(id);
        yes(!a[5].deepUnpack()[0]);
    });
    call(path, `${I}Prompt`, 'Prompt', new GLib.Variant('(s)', [''])).catch(e => {
        Gio.DBus.session.signal_unsubscribe(id);
        no(e);
    });
});

const session = async () => (await call(ROOT, `${I}Service`, 'OpenSession', new GLib.Variant('(sv)', ['plain', new GLib.Variant('s', '')]), '(vo)'))[1];
const unlock = async paths => {
    const [, ask] = await call(ROOT, `${I}Service`, 'Unlock', new GLib.Variant('(ao)', [paths]), '(aoo)');
    return prompt(ask);
};

export async function getPassword(address) {
    let [open, locked] = await call(ROOT, `${I}Service`, 'SearchItems', new GLib.Variant('(a{ss})', [mine(address)]), '(aoao)');
    if (!open.length && locked.length && await unlock(locked)) open = locked;
    if (!open.length) return null;
    const [secret] = await call(open[0], `${I}Item`, 'GetSecret', new GLib.Variant('(o)', [await session()]), '((oayays))');
    return new TextDecoder().decode(Uint8Array.from(secret[2]));
}

export async function setPassword(address, password) {
    let [home] = await call(ROOT, `${I}Service`, 'ReadAlias', new GLib.Variant('(s)', ['default']), '(o)');
    if (home === '/') home = `${ROOT}/collection/login`;
    if (!await unlock([home])) return false;
    const [item, ask] = await call(home, `${I}Collection`, 'CreateItem', new GLib.Variant('(a{sv}(oayays)b)', [
        {[`${I}Item.Label`]: new GLib.Variant('s', `Mail: ${address}`), [`${I}Item.Attributes`]: new GLib.Variant('a{ss}', mine(address))},
        [await session(), [], new TextEncoder().encode(password), 'text/plain'], true]), '(oo)');
    return item !== '/' || await prompt(ask);
}

export async function forgetPassword(address) {
    const [open, locked] = await call(ROOT, `${I}Service`, 'SearchItems', new GLib.Variant('(a{ss})', [mine(address)]), '(aoao)');
    for (const path of [...open, ...locked]) await prompt((await call(path, `${I}Item`, 'Delete', null, '(o)'))[0]);
}
