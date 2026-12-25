// Voice typing (Windows+H): speak, and your words are typed where the cursor is, in any app. Heard on this PC
// only (the assistant's offline Whisper, like "Hey Claude"). The words go in through the clipboard and Ctrl+V,
// so Persian works in every app and keyboard layout; what was on the clipboard before is put back afterwards.
// A small pill at the bottom shows it is listening; it never takes the keyboard from the app you type in.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {pasteText} from './extras.js';
import {hint} from './hint.js';

export class Dictation {
    constructor(ext) {
        this._ext = ext;
        this.state = null;  // starting, listening, transcribing, done
        this._timers = new Set();
    }

    get active() { return !!this._pill; }

    // Windows+H: start; pressed again while listening: finish now (it also finishes when you stop talking)
    toggle() {
        if (!this._pill) this.start();
        else if (this.state === 'listening' || this.state === 'starting') this._ext._send({type: 'stop'});
    }

    start() {
        if (this._pill) return;
        this._build();
        this.state = 'starting';
        this._say('Listening… speak now');
        this._ext._send({type: 'dictate'});
        this._later(75000, () => this.close());  // nothing came back: don't stay on screen
    }

    cancel() {
        if (!this._pill) return;
        this._ext._send({type: 'quiet'});
        this.close();
    }

    // from the assistant: dictation {state, text} or {level}
    update(msg) {
        if (!this._pill) return;
        if ('level' in msg) {
            this._meter(msg.level);
            return;
        }
        switch (msg.state) {
        case 'listening':
            this.state = 'listening';
            this._say('Listening… speak now');
            break;
        case 'transcribing':
            this.state = 'transcribing';
            this._meter(0);
            this._say('Writing it down…');
            break;
        case 'error':
            this.state = 'done';
            this._say(msg.text || 'Voice typing didn’t work.');
            this._later(3500, () => this.close());
            break;
        case 'idle':
            if (this.state !== 'done') this.close();  // cancelled
            break;
        }
    }

    // from the assistant: what was said
    typed(text) {
        if (!this._pill) return;
        this.state = 'done';
        this._meter(0);
        if (!text) {
            this._say('I didn’t hear anything.');
            this._later(1600, () => this.close());
            return;
        }
        pasteText(`${text} `, {restore: true});
        this._say(`✓  ${text.length > 60 ? `${text.slice(0, 57)}…` : text}`);
        this._later(1400, () => this.close());
    }

    close() {
        this._timers.forEach(id => GLib.source_remove(id));
        this._timers.clear();
        this._pill?.destroy();
        this._pill = null;
        this.state = null;
    }

    _later(ms, run) {
        const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
            this._timers.delete(id);
            run();
            return GLib.SOURCE_REMOVE;
        });
        this._timers.add(id);
    }

    _build() {
        const pill = new St.BoxLayout({style_class: 'aiw-dictation', reactive: true});
        const mic = new St.Icon({icon_name: 'audio-input-microphone-symbolic', icon_size: 18,
            style_class: 'aiw-dictation-mic', y_align: Clutter.ActorAlign.CENTER});
        const words = new St.BoxLayout({vertical: true, y_align: Clutter.ActorAlign.CENTER});
        this._label = new St.Label({style_class: 'aiw-dictation-text'});
        words.add_child(this._label);
        this._hint = new St.Label({style_class: 'aiw-dictation-hint', text: 'Persian or English. Stops when you stop talking.'});
        words.add_child(this._hint);
        const meter = new St.Widget({style_class: 'aiw-dictation-meter', y_align: Clutter.ActorAlign.CENTER});
        this._level = new St.Widget({style_class: 'aiw-dictation-level', width: 4, height: 6});
        meter.add_child(this._level);
        const close = new St.Button({style_class: 'aiw-dictation-close', can_focus: false, accessible_name: 'Cancel',
            child: new St.Icon({icon_name: 'window-close-symbolic', icon_size: 14}), y_align: Clutter.ActorAlign.CENTER});
        close.connect('clicked', () => this.cancel());
        hint(close, 'Cancel: nothing is typed');
        const done = new St.Button({style_class: 'aiw-dictation-close', can_focus: false, accessible_name: 'Done',
            child: new St.Icon({icon_name: 'object-select-symbolic', icon_size: 14}), y_align: Clutter.ActorAlign.CENTER});
        done.connect('clicked', () => this.toggle());
        hint(done, 'Done: type what I said');
        pill.add_child(mic);
        pill.add_child(words);
        pill.add_child(meter);
        pill.add_child(done);
        pill.add_child(close);
        Main.layoutManager.addTopChrome(pill);
        this._pill = pill;
        this._ext.trackEdge(pill);
        this._place();
    }

    _place() {
        const m = Main.layoutManager.primaryMonitor;
        if (!m || !this._pill) return;
        const [, w] = this._pill.get_preferred_width(-1);
        const [, h] = this._pill.get_preferred_height(w);
        const x = Math.round(m.x + (m.width - w) / 2), y = Math.round(m.y + m.height - h - 96);
        this._pill.set_position(x, this._ext._part_screenkeys?.clear(x, y, w, h) ?? y);
    }

    _say(text) {
        if (!this._label) return;
        this._label.text = text;
        this._hint.visible = this.state === 'starting' || this.state === 'listening';
        this._place();
    }

    _meter(level) {
        if (this._level) this._level.width = Math.round(4 + Math.min(1, level) * 52);
    }
}
