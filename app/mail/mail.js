// Mail: email in the look of 4lii OS. `aiw mail [mailto:…]`, icon "Mail".
// mail.py talks to the servers (one process for each account), keyring.js keeps the passwords, letters.js has the parts
// without a screen. Claude (`aimail`) reads one message, or writes a text, only after a click; only a person sends.

import System from 'system';

import Adw from 'gi://Adw?version=1';
import Gdk from 'gi://Gdk?version=4.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';
import Pango from 'gi://Pango';

import {ask} from '../shell/claude@aiworkspace/ai.js';
import {readSettings} from '../shell/claude@aiworkspace/taste.js';
import {readCards} from './cards.js';
import {addPerson, known, openContacts, suggest} from './contacts.js';
import {forgetPassword, getPassword, setPassword} from './keyring.js';
import {answer, appPassword, closed, forward, linked, longTime, mailto, nameOf, shortTime, written} from './letters.js';

let WebKit = null;
try {
    imports.gi.versions.WebKit = '6.0';  // not `await import`: the app would run inside a promise, and no other one would ever be answered
    WebKit = imports.gi.WebKit;
} catch {}  // without it, messages are shown as text

const HERE = GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]);
const DATA = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace', 'mail']);
const ACCOUNTS = GLib.build_filenamev([DATA, 'accounts.json']);
const LOOK_S = 180;
const ROLES = {inbox: ['Inbox', 'mail-unread-symbolic'], sent: ['Sent', 'mail-send-symbolic'], drafts: ['Drafts', 'document-edit-symbolic'], archive: ['Archive', 'folder-symbolic'],
    junk: ['Junk', 'dialog-warning-symbolic'], trash: ['Trash', 'user-trash-symbolic']};
const CSS = `
.mail-row { padding: 9px 12px; }
.mail-new { background: @accent_bg_color; border-radius: 99px; min-width: 9px; min-height: 9px; }
.mail-words { font-size: 15px; }
.mail-words link { color: mix(@accent_bg_color, @window_fg_color, 0.4); }
.mail-page { background: white; border-radius: 14px; }
.mail-claude { background: alpha(@accent_bg_color, 0.13); border-radius: 16px; padding: 12px 16px; }
.pill-small { border-radius: 99px; padding: 4px 14px; }
.mail-text { background: transparent; font-size: 15px; }
.mail-plain, .mail-plain:focus-within { background: none; box-shadow: none; outline: none; }
`;

const clear = box => {
    for (let c = box.get_first_child(); c; c = box.get_first_child()) box.remove(c);
};
const label = (text, css = [], more = {}) => new Gtk.Label({label: text, xalign: 0, halign: Gtk.Align.START, ellipsize: Pango.EllipsizeMode.END, css_classes: css, ...more});
const icon = (name, hint, done, css = ['flat']) => {
    const b = new Gtk.Button({icon_name: name, tooltip_text: hint, css_classes: css, valign: Gtk.Align.CENTER});
    b.update_property([Gtk.AccessibleProperty.LABEL], [hint]);
    b.connect('clicked', done);
    return b;
};
const pill = (text, hint, done, css = []) => {
    const b = new Gtk.Button({label: text, tooltip_text: hint, css_classes: ['pill-small', ...css]});
    b.connect('clicked', done);
    return b;
};
const later = (ms, work) => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
    work();
    return GLib.SOURCE_REMOVE;
});
const claudeOn = () => {
    const s = readSettings();
    return s.enabled !== 'off' && s.aimail !== 'off';
};
const openLink = uri => {
    if (/^mailto:/i.test(uri)) app.compose(mailto(uri));
    else if (/^https?:\/\//i.test(uri)) Gio.AppInfo.launch_default_for_uri_async(uri, null, null, null);
};

// one account's mail.py: ask('list', {…}) › a promise with its answer
class Post {
    constructor(account) {
        this.account = account;
        this._waiting = new Map();
        this._n = 0;
    }

    _start() {
        const launcher = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_PIPE});
        const proc = this._proc = launcher.spawnv(['python3', '-I', GLib.build_filenamev([HERE, 'mail.py'])]);
        const out = new Gio.DataInputStream({base_stream: proc.get_stdout_pipe()});
        this._in = proc.get_stdin_pipe();
        const read = () => out.read_line_async(GLib.PRIORITY_DEFAULT, null, (_s, res) => {
            let line = null;
            try {
                [line] = out.read_line_finish_utf8(res);
            } catch {}
            if (line === null) {
                if (this._proc === proc) this._proc = null;
                for (const done of this._waiting.values()) done({ok: false, error: 'That didn’t work. Try again.'});
                this._waiting.clear();
                return;
            }
            try {
                const got = JSON.parse(line);
                const done = this._waiting.get(got.id);
                this._waiting.delete(got.id);
                done?.(got);
            } catch (e) {
                logError(e);
            }
            read();
        });
        read();
    }

    ask(what, data = {}) {
        if (!this._proc) {
            this._start();
            if (what !== 'hello') this.ask('hello', {address: this.account.address, password: this.account.password ?? '', servers: this.account.servers});
        }
        return new Promise(done => {
            const id = ++this._n;
            this._waiting.set(id, done);
            try {
                this._in.write_all(`${JSON.stringify({id, do: what, ...data})}\n`, null);
            } catch {
                this._waiting.delete(id);
                done({ok: false, error: 'That didn’t work. Try again.'});
            }
        });
    }

    end() {
        try {
            this._in?.close(null);  // it ends after its last question
        } catch {}
    }
}

const loadAccounts = () => {
    try {
        return JSON.parse(new TextDecoder().decode(GLib.file_get_contents(ACCOUNTS)[1]));
    } catch {
        return [];
    }
};
const saveAccounts = list => {
    GLib.mkdir_with_parents(DATA, 0o700);
    GLib.file_set_contents_full(ACCOUNTS, JSON.stringify(list.map(({address, name, servers}) => ({address, name, servers}))), GLib.FileSetContentsFlags.CONSISTENT, 0o600);
};

