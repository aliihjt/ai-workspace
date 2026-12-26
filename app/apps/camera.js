// Camera: photos, videos and sound recordings, all on this PC. Photos go to Pictures/Camera, videos to Videos/Camera, sounds to Music/Recordings.
// The camera is on only while its page is open. A recording becomes words with the offline Whisper (media.py); Claude (`airecordings`) sums the
// words up after a click.  `aiw camera [photo|video|sound]`   For tests: AIW_CAMERA, AIW_MICROPHONE = other GStreamer sources.

import Adw from 'gi://Adw?version=1';
import Gdk from 'gi://Gdk?version=4.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gst from 'gi://Gst?version=1.0';
import Gtk from 'gi://Gtk?version=4.0';
import System from 'system';

import {watch} from './clocklist.js';
import {aiw, ask, box, button, canAI, clear, column, copy, exists, label, later, path, python, show, start, trash, words, write} from './kit.js';

const D = GLib.UserDirectory, dir = (which, ...rest) => path(GLib.get_user_special_dir(which) ?? GLib.get_home_dir(), ...rest);
const PHOTOS = dir(D.DIRECTORY_PICTURES, 'Camera'), VIDEOS = dir(D.DIRECTORY_VIDEOS, 'Camera'), SOUNDS = dir(D.DIRECTORY_MUSIC, 'Recordings');
const MIC = GLib.getenv('AIW_MICROPHONE') || 'autoaudiosrc';
const CSS = `
.cam-view { background: black; }
.cam-shoot { min-width: 68px; min-height: 68px; border-radius: 999px; padding: 0; border: 4px solid alpha(white, 0.9); background: alpha(white, 0.25); }
.cam-shoot.recording { background: @destructive_bg_color; }
.cam-bar { background: alpha(black, 0.55); color: white; padding: 12px 18px; }
.cam-bar button, .cam-bar label { color: white; }
.cam-count { font-size: 110px; font-weight: 200; color: white; text-shadow: 0 2px 12px black; }
.cam-flash { background: white; }
.cam-time { font-size: 52px; font-weight: 200; font-feature-settings: "tnum"; }
`;
Gst.init(null);

const stamp = () => GLib.DateTime.new_now_local().format('%Y-%m-%d %H.%M.%S');
const place = (folder, end) => {
    GLib.mkdir_with_parents(folder, 0o755);
    let file = path(folder, `${stamp()}.${end}`), n = 2;
    while (exists(file)) file = path(folder, `${stamp()} ${n++}.${end}`);
    return file;
};
const quote = file => `"${file.replace(/[\\"]/g, '\\$&')}"`;
// the encoders that are there: H.264 plays everywhere, VP8 is in every GNOME
const has = name => !!Gst.ElementFactory.find(name);

class Camera {
    constructor(app) {
        this.app = app;
        this.mode = 'photo';
        this.wait = 0;
        this._build();
    }

    _build() {
        this.window = new Adw.ApplicationWindow({application: this.app, title: 'Camera', default_width: 900, default_height: 660, width_request: 380, height_request: 440});
        this.pages = new Gtk.Stack({vexpand: true});
        this.pages.add_named(this._eye(), 'eye');
        this.pages.add_named(this._sounds(), 'sound');
        const modes = new Gtk.Box({css_classes: ['linked']});
        this.modes = {};
        let first = null;
        for (const [id, name] of [['photo', 'Photo'], ['video', 'Video'], ['sound', 'Sound']]) {
            const b = new Gtk.ToggleButton({label: name, group: first});
            first ??= b;
            b.connect('toggled', () => b.active && this._go(id));
            this.modes[id] = b;
            modes.append(b);
        }
        const header = new Adw.HeaderBar({title_widget: modes});
        header.pack_start(button('folder-open-symbolic', 'Where they are saved', () => {
            const folder = {photo: PHOTOS, video: VIDEOS, sound: SOUNDS}[this.mode];
            GLib.mkdir_with_parents(folder, 0o755);
            Gio.AppInfo.launch_default_for_uri(Gio.File.new_for_path(folder).get_uri(), null);
        }));
        const view = new Adw.ToolbarView({content: this.pages});
        view.add_top_bar(header);
        this.toasts = new Adw.ToastOverlay({child: view});
        this.window.content = this.toasts;
        const keys = new Gtk.EventControllerKey();
        keys.connect('key-pressed', (_k, key) => {
            if (key !== Gdk.KEY_space && key !== Gdk.KEY_Return || this.window.focus_widget instanceof Gtk.Text) return false;
            if (this.mode === 'sound') this._recordSound();
            else this._shoot();
            return true;
        });
        this.window.add_controller(keys);
        this.window.connect('close-request', () => {
            if (this._busy) return true;
            if (!this.recording) {
                this._stop();
                return false;
            }
            this._busy = true;  // the file is closed first, or it would not play
            this._finish(() => this.window.destroy());
            return true;
        });
    }

