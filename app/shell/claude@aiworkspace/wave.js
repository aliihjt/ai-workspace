// Bars that follow the voice (the panel, and the card on the lock screen).

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import St from 'gi://St';

export class VoiceWave {
    static BARS = 11;

    constructor(onClick) {
        this.actor = new St.Button({style_class: 'aiw-wave', can_focus: true, x_expand: true,
            x_align: Clutter.ActorAlign.CENTER, accessible_name: 'Talk'});
        const box = new St.BoxLayout({style_class: 'aiw-wave-bars', y_align: Clutter.ActorAlign.CENTER});
        this._bars = [];
        for (let i = 0; i < VoiceWave.BARS; i++) {
            const bar = new St.Widget({style_class: 'aiw-wave-bar', y_align: Clutter.ActorAlign.CENTER, height: 6});
            box.add_child(bar);
            this._bars.push({actor: bar, height: 6});
        }
        this.actor.set_child(box);
        this.actor.connect('clicked', () => onClick());
        this.mode = 'idle';
        this._level = 0;
        this._t = 0;
        this.actor.connect('destroy', () => this.stop());
    }

    setMode(mode) {
        this.mode = mode;
        if (mode !== 'listening') this._level = 0;
    }

    setLevel(value) {
        this._level = Math.max(this._level * 0.6, value);
    }

    start() {
        if (this._timer) return;
        this._timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 40, () => {
            this._tick();
            return GLib.SOURCE_CONTINUE;
        });
    }

    stop() {
        if (this._timer) GLib.source_remove(this._timer);
        this._timer = 0;
    }

    _tick() {
        if (!this.actor.mapped) return;  // hidden (typing mode): nothing to move
        this._t += 0.04;
        const t = this._t;
        const n = VoiceWave.BARS;
        this._level *= 0.92;
        this._bars.forEach((bar, i) => {
            const middle = Math.exp(-(((i - (n - 1) / 2) / (n / 3.2)) ** 2));  // taller in the middle
            let target = 6;
            if (this.mode === 'listening')
                target = 6 + (6 + this._level * 46) * middle * (0.65 + 0.35 * Math.sin(t * 9 + i * 0.9));
            else if (this.mode === 'thinking')
                target = 6 + 16 * middle * (0.5 + 0.5 * Math.sin(t * 6 - i * 0.75));
            else if (this.mode === 'speaking')
                target = 6 + 34 * middle * (0.5 + 0.5 * Math.sin(t * 10 + i * 1.3)) * (0.55 + 0.45 * Math.sin(t * 3.1 + i));
            else
                target = 6 + 3 * middle * (0.5 + 0.5 * Math.sin(t * 2 + i * 0.6));
            bar.height += (target - bar.height) * 0.35;
            const px = Math.round(bar.height);
            if (bar.actor.height !== px) bar.actor.height = px;
        });
    }
}
