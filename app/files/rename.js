// Rename many files at once: gjs -m rename.js FILE…  Every new name is shown before anything changes, and Undo puts them back.

import Adw from 'gi://Adw?version=1';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';
import {programArgs} from 'system';

import {ClaudeLine} from '../home/askline.js';
import {newNames, trouble, withEndings} from './renamer.js';

const NUMBERS = [['', 'No number'], ['end', 'At the end'], ['start', 'At the start'], ['only', 'Only the number']];
const LETTERS = [['', 'As they are'], ['small', 'small letters'], ['big', 'CAPITAL LETTERS'], ['title', 'Each Word']];
const SHOWN = 300;

// rename in two steps, so that names can change places (a › b, b › a); all or nothing
function move(pairs) {
    const done = [];
    const step = (from, to) => {
        from.move(to, Gio.FileCopyFlags.NOFOLLOW_SYMLINKS | Gio.FileCopyFlags.NO_FALLBACK_FOR_MOVE, null, null);
        done.push([from, to]);
    };
    try {
        const waiting = pairs.map(([from, to], i) => [from, from.get_parent().get_child(`.aiw-rename-${GLib.uuid_string_random().slice(0, 8)}-${i}`), to]);
        for (const [from, between] of waiting) step(from, between);
        for (const [, between, to] of waiting) step(between, to);
        return '';
    } catch (e) {
        for (const [from, to] of done.reverse()) {
            try {
                to.move(from, Gio.FileCopyFlags.NOFOLLOW_SYMLINKS | Gio.FileCopyFlags.NO_FALLBACK_FOR_MOVE, null, null);
            } catch (error) {
                console.error(`rename: ${to.get_path()}: ${error.message}`);
            }
        }
        return e.message;
    }
}

const changed = file => {
    try {
        return file.query_info('time::modified', Gio.FileQueryInfoFlags.NONE, null).get_modification_date_time().to_local().format('%Y-%m-%d');
    } catch {
        return '';
    }
};

