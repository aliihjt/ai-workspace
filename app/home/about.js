// Settings › About 4lii OS: its sign, its version, and this computer. Everything is only read, no password needed.

import Adw from 'gi://Adw?version=1';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';
import Pango from 'gi://Pango';

export const OS_NAME = '4lii OS';
const SITE = 'https://aliihjt.github.io/ai-workspace/', CODE = 'https://github.com/aliihjt/ai-workspace';
const AIW = GLib.build_filenamev([GLib.get_home_dir(), '.local', 'bin', 'aiw']);
const APP = GLib.build_filenamev([GLib.get_user_data_dir(), 'aiworkspace', 'app']);

function read(path) {
    try {
        return new TextDecoder().decode(GLib.file_get_contents(path)[1]).replace(/\0/g, '').trim();
    } catch {
        return '';
    }
}

const bootOn = () => ['/usr/share/plymouth/themes/4lii', '/usr/share/gdm/dconf/95-4lii-os'].some(f => GLib.file_test(f, GLib.FileTest.EXISTS));
const gb = bytes => `${Math.round(bytes / 1024 ** 3)} GB`;

function computer() {
    const dmi = name => read(`/sys/devices/virtual/dmi/id/${name}`);
    // Lenovo writes the name people know in product_version, the others in product_name
    const maker = dmi('sys_vendor'), model = /lenovo/i.test(maker) ? dmi('product_version') || dmi('product_name') : dmi('product_name');
    const name = model.toLowerCase().startsWith(maker.toLowerCase()) ? model : `${maker} ${model}`.trim();
    return /to be filled|default string|system product/i.test(name) ? '' : name;
}

function disk() {
    try {
        const info = Gio.File.new_for_path(GLib.get_home_dir()).query_filesystem_info('filesystem::size,filesystem::free', null);
        return `${gb(info.get_attribute_uint64('filesystem::free'))} free of ${gb(info.get_attribute_uint64('filesystem::size'))}`;
    } catch {
        return '';
    }
}

// "Intel Corporation CometLake-U GT2 [UHD Graphics] (rev 02)": the name in [ ] is the one on the box
const card = line => {
    const text = line.replace(/^.*?: /, '').replace(/ \(rev .*$/, '');
    const maker = /nvidia/i.test(text) ? 'NVIDIA' : /intel/i.test(text) ? 'Intel' : /amd|ati/i.test(text) ? 'AMD' : '';
    const known = text.match(/\[([^\]]+)\]\s*$/)?.[1];
    return known && maker ? `${maker} ${known}` : text;
};

function facts() {
    const cpu = read('/proc/cpuinfo').match(/^model name\s*:\s*(.+)$/m)?.[1] ?? '';
    const memory = Number(read('/proc/meminfo').match(/^MemTotal:\s*(\d+)/m)?.[1] ?? 0) * 1024;
    return [['Name', GLib.get_host_name()], ['Computer', computer()], ['Processor', cpu.replace(/\((R|TM)\)/g, '').replace(/\s+/g, ' ')],
        ['Memory', memory ? gb(memory) : ''], ['Graphics', ''], ['Disk', disk()],
        ['Built on', GLib.get_os_info('PRETTY_NAME') ?? '']];
}

// a wrapping label gives way to the title and breaks in the middle of words; it keeps the width of its longest line
function say(row, value) {
    row._value.width_chars = Math.min(40, Math.max(...value.split('\n').map(l => l.length)) + 2);
    row._value.label = value;
    row.visible = !!value;
}

function link(title, subtitle, icon, clicked) {
    const row = new Adw.ActionRow({title, subtitle, activatable: true});
    row.add_suffix(new Gtk.Image({icon_name: icon, css_classes: ['dim-label']}));
    row.connect('activated', () => clicked(row));
    return row;
}

