// The people of Mail: a list of our own ($DATA/contacts.json), from the letters, from a .vcf file of a phone, or from the system's Contacts.

import Adw from 'gi://Adw?version=1';
import Gdk from 'gi://Gdk?version=4.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

import {clean, fitting, merge, put, readCards, writeCards} from './cards.js';

const FILE = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace', 'contacts.json']);
const OLD = GLib.build_filenamev([GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]), 'oldcards.py']);
const readFile = f => new TextDecoder().decode(GLib.file_get_contents(f)[1]);

export function people() {
    try {
        const got = JSON.parse(readFile(FILE));
        return Array.isArray(got) ? got.map(clean).filter(p => p.name) : [];
    } catch {
        return [];
    }
}

function keep(list) {
    GLib.mkdir_with_parents(GLib.path_get_dirname(FILE), 0o700);
    GLib.file_set_contents_full(FILE, JSON.stringify(list), GLib.FileSetContentsFlags.CONSISTENT, 0o600);
}

export const known = address => people().some(p => p.emails.some(e => e.toLowerCase() === address.toLowerCase()));

export function addPerson({name, address}) {
    keep(merge(people(), [{name: name || address, emails: [address]}]).people);
}

// names under an address field while one writes; more: people of the open letters
export function suggest(row, more = []) {
    const list = new Gtk.ListBox({css_classes: ['navigation-sidebar']}), pop = new Gtk.Popover({child: list, autohide: false, has_arrow: false, position: Gtk.PositionType.BOTTOM, halign: Gtk.Align.START});
    pop.set_parent(row);
    row.connect('destroy', () => pop.unparent());
    const all = merge(people(), more.filter(p => p.address).map(p => ({name: p.name || p.address, emails: [p.address]}))).people;
    let quiet = false;
    const take = who => {
        quiet = true;
        row.text = put(row.text, who);
        row.set_position(-1);
        quiet = false;
        pop.popdown();
    };
    row.connect('changed', () => {
        if (quiet) return;
        const fit = row.get_mapped() ? fitting(all, row.text) : [];
        list.remove_all();
        for (const who of fit) {
            const text = new Gtk.Label({label: who.name === who.address ? who.address : `${who.name}  ·  ${who.address}`, xalign: 0, ellipsize: 3, margin_top: 4, margin_bottom: 4});
            const r = new Gtk.ListBoxRow({child: text});
            r._who = who;
            list.append(r);
        }
        if (fit.length) pop.popup();
        else pop.popdown();
    });
    list.connect('row-activated', (_l, r) => take(r._who));
    const keys = new Gtk.EventControllerKey({propagation_phase: Gtk.PropagationPhase.CAPTURE});
    keys.connect('key-pressed', (_k, key) => {
        if (!pop.visible) return false;
        if (key === Gdk.KEY_Escape) pop.popdown();
        else if (key === Gdk.KEY_Down) list.get_first_child()?.grab_focus();
        else if (key === Gdk.KEY_Return || key === Gdk.KEY_Tab) take(list.get_first_child()._who);
        else return false;
        return true;
    });
    row.add_controller(keys);
    const focus = new Gtk.EventControllerFocus();
    focus.connect('leave', () => GLib.timeout_add(GLib.PRIORITY_DEFAULT, 200, () => {
        if (!list.get_focus_child()) pop.popdown();
        return GLib.SOURCE_REMOVE;
    }));
    row.add_controller(focus);
}

