// Claude on the lock screen: a button at the bottom, a card, a short answer. Anyone can stand there, so this Claude gets
// only the words, the time and the weather: no files, no notifications, no memory, no tools (quick.py locked). What needs
// the PC waits in the panel until the person has unlocked it, and is sent only by them (extension.js _askAfterUnlock).
// The microphone is on only after a click here.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as Layout from 'resource:///org/gnome/shell/ui/layout.js';

import {ask} from './ai.js';
import {lastWeather} from './center.js';
import {hint} from './hint.js';
import {VoiceWave} from './wave.js';

const DATA = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace']);
const PROGRAMS = GLib.build_filenamev([DATA, 'app', 'assistant']);
const QUIET_S = 45;  // nobody uses the card: it closes, so that a password is not typed into it later
const MOST = 30;     // questions while locked: it is the person's Claude account

export class LockAsk {
    constructor(ext, dialog) {
        this._ext = ext;
        this._dialog = dialog;
        this._before = [];
        this._asked = 0;
        this._voice = ext._hasVoice() && !!GLib.find_program_in_path('parecord');

        const floor = this._floor = new St.Widget({layout_manager: new Clutter.BinLayout(), reactive: false});
        floor.add_constraint(new Layout.MonitorConstraint({primary: true}));
        dialog.add_child(floor);
        this._button = new St.Button({style_class: 'aiw-lock-ask', can_focus: false, x_expand: true, y_expand: true,
            x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.END, accessible_name: 'Ask Claude'});
        const face = new St.BoxLayout({style_class: 'aiw-lock-ask-face'});
        face.add_child(new St.Icon({gicon: ext.claudeIcon(), icon_size: 18, y_align: Clutter.ActorAlign.CENTER}));
        face.add_child(new St.Label({text: 'Ask Claude', y_align: Clutter.ActorAlign.CENTER}));
        this._button.set_child(face);
        this._button.connect('clicked', () => this.open());
        floor.add_child(this._button);

        // the password page takes its place
        this._pageId = dialog._adjustment.connect('notify::value', () => this._page());
        if (dialog._notificationsBox) dialog._notificationsBox.translation_y = -96 * St.ThemeContext.get_for_stage(global.stage).scale_factor;  // above the button
        this._page();
    }

    _page() {
        const away = Math.min(1, this._dialog._adjustment.value);
        if (away > 0 && this._card) this.close();
        this._button.visible = away < 1 && !this._card;
        this._button.opacity = Math.round(255 * (1 - away));
    }

