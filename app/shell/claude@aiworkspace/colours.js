// One colour for the whole computer: the theme's. Everything takes it from here: the desktop's menus, Claude, the edges
// (shellCss), every app (appCss, macCss) and the icons (logo, ../../theme/icons.js). Nothing has a colour of its own.
// No Shell or GTK imports: tests and apps can use it too.

import GLib from 'gi://GLib';

// Zorin's colours by name, when the theme's own file does not say it
const NAMED = {
    blue: '#15a6f0', green: '#2aa876', grey: '#7a8794', orange: '#e8763a', purple: '#8e5cf7',
    red: '#e5484d', brown: '#a8774e', yellow: '#c98f12', teal: '#14a39a', pink: '#e05297', slate: '#64748b',
};
const MAC_BLUE = '#0860f2';

const parts = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const hexOf = rgb => `#${rgb.map(v => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('')}`;
export const mix = (a, b, part) => hexOf(parts(a).map((v, i) => v * part + parts(b)[i] * (1 - part)));
export const rgba = (hex, alpha) => `rgba(${parts(hex).join(', ')}, ${alpha})`;

export function luminance(hex) {
    const [r, g, b] = parts(hex).map(v => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

// the same colour, dark enough for white words on it
export function legible(hex) {
    let c = hex.toLowerCase();
    for (let i = 0; i < 20 && 1.05 / (luminance(c) + 0.05) < 3.2; i++) c = mix(c, '#000000', 0.94);
    return c;
}

function fromThemeFile(name) {
    const homes = [GLib.build_filenamev([GLib.get_user_data_dir(), 'themes']), GLib.build_filenamev([GLib.get_home_dir(), '.themes']),
        ...GLib.get_system_data_dirs().map(d => GLib.build_filenamev([d, 'themes']))];
    for (const dir of homes) {
        for (const file of ['gtk-4.0/gtk.css', 'gtk-3.0/gtk.css']) {
            try {
                const css = new TextDecoder().decode(GLib.file_get_contents(GLib.build_filenamev([dir, name, file]))[1]);
                const found = /@define-color\s+(?:accent_bg_color|theme_selected_bg_color)\s+(#[0-9a-fA-F]{6})\b/.exec(css);
                if (found) return found[1];
            } catch {}
        }
    }
    return null;
}

// the colour of the look that is on: the chosen theme's; with "Your own", the one of Zorin's (or the Mac) theme
export function accentOf(theme, gtkTheme, systemAccent = null) {
    if (theme.color) return legible(theme.color);
    if (/^WhiteSur/.test(gtkTheme)) return MAC_BLUE;
    const name = (/^Zorin([A-Za-z]+?)-/.exec(gtkTheme)?.[1] ?? systemAccent ?? 'blue').toLowerCase();
    return legible(fromThemeFile(gtkTheme) ?? NAMED[name] ?? NAMED.blue);
}

// a tone of the accent that can be read on a dark or a light pane
export const onPane = (accent, light) => (light ? mix(accent, '#000000', 0.88) : mix(accent, '#ffffff', 0.62));

// The desktop. menus: GNOME's own menus get the same pane (only when their words are light, on dark themes)
export function shellCss(accent, menus) {
    const top = mix(accent, '#22222a', 0.20), bottom = mix(accent, '#15151b', 0.07), flat = mix(accent, '#1d1d24', 0.13);
    const day = mix(accent, '#ffffff', 0.10), dayFlat = mix(accent, '#fbfbfd', 0.05);
    const hover = mix(accent, '#ffffff', 0.86), bright = onPane(accent, false), deep = onPane(accent, true);
    const fill = (...names) => `${names.join(', ')} { background-color: ${accent}; background-gradient-direction: none; color: #ffffff; }
${names.map(n => `${n}:hover, ${n}:focus`).join(', ')} { background-color: ${hover}; color: #ffffff; }`;
    const pane = (name, alpha, one = false) => (one ? `${name} { background-color: ${rgba(flat, alpha)}; }
${name}.aiw-light { background-color: ${rgba(dayFlat, 0.95)}; }`
        : `${name} { background-color: ${rgba(flat, alpha)}; background-gradient-direction: vertical; ` +
            `background-gradient-start: ${rgba(top, alpha)}; background-gradient-end: ${rgba(bottom, alpha)}; }
${name}.aiw-light { background-color: ${rgba(dayFlat, 0.93)}; background-gradient-start: ${rgba('#ffffff', 0.94)}; ` +
            `background-gradient-end: ${rgba(day, 0.92)}; }`);
    const css = `/* made by colours.js from the theme's colour, ${accent} */
${fill('.quick-toggle:checked', '.quick-toggle-arrow:checked', '.quick-menu-toggle:checked .quick-toggle', '.quick-menu-toggle:checked .quick-toggle-arrow',
        '.calendar .calendar-today', '.calendar-day.calendar-today', '.aiw-pill.aiw-accent', '.aiw-round.aiw-accent', '.aiw-month-day.aiw-accent', '.aiw-chosen', '.aiw-cc-on', '.aiw-writer-main', '.aiw-lock-after',
        '.aiw-emoji-tab:checked', '.aiw-captions-lang:checked', '.modal-dialog-button:default')}
.toggle-switch:checked { background-color: transparent; border-color: transparent; background-image: url("toggle-${accent.slice(1)}.svg"); }
.slider, .aiw-osd .level, .aiw-osd.aiw-light .level { -barlevel-active-background-color: ${accent}; -barlevel-active-border-color: ${accent}; }
.quick-toggle:checked .quick-toggle-icon, .quick-toggle:checked .quick-toggle-subtitle { color: #ffffff; }
.aiw-snap-zone:hover, .aiw-snap-zone:focus, .aiw-snap.aiw-light .aiw-snap-zone:hover, .aiw-snap.aiw-light .aiw-snap-zone:focus { background-color: ${accent}; border-color: ${bright}; }
.aiw-lock .login-dialog-prompt-entry:focus { border-color: ${bright}; box-shadow: none; }
.aiw-lock-card-entry, .aiw-lock .login-dialog-prompt-entry { selection-background-color: ${accent}; selected-color: #ffffff; }
.aiw-lock-card { background-color: ${rgba(flat, 0.95)}; }
.aiw-shelf-zone:hover { background-color: ${accent}; background-gradient-direction: none; color: #ffffff; }
.aiw-gesture { color: ${bright}; }
.aiw-guide-ring { background-color: ${rgba(accent, 0.12)}; border-color: ${bright}; }
.aiw-snap-preview { background-color: ${rgba(accent, 0.26)}; border-color: ${rgba(bright, 0.85)}; }
.aiw-bar-fill, .aiw-float-part, .aiw-dictation-level, .aiw-dock-dot-focus, .aiw-dock.aiw-light .aiw-dock-dot-focus { background-color: ${bright}; }
.aiw-wave-bar { background-color: ${bright}; }
.aiw-cc-slider { color: ${accent}; }
.aiw-start { background-color: ${mix(accent, '#101015', 0.24)}; color: #ffffff; }
.aiw-start.aiw-light { background-color: ${mix(accent, '#ffffff', 0.12)}; color: ${deep}; }
#overviewGroup { background-color: ${mix(accent, '#17171c', 0.12)}; }
.aiw-light .aiw-wave-bar { background-color: ${accent}; }
.aiw-dictation-mic, .aiw-popup-link, .aiw-choice-value { color: ${bright}; }
.aiw-light .aiw-popup-link, .aiw-light .aiw-choice-value { color: ${deep}; }
.aiw-ai-busy .aiw-ai-icon, .aiw-ai-busy .aiw-ai-label { color: ${bright}; }
.aiw-entry, .aiw-smart-entry, .aiw-popup-entry { selection-background-color: ${accent}; selected-color: #ffffff; }
.aiw-switcher .item-box:selected { background-color: ${rgba(accent, 0.55)}; }
${pane('.aiw-card', 0.86)}
${pane('.aiw-smart', 0.88)}
${pane('.aiw-dock', 0.82)}
${['.aiw-popup', '.aiw-dictation', '.osd-window.aiw-osd', '.aiw-snap', '.aiw-shot', '.aiw-float', '.aiw-language'].map(n => pane(n, 0.93, true)).join('\n')}
.aiw-area-hint, .aiw-dock-label, .aiw-switcher-hint { background-color: ${rgba(flat, 0.90)}; }
.aiw-macbar { background-color: ${rgba(flat, 0.88)}; }
.aiw-macbar.aiw-light { background-color: ${rgba(dayFlat, 0.92)}; }
.aiw-desk-card { background-color: ${rgba(flat, 0.58)}; }
.aiw-desk-card:hover, .aiw-desk-card:focus { background-color: ${rgba(flat, 0.72)}; }
.aiw-desk.aiw-light .aiw-desk-card { background-color: ${rgba(dayFlat, 0.74)}; }
.aiw-desk.aiw-light .aiw-desk-card:hover, .aiw-desk.aiw-light .aiw-desk-card:focus { background-color: ${rgba(dayFlat, 0.88)}; }
${menus ? `.popup-menu-content, .quick-settings, .datemenu-popover, .candidate-popup-content, .modal-dialog, .notification-banner { background-color: ${flat}; }
.quick-toggle-menu { background-color: ${mix(accent, '#2c2c35', 0.16)}; }` : ''}
`;
    // over the desktop's own style sheet, whatever order they were loaded in
    return css.replace(/;/g, ' !important;');
}

// the switch of the desktop when it is on (beside shell.css)
export const switchSvg = accent => `<svg xmlns="http://www.w3.org/2000/svg" width="46" height="26"><rect width="46" height="26" rx="13" fill="${accent}"/>` +
    '<circle cx="33" cy="13" r="11" fill="#ffffff"/></svg>';

// Every app (GTK 3, GTK 4 and libadwaita: Files, Contacts, Calculator…): the same colour, the same soft tint behind the
// window (see-through, so it is right in light and dark), the same round corners as the desktop.
export function appCss(accent, version) {
    const bright = mix(accent, '#ffffff', 0.72);
    const tint = (a, b) => `background-image: linear-gradient(165deg, ${rgba(accent, a)}, ${rgba(accent, b)})`;
    const both = `@define-color accent_bg_color ${accent};
@define-color accent_fg_color #ffffff;
@define-color accent_color ${bright};
@define-color theme_selected_bg_color ${accent};
@define-color theme_selected_fg_color #ffffff;

switch:checked, check:checked, radio:checked, checkbutton check:checked, radiobutton radio:checked, check:indeterminate,
scale highlight, scale trough highlight, progressbar progress, progressbar > trough > progress, levelbar block.filled,
button.suggested-action, button.suggested-action:hover, button.default, .suggested-action, calendar:selected {
  background-color: ${accent};
  background-image: none;
  border-color: transparent;
}
button.suggested-action, .suggested-action, button.default { color: #ffffff; }
selection, entry selection, textview text selection, label selection { background-color: ${accent}; color: #ffffff; }
`;
    if (version === 'gtk-3.0') {
        return `${both}
.background { ${tint(0.12, 0.03)}; }
headerbar, .titlebar { ${tint(0.12, 0.05)}; }
.sidebar, stacksidebar { ${tint(0.10, 0.03)}; }
list row:selected, treeview.view:selected, .view:selected, iconview:selected { background-color: ${accent}; color: #ffffff; }
button { border-radius: 11px; }
entry { border-radius: 12px; }
menu, .menu, .context-menu, popover.background { border-radius: 14px; }
`;
    }
    return `${both}
window.background, .background.csd { ${tint(0.13, 0.03)}; }
.sidebar-pane, .navigation-sidebar.background, .nautilus-window .sidebar-pane, headerbar, toolbarview > .top-bar { ${tint(0.10, 0.04)}; }
.navigation-sidebar > row:selected, .navigation-sidebar row:selected, listview.navigation-sidebar > row:selected { background-color: ${rgba(accent, 0.30)}; }
row.activatable:selected, gridview > child:selected, columnview row:selected, listview.view row:selected { background-color: ${rgba(accent, 0.26)}; }
.card, list.boxed-list, .boxed-list { border-radius: 18px; }
list.boxed-list > row:first-child, .boxed-list > row:first-child { border-top-left-radius: 18px; border-top-right-radius: 18px; }
list.boxed-list > row:last-child, .boxed-list > row:last-child { border-bottom-left-radius: 18px; border-bottom-right-radius: 18px; }
button:not(.circular):not(.pill):not(.titlebutton) { border-radius: 12px; }
entry, spinbutton, searchbar entry { border-radius: 13px; }
popover > contents { border-radius: 18px; }
popover > contents modelbutton { border-radius: 11px; }
`;
}

// the Mac theme's blue becomes the theme's colour
export function macCss(css, accent) {
    return css.replace(/#0860f2/gi, accent).replace(/#2e7cf7|#4d8ef9|#3484e2|#1c71d8|#669efa/gi, mix(accent, '#ffffff', 0.84))
        .replace(/rgba\(6, ?76, ?193/g, rgba(mix(accent, '#000000', 0.8), 1).replace(/, 1\)$/, ''));
}

// Claude's sign (assets/ai-workspace.svg) and the one of 4lii OS (assets/4lii.svg), in the theme's colour
export const logo = (svg, accent, shape) => svg.replace('rx="26"', `rx="${shape === 'circle' ? 56 : 37}"`)
    .replace('#565d6e', mix(accent, '#ffffff', 0.86)).replace('#2b2f3a', mix(accent, '#000000', 0.78));
