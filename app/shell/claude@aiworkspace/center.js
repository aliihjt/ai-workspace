// The notification center: GNOME's own clock menu with widgets (weather, battery, the Persian date) and
// notifications grouped by app. Nothing is replaced: the widgets are added to the calendar's column, and a
// group is GNOME's own messages, folded.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Pango from 'gi://Pango';
import Soup from 'gi://Soup?version=3.0';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {ask} from './ai.js';
import {hint} from './hint.js';

const DATA = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace']);
const CITY_FILE = GLib.build_filenamev([DATA, 'weather-city']);       // the city typed in Settings; else the time zone's
const CACHE = GLib.build_filenamev([DATA, 'weather.json']);           // the last weather, also for the lock screen
const FRESH_S = 30 * 60, STALE_S = 6 * 3600;

const readText = path => {
    try {
        const [ok, bytes] = GLib.file_get_contents(path);
        return ok ? new TextDecoder().decode(bytes).trim() : '';
    } catch {
        return '';
    }
};

// "3 Dey 1405": the Persian calendar, written in English like the rest of the screen
export function persianDate(date = new Date()) {
    try {
        const parts = new Intl.DateTimeFormat('en-u-ca-persian-nu-latn', {day: 'numeric', month: 'long', year: 'numeric'})
            .formatToParts(date);
        const get = type => parts.find(p => p.type === type)?.value ?? '';
        return `${get('day')} ${get('month')} ${get('year')}`.trim();
    } catch {
        return '';
    }
}

export function weatherCity() {
    const typed = readText(CITY_FILE);
    if (typed) return typed;
    const zone = GLib.TimeZone.new_local().get_identifier() ?? '';  // Asia/Tehran → Tehran
    return zone.includes('/') && !zone.startsWith('Etc/') ? zone.split('/').pop().replace(/_/g, ' ') : '';
}

// the last weather, if it is not too old to show
export function lastWeather() {
    try {
        const w = JSON.parse(readText(CACHE));
        return Date.now() / 1000 - w.time < STALE_S && w.asked === weatherCity() ? w : null;
    } catch {
        return null;
    }
}

// WMO weather codes (Open-Meteo) → [words, icon]
function wmo(code, day = true) {
    if (code <= 1) return ['Clear', day ? 'weather-clear-symbolic' : 'weather-clear-night-symbolic'];
    if (code === 2) return ['Partly cloudy', day ? 'weather-few-clouds-symbolic' : 'weather-few-clouds-night-symbolic'];
    if (code === 3) return ['Cloudy', 'weather-overcast-symbolic'];
    if (code <= 48) return ['Fog', 'weather-fog-symbolic'];
    if (code <= 57) return ['Drizzle', 'weather-showers-scattered-symbolic'];
    if (code <= 67) return ['Rain', 'weather-showers-symbolic'];
    if (code <= 77) return ['Snow', 'weather-snow-symbolic'];
    if (code <= 82) return ['Showers', 'weather-showers-symbolic'];
    if (code <= 86) return ['Snow showers', 'weather-snow-symbolic'];
    return ['Storm', 'weather-storm-symbolic'];
}

function fromWords(text) {
    const t = text.toLowerCase();
    if (/thunder|storm/.test(t)) return 'weather-storm-symbolic';
    if (/snow|sleet|ice|blizzard/.test(t)) return 'weather-snow-symbolic';
    if (/rain|drizzle|shower/.test(t)) return 'weather-showers-symbolic';
    if (/fog|mist|haze|smoke/.test(t)) return 'weather-fog-symbolic';
    if (/partly/.test(t)) return 'weather-few-clouds-symbolic';
    if (/cloud|overcast/.test(t)) return 'weather-overcast-symbolic';
    return 'weather-clear-symbolic';
}

// Weather for one city, from Open-Meteo (wttr.in when that can't be reached). Only the city's name is sent.
class Weather {
    constructor(changed) {
        this._changed = changed;
        this._cancel = new Gio.Cancellable();
        this._session = new Soup.Session({timeout: 12, user_agent: 'Mozilla/5.0'});
        this._tried = 0;
    }

