#!/usr/bin/env python3
"""Only in our ISO: the name and the signs of the system are 4lii OS's (make-iso.sh uses it, and /etc/apt/apt.conf.d/90-4lii-os
starts it on the PC around every update, so an update of a system package does not bring the old ones back).

    names.py after            writes our names and pictures into the system's files
    names.py before           gives the settings files of packages (/etc) back as they were: then dpkg asks nothing about them
    names.py build BASE LAYER LIVE VERSION     for make-iso.sh: BASE has Zorin's files, the changed ones go to LAYER and LIVE
    names.py paths            what BASE needs

What stays: the licences in /usr/share/doc, the names of packages, themes and extensions inside the system, and Zorin's update servers.
"""
import json
import os
import re
import shutil
import sys

OWN = "usr/share/4lii-os/brand"      # this file, version, pictures/
BEFORE = "var/lib/4lii-os/before"    # the settings files of packages as they were
SITE = "https://aliihjt.github.io/ai-workspace/"
ISSUES = "https://github.com/aliihjt/ai-workspace/issues"
EXTENSIONS = "usr/share/gnome-shell/extensions"
PYTHON = "usr/lib/python3/dist-packages"

NAME = [(r"Zorin OS", "4lii OS")]
SITES = [(r"https?://(www\.|help\.)?zorin\.com[\w/.#-]*", SITE)]
SHORT = [(r"\bZorin OS\b", "4lii OS"), (r"\bZorin (?=[A-Z])", "")]    # "Zorin Taskbar" is "Taskbar"
SESSION = [(r"(?m)^((?:Name|Comment)[^=]*=.*?)Zorin(?: Desktop| OS)?", r"\1 4lii OS"), (r"(?m)^((?:Name|Comment)[^=]*=) ", r"\1"), (r"  4lii", " 4lii")]
LOOK = [(r"Zorin Appearance", "4lii OS Settings"), (r"zorin-appearance", "4lii-os-settings")]    # its app is not there: ours opens


# photos from paid collections (Unsplash+, Freepik): not in our ISO (rebuild.py), so not in the list of backgrounds either
PAID = ("Pool-Holiday-by-Kateryna-Hliznitsova.jpg", "Shore-by-Kamran-Abdullayev.jpg", "Snowy-Mountains-by-Luke-Peterson.jpg", "Tropical-by-Colin+Meg.jpg",
        "Dolomites-by-Wirestock.jpg")


def os_release(text, version):
    ours = {"PRETTY_NAME": f'"4lii OS {version}"', "NAME": '"4lii OS"', "VERSION_ID": f'"{version}"', "VERSION": f'"{version}"', "ID": "4lii",
            "HOME_URL": f'"{SITE}"', "SUPPORT_URL": f'"{ISSUES}"', "BUG_REPORT_URL": f'"{ISSUES}"', "PRIVACY_POLICY_URL": f'"{SITE}"', "LOGO": "4lii-os"}
    return "".join(f"{key}={ours.get(key, value)}\n" for key, _, value in (line.partition("=") for line in text.splitlines() if "=" in line))


def lsb_release(text, version):
    ours = {"DISTRIB_ID": "4lii", "DISTRIB_RELEASE": version, "DISTRIB_DESCRIPTION": f'"4lii OS {version}"'}
    return "".join(f"{key}={ours.get(key, value)}\n" for key, _, value in (line.partition("=") for line in text.splitlines() if "=" in line))


def issue(text, version):
    return re.sub(r"Zorin OS [\d.]+", f"4lii OS {version}", text)