    open() {
        if (this._card) return;
        const card = this._card = new St.BoxLayout({vertical: true, reactive: true, style_class: 'aiw-lock-card',
            x_expand: true, y_expand: true, x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.END});
        // a click or a key here is not for the password page behind it
        for (const signal of ['button-press-event', 'button-release-event', 'touch-event', 'scroll-event'])
            card.connect(signal, () => Clutter.EVENT_STOP);
        card.connect('key-press-event', (_a, event) => {
            if (event.get_key_symbol() === Clutter.KEY_Escape) this.close();
            return Clutter.EVENT_STOP;
        });

        const head = new St.BoxLayout({style_class: 'aiw-lock-card-head'});
        head.add_child(new St.Icon({gicon: this._ext.claudeIcon(), icon_size: 18, y_align: Clutter.ActorAlign.CENTER}));
        head.add_child(new St.Label({text: 'Claude', style_class: 'aiw-lock-card-title', x_expand: true, y_align: Clutter.ActorAlign.CENTER}));
        head.add_child(this._round('window-close-symbolic', 'Close', () => this.close()));
        card.add_child(head);

        this._question = this._words('aiw-lock-card-question');
        this._answer = this._words('aiw-lock-card-answer');
        this._answer.text = this._voice ? 'I’m listening.' : 'What do you want to know?';
        this._answer.visible = true;
        this._wave = new VoiceWave(() => (this._hearing ? this._hearStop() : this._listen()));
        hint(this._wave.actor, 'Start or stop talking');
        card.add_child(this._wave.actor);
        this._after = new St.Button({style_class: 'aiw-lock-after', label: 'Unlock and ask', visible: false, x_align: Clutter.ActorAlign.START});
        this._after.connect('clicked', () => {
            this._ext.afterUnlock = this._last;
            this._dialog._showPrompt();
        });
        hint(this._after, 'After your password it waits in Claude’s panel; you send it');
        card.add_child(this._after);

        this._row = new St.BoxLayout({style_class: 'aiw-lock-card-row'});
        this._entry = new St.Entry({style_class: 'aiw-lock-card-entry', hint_text: 'Ask anything. Not your password.', can_focus: true, x_expand: true});
        this._entry.clutter_text.connect('activate', () => this._send(this._entry.get_text(), false));
        this._entry.clutter_text.connect('text-changed', () => this._awake());
        this._row.add_child(this._entry);
        this._row.add_child(this._round('go-up-symbolic', 'Ask', () => this._send(this._entry.get_text(), false)));
        card.add_child(this._row);
        if (this._voice) {
            this._keys = this._round('input-keyboard-symbolic', 'Type instead', () => this._type(!this._row.visible));
            head.insert_child_at_index(this._keys, 2);
        }
        this._floor.add_child(card);
        this._page();
        // notifications and GNOME's hint have the same place
        this._behind(false);
        this._type(!this._voice);
        if (this._voice) this._listen();
        this._awake();
    }

    _behind(show) {  // GNOME itself changes the hint's opacity and whether the notifications are visible
        if (this._dialog._notificationsBox) this._dialog._notificationsBox.opacity = show ? 255 : 0;
        if (this._dialog._clock._hint) this._dialog._clock._hint.visible = show;
    }

    _round(icon_name, name, run) {
        const button = new St.Button({style_class: 'aiw-lock-round', can_focus: true, accessible_name: name, y_align: Clutter.ActorAlign.CENTER,
            child: new St.Icon({icon_name, icon_size: 16})});
        button.connect('clicked', () => run());
        return hint(button, name);
    }

    _words(style_class) {
        const label = new St.Label({style_class, visible: false, x_expand: true});
        label.clutter_text.set({line_wrap: true, line_wrap_mode: Pango.WrapMode.WORD_CHAR, ellipsize: Pango.EllipsizeMode.NONE});
        // the card is laid out as if there was endless room: the height for its real width
        label.connect('notify::text', () => {
            if (!label.get_stage()) return;  // the first, short text
            label.height = -1;
            label.height = label.get_preferred_height(label.get_preferred_width(-1)[1])[1];
        });
        this._card.add_child(label);
        return label;
    }

    _type(on) {
        this._row.visible = on;
        this._wave.actor.visible = !on;
        if (on) {
            this._quiet();
            this._entry.grab_key_focus();
            if (!this._last) this._answer.text = 'What do you want to know?';
        } else {
            this._dialog.grab_key_focus();  // a password typed now goes to the password page
        }
    }