class Mail {
    constructor() {
        this.accounts = loadAccounts();
        this.window = new Adw.ApplicationWindow({application: app, title: 'Mail', default_width: 1180, default_height: 760, width_request: 450, height_request: 400});
        this.toasts = new Adw.ToastOverlay();
        this.stack = new Gtk.Stack({transition_type: Gtk.StackTransitionType.NONE});
        this.stack.add_named(this._welcome(), 'welcome');
        this.stack.add_named(this._main(), 'main');
        this.toasts.child = this.stack;
        this.window.content = this.toasts;
        const narrow = Adw.Breakpoint.new(Adw.BreakpointCondition.parse('max-width: 900sp')), tiny = Adw.Breakpoint.new(Adw.BreakpointCondition.parse('max-width: 620sp'));
        narrow.add_setter(this.outer, 'collapsed', true);
        tiny.add_setter(this.outer, 'collapsed', true);
        tiny.add_setter(this.inner, 'collapsed', true);
        this.outer.show_content = true;  // a small window starts with the inbox
        this.window.add_breakpoint(narrow);
        this.window.add_breakpoint(tiny);
        this._going = new Map();  // messages on their way to another folder, while "Undo" is there
        this.window.connect('close-request', () => {
            for (const go of [...this._going.values()]) go();
            for (const a of this.accounts) a.post?.end();
            GLib.source_remove(this._looking);
            return false;
        });
        this._looking = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, LOOK_S, () => {
            if (this.account?.ready) this._look();
            return GLib.SOURCE_CONTINUE;
        });
        if (this.accounts.length) this._use(this.accounts[0]);
        else this.stack.visible_child_name = 'welcome';
    }

    toast(text, button = '', done = null) {
        const t = new Adw.Toast({title: GLib.markup_escape_text(text, -1), timeout: 5});
        if (button) {
            t.button_label = button;
            t.connect('button-clicked', done);
        }
        this.toasts.add_toast(t);
        return t;
    }

    // ---------------------------------------------------------------- signing in
    _welcome() {
        const address = new Adw.EntryRow({title: 'Email address', input_purpose: Gtk.InputPurpose.EMAIL}), password = new Adw.PasswordEntryRow({title: 'Password'}), name = new Adw.EntryRow({title: 'Your name, as others see it'});
        const who = new Adw.PreferencesGroup();
        for (const row of [address, password, name]) who.add(row);
        const imap = new Adw.EntryRow({title: 'Incoming server (IMAP)'}), smtp = new Adw.EntryRow({title: 'Outgoing server (SMTP)'}), port = new Adw.EntryRow({title: 'Outgoing port', text: '465'});
        const servers = new Adw.ExpanderRow({title: 'Servers', subtitle: 'Found by itself for most addresses'});
        for (const row of [imap, smtp, port]) servers.add_row(row);
        const more = new Adw.PreferencesGroup();
        more.add(servers);
        const note = label('', ['dim-label'], {wrap: true, ellipsize: 0, halign: Gtk.Align.FILL, visible: false}), wrong = label('', ['error'], {wrap: true, ellipsize: 0, halign: Gtk.Align.FILL, visible: false});
        const help = pill('Open that page', 'Opens in your browser', () => openLink(this._helpPage));
        help.halign = Gtk.Align.START;
        help.visible = false;
        const go = new Gtk.Button({label: 'Sign in', css_classes: ['pill', 'suggested-action'], halign: Gtk.Align.CENTER});
        const back = new Gtk.Button({label: 'Back', css_classes: ['flat'], halign: Gtk.Align.CENTER});
        const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 14});
        for (const part of [who, note, help, more, wrong, go, back]) box.append(part);
        address.connect('changed', () => {
            const tip = appPassword(address.text);
            note.visible = help.visible = !!tip;
            if (tip) [note.label, this._helpPage] = tip;
        });
        const sign = async () => {
            if (!go.sensitive) return;
            const account = {address: address.text.trim(), name: name.text.trim(), password: password.text};
            if (/@(gmail|googlemail)\.com$/i.test(account.address)) account.password = account.password.replace(/\s/g, '');  // Google shows it in groups of four
            wrong.visible = false;
            if (!account.address || !account.password) {
                wrong.label = 'Write your address and your password.';
                wrong.visible = true;
                return;
            }
            go.sensitive = false;
            go.label = 'Signing in…';
            const post = new Post(account);
            const by = imap.text.trim() && smtp.text.trim() ? {servers: [imap.text.trim(), smtp.text.trim(), parseInt(port.text) || 465]} : {};
            const got = await post.ask('hello', {address: account.address, password: account.password, check: true, ...by});
            go.sensitive = true;
            go.label = 'Sign in';
            if (!got.ok) {
                post.end();
                wrong.label = got.error;
                wrong.visible = true;
                if (got.offline && !by.servers) servers.expanded = true;
                return;
            }
            password.text = '';
            account.servers = got.servers;
            account.post = post;
            this.accounts = [...this.accounts.filter(a => a.address !== account.address), account];
            saveAccounts(this.accounts);
            try {
                if (!await setPassword(account.address, account.password)) throw new Error('not agreed');
            } catch {
                this.toast('The keyring is closed, so Mail asks for the password again next time.');
            }
            this._use(account);
        };
        go.connect('clicked', sign);
        password.connect('entry-activated', sign);
        back.connect('clicked', () => (this.stack.visible_child_name = 'main'));
        this.stack.connect('notify::visible-child-name', () => (back.visible = this.accounts.length > 0));
        back.visible = false;
        const page = new Adw.StatusPage({icon_name: 'org.aiworkspace.Mail', title: 'Mail', description: 'Your password is kept in this PC’s own keyring and sent only to your mail provider.', child: new Adw.Clamp({maximum_size: 440, child: box})});
        const view = new Adw.ToolbarView({content: page});
        const top = new Adw.HeaderBar({show_title: false});
        top.pack_start(icon('x-office-address-book-symbolic', 'Contacts', () => this.contacts()));
        view.add_top_bar(top);
        this.addressRow = address;
        this.passwordRow = password;
        this.wrongLabel = wrong;
        return view;
    }

    async _use(account) {
        this.account = account;
        this.folder = null;
        this.stack.visible_child_name = 'main';
        this._showAccounts();
        this._closeMessage();
        clear(this.list);
        if (!account.post) {
            try {
                account.password ??= await getPassword(account.address);
            } catch {}
            account.post = new Post(account);
        }
        const kept = await account.post.ask('folders', {kept: true});
        if (kept.ok && kept.folders.length) this._showFolders(kept.folders);
        if (!account.password) {
            this._signAgain('Write the password again.');
            return;
        }
        const got = await account.post.ask('folders');
        if (this.account !== account) return;
        if (!got.ok) {
            if (!got.offline && /password/.test(got.error)) this._signAgain(got.error);
            else this._offline(got.error);
            return;
        }
        account.ready = true;
        this._showFolders(got.folders);
    }

    _signAgain(why) {
        this.addressRow.text = this.account.address;
        this.wrongLabel.label = why;
        this.wrongLabel.visible = true;
        this.account.post?.end();
        this.account.post = null;
        this.account.password = null;
        this.stack.visible_child_name = 'welcome';
        this.passwordRow.grab_focus();
    }

    _offline(why) {
        this.banner.title = `${why} You see what was read before.`;
        this.banner.revealed = true;
    }

    // ---------------------------------------------------------------- the three parts
    _main() {
        this.folders = new Gtk.ListBox({css_classes: ['navigation-sidebar'], vexpand: true});
        this.folders.connect('row-activated', (_l, row) => {
            this.inner.show_content = false;
            this.outer.show_content = true;
            this._openFolder(row.folder);
        });
        const write = new Gtk.Button({child: new Adw.ButtonContent({icon_name: 'document-edit-symbolic', label: 'New email'}), css_classes: ['suggested-action'], margin_start: 12, margin_end: 12, margin_top: 6, margin_bottom: 6});
        write.connect('clicked', () => this.compose({}));
        this.accountMenu = new Gtk.MenuButton({css_classes: ['flat'], margin_start: 6, margin_end: 6, margin_bottom: 6, tooltip_text: 'Your accounts', direction: Gtk.ArrowType.UP});
        const side = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL});
        side.append(write);
        side.append(new Gtk.ScrolledWindow({child: this.folders, hscrollbar_policy: Gtk.PolicyType.NEVER, vexpand: true}));
        const everybody = new Gtk.Button({child: new Adw.ButtonContent({icon_name: 'x-office-address-book-symbolic', label: 'Contacts', halign: Gtk.Align.START}), css_classes: ['flat'], margin_start: 6, margin_end: 6, tooltip_text: 'The people you write to'});
        everybody.connect('clicked', () => this.contacts());
        side.append(everybody);
        side.append(this.accountMenu);
        const sideView = new Adw.ToolbarView({content: side});
        sideView.add_top_bar(new Adw.HeaderBar({title_widget: new Adw.WindowTitle({title: 'Mail'})}));

        this.list = new Gtk.ListBox({css_classes: ['navigation-sidebar'], activate_on_single_click: true});
        this.list.connect('row-activated', (_l, row) => row.message && this._openMessage(row));
        this.list.set_placeholder(this.empty = label('', ['dim-label'], {halign: Gtk.Align.CENTER, margin_top: 60}));
        this.more = new Gtk.Button({label: 'Show more', css_classes: ['flat'], margin_top: 6, margin_bottom: 12, halign: Gtk.Align.CENTER, visible: false});
        this.more.connect('clicked', () => this._load({before: this.last}));
        const listBox = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL});
        listBox.append(this.list);
        listBox.append(this.more);
        this.search = new Gtk.SearchEntry({placeholder_text: 'Search in this folder', hexpand: true, search_delay: 600});
        this.search.connect('search-changed', () => this.folder && this._load({fresh: true}));
        this.banner = new Adw.Banner({button_label: 'Try again'});
        this.banner.connect('button-clicked', () => {
            this.banner.revealed = false;
            this._use(this.account);
        });
        this.listTitle = new Adw.WindowTitle({title: 'Inbox'});
        const listHead = new Adw.HeaderBar({title_widget: this.listTitle});
        this.renew = icon('view-refresh-symbolic', 'Look for new mail', () => this._look());
        listHead.pack_end(this.renew);
        const listView = new Adw.ToolbarView({content: new Gtk.ScrolledWindow({child: listBox, hscrollbar_policy: Gtk.PolicyType.NEVER})});
        listView.add_top_bar(listHead);
        const searchBox = new Gtk.Box({margin_start: 12, margin_end: 12, margin_bottom: 6});
        searchBox.append(this.search);
        listView.add_top_bar(searchBox);
        listView.add_top_bar(this.banner);

        this.reading = new Gtk.Stack();
        this.reading.add_named(new Adw.StatusPage({icon_name: 'mail-read-symbolic', title: 'No message open', description: 'Choose one from the list.'}), 'none');
        this.message = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 10, margin_start: 22, margin_end: 22, margin_bottom: 16});
        this.reading.add_named(this.message, 'message');
        this.head = new Adw.HeaderBar({show_title: false});
        this.actions = [
            icon('mail-reply-sender-symbolic', 'Reply', () => this._reply(false)), icon('mail-reply-all-symbolic', 'Reply to everyone', () => this._reply(true)),
            icon('mail-forward-symbolic', 'Forward', () => this.compose(forward(this.open))),
        ];
        this.ends = [
            icon('user-trash-symbolic', 'Delete', () => this._away('trash')), icon('dialog-warning-symbolic', 'This is junk', () => this._away('junk')), icon('folder-symbolic', 'Archive: out of the inbox, but kept', () => this._away('archive')),
            this.starButton = icon('non-starred-symbolic', 'Star', () => this._star()), icon('mail-unread-symbolic', 'Mark as not read', () => this._unread()),
        ];
        for (const b of this.actions) this.head.pack_start(b);
        for (const b of this.ends) this.head.pack_end(b);
        const readView = new Adw.ToolbarView({content: this.reading});
        readView.add_top_bar(this.head);

        this.inner = new Adw.NavigationSplitView({sidebar: new Adw.NavigationPage({title: 'Messages', child: listView}), content: new Adw.NavigationPage({title: 'Message', child: readView}),
            min_sidebar_width: 300, max_sidebar_width: 400, sidebar_width_fraction: 0.38});
        this.outer = new Adw.NavigationSplitView({sidebar: new Adw.NavigationPage({title: 'Mail', child: sideView}), content: new Adw.NavigationPage({title: 'Messages', child: this.inner}), min_sidebar_width: 190, max_sidebar_width: 230});
        return this.outer;
    }

    _showAccounts() {
        const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 2});
        const pop = new Gtk.Popover({child: box});
        const row = (text, name, done, css = []) => {
            const b = new Gtk.Button({child: new Adw.ButtonContent({icon_name: name, label: text, halign: Gtk.Align.START}), css_classes: ['flat', ...css]});
            b.connect('clicked', () => {
                pop.popdown();
                done();
            });
            box.append(b);
        };
        for (const a of this.accounts) row(a.address, a === this.account ? 'object-select-symbolic' : 'mail-unread-symbolic', () => a !== this.account && this._use(a));
        row('Add an account', 'list-add-symbolic', () => {
            this.addressRow.text = '';
            this.wrongLabel.visible = false;
            this.stack.visible_child_name = 'welcome';
        });
        row(`Sign out of ${this.account.address}`, 'system-log-out-symbolic', () => this._signOut());
        this.accountMenu.popover = pop;
        this.accountMenu.child = new Adw.ButtonContent({icon_name: 'avatar-default-symbolic', label: this.account.address, halign: Gtk.Align.START, can_shrink: true});
    }

    _signOut() {
        const account = this.account, ask = new Adw.AlertDialog({heading: 'Sign out?', body: 'The password and the messages kept on this PC are removed. Your mail stays with your provider.'});
        ask.add_response('no', 'Cancel');
        ask.add_response('yes', 'Sign out');
        ask.set_response_appearance('yes', Adw.ResponseAppearance.DESTRUCTIVE);
        ask.connect('response', async (_d, what) => {
            if (what !== 'yes') return;
            for (const go of [...this._going.values()]) go();
            await account.post?.ask('forget');
            account.post?.end();
            forgetPassword(account.address).catch(() => {});
            this.accounts = this.accounts.filter(a => a !== account);
            saveAccounts(this.accounts);
            if (this.accounts.length) {
                this._use(this.accounts[0]);
            } else {
                this.account = null;
                this.addressRow.text = '';
                this.wrongLabel.visible = false;
                this.stack.visible_child_name = 'welcome';
            }
        });
        ask.present(this.window);
    }

    _showFolders(folders) {
        const now = this.folder?.id;
        this.allFolders = folders;
        clear(this.folders);
        for (const f of folders) {
            const [name, sign] = ROLES[f.role] ?? [f.name, 'folder-symbolic'], box = new Gtk.Box({spacing: 10});
            box.append(new Gtk.Image({icon_name: sign}));
            box.append(label(name, [], {hexpand: true}));
            const count = label(f.count ? String(f.count) : '', ['dim-label', 'numeric']);
            box.append(count);
            const row = new Gtk.ListBoxRow({child: box});
            row.folder = {...f, title: name, countLabel: count};
            this.folders.append(row);
            if (f.id === now) {
                this.folder = row.folder;
                this.folders.select_row(row);
            }
        }
        if (!this.folder) {
            const first = this.folders.get_row_at_index(0);
            if (first) {
                this.folders.select_row(first);
                this._openFolder(first.folder);
            }
        } else if (this.account.ready) {
            this._load({fresh: true});
        }
    }

    async _openFolder(folder) {
        this.folder = folder;
        this.listTitle.title = folder.title;
        this._closeMessage();
        clear(this.list);
        this.more.visible = false;
        this.empty.label = 'Loading…';
        if (this.search.text) this.search.text = '';
        const kept = await this.account.post.ask('list', {folder: folder.id, kept: true});
        if (this.folder !== folder) return;
        if (kept.ok) this._fill(kept.messages);
        if (this.account.ready) await this._load({fresh: true});
        else if (!kept.messages?.length) this.empty.label = 'Nothing kept here yet';
    }

    async _load({before = 0, fresh = false} = {}) {
        const {folder, account} = this, words = this.search.text.trim(), turn = this._turn = (this._turn ?? 0) + 1;
        this.renew.sensitive = false;
        if (words) this.listTitle.subtitle = 'Searching…';
        const got = await account.post.ask('list', {folder: folder.id, words, before});
        this.renew.sensitive = true;
        this.listTitle.subtitle = '';
        if (this.folder?.id !== folder.id || this.account !== account || turn !== this._turn) return;
        if (!got.ok) {
            if (got.offline) this._offline(got.error);
            else this.toast(got.error);
            return;
        }
        this.banner.revealed = false;
        this.empty.label = words ? 'Nothing found' : 'Nothing here';
        if (fresh) this._news(got.messages, folder, words);
        this._fill(got.messages, !fresh);
        this.more.visible = got.more;
        this.last = got.messages.at(-1)?.uid ?? 0;
    }

    _look() {
        this.account?.post?.ask('folders').then(got => {
            if (!got.ok) {
                if (got.offline) this._offline(got.error);
                return;
            }
            this.account.ready = true;
            for (const f of got.folders) {
                for (let row = this.folders.get_first_child(); row; row = row.get_next_sibling()) if (row.folder?.id === f.id) row.folder.countLabel.label = f.count ? String(f.count) : '';
            }
            if (this.folder) this._load({fresh: true});
        });
    }

    // a notification for what came while Mail is open but not in front
    _news(messages, folder, words) {
        if (folder.role !== 'inbox' || words) return;
        const top = messages[0]?.uid ?? 0, before = this.account.newest;
        this.account.newest = Math.max(top, before ?? 0);
        if (before === undefined || this.window.is_active) return;
        const fresh = messages.filter(m => m.uid > before && !m.seen);
        if (!fresh.length) return;
        const n = new Gio.Notification();
        n.set_title(fresh.length === 1 ? nameOf(fresh[0].from) : `${fresh.length} new emails`);
        n.set_body(fresh.length === 1 ? fresh[0].subject || 'No subject' : fresh.map(m => nameOf(m.from)).slice(0, 4).join(', '));
        n.set_icon(new Gio.ThemedIcon({name: 'org.aiworkspace.Mail'}));
        app.send_notification('new', n);
    }

    _fill(messages, add = false) {
        const open = this.openRow?.message.uid;
        if (!add) clear(this.list);
        for (const m of messages) {
            if (this._going.has(`${this.folder.id}/${m.uid}`)) continue;
            const row = this._row(m);
            this.list.append(row);
            if (m.uid === open) {
                this.openRow = row;
                this.list.select_row(row);
            }
        }
    }

    _row(m) {
        const row = new Gtk.ListBoxRow(), grid = new Gtk.Grid({column_spacing: 8, row_spacing: 3, css_classes: ['mail-row']});
        const who = this.folder.role === 'sent' || this.folder.role === 'drafts' ? m.to.map(nameOf).join(', ') || 'No address yet' : nameOf(m.from);
        const name = label(who, [], {hexpand: true}), dot = new Gtk.Box({css_classes: ['mail-new'], valign: Gtk.Align.CENTER, halign: Gtk.Align.CENTER});
        grid.attach(name, 0, 0, 1, 1);
        grid.attach(label(shortTime(m.date), ['caption', 'dim-label'], {halign: Gtk.Align.END}), 1, 0, 1, 1);
        grid.attach(label(m.subject || 'No subject', ['dim-label'], {hexpand: true}), 0, 1, 1, 1);
        const signs = new Gtk.Box({spacing: 6, halign: Gtk.Align.END});
        const star = new Gtk.Image({icon_name: 'starred-symbolic', css_classes: ['accent']});
        for (const [show, sign] of [[m.answered, 'mail-replied-symbolic'], [m.files, 'mail-attachment-symbolic']]) if (show) signs.append(new Gtk.Image({icon_name: sign, css_classes: ['dim-label']}));
        signs.append(star);
        signs.append(dot);
        grid.attach(signs, 1, 1, 1, 1);
        row.child = grid;
        row.message = m;
        row.renew = () => {
            dot.visible = !m.seen;
            star.visible = m.star;
            if (m.seen) name.remove_css_class('heading');
            else name.add_css_class('heading');
        };
        row.renew();
        return row;
    }

    // ---------------------------------------------------------------- one message
    _closeMessage() {
        this._claude?.cancel();
        this.open = this.openRow = null;
        this.reading.visible_child_name = 'none';
        for (const b of [...this.actions, ...this.ends]) b.visible = false;
    }

    async _openMessage(row) {
        const {folder, account} = this, m = row.message;
        this._claude?.cancel();
        this.openRow = row;
        this.inner.show_content = true;
        const slow = later(400, () => {
            this._slow = 0;
            this._closeMessage();
            this.openRow = row;
        });
        if (this._slow) GLib.source_remove(this._slow);
        this._slow = slow;
        const got = await account.post.ask('open', {folder: folder.id, uid: m.uid, seen: m.seen});
        if (this._slow === slow) {
            GLib.source_remove(slow);
            this._slow = 0;
        }
        if (this.openRow?.message.uid !== m.uid) return;
        if (!got.ok) {
            this._closeMessage();
            this.toast(got.error);
            return;
        }
        if (!m.seen) {
            m.seen = true;
            this.openRow.renew();
            const count = this.folder.countLabel, n = parseInt(count.label) || 0;
            if (folder.role === 'inbox') count.label = n > 1 ? String(n - 1) : '';
        }
        if (folder.role === 'drafts') {
            this.compose({to: got.to.map(written).join(', '), cc: got.cc.map(written).join(', '), subject: got.subject, text: got.text, draft: {folder: folder.id, uid: m.uid}});
            this._closeMessage();
            return;
        }
        this.open = {...got, uid: m.uid, folder: folder.id};
        this._show();
    }

    _show() {
        const m = this.open, box = this.message;
        clear(box);
        for (const b of [...this.actions, ...this.ends]) b.visible = true;
        this.actions[1].visible = m.to.length + m.cc.length > 1;
        this._starSign();
        box.append(label(m.subject || 'No subject', ['title-2'], {wrap: true, ellipsize: 0, selectable: true, margin_top: 4}));
        const from = new Gtk.Box({spacing: 12}), names = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, hexpand: true, valign: Gtk.Align.CENTER});
        from.append(new Adw.Avatar({size: 40, text: nameOf(m.from), show_initials: true}));
        const who = new Gtk.Box({spacing: 8});
        who.append(label(nameOf(m.from), ['heading'], {selectable: true}));
        if (m.from.name && m.from.address) who.append(label(m.from.address, ['dim-label'], {selectable: true}));
        names.append(who);
        names.append(label(`To ${m.to.map(p => p.address.toLowerCase() === this.account.address.toLowerCase() ? 'you' : nameOf(p)).join(', ') || 'nobody by name'}${m.cc.length ? `, copy to ${m.cc.map(nameOf).join(', ')}` : ''}`, ['caption', 'dim-label'],
            {tooltip_text: [...m.to, ...m.cc].map(written).join('\n')}));
        from.append(names);
        if (m.from.address && !known(m.from.address) && m.from.address.toLowerCase() !== this.account.address.toLowerCase() && !/no-?reply|donotreply|notifications?@/i.test(m.from.address)) {
            const add = icon('contact-new-symbolic', 'Keep this person in Contacts', () => {
                addPerson(m.from);
                add.visible = false;
            });
            add.valign = Gtk.Align.CENTER;
            from.append(add);
        }
        from.append(label(shortTime(m.date), ['dim-label'], {tooltip_text: longTime(m.date), valign: Gtk.Align.CENTER}));
        box.append(from);

        if (m.files.length) {
            const files = Adw.WrapBox ? new Adw.WrapBox({child_spacing: 8, line_spacing: 8}) : new Gtk.Box({spacing: 8});
            for (const f of m.files) {
                const b = new Gtk.Button({child: new Adw.ButtonContent({icon_name: 'mail-attachment-symbolic', label: `${f.name} · ${GLib.format_size(f.size)}`, can_shrink: true}), tooltip_text: 'Save to Downloads'});
                b.connect('clicked', () => this._saveFile(f, b));
                files.append(b);
            }
            box.append(files);
        }
        if (claudeOn()) box.append(this._claudeBar());

        if (WebKit && m.html) {
            box.append(this._page(m));
        } else {
            const text = new Gtk.Label({label: linked(m.text || 'This message has no words.'), use_markup: true, wrap: true, wrap_mode: Pango.WrapMode.WORD_CHAR, selectable: true, xalign: 0, yalign: 0, css_classes: ['mail-words'], margin_top: 6});
            text.connect('activate-link', (_l, uri) => {
                openLink(uri);
                return true;
            });
            box.append(new Gtk.ScrolledWindow({child: text, vexpand: true, hscrollbar_policy: Gtk.PolicyType.NEVER}));
        }
        this.reading.visible_child_name = 'message';
    }

    // the message as it was made: no scripts, nothing fetched (senders see that way who reads), links go to the browser
    _page(m) {
        const settings = new WebKit.Settings({enable_javascript: false, enable_webgl: false, enable_page_cache: false, enable_media: false, hardware_acceleration_policy: WebKit.HardwareAccelerationPolicy.NEVER});
        const view = new WebKit.WebView({settings, network_session: this._session ??= WebKit.NetworkSession.new_ephemeral(), vexpand: true, hexpand: true});
        const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 8, vexpand: true}), where = label('', ['caption', 'dim-label'], {ellipsize: Pango.EllipsizeMode.MIDDLE});
        view.connect('decide-policy', (_v, decision, type) => {
            if (type === WebKit.PolicyDecisionType.RESPONSE) return false;
            const action = decision.get_navigation_action(), uri = action.get_request().get_uri();
            if (type === WebKit.PolicyDecisionType.NAVIGATION_ACTION && uri === 'about:blank') return false;
            decision.ignore();
            if (action.get_navigation_type() === WebKit.NavigationType.LINK_CLICKED) openLink(uri);
            return true;
        });
        view.connect('context-menu', () => true);
        view.connect('mouse-target-changed', (_v, hit) => (where.label = hit.context_is_link() ? hit.get_link_uri() : ''));  // where a link really goes
        view.load_html(closed(m.html, false), null);
        if (m.remote) {
            const bar = new Gtk.Box({spacing: 10});
            bar.append(label('Pictures from the internet are not shown.', ['dim-label'], {hexpand: true}));
            bar.append(pill('Show pictures', 'The sender can see then that you read it', () => {
                view.load_html(closed(m.html, true), null);
                bar.visible = false;
            }));
            box.append(bar);
        }
        const frame = new Gtk.Box({css_classes: ['mail-page'], overflow: Gtk.Overflow.HIDDEN, vexpand: true});
        frame.append(view);
        box.append(frame);
        box.append(where);
        return box;
    }

    _claudeBar() {
        const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 8, css_classes: ['mail-claude']}), row = new Gtk.Box({spacing: 8});
        const out = label('', [], {wrap: true, ellipsize: 0, selectable: true, visible: false, halign: Gtk.Align.FILL, wrap_mode: Pango.WrapMode.WORD_CHAR});
        row.append(new Gtk.Image({icon_name: 'aiworkspace-symbolic', css_classes: ['accent']}));
        const buttons = [];
        const go = kind => {
            const m = this.open;
            this._claude?.cancel();
            out.label = 'Reading…';
            out.visible = true;
            buttons.forEach(b => (b.sensitive = false));
            this._claude = ask('mail', {kind, from: written(m.from), subject: m.subject, text: m.text}, (got, error) => {
                buttons.forEach(b => (b.sensitive = true));
                out.label = got?.text ?? error;
            });
        };
        for (const [text, hint, done] of [['Sum up', 'What they want, and by when', () => go('summary')], ['In Persian', 'What it says, in Persian', () => go('persian')],
            ['Write an answer', 'Say what you want to answer; you read it before it goes', () => this._reply(false, true)]]) {
            const b = pill(text, hint, done);
            buttons.push(b);
            row.append(b);
        }
        box.append(row);
        box.append(out);
        return box;
    }

    async _saveFile(f, button) {
        button.sensitive = false;
        const into = GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DOWNLOAD) ?? GLib.get_home_dir();
        const got = await this.account.post.ask('save', {folder: this.open.folder, uid: this.open.uid, part: f.part, name: f.name, into});
        button.sensitive = true;
        if (!got.ok) {
            this.toast(got.error);
            return;
        }
        this.toast(`Saved in Downloads: ${GLib.path_get_basename(got.path)}`, 'Show', () => new Gtk.FileLauncher({file: Gio.File.new_for_path(got.path)}).open_containing_folder(this.window, null, null));
    }

    _reply(all, claude = false) {
        this.compose({...answer(this.open, this.account.address, all), answers: {folder: this.open.folder, uid: this.open.uid}, about: this.open, claude});
    }

    _starSign() {
        const on = this.openRow?.message.star;
        this.starButton.icon_name = on ? 'starred-symbolic' : 'non-starred-symbolic';
        this.starButton.tooltip_text = on ? 'Take the star away' : 'Star';
    }

    async _flag(flag, key, on) {
        const row = this.openRow;
        row.message[key] = on;
        row.renew();
        const got = await this.account.post.ask('flag', {folder: this.folder.id, uid: row.message.uid, flag, on});
        if (got.ok) return;
        row.message[key] = !on;
        row.renew();
        this.toast(got.error);
    }

    _star() {
        this._flag('star', 'star', !this.openRow.message.star).then(() => this.openRow && this._starSign());
        this._starSign();
    }

    _unread() {
        this._flag('seen', 'seen', false);
        this._closeMessage();
        this.list.unselect_all();
        this.inner.show_content = false;
    }

    // away it goes; for five seconds it can come back
    _away(to) {
        const row = this.openRow, {folder, account} = this, uid = row.message.uid, key = `${folder.id}/${uid}`;
        const gone = to === 'trash' && folder.role === 'trash';
        if (to === folder.role && !gone) return;
        const next = row.get_next_sibling() ?? row.get_prev_sibling();
        const go = async () => {
            if (!this._going.delete(key)) return;
            const got = await account.post.ask('move', gone ? {folder: folder.id, uid, gone: true} : {folder: folder.id, uid, to});
            if (!got.ok) {
                this.toast(got.error);
                if (this.folder?.id === folder.id) this._load({fresh: true});
            }
        };
        this._going.set(key, go);
        this.list.remove(row);
        this._closeMessage();
        if (next?.message && !this.inner.collapsed) {
            this.list.select_row(next);
            this._openMessage(next);
        } else {
            this.inner.show_content = false;
        }
        const toast = this.toast(gone ? 'Deleted for good' : {trash: 'Moved to the trash', junk: 'Moved to junk', archive: 'Archived'}[to], 'Undo', () => {
            this._going.delete(key);
            if (this.folder?.id === folder.id) this._load({fresh: true});
        });
        toast.connect('dismissed', go);
    }

    // the people; a .vcf file that was opened comes into the list
    contacts(file = null) {
        const got = openContacts(this.window, to => {
            if (this.account) this.compose({to});
            else this.toast('Sign in first, then you can write.');
        });
        if (!file) return got;
        try {
            got.bring(readCards(new TextDecoder().decode(file.load_contents(null)[1])));
        } catch (e) {
            printerr(e.message);
        }
        return got;
    }

    compose(letter) {
        if (!this.account) {
            this.toast('Sign in first.');
            return;
        }
        new Writer(this, letter).window.present();
    }
}