# files with text: a list of (what, by what), or a function of the text and the version
TEXTS = {
    "usr/lib/os-release": os_release,
    "etc/lsb-release": lsb_release,
    "etc/issue": issue,
    "etc/issue.net": issue,
    "etc/legal": NAME,
    "etc/update-motd.d/10-help-text": SITES,
    **{f"usr/share/{kind}/{name}.desktop": SESSION for kind, name in (("wayland-sessions", "zorin"), ("wayland-sessions", "zorin-wayland"),
                                                                    ("xsessions", "zorin"), ("xsessions", "zorin-xorg"))},
    "usr/share/gnome-session/sessions/zorin.session": SESSION,
    "usr/share/plymouth/themes/zorin-text/zorin-text.plymouth": [(r"title=ZORIN OS.*", "title=4LII OS"), (r"Name=Zorin Text", "Name=4lii OS text")],
    f"{PYTHON}/UpdateManager/Dialogs.py": NAME + SITES + [(r"zorin\.com/os/download", SITE)],
    f"{PYTHON}/UpdateManager/UpdatesAvailable.py": NAME,
    f"{PYTHON}/UpdateManager/Core/utils.py": NAME,
    "usr/share/software-properties/gtkbuilder/main.ui": NAME,
    "usr/lib/firefox/distribution/distribution.ini": NAME + [(r"id=zorin", "id=4lii")],
    "usr/share/gnome-background-properties/zorin-default-wallpapers.xml": [(r"<name>Zorin</name>", "<name>4lii OS</name>")],
    "usr/share/gnome-background-properties/zorin-os-solid-wallpapers.xml": [(r"<name>Zorin ", "<name>")],
    "usr/share/gnome-background-properties/zorin-os-18-wallpapers.xml": [
        (r"\s*<wallpaper>(?:(?!</wallpaper>)[\s\S])*?/(?:" + "|".join(map(re.escape, PAID)) + r")<[\s\S]*?</wallpaper>", "")],
    f"{EXTENSIONS}/zorin-menu@zorinos.com/sections.js": LOOK,
    f"{EXTENSIONS}/zorin-menu@zorinos.com/menu.js": [(r"_\('Zorin Menu'\)", "_('Menu')")],
    f"{EXTENSIONS}/zorin-menu@zorinos.com/widgets/secondaryMenu.js": LOOK,
    f"{EXTENSIONS}/zorin-taskbar@zorinos.com/appIcons.js": LOOK,
    f"{EXTENSIONS}/zorin-desktop-icons@zorinos.com/app/desktopManager.js": SHORT,
    f"{EXTENSIONS}/zorin-desktop-icons@zorinos.com/app/notifyX11UnderWayland.js": SHORT,
    **{f"{EXTENSIONS}/zorin-{name}@zorinos.com/metadata.json": SHORT for name in (
        "appindicator", "desktop-cube", "desktop-icons", "magic-lamp-effect", "menu", "printers", "spatial-window-switcher",
        "taskbar", "tiling-shell", "window-move-effect")},
    **{f"etc/skel/.config/autostart/zorin-{name}.desktop": SHORT for name in ("additional-drivers-checker", "os-file-templates")},
}
# a program: the same length, or it does not run any more
PROGRAMS = {
    "usr/bin/gnome-control-center": [
        (b"\0Zorin OS\0", b"\x004lii OS\0\0"), (b">Zorin Appearance<", b">4lii OS Settings<"), (b">Upgrade Zorin OS<", b">Update 4lii OS  <"),
        (b"com.zorin.desktop.upgrader.desktop\0", b"org.aiworkspace.os.updates.desktop\0"),
        (b"zorin-appearance.desktop\0", b"4lii-os-settings.desktop\0"), (b">zorin-appearance-symbolic<", b">4lii-os-settings-symbolic<")],
}
# only the live system: its installer is not on the PC afterwards
LIVE = {
    "etc/casper.conf": [(r'USERNAME="zorin"', 'USERNAME="live"'), (r'HOST="zorin"', 'HOST="4lii-os"'), (r"Zorin OS", "4lii OS")],
    "etc/hostname": [(r"zorin", "4lii-os")],
    # the row about Zorin's count of its users: that program is not in 4lii OS
    "usr/share/ubiquity/gtk/stepPrepare.ui": [(r'(<object class="GtkBox" id="census_vbox">\s*<property name="visible">)True', r"\1False")],
}
SIZES = (16, 24, 32, 48, 64, 96, 512, 1024)


def pictures():
    """{the system's file: our picture (draw.js signs)}"""
    icons = "usr/share/icons/Zorin"
    out = {"usr/share/pixmaps/zorin-logo.svg": "sign.svg", "usr/share/pixmaps/zorin-logo-text.png": "name-dark.png",
           "usr/share/pixmaps/zorin-logo-text-dark.png": "name-light.png", "usr/share/plymouth/zorin-logo.svg": "login.svg",
           "usr/share/grub/themes/zorin/icons/zorin.png": "sign-32.png", "usr/share/grub/themes/zorin/icons/zorinos.png": "sign-32.png",
           f"{EXTENSIONS}/zorin-menu@zorinos.com/zorin-icon-symbolic.svg": "symbolic.svg", f"{icons}/scalable/places/start-here-symbolic.svg": "symbolic.svg",
           "usr/share/backgrounds/Zorin.jpg": "wallpaper.jpg", "usr/share/backgrounds/Zorin-Dark.jpg": "wallpaper.jpg"}
    for size in SIZES:
        for folder in (f"{size}x{size}", f"{size // 2}x{size // 2}@2x"):
            for name in ("distributor-logo", "start-here"):
                out[f"{icons}/{folder}/places/{name}.png"] = f"sign-{size}.png"
    return out