    toast(title, name = '', go = null) {
        const t = new Adw.Toast({title: GLib.markup_escape_text(title, -1), timeout: 4});
        if (go) {
            t.button_label = name;
            t.connect('button-clicked', go);
        }
        this.toasts.add_toast(t);
    }

    _go(mode) {
        const now = () => {
            this.mode = mode;
            this.pages.visible_child_name = mode === 'sound' ? 'sound' : 'eye';
            this.shoot.tooltip_text = mode === 'photo' ? 'Take the photo' : 'Start and stop';
            this.timerButton.visible = mode === 'photo';
            if (mode === 'sound') {
                this._stop();
                this._list();
            } else if (!this.pipe) {
                this._look();
            }
        };
        if (this.recording) this._finish(now);
        else now();
    }

    // ---------------------------------------------------------------- the camera
    _eye() {
        this.picture = new Gtk.Picture({content_fit: Gtk.ContentFit.CONTAIN, hexpand: true, vexpand: true, css_classes: ['cam-view']});
        this.nothing = new Adw.StatusPage({icon_name: 'camera-web-symbolic', title: 'No camera', visible: false, child: words('Look again', () => this._look(), ['pill'], {halign: Gtk.Align.CENTER})});
        this.count = new Gtk.Label({css_classes: ['cam-count'], visible: false});
        this.flash = new Gtk.Box({css_classes: ['cam-flash'], visible: false, can_target: false});
        this.time = label('', ['heading'], {visible: false});
        this.shoot = new Gtk.Button({css_classes: ['cam-shoot', 'circular'], halign: Gtk.Align.CENTER, valign: Gtk.Align.CENTER});
        this.shoot.connect('clicked', () => this._shoot());
        this.last = new Gtk.Button({css_classes: ['flat'], visible: false, tooltip_text: 'See the last one', child: new Gtk.Image({pixel_size: 48})});
        this.last.connect('clicked', () => this.lastFile && aiw([/\.(webm|mp4)$/.test(this.lastFile) ? 'play' : 'photos', this.lastFile]));
        this.timerButton = words('No timer', b => {
            this.wait = {0: 3, 3: 10, 10: 0}[this.wait];
            b.label = this.wait ? `${this.wait} seconds` : 'No timer';
        }, ['flat'], {tooltip_text: 'Wait before the photo'});
        const bar = new Gtk.CenterBox({start_widget: this.last, center_widget: this.shoot, end_widget: box([this.time, this.timerButton]), css_classes: ['cam-bar'], valign: Gtk.Align.END});
        const over = new Gtk.Overlay({child: this.picture});
        for (const w of [this.nothing, this.count, this.flash, bar]) over.add_overlay(w);
        return over;
    }