// the window with all people; write(address field) starts an email
export function openContacts(window, write) {
    const nav = new Adw.NavigationView(), toasts = new Adw.ToastOverlay({child: nav});
    const dialog = new Adw.Dialog({title: 'Contacts', child: toasts, content_width: 460, content_height: 600});
    const say = title => toasts.add_toast(new Adw.Toast({title, timeout: 3}));
    const button = (icon_name, tooltip_text, run) => {
        const b = new Gtk.Button({icon_name, tooltip_text, css_classes: ['flat'], valign: Gtk.Align.CENTER});
        b.connect('clicked', run);
        return b;
    };
    const search = new Gtk.SearchEntry({placeholder_text: 'Search', margin_start: 12, margin_end: 12, margin_bottom: 8}), list = new Gtk.ListBox({css_classes: ['navigation-sidebar']});
    const empty = new Adw.StatusPage({icon_name: 'avatar-default-symbolic', title: 'Nobody yet', description: 'Bring the contacts of your phone (a .vcf file) or of this PC, or add people from their emails.'});
    const stack = new Gtk.Stack({vexpand: true});
    stack.add_named(new Gtk.ScrolledWindow({child: list, hscrollbar_policy: Gtk.PolicyType.NEVER}), 'list');
    stack.add_named(empty, 'empty');
    const fill = () => {
        const word = search.text.trim().toLowerCase(), all = people();
        list.remove_all();
        for (const p of all.filter(x => [x.name, ...x.emails, ...x.phones].some(t => t.toLowerCase().includes(word))).slice(0, 500)) {
            const line = new Gtk.Box({spacing: 12, margin_top: 5, margin_bottom: 5}), names = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, hexpand: true, valign: Gtk.Align.CENTER});
            line.append(new Adw.Avatar({size: 34, text: p.name, show_initials: true}));
            names.append(new Gtk.Label({label: p.name, halign: Gtk.Align.START, ellipsize: 3}));
            names.append(new Gtk.Label({label: p.emails[0] ?? p.phones[0] ?? '', xalign: 0, ellipsize: 3, css_classes: ['caption', 'dim-label']}));
            line.append(names);
            if (p.emails.length) line.append(button('mail-message-new-symbolic', 'Write an email', () => {
                dialog.close();
                write(put('', {name: p.name, address: p.emails[0]}));
            }));
            const row = new Gtk.ListBoxRow({child: line});
            row._person = p;
            list.append(row);
        }
        stack.visible_child_name = all.length ? 'list' : 'empty';
    };
    const bring = cards => {
        const {people: now, added} = merge(people(), cards);
        if (cards.length) keep(now);
        say(cards.length ? `${added} new, ${now.length} in all` : 'No contacts were found there.');
        fill();
    };
    const edit = person => {
        const name = new Adw.EntryRow({title: 'Name', text: person?.name ?? ''}), emails = new Adw.EntryRow({title: 'Email', text: person?.emails.join(', ') ?? ''}), phones = new Adw.EntryRow({title: 'Phone', text: person?.phones.join(', ') ?? ''}), note = new Adw.EntryRow({title: 'Note', text: person?.note ?? ''});
        const group = new Adw.PreferencesGroup(), page = new Adw.PreferencesPage();
        for (const r of [name, emails, phones, note]) group.add(r);
        page.add(group);
        const others = () => people().filter(p => !person || JSON.stringify(p) !== JSON.stringify(person));
        const save = new Gtk.Button({label: 'Save', css_classes: ['suggested-action']});
        save.connect('clicked', () => {
            const split = t => t.split(/[,;]/).map(x => x.trim()).filter(Boolean), p = clean({name: name.text || emails.text || phones.text, emails: split(emails.text), phones: split(phones.text), note: note.text});
            if (!p.name) return;
            keep(merge([...others(), p], []).people);
            nav.pop();
            fill();
        });
        const head = new Adw.HeaderBar(), view = new Adw.ToolbarView({content: page});
        head.pack_end(save);
        if (person) {
            head.pack_end(button('user-trash-symbolic', 'Delete', () => {
                keep(others());
                nav.pop();
                fill();
            }));
        }
        view.add_top_bar(head);
        nav.push(new Adw.NavigationPage({title: person ? person.name : 'New person', child: view}));
    };
    list.connect('row-activated', (_l, row) => edit(row._person));
    search.connect('search-changed', fill);
    const pick = () => new Gtk.FileDialog({title: 'A contacts file (.vcf)'}).open(window, null, (d, res) => {
        try {
            bring(readCards(readFile(d.open_finish(res).get_path())));
        } catch {}
    });
    const old = () => {
        const proc = Gio.Subprocess.new(['python3', '-I', OLD], Gio.SubprocessFlags.STDOUT_PIPE);
        proc.communicate_utf8_async(null, null, (p, res) => bring(readCards(p.communicate_utf8_finish(res)[1] ?? '')));
    };
    const save = () => new Gtk.FileDialog({title: 'All contacts as a file', initial_name: 'Contacts.vcf'}).save(window, null, (d, res) => {
        try {
            GLib.file_set_contents(d.save_finish(res).get_path(), writeCards(people()));
            say('Saved');
        } catch {}
    });
    const pop = new Gtk.Popover(), items = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL});
    for (const [text, run] of [['Bring a contacts file (.vcf)…', pick], ['Bring those of this PC', old], ['Save all as a file…', save]]) {
        const b = new Gtk.Button({child: new Gtk.Label({label: text, xalign: 0}), css_classes: ['flat']});
        b.connect('clicked', () => {
            pop.popdown();
            run();
        });
        items.append(b);
    }
    pop.child = items;
    const head = new Adw.HeaderBar(), view = new Adw.ToolbarView({content: stack});
    head.pack_start(button('list-add-symbolic', 'A new person', () => edit(null)));
    head.pack_start(new Gtk.MenuButton({icon_name: 'open-menu-symbolic', popover: pop, tooltip_text: 'Bring or save contacts'}));
    view.add_top_bar(head);
    view.add_top_bar(search);
    nav.add(new Adw.NavigationPage({title: 'Contacts', child: view}));
    fill();
    dialog.present(window);
    return {dialog, edit, bring, fill};
}
