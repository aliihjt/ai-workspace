// Pictures, videos and PDFs, ready to post or send: gjs -m studio.js FILE…  Always copies, in a folder “Ready” next to them.
// media.py does the work on this PC. Claude (`aistudio`): say what you want, and he sets it; he writes the post; he puts subtitles right.

import Adw from 'gi://Adw?version=1';
import Gdk from 'gi://Gdk?version=4.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';
import {programArgs} from 'system';

import {ClaudeLine} from '../home/askline.js';
import {ask} from '../shell/claude@aiworkspace/ai.js';
import {readSettings} from '../shell/claude@aiworkspace/taste.js';

const DATA = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace']);
const MEDIA = GLib.build_filenamev([DATA, 'app', 'files', 'media.py']), KEEP = GLib.build_filenamev([DATA, 'studio.json']);
const AIW = GLib.build_filenamev([GLib.get_home_dir(), '.local', 'bin', 'aiw']);
const PREVIEW = GLib.build_filenamev([GLib.get_user_cache_dir(), `aiw-studio-${GLib.uuid_string_random().slice(0, 8)}`]);
const SIZES = [['same', 'As it is'], ['post', 'Post, 4:5'], ['square', 'Square, 1:1'], ['story', 'Story or Reel, 9:16'], ['wide', 'Wide, 16:9']];
const FITS = [['fill', 'Fill it, the edges may be cut'], ['whole', 'Show all of it']];
const BACKS = [['', 'See-through'], ['#ffffff', 'White'], ['#f1ede6', 'Warm paper'], ['#e6e9ee', 'Cool grey'], ['#15161a', 'Black'], ['own', 'Another colour']];
const CORNERS = [['bottom right', 'Bottom right'], ['bottom left', 'Bottom left'], ['top right', 'Top right'], ['top left', 'Top left'], ['middle', 'Middle']];
const WORDS = [['none', 'None'], ['same', 'In the language that is spoken'], ['english', 'In English'], ['persian', 'In Persian, by Claude']];
const time = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const seconds = text => text.trim().split(':').reduce((all, part) => all * 60 + (Number(part.replace(',', '.')) || 0), 0);
const escape = text => GLib.markup_escape_text(text, -1);

// media.py: line(what) for each line, end(answer) at the end. → {cancel()}
function media(args, input, line, end) {
    let last = {error: 'That didn’t work. Try again.'}, live = true;
    const proc = Gio.Subprocess.new(['python3', MEDIA, ...args], Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_PIPE);
    const stdin = proc.get_stdin_pipe(), out = new Gio.DataInputStream({base_stream: proc.get_stdout_pipe()});
    if (input) stdin.write_all(new TextEncoder().encode(JSON.stringify(input)), null);
    stdin.close(null);
    const next = () => out.read_line_async(GLib.PRIORITY_DEFAULT, null, (_o, res) => {
        const [bytes] = out.read_line_finish(res);
        if (!live) return;
        if (!bytes) {
            end(last);
            return;
        }
        try {
            const got = JSON.parse(new TextDecoder().decode(bytes));
            if (got.ok || got.error) last = got;
            else line(got);
        } catch {}
        next();
    });
    next();
    return {cancel() {
        live = false;
        proc.send_signal(15);
    }};
}

