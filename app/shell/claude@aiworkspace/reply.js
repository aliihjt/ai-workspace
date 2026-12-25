// Ready replies: you select a message somebody sent you, Claude writes three answers from your own notes (~/AI/shop.md, Settings › Tools),
// you pick one, click where you write, and one button puts it there. Nothing is sent by itself.

import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {ask} from './ai.js';
import {Popup, pasteText, putWords} from './extras.js';
import {hint} from './hint.js';

const WAIT_S = 600;  // so long the button waits for a text field

export class Replies {
    constructor(ext) {
        this._ext = ext;
        this._ready = null;
    }

    // the picked answer, while its button should come
    get ready() { return this._ready && Date.now() / 1000 - this._ready.at < WAIT_S ? this._ready.text : null; }

    put() {
        const text = this.ready;
        this._ready = null;
        if (text) pasteText(text, {restore: true});
    }

    open(text, at = null, editable = false) {
        this.close();
        const popup = this._popup = new Popup('aiw-writer', () => {
            this._popup = null;
            this._asking?.cancel();
            this._asking = null;
        });
        const {card} = popup, head = new St.BoxLayout({style_class: 'aiw-clip-head'});
        head.add_child(new St.Icon({gicon: this._ext.claudeIcon(), icon_size: 18, y_align: Clutter.ActorAlign.CENTER}));
        head.add_child(new St.Label({text: 'Your answer', style_class: 'aiw-popup-title', x_expand: true, y_align: Clutter.ActorAlign.CENTER}));
        const small = (icon_name, words, run) => {
            const b = new St.Button({style_class: 'aiw-popup-link', can_focus: true, accessible_name: words, child: new St.Icon({icon_name, icon_size: 14})});
            b.connect('clicked', run);
            head.add_child(hint(b, words));
        };
        small('document-edit-symbolic', 'Your prices, times and rules: Claude answers from them', () => {
            this.close();
            this._ext.openHome('tools', 'shop');
        });
        small('window-close-symbolic', 'Close', () => this.close());
        card.add_child(head);
        const said = this._label('Claude reads the message…');
        card.add_child(said);
        this._ext.trackEdge(card);
        popup.near(at);
        this._asking = ask('reply', {text}, (got, error) => {
            this._asking = null;
            if (!this._popup) return;
            if (!got) {
                said.text = error;
                popup.near(at);
                return;
            }
            said.text = got.notes ? 'Click one, then click where you write.' : 'Click one, then click where you write. With your prices and rules in Settings › Tools they get better.';
            for (const way of got.ways) {
                const words = this._label('');
                putWords(words, way);
                const b = new St.Button({style_class: 'aiw-reply', can_focus: true, x_expand: true, child: words, accessible_name: way});
                b.connect('clicked', () => {
                    this.close();
                    St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, way);
                    if (editable) pasteText(way, {restore: true});
                    else this._ready = {text: way, at: Date.now() / 1000};
                });
                card.add_child(b);
            }
            popup.near(at);
        });
    }

    _label(text) {
        const label = new St.Label({text, style_class: 'aiw-writer-text', x_expand: true});
        label.clutter_text.set({line_wrap: true, line_wrap_mode: Pango.WrapMode.WORD_CHAR, ellipsize: Pango.EllipsizeMode.NONE});
        return label;
    }

    close() { this._popup?.close(); }
    destroy() { this.close(); }
}