    // record: a file to write too, with the sound of the microphone
    _look(record = null) {
        this._stop();
        this.nothing.visible = false;
        const h264 = has('x264enc') && has('mp4mux') && (has('avenc_aac') || has('voaacenc'));
        const [video, sound, mux] = h264 ? ['x264enc speed-preset=veryfast tune=zerolatency bitrate=5000 key-int-max=60 ! h264parse', has('avenc_aac') ? 'avenc_aac' : 'voaacenc', 'mp4mux faststart=true'] : ['vp8enc deadline=1 cpu-used=8 threads=4 target-bitrate=5000000', 'opusenc', 'webmmux'];
        const source = GLib.getenv('AIW_CAMERA') || 'v4l2src';
        const seen = 'queue leaky=downstream max-size-buffers=2 ! videoflip method=horizontal-flip ! videoconvert ! gdkpixbufsink name=out sync=false post-messages=false';
        let text = `${source} ! decodebin ! videoconvert ! `;
        if (record) text += `tee name=t t. ! ${seen} t. ! queue max-size-time=3000000000 max-size-bytes=0 max-size-buffers=0 ! videorate ! video/x-raw,framerate=30/1 ! videoconvert ! ${video} ! queue ! mux. ${MIC} ! queue ! audioconvert ! audioresample ! ${sound} ! queue ! mux. ${mux} name=mux ! filesink location=${quote(record)}`;
        else text += seen;
        try {
            this.pipe = Gst.parse_launch(text);
        } catch (e) {
            printerr(e.message);
            this._no('This PC is missing a part for the camera.');
            return false;
        }
        const sink = this.pipe.get_by_name('out'), bus = this.pipe.get_bus();
        this.pipe.set_state(Gst.State.PLAYING);
        const {pipe} = this;
        let idle = 0, seenFrames = 0;
        this._frames = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 33, () => {
            const got = sink.last_pixbuf;
            if (got && got !== this.frame) {
                idle = 0;
                this.frame = got;
                this.picture.paintable = Gdk.Texture.new_for_pixbuf(got);
                // the pictures are big and JavaScript does not see it: without this they pile up
                if (++seenFrames % 8 === 0) System.gc();
            } else if (++idle === 300) {
                this._no('The camera gives no picture.');
                return GLib.SOURCE_REMOVE;
            }
            const wrong = bus.pop_filtered(Gst.MessageType.ERROR);
            if (!wrong || this.pipe !== pipe) return GLib.SOURCE_CONTINUE;
            printerr(wrong.parse_error()[0].message);
            this._no('No camera was found, or another app is using it.');
            return GLib.SOURCE_REMOVE;
        });
        return true;
    }

    _no(why) {
        this._frames = 0;
        this._stop();
        this.recording = null;
        this._recordingLooks(false);
        this.nothing.description = why;
        this.nothing.visible = true;
    }

    _stop() {
        if (this._frames) GLib.source_remove(this._frames);
        this._frames = 0;
        this.pipe?.set_state(Gst.State.NULL);
        this.pipe = this.frame = null;
        this.picture.paintable = null;
        if (this._counting) GLib.source_remove(this._counting);
        this._counting = 0;
        this.count.visible = false;
    }

    _shoot() {
        if (this._busy || this._counting || !this.pipe) return;
        if (this.mode === 'video') {
            if (this.recording) this._finish();
            else this._recordVideo();
            return;
        }
        if (!this.wait) {
            this._photo();
            return;
        }
        let left = this.wait;
        const step = () => {
            this.count.visible = left > 0;
            this.count.label = String(left);
            if (left-- > 0) return GLib.SOURCE_CONTINUE;
            this._counting = 0;
            this._photo();
            return GLib.SOURCE_REMOVE;
        };
        step();
        this._counting = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1000, step);
    }

    _photo() {
        if (!this.frame) return;
        const file = place(PHOTOS, 'jpg');
        try {  // not the mirror one sees, but as others see it: words can be read
            this.frame.flip(true).savev(file, 'jpeg', ['quality'], ['94']);
        } catch (e) {
            printerr(e.message);
            this.toast('The photo could not be saved.');
            return;
        }
        this.flash.visible = true;
        later(90, () => (this.flash.visible = false));
        this._lastIs(file, Gdk.Texture.new_for_pixbuf(this.frame));
    }

    _lastIs(file, texture) {
        this.lastFile = file;
        this.last.child.set_from_paintable(texture);
        this.last.visible = true;
    }

    _recordVideo() {
        const mp4 = has('x264enc') && has('mp4mux') && (has('avenc_aac') || has('voaacenc')), file = place(VIDEOS, mp4 ? 'mp4' : 'webm');
        if (!this._look(file)) return;
        this.recording = {file, from: GLib.get_monotonic_time()};
        this._recordingLooks(true);
    }

    _recordingLooks(on) {
        this.shoot[on ? 'add_css_class' : 'remove_css_class']('recording');
        this.time.visible = on;
        if (this._clock) GLib.source_remove(this._clock);
        this._clock = 0;
        if (!on) return;
        const step = () => {
            this.time.label = this.soundTime.label = watch((GLib.get_monotonic_time() - this.recording.from) / 1000);
            return GLib.SOURCE_CONTINUE;
        };
        step();
        this._clock = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 500, step);
    }

    // the end is sent through, so that the file is whole
    _finish(then = null) {
        const {file} = this.recording, {pipe, frame} = this;
        this._recordingLooks(false);
        this.recording = null;
        this._busy = true;
        if (this._frames) GLib.source_remove(this._frames);
        this._frames = 0;
        pipe.send_event(Gst.Event.new_eos());
        let tries = 0;
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 50, () => {
            const end = pipe.get_bus().pop_filtered(Gst.MessageType.EOS | Gst.MessageType.ERROR);
            if (!end && ++tries < 100) return GLib.SOURCE_CONTINUE;
            this._stop();
            this._busy = false;
            if (this.mode === 'sound') {
                this.level.fraction = 0;
                this._list(file);
            } else {
                if (frame) this._lastIs(file, Gdk.Texture.new_for_pixbuf(frame));
                this.toast('The video is saved', 'Make it ready to post', () => aiw(['studio', file]));
            }
            if (then) then();
            else if (this.mode !== 'sound') this._look();
            return GLib.SOURCE_REMOVE;
        });
    }

    // ---------------------------------------------------------------- sound
    _sounds() {
        this.soundTime = label('0:00', ['cam-time'], {halign: Gtk.Align.CENTER});
        this.level = new Gtk.ProgressBar({width_request: 220, halign: Gtk.Align.CENTER});
        this.soundButton = words('Record', () => this._recordSound(), ['pill', 'suggested-action'], {halign: Gtk.Align.CENTER});
        this.list = new Gtk.ListBox({css_classes: ['boxed-list'], selection_mode: Gtk.SelectionMode.NONE});
        return new Gtk.ScrolledWindow({hscrollbar_policy: Gtk.PolicyType.NEVER, child: new Adw.Clamp({maximum_size: 600, child: column([this.soundTime, this.level, this.soundButton, this.list], {spacing: 14, margin_top: 22, margin_bottom: 24, margin_start: 14, margin_end: 14})})});
    }

    _recordSound() {
        if (this._busy) return;
        if (this.recording) {
            this.soundButton.label = 'Record';
            this.soundButton.css_classes = ['pill', 'suggested-action'];
            this._finish();
            return;
        }
        this._player?.pause();
        const file = place(SOUNDS, 'ogg');
        try {
            this.pipe = Gst.parse_launch(`${MIC} ! queue ! audioconvert ! level name=level interval=100000000 ! audioresample ! opusenc bitrate=64000 ! oggmux ! filesink location=${quote(file)}`);
        } catch (e) {
            printerr(e.message);
            this.toast('This PC is missing a part for recording.');
            return;
        }
        const {pipe} = this, bus = pipe.get_bus();
        pipe.set_state(Gst.State.PLAYING);
        this.recording = {file, from: GLib.get_monotonic_time()};
        this._recordingLooks(true);
        this.soundButton.label = 'Stop';
        this.soundButton.css_classes = ['pill', 'destructive-action'];
        this._frames = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 100, () => {
            for (let m = bus.pop_filtered(Gst.MessageType.ELEMENT | Gst.MessageType.ERROR); m; m = bus.pop_filtered(Gst.MessageType.ELEMENT | Gst.MessageType.ERROR)) {
                if (m.type === Gst.MessageType.ERROR) {
                    printerr(m.parse_error()[0].message);
                    this._frames = 0;
                    this._stop();
                    this.recording = null;
                    this._recordingLooks(false);
                    this.soundButton.label = 'Record';
                    this.soundButton.css_classes = ['pill', 'suggested-action'];
                    this.toast('No microphone was found.');
                    GLib.unlink(file);
                    return GLib.SOURCE_REMOVE;
                }
                const peak = /peak=\([^)]*\)[<{]\s*(-?[\d.]+)/.exec(m.get_structure()?.to_string() ?? '')?.[1];
                if (peak !== undefined) this.level.fraction = Math.max(0, Math.min(1, 1 + Number(peak) / 50));
            }
            return GLib.SOURCE_CONTINUE;
        });
    }

    // the form the offline ears want: one channel, 16000 a second
    _plainSound(file, done) {
        const wav = path(GLib.get_user_runtime_dir(), `aiw-hear-${GLib.uuid_string_random()}.wav`);
        const pipe = Gst.parse_launch(`filesrc location=${quote(file)} ! decodebin ! audioconvert ! audioresample ! audio/x-raw,format=S16LE,channels=1,rate=16000 ! wavenc ! filesink location=${quote(wav)}`);
        pipe.set_state(Gst.State.PLAYING);
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 100, () => {
            if (!pipe.get_bus().pop_filtered(Gst.MessageType.EOS | Gst.MessageType.ERROR)) return GLib.SOURCE_CONTINUE;
            pipe.set_state(Gst.State.NULL);
            done(wav);
            return GLib.SOURCE_REMOVE;
        });
    }

    _list(open = null) {
        clear(this.list);
        const files = [];
        try {
            const all = Gio.File.new_for_path(SOUNDS).enumerate_children('standard::name,time::modified', 0, null);
            for (let i = all.next_file(null); i; i = all.next_file(null)) if (/\.(ogg|opus|m4a|mp3|wav|flac)$/i.test(i.get_name())) files.push([path(SOUNDS, i.get_name()), i.get_attribute_uint64('time::modified')]);
        } catch {}
        files.sort((a, b) => b[1] - a[1]);
        this.list.visible = files.length > 0;
        for (const [file] of files.slice(0, 100)) this.list.append(this._sound(file, file === open));
    }

    _sound(file, expanded) {
        const row = new Adw.ExpanderRow({title: GLib.markup_escape_text(GLib.path_get_basename(file).replace(/\.\w+$/, ''), -1), expanded});
        let media = null;
        const play = button('media-playback-start-symbolic', 'Play it', () => {
            if (this._player && this._player !== media) this._player.pause();
            if (!media) {
                media = Gtk.MediaFile.new_for_filename(file);
                media.connect('notify::playing', () => (play.icon_name = media.playing ? 'media-playback-pause-symbolic' : 'media-playback-start-symbolic'));
                bar.media_stream = media;
                bar.visible = true;
            }
            this._player = media;
            if (media.playing) media.pause();
            else media.play();
        });
        row.add_prefix(play);
        const bar = new Gtk.MediaControls({visible: false}), said = new Gtk.Label({wrap: true, xalign: 0, selectable: true, visible: false, css_classes: ['kit-answer']}), textFile = `${file.replace(/\.\w+$/, '')}.txt`;
        let text = '';
        const tell = words_ => {
            said.visible = !!words_;
            said.label = words_;
        };
        const known = () => {
            try {
                text = new TextDecoder().decode(GLib.file_get_contents(textFile)[1]).trim();
            } catch {}
            if (text) tell(text);
            toWords.visible = !text;
            sum.visible = !!text && canAI('airecordings');
            copyIt.visible = !!text;
        };
        const toWords = words('Write down what was said', b => {
            b.sensitive = false;
            tell('Listening…');
            this._plainSound(file, wav => {
                const lines = [];
                let wrong = '';
                python('files/media.py', ['hear', wav], got => {
                    if (got.part !== undefined) tell(`Listening… ${Math.round(got.part * 100)}%`);
                    if (got.say) tell(got.say);
                    if (got.error) wrong = got.error;
                    for (const l of got.lines ?? []) lines.push(l[2]);
                }, () => {
                    GLib.unlink(wav);
                    b.sensitive = true;
                    if (!lines.length) {
                        tell(wrong.replace('this video', 'this recording') || 'No words were heard.');
                        return;
                    }
                    write(textFile, `${lines.join('\n')}\n`);
                    known();
                });
            });
        });
        const sum = words('Sum it up', b => {
            b.sensitive = false;
            tell('Claude is reading it…');
            ask('heard', {text}, (got, error) => {
                b.sensitive = true;
                tell(got?.text ?? error);
            });
        }, [], {tooltip_text: 'Claude gets the words, not the sound'});
        const copyIt = words('Copy', () => {
            copy(said.label);
            this.toast('Copied');
        });
        row.add_row(new Gtk.ListBoxRow({activatable: false, child: column([bar, said, box([toWords, sum, copyIt, new Gtk.Box({hexpand: true}), button('send-to-symbolic', 'Send to a phone or PC', () => aiw(['send', file])), button('folder-open-symbolic', 'Show it in its folder', () => show(file)), button('user-trash-symbolic', 'Move it to the trash', () => {
            media?.pause();
            if (trash(file)) this._list();
        })])], {spacing: 10, margin_top: 10, margin_bottom: 10, margin_start: 12, margin_end: 12})}));
        known();
        return row;
    }

    open(args) {
        const mode = ['photo', 'video', 'sound'].includes(args[0]) ? args[0] : this._opened ? null : 'photo';
        this._opened = true;
        if (!mode) return;
        if (this.modes[mode].active) this._go(mode);
        else this.modes[mode].active = true;
    }
}

start({id: 'org.aiworkspace.Camera', name: 'Camera', css: CSS, make: app => new Camera(app)});