const app = new Adw.Application({application_id: 'org.aiworkspace.Rename', flags: Gio.ApplicationFlags.NON_UNIQUE});
app.connect('activate', () => {
    let files = programArgs.map(p => Gio.File.new_for_path(p)).filter(f => f.query_exists(null));
    const rules = {from: 1};
    let undo = null, claude = null;  // claude: the names Claude gave, the rules below work on them
    const window = new Adw.ApplicationWindow({application: app, title: 'Rename files', default_width: 620, default_height: 720});
    const page = new Adw.PreferencesPage();

    const line = new ClaudeLine({key: 'ainames', title: 'Tell Claude how: “Shiraz trip, with the date”', task: 'rename',
        data: wish => (files.length ? {wish, files: files.map(f => ({name: f.get_basename(), date: changed(f)}))} : null),
        done: ({names}) => {
            const made = files.map(() => '');
            for (const {id, name} of names) made[id] = name;
            claude = withEndings(files.map(f => f.get_basename()), made);
            show();
            const first = names.find(({id}) => claude[id] !== files[id].get_basename()) ?? names[0];
            return [`“${files[first.id].get_basename()}” would be “${claude[first.id]}”. All the new names are below. Nothing has changed yet.`, [['Without Claude’s names', () => {
                claude = null;
                show();
                line.say('');
            }]]];
        }});
    if (line.widget) page.add(line.widget);

    const group = new Adw.PreferencesGroup({title: files.length === 1 ? '1 file' : `${files.length} files`,
        description: files.length ? 'Fill in what you need. The part after the dot, like .jpg, stays.' : 'Choose files in Files first, then right-click › Scripts › Rename files.'});
    const text = (name, label) => {
        const row = new Adw.EntryRow({title: label});
        row.connect('changed', () => {
            rules[name] = row.text;
            show();
        });
        group.add(row);
        return row;
    };
    const pick = (name, label, options) => {
        const row = new Adw.ComboRow({title: label, model: Gtk.StringList.new(options.map(([, words]) => words))});
        row.connect('notify::selected', () => {
            rules[name] = options[row.selected][0];
            show();
        });
        group.add(row);
    };
    text('find', 'Take out these letters');
    text('put', 'And put these instead');
    text('before', 'Add at the start');
    text('after', 'Add at the end');
    pick('number', 'Number', NUMBERS);
    pick('letters', 'Letters', LETTERS);
    const spaces = new Adw.SwitchRow({title: 'Spaces instead of _', subtitle: 'Two spaces become one'});
    spaces.connect('notify::active', () => {
        rules.spaces = spaces.active;
        show();
    });
    group.add(spaces);
    page.add(group);

    const list = new Adw.PreferencesGroup({title: 'New names'});
    page.add(list);
    let rows = [];
    const say = new Gtk.Label({xalign: 0, wrap: true, hexpand: true});
    const back = new Gtk.Button({label: 'Undo', visible: false});
    const go = new Gtk.Button({label: 'Rename', css_classes: ['suggested-action']});

    const plan = () => {
        const names = files.map(f => f.get_basename()), made = newNames(claude ?? names, rules);
        // the same name is fine in two folders
        let wrong = '';
        for (const folder of new Set(files.map(f => f.get_parent().get_path()))) {
            const here = files.map((f, i) => [f, made[i]]).filter(([f]) => f.get_parent().get_path() === folder);
            const mine = new Set(here.map(([f]) => f.get_basename())), others = [];
            try {
                const all = Gio.File.new_for_path(folder).enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
                for (let info = all.next_file(null); info; info = all.next_file(null)) if (!mine.has(info.get_name())) others.push(info.get_name());
            } catch {}
            wrong ||= trouble(here.map(([, name]) => name), others);
        }
        return {pairs: files.map((f, i) => [f, f.get_parent().get_child(made[i])]).filter(([a, b]) => !a.equal(b)), names, made, wrong};
    };
    function show() {
        const {pairs, names, made, wrong} = plan();
        rows.forEach(row => list.remove(row));
        rows = made.slice(0, SHOWN).map((name, i) => {
            const row = new Adw.ActionRow({title: GLib.markup_escape_text(name, -1), subtitle: name === names[i] ? '' : GLib.markup_escape_text(names[i], -1)});
            if (name === names[i]) row.add_css_class('dim-label');
            list.add(row);
            return row;
        });
        list.description = made.length > SHOWN ? `The first ${SHOWN} of ${made.length}` : '';
        go.sensitive = pairs.length > 0 && !wrong;
        say.label = wrong || (pairs.length ? `${pairs.length} will change.` : 'Nothing changes yet.');
    }
    go.connect('clicked', () => {
        const {pairs, wrong} = plan();
        if (wrong || !pairs.length) return;
        const error = move(pairs);
        if (error) {
            say.label = `Nothing was renamed: ${error}`;
            return;
        }
        const now = new Map(pairs.map(([a, b]) => [a.get_path(), b]));
        files = files.map(f => now.get(f.get_path()) ?? f);
        claude = null;
        line.say('');
        undo = pairs.map(([a, b]) => [b, a]);
        back.visible = true;
        go.sensitive = false;
        say.label = `Done: ${pairs.length} renamed.`;
    });
    back.connect('clicked', () => {
        const error = move(undo);
        if (error) {
            say.label = `Could not put them back: ${error}`;
            return;
        }
        const then = new Map(undo.map(([a, b]) => [a.get_path(), b]));
        files = files.map(f => then.get(f.get_path()) ?? f);
        back.visible = false;
        show();
        say.label = 'They have their old names again.';
    });

    const bar = new Gtk.Box({spacing: 10, margin_start: 16, margin_end: 16, margin_top: 10, margin_bottom: 12});
    bar.append(say);
    bar.append(back);
    bar.append(go);
    const view = new Adw.ToolbarView({content: page});
    view.add_top_bar(new Adw.HeaderBar());
    view.add_bottom_bar(bar);
    window.set_content(view);
    show();
    window.present();
});
app.run([]);
