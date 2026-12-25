// Claude writes with you, in any app: a small card next to the cursor or the selected text (the floating buttons open
// it, 4lii's Taste › Writing). Fix, translate, shorter, kinder, explain, or your own words. Nothing in the app changes
// until you click "Put it in". Also: the words in a screenshot.

import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {ask} from './ai.js';
import {KEY_RIGHT, Popup, pasteText, pressKeys, putWords, readField} from './extras.js';
import {hint} from './hint.js';

const DOS = [
    ['fix', 'Fix', 'Spelling and grammar, also words typed with the wrong keyboard language'],
    ['translate', 'Translate', 'Persian to English, everything else to Persian'],
    ['shorter', 'Shorter', 'The same in fewer words'],
    ['kinder', 'Kinder', 'Warmer and more polite'],
    ['explain', 'Explain', 'What it means, in simple words'],
];

const MOST = 260;  // pixels of text before it scrolls

export class Writer {
    constructor(ext) {
        this._ext = ext;
    }

    // text: what was selected; editable: it can be put back in the app; at: {x, top, bottom}; start: do this at once;
    // whole: `text` is the whole field, and it is selected now; words: read the words of this picture first
    open({text = '', editable = false, at = null, start = null, whole = false, words = null}) {
        this.close();
        Object.assign(this, {_text: text, _said: '', _at: at, _editable: editable, _whole: whole, _done: false});
        const popup = this._popup = new Popup('aiw-writer', () => {
            this._popup = null;
            this._asking?.cancel();
            this._asking = null;
            // the whole field is still selected: the next letter would replace all of it
            if (this._whole && !this._done) pressKeys([KEY_RIGHT]);
        });
        const {card} = popup;
        const head = new St.BoxLayout({style_class: 'aiw-clip-head'});
        head.add_child(new St.Icon({gicon: this._ext.claudeIcon(), icon_size: 18, y_align: Clutter.ActorAlign.CENTER}));
        head.add_child(new St.Label({text: words ? 'Words in the picture' : text ? 'Your text' : 'Write with Claude',
            style_class: 'aiw-popup-title', x_expand: true, y_align: Clutter.ActorAlign.CENTER}));
        const close = new St.Button({style_class: 'aiw-popup-link', can_focus: true, accessible_name: 'Close',
            child: new St.Icon({icon_name: 'window-close-symbolic', icon_size: 14})});
        close.connect('clicked', () => this.close());
        head.add_child(hint(close, 'Close'));
        card.add_child(head);

        const entry = this._entry = new St.Entry({style_class: 'aiw-popup-entry', can_focus: true, x_expand: true,
            hint_text: text || words ? 'Or say what to do with it…' : 'What should Claude write?'});
        entry.clutter_text.connect('activate', () => {
            const wish = entry.text.trim();
            if (!wish) return;
            const on = this._text || this._said;
            this._ask('write', on ? {do: 'wish', wish, text: on} : {do: 'compose', wish}, null);
        });
        card.add_child(entry);

        this._dos = new St.BoxLayout({style_class: 'aiw-writer-dos'});
        for (const [id, name, about] of DOS) {
            const button = new St.Button({label: name, style_class: 'aiw-group-button', can_focus: true});
            button._do = id;
            button.connect('clicked', () => this._run(id));
            this._dos.add_child(hint(button, text || words ? about : `${about}: all you wrote here`));
        }
        card.add_child(this._dos);

        this._answer = new St.Label({style_class: 'aiw-writer-text', x_expand: true});
        this._answer.clutter_text.set({line_wrap: true, line_wrap_mode: Pango.WrapMode.WORD_CHAR, ellipsize: Pango.EllipsizeMode.NONE, selectable: true, reactive: true});
        const page = new St.BoxLayout({vertical: true});
        page.add_child(this._answer);
        this._scroll = new St.ScrollView({style_class: 'aiw-writer-page', hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC, overlay_scrollbars: true, visible: false});
        this._scroll.set_child(page);
        card.add_child(this._scroll);

        this._foot = new St.BoxLayout({style_class: 'aiw-clip-head', visible: false});
        const copy = new St.Button({label: 'Copy', style_class: 'aiw-group-button', can_focus: true});
        copy.connect('clicked', () => {
            St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, this._said);
            this.close();
        });
        this._put = new St.Button({label: 'Put it in', style_class: 'aiw-group-button aiw-writer-main', can_focus: true});
        this._put.connect('clicked', () => {
            this._done = true;
            const said = this._said;
            this.close();
            pasteText(said, {restore: true});
        });
        this._foot.add_child(new St.Widget({x_expand: true}));
        this._foot.add_child(copy);
        this._foot.add_child(hint(this._put, text ? 'In place of the selected text' : 'Where your cursor is'));
        card.add_child(this._foot);
        this._ext.trackEdge(card);
        popup.near(at);
        entry.grab_key_focus();
        if (words) this._ask('words', {path: words}, 'words');
        else if (start) this._run(start);
    }

    _run(id) {
        const text = this._text || this._said;
        if (text) {
            this._ask('write', {do: id, text}, id);
            return;
        }
        // nothing was selected: take all that is written in the field, then come back with it
        const at = this._at;
        this.close();
        readField(this._ext._clip, all => {
            if (all.trim()) {
                this._ext.openWriter({text: all, editable: true, at, start: id, whole: true});
            } else {
                this._ext.openWriter({editable: true, at});
                if (this._popup) this._show('Nothing is written here yet. Say what Claude should write.', false);
            }
        });
    }

    _ask(task, data, id) {
        this._asking?.cancel();
        for (const button of this._dos) {
            if (button._do === id) button.add_style_class_name('aiw-chosen');
            else button.remove_style_class_name('aiw-chosen');
        }
        this._show(task === 'words' ? 'Reading the picture…' : 'Claude is working on it…', false);
        this._asking = ask(task, data, (got, error) => {
            this._asking = null;
            if (!this._popup) return;
            if (got) this._said = got.text;
            if (got && task === 'words') this._text = got.text;
            // an explanation is for reading: it must not land in their letter
            this._put.visible = this._editable && id !== 'explain';
            this._show(got ? got.text : error, !!got);
        });
    }

    _show(text, ready) {
        putWords(this._answer, text);
        this._answer.opacity = ready ? 255 : 170;
        this._scroll.show();
        // a scroll view does not ask for the room its wrapped lines need
        const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        const [, width] = this._popup.card.get_preferred_width(-1);
        const [, height] = this._answer.get_preferred_height(width - 40 * scale);
        this._scroll.height = Math.min(MOST * scale, Math.ceil(height) + 4);
        this._scroll.vadjustment.value = 0;
        this._foot.visible = ready;
        this._popup.near(this._at);
    }

    close() { this._popup?.close(); }
}