    refresh(force = false) {
        const now = Date.now() / 1000;
        const last = lastWeather();
        if (!force && ((last && now - last.time < FRESH_S) || now - this._tried < 120)) return;
        const city = weatherCity();
        if (!city) return;
        this._tried = now;
        this._load(city).catch(e => {
            if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                console.log(`AI Workspace: no weather now: ${e.message}`);
        });
    }

    _get(url) {
        return new Promise((resolve, reject) => {
            const msg = Soup.Message.new('GET', url);
            this._session.send_and_read_async(msg, GLib.PRIORITY_DEFAULT_IDLE, this._cancel, (s, res) => {
                try {
                    const bytes = s.send_and_read_finish(res);
                    if (msg.status_code !== 200) throw new Error(`${msg.get_uri().get_host()} said ${msg.status_code}`);
                    resolve(JSON.parse(new TextDecoder().decode(bytes.get_data())));
                } catch (e) {
                    reject(e);
                }
            });
        });
    }

    async _load(city) {
        const name = GLib.uri_escape_string(city, null, false);
        let w;
        try {
            const place = (await this._get(`https://geocoding-api.open-meteo.com/v1/search?count=1&name=${name}`)).results?.[0];
            if (!place) throw new Error(`no city called ${city}`);
            const d = await this._get(`https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${
                place.longitude}&current=temperature_2m,weather_code,is_day&daily=temperature_2m_max,temperature_2m_min` +
                '&timezone=auto&forecast_days=1');
            const [words, icon] = wmo(d.current.weather_code, d.current.is_day !== 0);
            w = {city: place.name, temp: d.current.temperature_2m, words, icon,
                high: d.daily.temperature_2m_max[0], low: d.daily.temperature_2m_min[0],
                lat: place.latitude, lon: place.longitude};
        } catch (e) {
            if (e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED)) throw e;
            const d = await this._get(`https://wttr.in/${name}?format=j1`);
            const c = d.current_condition[0], today = d.weather[0];
            const words = c.weatherDesc[0].value.trim();
            w = {city, temp: Number(c.temp_C), words, icon: fromWords(words), high: Number(today.maxtempC), low: Number(today.mintempC),
                lat: Number(d.nearest_area?.[0]?.latitude), lon: Number(d.nearest_area?.[0]?.longitude)};
        }
        w.time = Math.round(Date.now() / 1000);
        w.asked = city;
        GLib.file_set_contents(CACHE, JSON.stringify(w));
        this._changed?.();
    }

    destroy() {
        this._changed = null;
        this._cancel.cancel();
    }
}

// the battery, as the system's power service sees it (null on a PC without one)
export class Battery {
    constructor(changed) {
        this._cancel = new Gio.Cancellable();
        Gio.DBusProxy.new_for_bus(Gio.BusType.SYSTEM, Gio.DBusProxyFlags.DO_NOT_AUTO_START, null, 'org.freedesktop.UPower',
            '/org/freedesktop/UPower/devices/DisplayDevice', 'org.freedesktop.UPower.Device', this._cancel, (_s, res) => {
                try {
                    this._proxy = Gio.DBusProxy.new_for_bus_finish(res);
                } catch {
                    return;
                }
                this._id = this._proxy.connect('g-properties-changed', () => changed());
                changed();
            });
    }