// run(argv, done): home.js; updates: opens Settings › Updates
export function aboutPage(run, updates) {
    const page = new Adw.PreferencesPage();
    const top = new Adw.PreferencesGroup();
    const head = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 6, margin_top: 10, margin_bottom: 6});
    // the sign in the theme's colour (extension.js _syncLogo writes it); the plain one until then
    const sign = new Gtk.Image({pixel_size: 128, icon_name: 'aiworkspace-4lii', accessible_role: Gtk.AccessibleRole.PRESENTATION});
    sign.connect('map', () => {
        const theme = Gtk.IconTheme.get_for_display(sign.get_display());
        if (!theme.has_icon('aiworkspace-4lii')) sign.set_from_file(GLib.build_filenamev([APP, 'assets', '4lii.svg']));
    });
    head.append(sign);
    head.append(new Gtk.Label({label: OS_NAME, css_classes: ['aiw-status']}));
    head.append(new Gtk.Label({label: 'The desktop with Claude built in', css_classes: ['dim-label']}));
    head.append(new Gtk.Label({label: `Version ${read(GLib.build_filenamev([APP, 'version.txt'])) || 'local copy'}`,
        css_classes: ['aiw-small'], selectable: true, focusable: false}));
    top.add(head);
    page.add(top);

    const pc = new Adw.PreferencesGroup({title: 'This computer'});
    const rows = {};
    for (const [title, value] of facts()) {
        const row = rows[title] = new Adw.ActionRow({title});
        row._value = new Gtk.Label({css_classes: ['dim-label'], selectable: true, focusable: false, xalign: 1,
            wrap: true, wrap_mode: Pango.WrapMode.WORD_CHAR, max_width_chars: 40, justify: Gtk.Justification.RIGHT});
        say(row, value);
        row.add_suffix(row._value);
        pc.add(row);
    }
    // looked up the first time the page is seen
    const id = page.connect('map', () => {
        page.disconnect(id);
        run(['lspci'], out => {
            const cards = out.split('\n').filter(l => /VGA|3D controller|Display controller/.test(l)).map(card);
            say(rows.Graphics, cards.join('\n'));
        });
    });
    page.add(pc);

    const more = new Adw.PreferencesGroup();
    more.add(link('Updates', 'New versions, and what is new in them', 'go-next-symbolic', updates));
    more.add(link('Website', 'Pictures, what it can do, and how to install it', 'adw-external-link-symbolic',
        () => Gio.AppInfo.launch_default_for_uri(SITE, null)));
    more.add(link('Source code', 'Everything it is made of, on GitHub', 'adw-external-link-symbolic',
        () => Gio.AppInfo.launch_default_for_uri(CODE, null)));
    more.add(link('Licence', 'Free software (GPL-3.0): use it, change it, share it', 'go-next-symbolic',
        () => Gio.AppInfo.launch_default_for_uri(GLib.filename_to_uri(GLib.build_filenamev([APP, 'LICENSE']), null), null)));
    more.add(link('Report a problem', 'Write what went wrong (needs a GitHub account)', 'adw-external-link-symbolic',
        () => Gio.AppInfo.launch_default_for_uri(`${CODE}/issues`, null)));
    page.add(more);

    // needs the password: a terminal opens, says what happens and asks (aiw boot)
    const start = new Adw.PreferencesGroup({title: 'When the PC starts'});
    const boot = link('Boot logo and log-in screen', '', 'go-next-symbolic', () => run([AIW, 'boot', 'window', bootOn() ? 'off' : 'on']));
    const tell = () => (boot.subtitle = bootOn() ? `The sign of ${OS_NAME} is on. Click to put the old ones back.`
        : `Show the sign of ${OS_NAME} there too. Asks for your password; you can undo it.`);
    page.connect('map', tell);
    boot.connect('state-flags-changed', tell);  // back from the terminal
    tell();
    start.add(boot);
    page.add(start);
    page.add(new Adw.PreferencesGroup({description: `${OS_NAME} is an independent project, built on Zorin OS and Ubuntu. It is not made or endorsed by Zorin, ` +
        'GNOME or Anthropic; their names and signs belong to them. Zorin and Zorin OS are registered trademarks of Zorin Technology Group Ltd.'}));
    return page;
}