def changed(data, rules, version):
    if isinstance(rules, list) and isinstance(rules[0][0], bytes):
        for old, new in rules:
            if len(old) != len(new):
                raise ValueError(old)
            data = data.replace(old, new)
        return data
    text = data.decode("utf-8")
    if callable(rules):
        return rules(text, version).encode("utf-8")
    for old, new in rules:
        text = re.sub(old, new, text)
    return text.encode("utf-8")


def read(path):
    with open(path, "rb") as f:
        return f.read()


def write(path, data):
    """In one step, so there is never half a file; owner and rights stay."""
    new = f"{path}.4lii-new"
    with open(new, "wb") as f:
        f.write(data)
        f.flush()
        os.fsync(f.fileno())
    if os.path.exists(path):
        shutil.copymode(path, new)
    os.replace(new, path)


def after(root="/"):
    version = read(os.path.join(root, OWN, "version")).decode().strip()
    for name, rules in {**TEXTS, **PROGRAMS}.items():
        path = os.path.join(root, name)
        try:
            old = read(path)
            new = changed(old, rules, version)
            if new == old:
                continue
            if name.startswith("etc/"):
                kept = os.path.join(root, BEFORE, name)
                os.makedirs(os.path.dirname(kept), exist_ok=True)
                write(kept, old)
            write(path, new)
        except (OSError, UnicodeDecodeError) as e:  # not on this PC, or another kind of file by now: it stays as it is
            if not isinstance(e, FileNotFoundError):
                print(f"4lii OS: {name}: {e}", file=sys.stderr)
    for name, picture in pictures().items():
        path, ours = os.path.join(root, name), os.path.join(root, OWN, "pictures", picture)
        if os.path.isfile(path) and os.path.isfile(ours) and read(path) != read(ours):
            write(path, read(ours))


def before(root="/"):
    version = read(os.path.join(root, OWN, "version")).decode().strip()
    for name, rules in TEXTS.items():
        path, kept = os.path.join(root, name), os.path.join(root, BEFORE, name)
        if name.startswith("etc/") and os.path.isfile(path) and os.path.isfile(kept):
            old = read(kept)
            if read(path) == changed(old, rules, version):  # nobody else changed it
                write(path, old)


def build(base, layer, live, version):
    """Every rule must fit: a new ISO of Zorin with other files stops here, and not on somebody's PC."""
    missing = []

    def put(name, data, to):
        path = os.path.join(to, name)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "wb") as f:
            f.write(data)
        shutil.copymode(os.path.join(base, name), path)

    for rules, to in ((TEXTS, layer), (PROGRAMS, layer), (LIVE, live)):
        for name, rule in rules.items():
            path = os.path.join(base, name)
            if not os.path.isfile(path):
                missing.append(name)
                continue
            old = read(path)
            new = changed(old, rule, version)
            if new == old:
                missing.append(name)
                continue
            put(name, new, to)
            if to == layer and name.startswith("etc/"):
                kept = os.path.join(layer, BEFORE, name)
                os.makedirs(os.path.dirname(kept), exist_ok=True)
                shutil.copy(path, kept)
    for name, picture in pictures().items():
        if os.path.isfile(os.path.join(base, name)):
            put(name, read(os.path.join(layer, OWN, "pictures", picture)), layer)
        elif "/icons/Zorin/" not in name:
            missing.append(name)
    # the tools for software sources look for a list of the system's name
    lists = "usr/share/python-apt/templates"
    source = read(os.path.join(base, lists, "Zorin.info"))
    os.makedirs(os.path.join(layer, lists), exist_ok=True)
    with open(os.path.join(layer, lists, "4lii.info"), "wb") as f:
        f.write(source)
    print(json.dumps(missing))


def main():
    what = sys.argv[1:2]
    if what == ["paths"]:
        print("\n".join([*TEXTS, *PROGRAMS, *LIVE, *(p for p in pictures() if "/icons/Zorin/" not in p), "usr/share/icons/Zorin/*/places",
                         "usr/share/python-apt/templates/Zorin.info"]))
    elif what == ["build"] and len(sys.argv) == 6:
        build(*sys.argv[2:])
    elif what in (["after"], ["before"]):
        (after if what == ["after"] else before)(*sys.argv[2:3])
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main()