    get state() {
        const get = name => this._proxy?.get_cached_property(name)?.deep_unpack();
        if (!get('IsPresent')) return null;
        const charging = [1, 4, 5].includes(get('State'));  // charging, full, waiting to charge
        const left = get('State') === 1 ? get('TimeToFull') : get('TimeToEmpty');
        const h = Math.floor((left ?? 0) / 3600), m = Math.round((left ?? 0) % 3600 / 60);
        const time = left > 60 ? (h ? `${h} h ${m} min` : `${m} min`) : '';
        const percent = Math.round(get('Percentage') ?? 0);
        const step = Math.floor(percent / 10) * 10;
        return {
            percent, charging,
            icon: percent === 100 && charging ? 'battery-level-100-charged-symbolic'
                : `battery-level-${step}${charging ? '-charging' : ''}-symbolic`,
            words: get('State') === 4 ? 'Full' : charging ? (time ? `Full in ${time}` : 'Charging') : (time ? `${time} left` : 'Battery'),
        };
    }

    destroy() {
        this._cancel.cancel();
        if (this._id) this._proxy.disconnect(this._id);
        this._id = 0;
        this._proxy = null;
    }
}

export class NotificationCenter {
    constructor(ext) {
        this._ext = ext;
        const dm = Main.panel.statusArea.dateMenu;
        const column = dm?._calendar?.get_parent();
        this._section = dm?._messageList?._notificationSection;
        if (!column || !this._section) return;  // another desktop changed the clock menu: leave it alone
        this._dm = dm;
        this._open = new Set();     // the apps whose group is unfolded
        this._groups = new Map();   // message → its "more" row
        this._later = 0;

        this._buildWidgets(column);
        dm.menu.actor.add_style_class_name('aiw-center');
        this._weather = new Weather(() => this._syncWidgets());
        this._battery = new Battery(() => this._syncWidgets());
        this._menuId = dm.menu.connect('open-state-changed', (_m, open) => {
            if (open) {
                this._weather.refresh();
                this._syncWidgets();
            } else {
                this._open.clear();
                this._regroup();
            }
        });
        const list = this._section._list;
        this._listIds = ['child-added', 'child-removed'].map(signal => list.connect(signal, () => this._regroup()));
        this._startTimer = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, 15, () => {
            this._startTimer = 0;
            this._weather.refresh();
            return GLib.SOURCE_REMOVE;
        });
        this._buildClaude();
        this._syncWidgets();
        this._regroup();
    }

    // ---- Claude: "Brief me" above the notifications, "Sum up" for one app; asked only by a click
    get _ai() { return this._ext.canAI('aicenter') && this._ext.canAI('notifications'); }

    _buildClaude() {
        const list = this._dm._messageList;
        const box = list?._scrollView?.get_parent();
        if (!box) return;
        this._claude = new St.BoxLayout({style_class: 'aiw-brief', vertical: true, x_expand: true});
        const row = new St.BoxLayout({style_class: 'aiw-brief-row'});
        row.add_child(new St.Icon({gicon: this._ext.claudeIcon(), style_class: 'aiw-brief-icon', y_align: Clutter.ActorAlign.CENTER}));
        this._claudeTitle = new St.Label({text: 'Claude', style_class: 'aiw-brief-title', x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        this._claudeMain = new St.Button({label: 'Brief me', style_class: 'aiw-group-button', can_focus: true});
        this._claudeMore = new St.Button({label: 'Ask more', style_class: 'aiw-group-button', can_focus: true, visible: false});
        this._claudeClose = new St.Button({style_class: 'aiw-group-button', can_focus: true, visible: false, accessible_name: 'Close',
            child: new St.Icon({icon_name: 'window-close-symbolic', icon_size: 12})});
        for (const part of [this._claudeTitle, this._claudeMore, this._claudeMain, this._claudeClose]) row.add_child(part);
        this._claudeText = new St.Label({style_class: 'aiw-brief-text', visible: false, x_expand: true});
        this._claudeText.clutter_text.line_wrap = true;
        this._claudeText.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
        this._claudeText.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
        this._claude.add_child(row);
        this._claude.add_child(this._claudeText);
        box.insert_child_at_index(this._claude, 0);
        hint(this._claudeMain, 'Claude sums up everything waiting for you');
        hint(this._claudeMore, 'Ask Claude something about this');
        hint(this._claudeClose, 'Close the answer');
        this._claudeMain.connect('clicked', () => this.brief());
        this._claudeClose.connect('clicked', () => this._forgetAnswer());
        this._claudeMore.connect('clicked', () => {
            this._dm.menu.close();
            this._ext.askAbout('clip', this._claudeText.text);
        });
        this.syncAI();
    }

    syncAI() {
        if (!this._claude) return;
        this._claude.visible = this._ai;
        if (!this._ai) this._forgetAnswer();
        for (const row of this._groups.values()) row._sum.visible = this._ai;
    }

    _forgetAnswer() {
        this._asking?.cancel();
        this._asking = null;
        this._say('Claude', '', false);
    }

    _say(title, text, answered) {
        if (!this._claude) return;
        this._claudeTitle.text = title;
        this._claudeText.text = text;
        this._claudeText.visible = !!text;
        this._claudeClose.visible = !!text;
        this._claudeMore.visible = answered;
        this._claudeMain.reactive = !this._asking;
        this._claudeMain.opacity = this._asking ? 120 : 255;
    }

    brief(app = null) {
        if (!this._ai || this._asking) return;
        const items = this._ext.waitingNotifications().filter(n => !app || n.app === app);
        const w = lastWeather(), b = this._battery?.state;
        const title = app ?? 'Your briefing';
        this._asking = ask(app ? 'app' : 'brief', {
            items, now: GLib.DateTime.new_now_local().format('%A %-d %B, %H:%M'),
            weather: w && `${w.city} ${Math.round(w.temp)}°, ${w.words}, ${Math.round(w.low)}° to ${Math.round(w.high)}° today`,
            battery: b && `${b.percent}%, ${b.words}`,
        }, (answer, error) => {
            this._asking = null;
            this._say(title, answer?.text ?? error, !!answer);
        });
        this._say(title, 'Reading…', false);
    }

    refreshWeather() {
        this._weather?.refresh(true);
        this._syncWidgets();
    }

    _tile(onClick) {
        const icon = new St.Icon({style_class: 'aiw-widget-icon', y_align: Clutter.ActorAlign.CENTER});
        const big = new St.Label({style_class: 'aiw-widget-big'});
        const small = new St.Label({style_class: 'aiw-widget-small'});
        const text = new St.BoxLayout({vertical: true, y_align: Clutter.ActorAlign.CENTER, x_expand: true});
        text.add_child(big);
        text.add_child(small);
        const box = new St.BoxLayout({style_class: 'aiw-widget-row'});
        box.add_child(icon);
        box.add_child(text);
        const tile = new St.Button({style_class: 'aiw-widget', child: box, x_expand: true, can_focus: true, visible: false});
        tile.connect('clicked', () => {
            this._dm.menu.close();
            onClick();
        });
        return Object.assign(tile, {_icon: icon, _big: big, _small: small});
    }

    _buildWidgets(column) {
        this._widgets = new St.BoxLayout({style_class: 'aiw-widgets', vertical: true, x_expand: true});
        this._persian = new St.Label({style_class: 'aiw-widget-persian'});
        this._weatherTile = this._tile(() => this._ext.openTaste('desktop'));
        this._batteryTile = this._tile(() => this._ext.spawn(['gnome-control-center', 'power']));
        const row = new St.BoxLayout({style_class: 'aiw-widget-tiles', vertical: true, x_expand: true});
        row.add_child(this._weatherTile);
        row.add_child(this._batteryTile);
        this._widgets.add_child(this._persian);
        this._widgets.add_child(row);
        column.insert_child_above(this._widgets, this._dm._calendar);
    }

    _set(tile, icon, big, small) {
        tile._icon.icon_name = icon;
        if (tile._big.text !== big) tile._big.text = big;
        if (tile._small.text !== small) tile._small.text = small;
        tile.accessible_name = `${big} ${small}`;
        tile.visible = true;
    }

    _syncWidgets() {
        if (!this._widgets) return;
        this._persian.text = persianDate();
        this._persian.visible = this._ext.conf.persiancal !== 'on';  // the Persian month says it already
        const w = lastWeather();
        if (w) this._set(this._weatherTile, w.icon, `${Math.round(w.temp)}°  ${w.city}`, `${w.words}  ${Math.round(w.low)}° – ${Math.round(w.high)}°`);
        else this._weatherTile.hide();
        const b = this._battery?.state;
        if (b) this._set(this._batteryTile, b.icon, `${b.percent}%`, b.words);
        else this._batteryTile.hide();
        if (w) this._dm._weatherItem?.hide();  // not the weather twice
    }

    // messages of one app stay together, newest on top; from the second on they are folded behind "2 more"
    _regroup() {
        if (this._later) return;
        this._later = global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, () => {
            this._later = 0;
            this._fold();
            return GLib.SOURCE_REMOVE;
        });
    }

    _items() {
        return this._section._list.get_children().filter(i => i.child?.notification);
    }

    _fold() {
        if (!this._section) return;
        const list = this._section._list;
        const groups = new Map();
        for (const item of this._items()) {
            const {source} = item.child.notification;
            const key = source.title || source;
            if (!groups.has(key)) groups.set(key, []);
            groups.get(key).push(item);
        }
        let place = 0;
        const rows = new Set();
        for (const [key, items] of groups) {
            const open = this._open.has(key);
            items.forEach((item, n) => {
                if (list.get_child_at_index(place) !== item) list.set_child_at_index(item, place);
                place++;
                const show = open || n === 0;
                if (item.visible !== show) item.visible = show;
            });
            if (items.length > 1) {
                this._moreRow(items[0].child, key, items.length - 1, open);
                rows.add(items[0].child);
            }
        }
        for (const [message, row] of this._groups) {
            if (!rows.has(message)) row.destroy();
        }
    }

    _moreRow(message, key, count, open) {
        let row = this._groups.get(message);
        if (!row) {
            row = new St.BoxLayout({style_class: 'aiw-group', x_expand: true});
            row._more = new St.Button({style_class: 'aiw-group-button', x_expand: true, can_focus: true});
            row._sum = new St.Button({style_class: 'aiw-group-button', label: 'Sum up', can_focus: true, visible: this._ai});
            hint(row._sum, 'Claude sums up this app’s notifications');
            row._sum.connect('clicked', () => this.brief(row._key));
            row._clear = new St.Button({style_class: 'aiw-group-button', label: 'Clear group', can_focus: true});
            row._more.connect('clicked', () => {
                if (!this._open.delete(row._key)) this._open.add(row._key);
                this._regroup();
            });
            row._clear.connect('clicked', () => {
                for (const item of this._items()) {
                    const {source} = item.child.notification;
                    if ((source.title || source) === row._key) item.child.close();
                }
            });
            row.add_child(row._more);
            row.add_child(row._sum);
            row.add_child(row._clear);
            row.connect('destroy', () => this._groups.delete(message));
            this._groups.set(message, row);
            message.get_child().add_child(row);
        }
        row._key = key;
        const label = open ? 'Show less' : `${count} more`;
        if (row._more.label !== label) row._more.label = label;
    }

    destroy() {
        if (!this._dm) return;
        if (this._later) global.compositor.get_laters().remove(this._later);
        this._later = 0;
        if (this._startTimer) GLib.source_remove(this._startTimer);
        this._startTimer = 0;
        this._asking?.cancel();
        this._claude?.destroy();
        this._claude = null;
        this._dm.menu.disconnect(this._menuId);
        this._listIds.forEach(id => this._section._list.disconnect(id));
        for (const row of [...this._groups.values()]) row.destroy();
        for (const item of this._items()) item.show();
        this._dm.menu.actor.remove_style_class_name('aiw-center');
        this._weather.destroy();
        this._battery.destroy();
        this._widgets.destroy();
        this._widgets = null;
        this._dm._weatherItem?._sync?.();
        this._section = null;
        this._dm = null;
    }
}