    _awake() {
        if (this._sleep) GLib.source_remove(this._sleep);
        this._sleep = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, QUIET_S, () => {
            this._sleep = 0;
            if (this._asking || this._hearing || this._talk) this._awake();
            else this.close();
            return GLib.SOURCE_REMOVE;
        });
    }

    // ---- the microphone: one question (hear.py), offline
    _listen() {
        if (this._hearing || this._asking) return;
        this._quiet();
        this._awake();
        let proc;
        try {
            proc = this._hearing = Gio.Subprocess.new(['python3', GLib.build_filenamev([PROGRAMS, 'hear.py'])],
                Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_PIPE);
        } catch (e) {
            console.error(`AI Workspace: lock screen: ${e.message}`);
            this._type(true);
            return;
        }
        this._answer.text = 'I’m listening.';
        this._wave.setMode('listening');
        this._wave.start();
        const lines = new Gio.DataInputStream({base_stream: proc.get_stdout_pipe()});
        const next = () => lines.read_line_async(GLib.PRIORITY_DEFAULT, null, (_s, res) => {
            let line = null;
            try {
                [line] = lines.read_line_finish_utf8(res);
            } catch {}
            if (this._hearing !== proc) return;
            if (line === null) {
                this._hearing = null;
                this._still();
                return;
            }
            let got = {};
            try {
                got = JSON.parse(line);
            } catch {}
            if (got.type === 'level') this._wave.setLevel(got.value);
            else if (got.type === 'state' && got.state === 'transcribing') this._wave.setMode('thinking');
            else if (got.type === 'heard' || got.type === 'error') {
                this._hearing = null;
                this._still();
                if (got.text && got.type === 'heard') this._send(got.text, true);
                else this._answer.text = got.text || 'I didn’t hear anything. Click the bars to try again.';
                return;
            }
            next();
        });
        next();
    }

    _hearStop() {  // use what was said so far
        try {
            this._hearing?.get_stdin_pipe().write_all('stop\n', null);
        } catch {}
    }

    _still() {
        this._wave?.setMode('idle');
        this._wave?.stop();
    }

    _quiet() {  // no microphone and no voice
        this._hearing?.send_signal(15);
        this._hearing = null;
        this._talk?.send_signal(15);
        this._talk = null;
        this._still();
    }

    _send(words, spoken) {
        const question = words.trim().slice(0, 500);
        if (!question || this._asking) return;
        this._quiet();
        this._entry.set_text('');
        this._last = question;
        this._after.hide();
        this._question.text = question;
        this._question.show();
        this._awake();
        if (++this._asked > MOST) {
            this._answer.text = 'That is enough for a locked screen. Unlock the PC to go on.';
            this._after.show();
            return;
        }
        this._answer.text = 'Thinking…';
        this._wave.setMode('thinking');
        this._wave.start();
        const w = lastWeather();
        this._asking = ask('locked', {question, before: this._before, now: GLib.DateTime.new_now_local().format('%A %-d %B %Y, %H:%M'),
            weather: w ? `${w.city} ${Math.round(w.temp)}°C, ${w.words}, ${Math.round(w.low)}° to ${Math.round(w.high)}° today` : ''}, (got, error) => {
            this._asking = null;
            this._still();
            this._awake();
            this._answer.text = got?.say ?? error;
            this._after.visible = !!got?.after;
            if (!got) return;
            this._before = [...this._before, {question, answer: got.say}].slice(-3);
            if (spoken && this._ext.conf.speak === 'on') this._say(got.say);
        });
    }

    _say(text) {
        try {
            const proc = this._talk = Gio.Subprocess.new(['python3', GLib.build_filenamev([PROGRAMS, 'say.py'])], Gio.SubprocessFlags.STDIN_PIPE);
            this._wave.setMode('speaking');
            this._wave.start();
            proc.communicate_utf8_async(text, null, () => {
                if (this._talk !== proc) return;
                this._talk = null;
                this._still();
            });
        } catch (e) {
            console.error(`AI Workspace: lock screen: ${e.message}`);
        }
    }

    close() {
        const card = this._card;
        if (!card) return;
        this._card = null;
        if (this._sleep) GLib.source_remove(this._sleep);
        this._sleep = 0;
        this._asking?.cancel();
        this._asking = null;
        this._quiet();
        this._wave = null;
        this._before = [];
        this._last = '';
        card.destroy();
        this._behind(true);
        if (this._dialog._adjustment.value === 0) this._dialog.grab_key_focus();
        this._page();
    }

    destroy() {
        if (!this._floor) return;
        this.close();
        this._dialog._adjustment.disconnect(this._pageId);
        if (this._dialog._notificationsBox) this._dialog._notificationsBox.translation_y = 0;
        this._floor.destroy();
        this._floor = null;
    }
}