const app = new Adw.Application({application_id: 'org.aiworkspace.Studio', flags: Gio.ApplicationFlags.NON_UNIQUE});
app.connect('activate', () => {
    const conf = readSettings(), claude = conf.enabled === 'on' && conf.aistudio === 'on';
    let keep = {};
    try {
        keep = JSON.parse(new TextDecoder().decode(GLib.file_get_contents(KEEP)[1]));
    } catch {}
    const files = programArgs.filter(p => GLib.file_test(p, GLib.FileTest.EXISTS)), is = end => files.filter(f => end.test(f));
    const videos = is(/\.(mp4|mov|mkv|webm|avi|m4v|3gp)$/i), papers = is(/\.pdf$/i), pictures = is(/\.(jpe?g|png|webp|heic|heif|avif|bmp|tiff?)$/i);
    const kind = pictures.length ? 'picture' : videos.length ? 'video' : papers.length ? 'pdf' : '';
    const mine = {picture: pictures, video: videos, pdf: papers}[kind] ?? [];
    const set = {cut: false, back: '#ffffff', size: 'same', fit: 'fill', logo: false, corner: keep.corner ?? 'bottom right', mb: 0, start: 0, end: 0, words: 'none', sound: true};
    let long = 0, lines = null, heardAs = '', busy = null, made = [], state = {video: false, cut: false};

    const window = new Adw.ApplicationWindow({application: app, title: 'Pictures and videos', default_width: 1020, default_height: 720});
    const page = new Adw.PreferencesPage({hexpand: true});
    const picture = kind === 'video' ? new Gtk.Video({hexpand: true, vexpand: true}) : new Gtk.Picture({hexpand: true, vexpand: true, content_fit: Gtk.ContentFit.CONTAIN, can_shrink: true});
    const still = new Gtk.Picture({content_fit: Gtk.ContentFit.CONTAIN, visible: false, can_target: false, css_classes: ['view']});
    const said = new Gtk.Label({xalign: 0, wrap: true, hexpand: true}), bar = new Gtk.ProgressBar({visible: false});
    const go = new Gtk.Button({label: 'Make it', css_classes: ['suggested-action'], tooltip_text: 'Makes copies in a folder “Ready”. Yours stay as they are.'});
    const stop = new Gtk.Button({label: 'Stop', visible: false});
    const after = new Gtk.Box({spacing: 8, visible: false});

    // ---- the settings
    const controls = {};
    const pick = (group, name, title, options, there = true) => {
        if (!there) return null;
        const row = new Adw.ComboRow({title, model: Gtk.StringList.new(options.map(o => o[1]))});
        const show = () => {
            const i = options.findIndex(o => o[0] === set[name]);
            row.selected = i < 0 ? options.length - 1 : i;
        };
        show();
        row.connect('notify::selected', () => {
            const value = options[row.selected][0];
            if (value === 'own') {
                if (BACKS.some(b => b[0] === set.back)) chooseColour();
                return;
            }
            if (set[name] === value) return;
            set[name] = value;
            changed();
        });
        controls[name] = show;
        group.add(row);
        return row;
    };
    const flip = (group, name, title, subtitle) => {
        const row = new Adw.SwitchRow({title, subtitle, active: set[name]});
        row.connect('notify::active', () => {
            if (set[name] === row.active) return;
            set[name] = row.active;
            changed(name);
        });
        controls[name] = () => (row.active = set[name]);
        group.add(row);
        return row;
    };
    const number = (group, name, title, show, read) => {
        const row = new Adw.EntryRow({title, show_apply_button: true, text: show(set[name])});
        row.connect('apply', () => {
            set[name] = read(row.text);
            row.text = show(set[name]);
            changed();
        });
        controls[name] = () => (row.text = show(set[name]));
        group.add(row);
        return row;
    };
    const chooseColour = () => new Gtk.ColorDialog({title: 'Background', with_alpha: false}).choose_rgba(window, null, null, (dialog, res) => {
        try {
            const c = dialog.choose_rgba_finish(res);
            set.back = `#${[c.red, c.green, c.blue].map(v => Math.round(v * 255).toString(16).padStart(2, '0')).join('')}`;
        } catch {}
        controls.back();
        changed();
    });

    const line = new ClaudeLine({key: 'aistudio', title: kind === 'video' ? 'Tell Claude: “a Reel, first 20 seconds, Persian subtitles”' : 'Tell Claude: “white background, for Instagram, with my logo”', task: 'studio',
        data: wish => (kind && kind !== 'pdf' ? {wish, kind, now: set, seconds: long, logo: keep.logo} : null),
        done: got => {
            for (const k of ['cut', 'back', 'size', 'fit', 'corner', 'mb', 'start', 'end', 'words']) set[k] = got[k];
            if (kind === 'video' && !set.end) set.end = long;
            set.logo = got.logo && !!keep.logo;
            for (const show of Object.values(controls)) show();
            changed('all');
            return [got.did + (got.logo && !keep.logo ? ' Choose your logo below first.' : '')];
        }});
    if (line.widget && kind && kind !== 'pdf') page.add(line.widget);

    if (kind === 'picture') {
        const back = new Adw.PreferencesGroup({title: 'Background'});
        flip(back, 'cut', 'Take the background away', 'On this PC: your pictures go nowhere');
        pick(back, 'back', 'New background', BACKS);
        page.add(back);
        const size = new Adw.PreferencesGroup({title: 'Size'});
        pick(size, 'size', 'Shape', SIZES);
        pick(size, 'fit', 'When it does not fit', FITS);
        number(size, 'mb', 'At most, in MB (empty: no limit)', v => (v ? String(v) : ''), t => Math.max(0, Number(t.replace(',', '.')) || 0));
        page.add(size);
        const logo = new Adw.PreferencesGroup({title: 'Your logo'});
        const row = flip(logo, 'logo', 'Put your logo on it', keep.logo ? GLib.path_get_basename(keep.logo) : 'Choose it once; it is remembered');
        const choose = new Gtk.Button({icon_name: 'document-open-symbolic', valign: Gtk.Align.CENTER, css_classes: ['flat'], tooltip_text: 'Choose your logo: best a PNG without a background'});
        const open = () => new Gtk.FileDialog({title: 'Your logo', default_filter: new Gtk.FileFilter({mime_types: ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'], name: 'Pictures'})}).open(window, null, (dialog, res) => {
            try {
                keep.logo = dialog.open_finish(res).get_path();
                row.subtitle = escape(GLib.path_get_basename(keep.logo));
                set.logo = true;
            } catch {
                if (!keep.logo) set.logo = false;
            }
            controls.logo();
            changed();
        });
        choose.connect('clicked', open);
        row.add_suffix(choose);
        logo._open = open;
        controls.chooseLogo = () => {};
        pick(logo, 'corner', 'Where', CORNERS);
        page.add(logo);
        row.connect('notify::active', () => row.active && !keep.logo && open());
    } else if (kind === 'video') {
        const cut = new Adw.PreferencesGroup({title: 'Cut it', description: 'Play it, stop at the right moment and press the button of the row.'});
        const mark = (row, name) => {
            const b = new Gtk.Button({icon_name: 'find-location-symbolic', valign: Gtk.Align.CENTER, css_classes: ['flat'], tooltip_text: 'The moment the video is at now'});
            b.connect('clicked', () => {
                set[name] = (picture.media_stream?.timestamp ?? 0) / 1e6;
                controls[name]();
                changed();
            });
            row.add_suffix(b);
        };
        const show = v => time(v), read = t => Math.min(long || 1e9, seconds(t));
        mark(number(cut, 'start', 'From', show, read), 'start');
        mark(number(cut, 'end', 'To', show, read), 'end');
        flip(cut, 'sound', 'With its sound', '');
        page.add(cut);
        const size = new Adw.PreferencesGroup({title: 'Size'});
        pick(size, 'size', 'Shape', SIZES);
        number(size, 'mb', 'At most, in MB (empty: no limit)', v => (v ? String(v) : ''), t => Math.max(0, Number(t.replace(',', '.')) || 0));
        page.add(size);
        const words = new Adw.PreferencesGroup({title: 'Subtitles', description: 'Heard on this PC. Click a line to change it.'});
        pick(words, 'words', 'Subtitles', claude ? WORDS : WORDS.slice(0, 3));
        controls.group = () => {};
        page.add(words);
        words._rows = [];
        controls.showLines = () => {
            words._rows.forEach(r => words.remove(r));
            words._rows = (lines ?? []).slice(0, 400).map((l, i) => {
                const row = new Adw.EntryRow({title: `${time(l[0])} – ${time(l[1])}`, text: l[2]});
                row.connect('changed', () => (lines[i][2] = row.text));
                words.add(row);
                return row;
            });
            if (lines && claude) {
                const row = new Adw.ActionRow({title: 'Claude puts misheard words right', activatable: true});
                row.add_prefix(new Gtk.Image({icon_name: 'starred-symbolic'}));
                row.connect('activated', () => {
                    row.sensitive = false;
                    row.subtitle = 'Claude is reading…';
                    ask('subs', {lines: lines.map(x => x[2])}, (got, error) => {
                        if (got) {
                            got.lines.forEach((text, i) => (lines[i][2] = text));
                            controls.showLines();
                        } else {
                            row.sensitive = true;
                            row.subtitle = escape(error);
                        }
                    });
                });
                words.add(row);
                words._rows.push(row);
            }
        };
    } else {
        page.add(new Adw.PreferencesGroup({title: kind ? 'A smaller PDF' : 'No files yet', description: kind ? 'The pictures in it get smaller; the words stay sharp.'
            : 'Choose pictures, one video or one PDF. In Files they are also under right-click › Scripts.'}));
        if (!kind) {
            const group = new Adw.PreferencesGroup(), row = new Adw.ActionRow({title: 'Choose files', activatable: true});
            row.add_prefix(new Gtk.Image({icon_name: 'document-open-symbolic'}));
            row.connect('activated', () => new Gtk.FileDialog({title: 'Pictures, a video or a PDF'}).open_multiple(window, null, (dialog, res) => {
                try {
                    const list = dialog.open_multiple_finish(res), paths = [];
                    for (let i = 0; i < list.get_n_items(); i++) paths.push(list.get_item(i).get_path());
                    Gio.Subprocess.new([AIW, 'studio', ...paths.filter(Boolean)], Gio.SubprocessFlags.NONE);
                    window.close();
                } catch {}
            }));
            group.add(row);
            page.add(group);
        }
    }

    // ---- the words of the post
    if (claude && (kind === 'picture' || kind === 'video')) {
        const group = new Adw.PreferencesGroup({title: 'The text of the post', description: 'Claude looks at the picture, or reads what is said in the video, and uses your notes about your shop (Settings › Tools).'});
        const text = new Gtk.TextView({wrap_mode: Gtk.WrapMode.WORD_CHAR, top_margin: 10, bottom_margin: 10, left_margin: 12, right_margin: 12, css_classes: ['card'], visible: false});
        const row = new Adw.ActionRow({title: 'Write it'});
        const copy = new Gtk.Button({icon_name: 'edit-copy-symbolic', valign: Gtk.Align.CENTER, css_classes: ['flat'], tooltip_text: 'Copy the text', visible: false});
        copy.connect('clicked', () => {
            Gdk.Display.get_default().get_clipboard().set(text.buffer.text);
            row.subtitle = 'Copied.';
        });
        row.add_suffix(copy);
        for (const [language, label] of [['fa', 'In Persian'], ['en', 'In English']]) {
            const b = new Gtk.Button({label, valign: Gtk.Align.CENTER});
            b.connect('clicked', () => {
                if (kind === 'video' && !lines) {
                    row.subtitle = 'First make the subtitles: choose them above.';
                    return;
                }
                row.subtitle = 'Claude is writing…';
                ask('post', kind === 'video' ? {said: lines.map(l => l[2]).join('\n'), language} : {path: small(), language}, (got, error) => {
                    row.subtitle = got ? '' : escape(error);
                    if (!got) return;
                    text.buffer.text = got.text;
                    text.visible = copy.visible = true;
                });
            });
            row.add_suffix(b);
        }
        group.add(row);
        group.add(text);
        page.add(group);
    }

    // ---- doing it
    const shown = () => (GLib.file_test(PREVIEW, GLib.FileTest.EXISTS) ? PREVIEW : mine[0]), small = shown;
    const working = (words, job) => {
        busy = job;
        bar.visible = stop.visible = !!job;
        bar.fraction = 0;
        go.sensitive = !job && !!mine.length;
        after.visible = !job && made.length > 0;
        said.label = words;
    };
    const run = (args, input, words, done) => working(words, media(args, input, got => {
        if (got.part !== undefined) bar.fraction = got.part;
        if (got.say) said.label = got.say;
    }, got => {
        busy = null;
        if (got.ok) done(got);
        else working(got.error, null);
    }));
    // what is needed the first time, said before anything is loaded
    const need = (what, then) => {
        if (state[what]) {
            then();
            return;
        }
        const words = what === 'cut' ? ['The background remover', 'about 210 MB (180 MB if you use the photo search)'] : ['The video tools', '29 MB'];
        const dialog = new Adw.AlertDialog({heading: `${words[0]} is loaded once`.replace('tools is', 'tools are'), body: `It is ${words[1]}. After that it works without the internet.`});
        dialog.add_response('no', 'Not now');
        dialog.add_response('yes', 'Get it');
        dialog.set_response_appearance('yes', Adw.ResponseAppearance.SUGGESTED);
        dialog.connect('response', (_d, answer) => {
            if (answer !== 'yes') {
                if (what === 'cut') {
                    set.cut = false;
                    controls.cut();
                }
                if (what === 'video') {
                    set.words = 'none';
                    controls.words?.();
                }
                return;
            }
            run(['setup', what], null, 'Getting it…', () => {
                state[what] = true;
                working('It is here now.', null);
                then();
            });
        });
        dialog.present(window);
    };
    const wish = () => ({cut: set.cut, back: set.cut || set.fit === 'whole' ? set.back : '', size: set.size, fit: set.fit, logo: set.logo ? keep.logo : null, corner: set.corner, mb: set.mb});
    let waiting = 0;
    const look = () => {
        if (kind !== 'picture' || busy) return;
        if (waiting) GLib.source_remove(waiting);
        waiting = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 150, () => {
            waiting = 0;
            run(['pictures'], {files: mine, ...wish(), preview: PREVIEW}, 'Looking…', () => {
                picture.set_paintable(Gdk.Texture.new_from_filename(PREVIEW));
                working(mine.length > 1 ? `This is the first of ${mine.length} pictures.` : 'This is how it will be.', null);
            });
            return GLib.SOURCE_REMOVE;
        });
    };
    const hear = then => {
        if (set.words === 'none') {
            lines = null;
            heardAs = '';
            controls.showLines();
            then?.();
            return;
        }
        if (heardAs === set.words) {
            then?.();
            return;
        }
        need('video', () => run(['hear', mine[0], ...set.words === 'english' ? ['--english'] : []], null, 'Listening to it, on this PC…', got => {
            lines = got.lines;
            const ready = words => {
                heardAs = set.words;
                controls.showLines();
                working(words, null);
                then?.();
            };
            if (set.words !== 'persian' || /[\u0600-\u06ff]/.test(lines.map(l => l[2]).join(''))) {
                ready(`${lines.length} lines. You can change them.`);
                return;
            }
            working('Claude is translating…', {cancel() {}});
            ask('subs', {lines: lines.map(l => l[2]), to: 'persian'}, (answer, error) => {
                if (answer) answer.lines.forEach((text, i) => (lines[i][2] = text));
                ready(answer ? `${lines.length} lines in Persian. You can change them.` : error);
            });
        }));
    };
    function changed(what = '') {
        try {
            keep.corner = set.corner;
            GLib.file_set_contents(KEEP, JSON.stringify(keep));
        } catch {}
        if (kind === 'video') {
            if (busy) return;
            hear();
            return;
        }
        if (set.logo && !keep.logo) return;
        if (set.cut) need('cut', look);
        else look();
        if (what) made = [];
    }
    const finish = got => {
        made = got.made;
        const n = made.length;
        working(`${n === 1 ? 'Done' : `${n} are done`}${got.mb ? `, ${got.mb} MB` : ''}: in the folder “Ready”.${got.wrong?.length ? ` ${got.wrong.length} could not be made.` : ''}`, null);
    };
    go.connect('clicked', () => {
        if (kind === 'picture') run(['pictures'], {files: mine, ...wish()}, 'Making them…', finish);
        else if (kind === 'video') need('video', () => hear(() => run(['video'], {file: mine[0], start: set.start, end: set.end, shape: set.size, mb: set.mb, sound: set.sound, subs: lines}, 'Making it…', finish)));
        else run(['pdf', mine[0]], null, 'Making it smaller…', finish);
    });
    stop.connect('clicked', () => {
        busy?.cancel();
        working('Stopped.', null);
    });
    for (const [label, tip, act] of [
        ['Show', 'Open the folder “Ready”', () => Gio.DBus.session.call('org.freedesktop.FileManager1', '/org/freedesktop/FileManager1', 'org.freedesktop.FileManager1', 'ShowItems',
            new GLib.Variant('(ass)', [made.map(p => Gio.File.new_for_path(p).get_uri()), '']), null, Gio.DBusCallFlags.NONE, -1, null, null)],
        ['Send to a phone', 'Over your own Wi-Fi', () => Gio.Subprocess.new([AIW, 'send', ...made], Gio.SubprocessFlags.NONE)],
    ]) {
        const b = new Gtk.Button({label, tooltip_text: tip});
        b.connect('clicked', act);
        after.append(b);
    }

    const foot = new Gtk.Box({spacing: 10, margin_start: 16, margin_end: 16, margin_top: 10, margin_bottom: 12});
    for (const w of [said, after, stop, go]) foot.append(w);
    const bottom = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL});
    bottom.append(bar);
    bottom.append(foot);
    const both = new Gtk.Box({homogeneous: false});
    if (kind === 'picture' || kind === 'video') {
        picture.margin_start = picture.margin_top = picture.margin_bottom = 16;
        still.margin_start = still.margin_top = still.margin_bottom = 16;
        const layers = new Gtk.Overlay({child: picture});
        layers.add_overlay(still);
        both.append(layers);
        page.width_request = 430;
        page.hexpand = false;
    }
    both.append(page);
    const view = new Adw.ToolbarView({content: both});
    view.add_top_bar(new Adw.HeaderBar());
    view.add_bottom_bar(bottom);
    window.set_content(view);
    working(mine.length ? '' : 'Choose files first.', null);
    media(['state'], null, () => {}, got => {
        state = {video: !!got.video, cut: !!got.cut};
        if (kind === 'picture') look();
        if (kind === 'video') {
            media(['info', mine[0], PREVIEW], null, () => {}, about => {
                long = about.seconds ?? 0;
                set.end = long;
                controls.end();
                if (about.still) {  // only seen when the system can't play it
                    still.set_filename(PREVIEW);
                    still.visible = !!picture.media_stream?.error;
                    picture.media_stream?.connect('notify::error', () => (still.visible = !!picture.media_stream.error));
                }
                if (about.seconds) working(`${time(long)}, ${about.mb} MB`, null);
                else if (!state.video) working('To cut it or add subtitles, the video tools (29 MB) are loaded once.', null);
            });
        }
    });
    if (kind === 'video') picture.set_filename(mine[0]);
    window.connect('close-request', () => {
        busy?.cancel();
        GLib.unlink(PREVIEW);
        return false;
    });
    window.present();
});
app.run([]);