// a new email, or an answer
class Writer {
    constructor(mail, letter) {
        this.mail = mail;
        this.account = mail.account;
        this.letter = letter;
        this.files = [];
        this.window = new Adw.Window({application: app, transient_for: mail.window, title: letter.answers ? 'Answer' : 'New email', default_width: 680, default_height: 620});
        this.to = new Adw.EntryRow({title: 'To', text: letter.to ?? ''});
        this.cc = new Adw.EntryRow({title: 'Copy to', text: letter.cc ?? ''});
        this.bcc = new Adw.EntryRow({title: 'Hidden copy to', text: letter.bcc ?? ''});
        this.subject = new Adw.EntryRow({title: 'Subject', text: letter.subject ?? ''});
        const list = new Gtk.ListBox({css_classes: ['boxed-list'], selection_mode: Gtk.SelectionMode.NONE});
        for (const row of [this.to, this.cc, this.bcc, this.subject]) list.append(row);
        const seen = [];  // the people of the letters in the list
        for (let row = mail.list?.get_first_child(); row; row = row.get_next_sibling()) if (row.message) seen.push(row.message.from, ...row.message.to);
        for (const row of [this.to, this.cc, this.bcc]) suggest(row, seen.filter(Boolean));
        this.cc.visible = !!letter.cc;
        this.bcc.visible = !!letter.bcc;
        const copies = new Gtk.Button({label: 'Copy to…', css_classes: ['flat'], valign: Gtk.Align.CENTER, visible: !letter.cc, tooltip_text: 'Send it to more people'});
        copies.connect('clicked', () => {
            copies.visible = false;
            this.cc.visible = this.bcc.visible = true;
            this.cc.grab_focus();
        });
        this.to.add_suffix(copies);
        this.text = new Gtk.TextView({wrap_mode: Gtk.WrapMode.WORD_CHAR, css_classes: ['mail-text'], top_margin: 12, bottom_margin: 12, left_margin: 14, right_margin: 14, vexpand: true});
        this.text.buffer.text = letter.text ?? '';
        this.text.buffer.place_cursor(this.text.buffer.get_start_iter());
        this.first = this._all();
        this.chips = new Gtk.Box({spacing: 8, visible: false});
        const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 10, margin_start: 16, margin_end: 16, margin_bottom: 14});
        box.append(list);
        if (claudeOn()) box.append(this._claudeRow());
        box.append(new Gtk.Frame({child: new Gtk.ScrolledWindow({child: this.text, vexpand: true})}));
        box.append(new Gtk.ScrolledWindow({child: this.chips, vscrollbar_policy: Gtk.PolicyType.NEVER, propagate_natural_height: true}));
        const head = new Adw.HeaderBar();
        this.send = new Gtk.Button({label: 'Send', css_classes: ['suggested-action']});
        this.send.connect('clicked', () => this._send());
        head.pack_end(this.send);
        head.pack_start(icon('mail-attachment-symbolic', 'Add files', () => this._pick()));
        this.toasts = new Adw.ToastOverlay({child: box});
        const view = new Adw.ToolbarView({content: this.toasts});
        view.add_top_bar(head);
        this.window.content = view;
        this.window.connect('close-request', () => this._closing());
        this.window.connect('map', () => (letter.claude ? this.wish : letter.to ? this.text : this.to)?.grab_focus());
    }

    _words() {
        const b = this.text.buffer;
        return b.get_text(b.get_start_iter(), b.get_end_iter(), false);
    }

    _all() {
        return JSON.stringify([this.to.text, this.cc.text, this.bcc.text, this.subject.text, this._words(), this.files]);
    }

    _claudeRow() {
        const row = new Gtk.Box({spacing: 8, css_classes: ['mail-claude']});
        this.wish = new Gtk.Entry({placeholder_text: this.letter.about ? 'What do you want to answer? “Yes, but Tuesday”' : 'What do you want to write? “Ask Omid for the prices”', hexpand: true, css_classes: ['mail-plain']});
        const write = pill('Write it', 'Claude writes it here; you read it and send it', () => go());
        const go = () => {
            if (!this.wish.text.trim() || !write.sensitive) return;
            write.sensitive = false;
            write.label = 'Writing…';
            const about = this.letter.about;
            this._claude = ask('mail', {kind: 'write', wish: this.wish.text, name: this.account.name, ...about ? {from: written(about.from), subject: about.subject, text: about.text} : {}}, (got, error) => {
                write.sensitive = true;
                write.label = got ? 'Write it again' : 'Write it';
                if (!got) {
                    this.toasts.add_toast(new Adw.Toast({title: GLib.markup_escape_text(error, -1)}));
                    return;
                }
                const now = this._words(), rest = this._byClaude && now.startsWith(this._byClaude) ? now.slice(this._byClaude.length) : now;  // the last try goes, their own words stay
                this._byClaude = got.text;
                const b = this.text.buffer;
                b.begin_user_action();  // one step to undo
                b.delete(b.get_start_iter(), b.get_end_iter());
                b.insert(b.get_start_iter(), `${got.text}${rest && !rest.startsWith('\n') ? '\n\n' : ''}${rest}`, -1);
                b.end_user_action();
                if (!this.subject.text.trim() && got.subject) this.subject.text = got.subject;
            });
        };
        this.wish.connect('activate', go);
        row.append(new Gtk.Image({icon_name: 'aiworkspace-symbolic', css_classes: ['accent']}));
        row.append(this.wish);
        row.append(write);
        return row;
    }

    _pick() {
        new Gtk.FileDialog({title: 'Add files'}).open_multiple(this.window, null, (d, res) => {
            let got = null;
            try {
                got = d.open_multiple_finish(res);
            } catch {
                return;
            }
            for (let i = 0; i < got.get_n_items(); i++) this._addFile(got.get_item(i).get_path());
        });
    }

    _addFile(path) {
        if (!path || this.files.includes(path)) return;
        this.files.push(path);
        const chip = new Gtk.Button({child: new Adw.ButtonContent({icon_name: 'window-close-symbolic', label: GLib.path_get_basename(path)}), tooltip_text: 'Take it out'});
        chip.connect('clicked', () => {
            this.files = this.files.filter(p => p !== path);
            this.chips.remove(chip);
            this.chips.visible = this.files.length > 0;
        });
        this.chips.append(chip);
        this.chips.visible = true;
    }

    _letter() {
        const {message_id, references, answers, draft} = this.letter;
        return {to: this.to.text, cc: this.cc.text, bcc: this.bcc.text, subject: this.subject.text, text: this._words(), files: this.files, name: this.account.name, message_id, references, answers, draft};
    }

    async _send(sure = false) {
        if (!sure && (!this.subject.text.trim() || /attach|پیوست|ضمیمه/i.test(this._words().split('\n> ')[0]) && !this.files.length)) {
            const dialog = new Adw.AlertDialog({heading: this.subject.text.trim() ? 'No file is added' : 'Send it without a subject?', body: this.subject.text.trim() ? 'Your text speaks of a file. Send it anyway?' : ''});
            dialog.add_response('no', 'Go back');
            dialog.add_response('yes', 'Send');
            dialog.connect('response', (_d, what) => what === 'yes' && this._send(true));
            dialog.present(this.window);
            return;
        }
        this.send.sensitive = false;
        this.send.label = 'Sending…';
        this._sending = true;
        const got = await this.account.post.ask('send', this._letter());
        this._sending = false;
        if (!got.ok) {
            this.send.sensitive = true;
            this.send.label = 'Send';
            this.toasts.add_toast(new Adw.Toast({title: GLib.markup_escape_text(got.error, -1)}));
            return;
        }
        this.window.destroy();
        this.mail.toast(got.note || 'Sent');
        if (this.mail.folder && ['sent', 'drafts'].includes(this.mail.folder.role)) this.mail._load({fresh: true});
    }

    // closed with words in it: they go to the drafts, or away, as the person says
    _closing() {
        if (this._sending) return true;
        this._claude?.cancel();
        if (this._all() === this.first) return false;
        const dialog = new Adw.AlertDialog({heading: 'Keep it as a draft?', body: 'You find it in Drafts, here and on your other devices.'});
        dialog.add_response('back', 'Go back');
        dialog.add_response('away', 'Throw it away');
        dialog.add_response('keep', 'Keep it');
        dialog.set_response_appearance('away', Adw.ResponseAppearance.DESTRUCTIVE);
        dialog.set_response_appearance('keep', Adw.ResponseAppearance.SUGGESTED);
        dialog.close_response = 'back';
        dialog.connect('response', async (_d, what) => {
            if (what === 'back') return;
            if (what === 'keep') {
                const got = await this.account.post.ask('draft', this._letter());
                if (!got.ok) {
                    this.toasts.add_toast(new Adw.Toast({title: GLib.markup_escape_text(got.error, -1)}));
                    return;
                }
                this.mail.toast('Kept in Drafts');
                if (this.mail.folder?.role === 'drafts') this.mail._load({fresh: true});
            }
            this.window.destroy();
        });
        dialog.present(this.window);
        return true;
    }
}

const app = new Adw.Application({application_id: 'org.aiworkspace.Mail', flags: Gio.ApplicationFlags.HANDLES_OPEN});
app.connect('startup', () => {
    const css = new Gtk.CssProvider();
    css.load_from_string(CSS);
    Gtk.StyleContext.add_provider_for_display(Gdk.Display.get_default(), css, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION);
    Gtk.Window.set_default_icon_name('org.aiworkspace.Mail');
});
const mail = () => (app.active_window && app.mail) || (app.mail = new Mail());
app.compose = letter => app.mail?.compose(letter);
app.connect('activate', () => mail().window.present());
app.connect('open', (_a, files) => {
    const m = mail();
    m.window.present();
    for (const f of files) {
        const uri = f.get_uri();
        if (/^mailto:/i.test(uri)) m.compose(mailto(uri));
        else if (/\.vcf$|\.vcard$/i.test(uri)) m.contacts(f);
    }
});
app.run([System.programInvocationName, ...ARGV]);
