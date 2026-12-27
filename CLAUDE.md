# 4lii OS (repo: ai-workspace) — notes for Claude

- A Zorin OS 18 app (Ubuntu 24.04 base, GNOME) that turns the owner's PC into a Claude-first computer:
  Setup.sh › app/setup.sh installs to ~/.local/share/aiworkspace. README.md has the steps. The PC has an NVIDIA card.
- Owner: Persian-speaking, in Iran, not a developer. Answer in simple English with a short Persian summary;
  give numbered copy-paste steps with a "✅ done when …" check. Ask when a request is unclear.
- Google servers are blocked for the owner; GitHub works. Nothing may depend on Google
  (Claude Code comes from the npm registry, fonts from GitHub).
- Scripts are bash with LF line ends and must pass ShellCheck. Per-user installs only: no sudo in the scripts.
  The one exception (the owner said yes, 2026-12-24): `aiw boot on|off`, app/boot/boot.sh, the boot logo (Plymouth theme by draw.js, chosen with
  update-alternatives) and the log-in screen's logo (one more file in /usr/share/gdm/dconf). Only the person starts it (Settings › About, or the
  command); never from Setup, an update or Claude (deny list); it puts everything back when a step fails. The second one (yes on 2026-12-24): `aiw face`, below. Nothing else may use sudo.
  Never change the firewall; never touch disks/partitions.
- Fedora Pad is not part of the Zorin version (the owner's choice).
- Everything on screen (menus, hints, tour, settings, notifications) is English only (the owner's choice);
  Persian still works for hearing, typing and Claude's answers.
- "Claude in the desktop" must feel like part of the OS, like Siri (the owner's wish): hold the Windows key (a tap
  still opens Zorin's menu), glowing screen edges, a panel at the bottom, voice + typing, Allow / Don't allow.
  It is the GNOME Shell extension app/shell/claude@aiworkspace (GNOME 46 ESM) + app/assistant/assistant.py
  (stdlib only; Claude Code stream-json with --permission-prompt-tool stdio; offline voice with sherpa-onnx Whisper).
  Also: "Hey Claude" (offline keyword spotter, app/assistant/wake-words.txt), talking back (Piper fa/en), and a
  screen picture (~/AI/.screen/now.png) offered to Claude. All options live in "4lii's Taste" (owner's name for it),
  a page of AI Home (settings.js, libadwaita; options in taste.js; `aiw taste`; prefs.js only opens it)
  — NOT in the top-right menu (the owner's choice); it talks to the extension over D-Bus (Set / Action / Flags); settings file ~/.config/aiworkspace/settings, also `aiw set`. More: Whisper small for Persian ("Hearing: Accurate"), selected text (PRIMARY) and right-click files
  (app/nautilus/Ask Claude) as context, reminders (`aiw remind`, persistent systemd user timers), memory
  (~/AI/memory.md in the system prompt), quick actions (--allowedTools list in assistant.py), panel history
  ($DATA/history.json), an in-shell search provider ("Ask Claude: …").
  The Windows key: the extension owns "overlay-key" (others' handlers blocked); a long hold opens Claude on release
  (only when GNOME reports overlay-key, so Windows+E etc. never open it); a tap opens the SmartMenu (the dock's Apps button opens the same one: openAppsMenu), or is re-emitted
  to Zorin's menu when the smart menu is off. Also: MacBar (top bar like macOS; own bar when Zorin's taskbar is at the
  bottom), AiIndicator ("AI" in the top bar), the welcome tour ($DATA/welcome-done), and Claude's freedom
  (access=smart|ask|full; full = --permission-mode bypassPermissions).
  Voice typing (dictation.js, Windows+H, setting `dictation`): the assistant's "dictate" mode sends `dictated` text,
  pasted with pasteText() in extras.js (clipboard + Ctrl+V by key position, so the Persian layout works; old clipboard
  put back); Windows+H is freed from GNOME's minimize while on (super-h-was-minimize). PC health check:
  app/assistant/health.py (`aiw health`, read-only, stdlib), always allowed for Claude (PC_HELP in the system prompt),
  AI Home › This PC, `aiw health ask`.
  "Customize your OS how you want" (owner's wish; AI Home › Customize, customize.js): the person types
  what to change › D-Bus Customize(text) › assistant "customize" mode (CUSTOMIZE context; only looking is allowed,
  every change asks, even with access=full, until a new conversation). Claude changes GNOME settings with
  `aiw tweak set SCHEMA KEY VALUE "what"` (common.sh tweak_*; $DATA/tweaks/tweak-<ns>: date, what, schema, key, old,
  new); the page lists them with Undo / Undo all (`aiw tweak undo ID|all`). openTaste('customize') opens that page.
  Mac style (owner's wish, dark): MacDock (dock.js; disables zorin-taskbar@zorinos.com while on, flag
  $DATA/mac/taskbar-was-on) and the Mac look (WhiteSur-Dark release archive + WhiteSur cursors from GitHub, unpacked
  only — never run their install.sh; GTK 4 styles extracted from the gresource to $DATA/mac/gtk4 and imported in
  ~/.config/gtk-4.0/gtk.css; the old look saved in $DATA/mac/previous; `aiw undo` puts it all back).
  Push to talk (owner's wish): holding the Windows key past the hold time opens the panel listening while it is held
  (_startPush, assistant Listener mode "hold": no silence end); letting go is seen by the key poll (GNOME sends no
  overlay-key on release while the panel is modal) › _finishPush › {type:'stop'} › Claude answers; another key, a GNOME
  shortcut (accelerator-activated, like Windows+E) or Esc › _cancelPush (quiet + hide). Without voice the old "open on
  release" stays. Live conversation (owner's wish, setting `live`): after a spoken answer is said to the end (Speaker
  then=), the assistant listens again (Listener mode "follow", 6 s for a first word) while the extension reports
  `watching` (panel in voice mode, or AI Home in front); message `live {on, bye}`; silence or a goodbye ("thanks",
  «مرسی»: is_goodbye) ends it, and bye closes the panel. "What did I miss?" (owner's wish, setting `notifications`): the
  extension saves GNOME's waiting notifications (Main.messageTray.getSources) to $DATA/notifications.json before each
  question; the assistant puts them in the context of a question about notifications (else only says where they are);
  whatDidIMiss() from the smart menu chip (with the count), Control Center, AI Home, Action `missed`, `aiw missed`;
  _nudgeMissed offers the summary (a MessageTray notification) after unlock or Do Not Disturb off when 3+ new ones came
  ($DATA/missed-seen). AI Home (owner's wish): app/home/home.js (gjs -m, GTK 4 + libadwaita, `aiw home`,
  aiworkspace-home.desktop, pinned to the dock once: $DATA/home-pinned) with pages Talk (voice-first orb), Chats,
  Memory, Tools, Customize (customize.js), 4lii's Taste (settings.js), This PC, Claude account (claude-desktop, the official Linux
  beta app, when installed; open_claude prefers it). It drives the same Claude through the extension's D-Bus
  (HomeAsk/HomeCustomize/HomeListen/HomeApprove/HomeActive/NewConversation/History) and follows signal Event (every
  helper message); while it is in front (HomeActive) approvals and answers stay in it. Glass look (owner's wish, "Apple
  2026 glass"): tinted gradient panes, light edges, 30px corners (stylesheet.css; not AI Home: it uses GNOME's own light/dark style).
  Voice first, like the new Siri (owner's wish): calling Claude with the voice on (voiceFirst(): voice installed +
  autolisten) opens the panel listening with VoiceWave (rainbow bars that follow the level) and no text box; only the
  current turn shows; ⌨ or any typed letter switches to the keyboard (_setTyping). Asking with words (Ask, menus,
  files, search) opens with the keyboard. Shared memory (owner's wish): AI Bridge, the claude.ai connector of the
  owner's AIs, setting `bridge`: its bridge_context/search/read/list/save tools are allowed (never bridge_delete),
  the server name Claude Code uses is learned from the init message ($DATA/bridge-server) and its tools are allowed
  on the fly; off = --disallowedTools. claude.ai chats and claude.ai memory can't be reached from Claude Code.
  Friendlier (owner's wish): presets Simple/Balanced/Everything (taste.js PRESETS, D-Bus Preset), example
  questions + help line in the panel. Hints (owner's wish): never a shortcut to
  learn or a pop-up tip, but a button that does it, always there (claudeTools(): in the dock, `aibuttons`, and the smart
  menu), with a short hint while the pointer is on it (hint.js in the shell, tooltip_text in the apps).
  extras.js (owner's wish): ClipboardHistory (Windows+V, memory only; frees <Super>v from
  toggle-message-tray, flag $DATA/super-v-was-notifications), AreaPicker (Windows+Shift+S › ~/AI/.screen/area.png ›
  assistant 'area' context). Shortcuts live in the extension's schema (schemas/, compiled by install_extension).
  tools/desktop-test.sh tests it on a headless GNOME Shell and takes screenshots.
- One place (owner's wish: "too many menus", "look like a system feature, not add-ons"): everything about Claude is in
  AI Home. One visible app-menu entry (the other .desktop files are NoDisplay), one Control Center (GNOME's own), at
  most Ask Claude + AI Home in any other menu, symbolic icons instead of emojis. New features go in AI Home (Tools or
  a page), never in a new menu, window or app icon.
- The owner's big plan (2026-12-24): step 1, a very custom, complete desktop; step 2, AI in every one of those parts.
  Step 1 (done, no AI in them yet), each an on/off setting that also works with Claude off: `center` (center.js:
  widgets in GNOME's clock menu, notifications folded by app; weather from Open-Meteo, wttr.in as backup, cached in
  $DATA/weather.json, city in $DATA/weather-city or the time zone's), `osd` (osd.js), `snap` + `switcher` (windows.js:
  Windows+Z / drag to the top; dragging is left to any active */tiling/* extension, as Zorin 18 ships Tiling Shell;
  Alt+Tab by setCustomKeybindingHandler), `lock` (lock.js), `preview` (app/preview/preview.js answers
  org.gnome.NautilusPreviewer through a service file in ~/.local/share/dbus-1/services), `theme` (themes.js,
  _syncTheme; old look in $DATA/theme/previous; wallpapers drawn by tools/make-wallpapers.py; a light theme makes the
  Mac look, which is dark, step aside). The extension runs in session mode unlock-dialog too, but _syncMode stops all of
  Claude there (_stop) and shows only LockLook. enable/disable are thin; the work is in _start/_stop.
  Step 2 (done): app/assistant/quick.py answers one short question on its own (tasks brief, app, line, arrange, theme,
  file): `claude -p` without tools, settings or saved session (only Read, for a copy of one picture/PDF in an empty
  folder), its answer checked before use; ai.js ask(task, data, done) calls it from the shell and the preview. Parts:
  center.js brief() (`aicenter`, also needs `notifications`), windows.js arrange()/putBack() and Alt+Tab C (`aiwindows`),
  preview.js (`aipreview`), _writeLockLine (`ailock`: weather and day only; lock.js just reads $DATA/lock-line.json),
  themes made by Claude (`aiw theme make|list|remove`, app/theme/make.js paints with Cairo, kept in $DATA/themes as
  my-*.json + .png), D-Bus Arrange/Level = `aiw arrange`, `aiw level` (pop-up with a sparkle: osd.byClaude).
  canAI(key) is the one gate. New AI in a part: a click or a question starts it, never by itself.
- OS options before AI (owner's wish, 2026-12-24: "what an OS needs first, then Claude"): each works with Claude off, is a
  setting (PARTS) and sits in GNOME's own places. First half: controls.js = `appvolume` (a section in the volume slider's
  own menu), `sysmon` (tile; app/system/live.py streams JSON only while the Control Center is open; Close = request_quit,
  then Force close), `modes` (tile + modes.js; the values before in $DATA/mode.json, kept over lock and log-out, `aiw mode`);
  shots.js (`shots`, replaces GNOME's screenshot notification) + app/shots/editor.js (`aiw shot`); daylight.js (`autodark`,
  off by default: sun height from the weather's coordinates; _wantedTheme gives the theme its light or dark, _shade does
  "Your own" look, before-values in $DATA/daylight; the dark Mac look is then the night).
  Second half: typing.js = `emoji` (app/assets/emoji.json, English + Persian words; Windows+., dock, Tools) and `langpill`;
  widgets.js = `widgets` (one column in global.window_group just above the desktop's icons, _stack on every 'restacked';
  its timer is an `aiw remind`; $DATA/note.txt, $DATA/widgets.json); session.js = `restore` ($DATA/session.json, written only
  when it stayed the same for 20 s so log-out does not empty it; a new log-in = a new shell pid in XDG_RUNTIME_DIR;
  $DATA/session-restoring left behind = the last try crashed, so not again); AI Home › This PC (home.js _pcPage + pc.js):
  Health, Storage (app/system/storage.py, `aiw storage`: own files only, never follows links), Startup apps (autostart
  overrides, no sudo). pasteText: never go on inside St.Clipboard.get_text's callback (it crashed the shell).
- From the owner's list of 40 (2026-12-24), group 1: search.js + app/system/find.py = the smart menu finds settings (PLACES + PAGES), units
  (convert) and all files (by name; by content when tracker3 is there); corners.js = `corners` + cornertl/tr/bl/br (GNOME's own top-left
  corner rests while ours has it); stage.js = `stage`, off by default (others are minimized, the strip has its own strut; turned off, they
  come back); more notes = StickyNote in widgets.js ($DATA/notes.json).
  Group 2: captions.js + app/assistant/captions.py = `captions` (the monitor of the sound output, never the microphone; pieces cut at
  pauses, offline Whisper; "To English" = Whisper's translate task); LocalSend (`aiw send`, install_localsend in common.sh: pinned release +
  sha256 from GitHub, in $DATA/localsend) and app/files/rename.js (`aiw rename`, rules in renamer.js) are right-click scripts (`filetools`);
  websites as apps = app/system/webapps.py (`aiw webapp`, aiweb-*.desktop, only http(s) addresses; Settings › Tools).
  Groups 3 and 4 (pages in app/home): games.js + app/system/games.py (`aiw games`: Steam from Flathub with --user, installed in a
  systemd-run unit; MangoHud.conf from `fpsshow`/`fpslimit`, the person's own file kept in $DATA/MangoHud.before; pause = SIGSTOP of the
  processes with the same SteamGameId, $DATA/paused-game.json) + gametile.js (`gametile`, only while a game is open); cloud.js +
  app/system/cloud.py (rclone, pinned + sha256, one systemd user unit per cloud in ~/Cloud; sign-ins only through a pipe; never remove a
  cloud with unsent files unasked); safety.js (fprintd, Timeshift: only shows and opens the system's own windows, and the face). Tests that publishing needs run without GNOME: use Node, not gjs.
- Sign in with the face (the owner said yes to sudo for it, 2026-12-24): `aiw face on|off|login on|off` = app/face/face.sh, with Gaze (pinned debs and
  models in app/face/files.txt, sha256; a newer Gaze only after tools/face-test.py passed). The password's files (/etc/pam.d/common-*, sudo) must never
  change: the face has only /etc/pam.d/gdm-face, used by Gaze's shell extension for the lock screen (the person's gsettings) and, as a second
  switch, the log-in screen (/etc/dconf/db/gdm.d/95-4lii-face). Gaze's pam-configs file is diverted out of that folder (all files there are read), or any later pam-auth-update would add the
  face to every password. Started only by the person (Claude: deny list). Test: build.yml with input face=true (a virtual PC, a pretend camera).
  Its service has no internet (a systemd drop-in): its AI library has Microsoft usage statistics in it; so a model that is not in files.txt
  (another security level in Gaze's window) can't be fetched.
  InsightFace gives its models for non-commercial research only: they are downloaded on the PC, never put in our release or ISO.
- The iPhone over Bluetooth (owner's wish, 2026-12-25): app/phone/phone.py (`aiw phone`, D-Bus org.aiworkspace.Phone, started by its service file:
  install_phone_service; an update asks it to `Restart`), without root and without an app on the phone: Apple's ANCS (notifications, sent on as GNOME's own)
  and AMS (media, as an MPRIS player) in apple.py, hands-free calls (HFP, our own profile in BlueZ; sound over SCO) in handsfree.py, call lists and
  contacts by PBAP only when the iPhone gives them. WirePlumber must leave the hands-free role to us (80-4lii-phone files, `phone.py clean`
  removes them). phone.js = call card + Control Center tile, app/home/phone.js = Settings › Phone, phonecalls.js = shared. Settings `phone`,
  `phonenotify`, `phonecalls`, `phonemedia`, `phonesound`, `aiphone` (quick.py phone; Claude never dials, a button does). The device class would need
  root: not allowed. Tests: tests/test_phone.py (pretend BlueZ), build.yml input phone=true (real BlueZ and a virtual iPhone in a virtual PC).
  More (owner's list of 2026-12-25): `phonecode` (apple.py code_in › action "copy" › D-Bus signal Copy), `phonebattery`, `phonepause`, `phonelock` (off by
  default; phonetools.js warns first), Internet(b) = NetworkManager's Bluetooth connection of this user (NET_ID, by nmcli), phonetools.js runs
  screen.py (AirPlay with UxPlay: Ubuntu's own packages, `apt-get download` + `dpkg -x` into $DATA/uxplay, never installed; stops when its stdin closes)
  and photos.py (gvfs, only copies; $DATA/phone/photos.json). The extension's folder is a link: find our programs by $DATA/app, not by import.meta.url.
- Claude in the features of the list of 40 (owner's wish, 2026-12-24), each behind its own setting: `aifind` = the smart menu's "Find this file with
  Claude" (quick.py find: Claude turns the words into a plan, find.py by_plan searches here; no file name is sent); `ainames` = rename.js;
  `aicaptions` = Sum up / In Persian on the captions bar (words only in memory); `aigames` = games.js (advice, buttons for the frame limit
  and the numbers); `aisystem` also = safety.js "Something stopped working?" (reads /var/log/apt/history.log). In Settings' pages use
  ClaudeLine (app/home/askline.js: a line, the answer, buttons). Claude never makes up addresses for websites as apps (fake sites).
- Nobody has to remember features (owner's report, 2026-12-24: "too many features, I need to remember to use them"): suggest.js
  (`suggest`): a feature offers itself with one button when it helps (_offer: once a day each, 10 minutes apart, ignored 3 times or × = never;
  $DATA/suggestions.json); FEATURES in search.js finds features by plain words (menu section "You can"); PC_HELP in assistant.py tells Claude
  what the desktop can do (`aiw do NAME`). A new feature gets a line in FEATURES and PC_HELP, and a suggestion when the desktop can see its
  moment. Never St.Clipboard.get_content (it crashed the shell): Meta.Selection.transfer_async.
  Moments it knows: files copied (shelf, rename, send, make ready, lock away by their names), a price copied (inToman), the same text copied 3 times (snippet), 3 screenshots (recorder), 5 notifications in
  5 minutes, 2 hours at the screen, 3+ apps after log-in (app set), a new app's first window, the end of the week, sound off, a call, a full disk or Downloads, late evening, the iPhone. A test fails for a
  button with only a sign on it and no hint.
- The lock screen (owner's report, 2026-12-25: "still has a Zorin theme; redesign it and add Claude"): lock.js styles GNOME's own parts, the password page too (.aiw-lock in
  stylesheet.css, colours in shellCss, which stays loaded while locked), and must clean up after itself: GNOME switches extensions off and on while locked. lockask.js (`asklock`) = "Ask Claude" there:
  only the question, the time and the weather (quick.py locked, no tools), the microphone only after a click (hear.py), closes after 45 s, 30 questions; what needs the PC waits in the panel's
  text box after unlocking and is never sent by itself (anyone could have written it). The log-in screen's picture is in `aiw boot on` (com.ubuntu.login-screen in the same one dconf file).
  Test it with a real ScreenShield: `new ScreenShield()`, lock(false), lightOff.
- Floating buttons (owner's wish, 2026-12-24: "no shortcut method; floating buttons that appear when needed, in the whole
  system"): floating.js (`floating`), one pill (FloatingButtons._show(kind, buttons, place)) for typing (caret from
  Main.inputMethod and IBusManager), selected text (PRIMARY) and a moved window. New features get a button there, where they
  are needed; no text on the screen names a shortcut (they still work). Apps that do not tell the desktop where the
  cursor is (some Electron apps) get only the selection and window ones.
- Claude in those new parts (owner's wish, 2026-12-24; each with its own setting, all through canAI): `aiwriting` = writer.js
  (ext.openWriter: card at the cursor or selection, opened by floating.js; readField() takes a whole field with select all +
  copy and gives the clipboard back; "Put it in" pastes) and the sparkle in the emoji picker; `aishots` = shots.js buttons +
  editor.js "Hide private parts"; `aisystem` = System tile + pc.js (advice only, never deletes or switches); `aimodes` =
  askline.js lines (AskLine: one line of Claude in a Control Center menu) for modes and per-app volume (`aiw level app NAME 40`,
  `aiw mode make|list|remove`, $DATA/modes.json written by quick.py, read by modes.js madeModes); `ainote` = widgets.js;
  `airestore` = window titles in $DATA/session.json (0600), copied to session-before.json at log-in, given by assistant.py
  before_context() to "where was I?". Tests with a fake pointer: never send it to a hidden actor (NaN crashes mutter).
- Small tools (owner's list of 2026-12-25): everyday.js = `screentools` (words: app/system/ocr.py, Tesseract unpacked by app/system/unpack.py from Ubuntu's own
  packages, `apt-get download` + `dpkg -x`, also used for UxPlay; it reads twice, both languages and Persian only, and takes the surer word; colour: GNOME's PickPixel),
  `windowtools` (on top; a live Clutter.Clone in a corner: a minimized window has no picture, so it is lowered instead), `awake` (session manager Inhibit; goes on
  while locked), `sets` ($DATA/sets.json, opened by WindowOpener in session.js, which `restore` uses too); snippets.js + snippetlist.js = `snippets`
  ($DATA/snippets.json; Main.inputMethod surrounding text, never in password fields; list for the other apps).
- Around the work (same list): life.js = `island` (a PanelMenu button next to the clock; its _items() is the one list of what goes on; its clock runs only while something moves),
  `standby` (idle watch, never while the session is kept awake by a film), `sounds` (app/system/sounds.py makes them from noise, plays with paplay --raw), `focus` ($DATA/focus.json: goes on over the
  lock screen, gives show-banners back), `eyebreaks` (off by default), `screentime` ($DATA/screentime.json, 60 days; app/home/screentime.js). persian.js = the calendar without a screen (tested in Node): sun
  holidays are a list, moon ones follow when the new moon is 15 hours old at Tehran's sunset (it matched six known dates but one, kept in OFFICIAL) and say they can move by a day; month.js draws it (`persiancal`).
- Files, internet, privacy (same list): app/files/photos.py = photo search (CLIP: Xenova's picture model + Sentence Transformers' many-language words, pinned from Hugging Face, ONNX Runtime and
  NumPy wheels for Python 3.12 from PyPI, all in $DATA/photos, only after "Get it"; a picture counts when these words fit it better than OTHERS); app/files/tidy.py (downloads, move + undo, twice; the page
  sends copies to the trash, never deletes); app/home/files.js, internet.js. net.js in the shell: `dns` + `lowdata` over app/system/net.py (NetworkManager's settings of the network in use, the values before in $DATA/dns.json
  and low-data.json; low data = metered + aiw-cloud-* stopped + `aiw update --by-itself` waits, "Update now" writes $DATA/update-now), `netuse` (sysfs counters every 5 minutes, $DATA/netuse.json; package in netlimit.json;
  netdays.js is tested in Node), `sensors` (sensors.py: inotify on /dev/video*, nothing runs without a camera; microphone from the mixer; $DATA/sensors.json). No Google DNS.
- Claude and the screen (same list): claudetools.js = `readaloud` (say.py: Piper, a sentence at a time, works with Claude off), `aitranslate` and `aierror` (AreaPicker or the window's
  own picture › quick.py translate / error › a card; an error is found by its words, isError), `recall` (screen memory, OFF by default: recall.py, words + small picture in $DATA/recall, SQLite FTS5
  with secure_delete, 14 days; never private windows, password apps or full screen; Claude must never get it: --disallowedTools). `aifolder` = app/home/ask.js, quick.py folder: folder.py searches
  here (BM25, text kept in $DATA/folders), Claude gets only the pieces that fit. Words in a card: putWords() (Persian on the right; St takes alignment from the style only).
- Keyboard on the screen (owner's wish, 2026-12-25): screenkeys.js (`screenkeys`; keylayouts.js = the keys, tested in Node), floating, moved by its head, place and size in $DATA/keyboard.json.
  Letters by Main.inputMethod.commit (any language), special keys by position, apps without the input method (X11) by keyval, which needs that language in the system ("Add it"). Under a
  grab only what is inside it gets clicks: each modal part calls hostKeys / unhostKeys (extras.js) and the keyboard moves in. It takes the place of GNOME's own (Keyboard.prototype open/close) on touch,
  never on the lock screen or in GNOME's password windows. Speak = toggleDictation. Claude (`aikeys`): quick.py goon = three ways to go on, only by a click, never in password fields.
- The Control Center (owner's wish, 2026-12-25: "like iOS 27, with all toggles and settings of all features"): controlcenter.js (`maccc`, works with
  Claude off) lays GNOME's own quick settings menu out like a phone's. GNOME's tiles stay in the menu's `_grid`, hidden; Controls.add(id, spec) makes a
  control from a tile (tile:), a slider or our own code (get / press / more); sizes s m l v w; pages in START, the person's layout in
  $DATA/control-center.json (a control new in START joins its page by itself). Every on/off row of taste.js is a control `set:KEY` by itself (sign and short
  name in FACES), and the last page lists all rows. Menus of tiles open as a page (openMenu, given back by _backFromMenu). A new feature with a
  tile or an action gets a Controls entry and a place in START. Claude in it (owner's wish; `aicontrol`): ClaudeBar, typed or said (assistant "dictate",
  its words caught by heard()) › quick.py controls (the list from forClaude: names and states only; never Privacy or Claude's freedom) › done at once,
  with Undo; what is not about the panel goes to Claude's panel.
- One Settings app (owner's wish, 2026-12-25): app/home/panels.js puts the system's own pages into ours (nmcli, BlueZ with a pairing agent, pactl, Mutter's
  DisplayConfig, timedate1, printers, …); common.sh one_settings sends GNOME's gnome-*-panel.desktop to `aiw home PAGE`, hides Zorin Appearance and switches off
  GNOME Settings' search (`one_settings undo`); dock.js counts a GNOME window (only for rare pages, "More") to our icon.
- Claude and plans (same list): plans.js (`plans`: box under the month in the clock menu, reminders) + planlist.js (days and times from words, English and Persian; no screen, tested in Node) +
  planfile.js ($DATA/plans.json, 0600, also written by app/system/plan.js = `aiw plan`) + app/home/plans.js (Settings › Plans, Your week); `aiplans` = quick.py plans / planner / week.
  guide.js (`aiguide`, `aiw guide "…"`): one picture of the window at each click, quick.py guide gives the step and a box in thousandths; Claude never presses. `aipractice`: PRACTICE in assistant.py,
  heard as English, a conversation of its own.
- Making content (owner's list of 24, 2026-12-25): app/files/media.py (FFmpeg from the pinned imageio-ffmpeg wheel, background remover IS-Net, both in $DATA/media, loaded at the
  first use; subtitles by the offline Whisper) under studio.js (`studio`, `aiw studio FILES`, results in a folder "Ready"; `aistudio`); recorder.js (`recorder`: GNOME's Screencast
  D-Bus for the picture, parecord for the sounds, media.py join; camera.js = you in a circle, no icon in the dock); reply.js (`aireply`: "Reply" at a selected text, three ways from
  ~/AI/shop.md, written in Settings › Tools; "Put the answer here" when the cursor is in a text field; never sent by itself).
- Desktop feel (same list): feel.js = `gestures` (starts from GNOME's own window menu call, so only on title bars; strokes.js reads the line, tested in Node; the right button is
  BUTTON2 or BUTTON3 in the pointer's mask), `scrolllevels`, `findpointer`, `livewall` (off by default; moves only on a bare desktop, not on battery), `softwindows`; shelf.js (sees
  file drags by the DND selection, reads the list during the drag) + app/files/shelf.js (GTK window with real drags, $DATA/shelf.json); deskcards.js = the widgets `wplans`, `wcountdown`,
  `wprices` (app/system/prices.py, tgju.org, toman; `aiw prices`), `wmusic`, `wphoto`.
- Privacy (same list): app/system/vault.py = the locked folder (`locked`, `aiw locked`; gocryptfs by unpack.py; encrypted in ~/.4lii-locked, which `aiw undo` never deletes; ~/Locked is there
  only while it is open; the password only through pipes; locks with the screen, at log-out and after 30 minutes), vault.js in the shell and in app/home. Claude may never read it. guest.js = `guest`
  (startGuest in extension.js: _stop() as on the lock screen, own bar, only windows it started; guestweb.js = the browser with an empty folder; ending = the lock screen). Say everywhere that it is no wall.
- 4lii's Taste (owner's wish: redesigned): a front page (search, Claude switch, mode cards, categories) and a page per
  category (PAGES in taste.js: claude, voice, privacy, desktop, look); each setting is in exactly one category.
- One colour (owner's wish, 2026-12-24: "forget the AI colour, match everything with the theme"): no rainbow, no moving colours,
  no colour of Claude's own. colours.js: accentOf(theme, gtk theme) is the one colour; shellCss() is the shell's style sheet made
  from it ($DATA/colours/shell.css, loaded over all others), appCss() the apps' ($DATA/colours/gtk-*.css, imported in
  ~/.config/gtk-{3,4}.0/gtk.css; `rainbowapps`), macCss() the recoloured Mac look, logo() Claude's sign (icon name `aiworkspace`).
  extension.js _syncColours() writes them all; EdgeLayer draws the edges (trackEdge), still, in that colour. Never write a colour in
  a new part: use the classes there. The setting names rainbow* stayed so that saved settings keep working.
- App icons (owner's wish: all apps in one design, rounded): app/theme/icons.js draws an icon theme AIWorkspace-<shape>-<hex>-<base>
  from the installed apps (`appicons`, `iconshape`: rounded | circle): white sign on a tile, or the app's picture on a light one;
  folders and the Trash too. The icon theme from before is in $DATA/colours/icons-before (_baseIcons, _setBaseIcons); new apps are
  added on installed-changed.
- Settings (owner's wish, 2026-12-24: AI Home merged with the system's settings app): what is called AI Home above is now the app
  "Settings" (home.js; `aiw home settings`), with sections Claude / This desktop / System. app/home/system.js has the computer's own
  settings as rows (gsettings, NetworkManager, rfkill); what is too special opens GNOME's own panel ("More"). GNOME's Settings is
  hidden by an override of org.gnome.Settings.desktop (`aiw undo` removes it). On the screen never write "AI Home".
- Updates (owner's wish, 2026-12-24): Settings › Updates (app/home/updates.js) over `aiw update`, `update check`, `update auto on|off`
  ($DATA/auto-update-off, kept by setup). The release has latest.txt = version line + app/news.txt: with each change people will notice, add a
  line in simple English at the top of news.txt (today's date as heading; keep about 8 lines). The owner wants an ISO with 4lii OS in it: PCs from
  the ISO update the same way; the base system updates from its own servers.
- Steady screen (owner's report: random visual glitches; stability first): no Shell.BlurEffect (square on GNOME 46,
  flickers on NVIDIA); EdgeLayer places its edges on the stage's before-update (never a repeating later: that redraws nonstop), just above the menu (not above all),
  repaints only when something changed, drops a menu's edge and accents as soon as it starts closing, and forgets
  actors GNOME destroys; set_style/text only when changed; no CSS animation in apps; the work glow gives up after
  GLOW_GIVE_UP_S of silence from the helper. desktop-test section 16 turns the extension off and on and fails on any
  new Gjs-CRITICAL.
- Nothing drawn while nothing moves (stability check, 2026-12-24): anything that animates (EdgeGlow, the orb in home.js) stops asking for
  frames when it stands still; idle, a menu open or a page open must stay near 0 % of a processor core. Destroy a
  QuickMenuToggle's `.menu` together with the tile: GNOME leaves it behind.
- The brand (owner's choice, 2026-12-24): the project is an OS called "4lii OS", free for everyone. Its sign is an open "4"
  (tools/make-logo.py draws assets/4lii*.svg and docs/4lii-os.svg; filled shapes only, as icon loaders colour only fills), in the
  theme's one colour (icon name `aiworkspace-4lii`, _syncLogo). It is on the top bar's first menu, Settings › About 4lii OS (about.js) and
  the welcome tour, the lock screen, the start screen after log-in (splash.js, `splash`: only while GNOME starts, gives up by itself) and, by icons.js,
  in the system's own logo icons; Claude keeps his sparkle. On the screen always write "4lii OS", never "AI Workspace". Inside, the old name stays:
  folders, file names, the repo, the download, the marks in people's files ("AI Workspace colours", "# AI Workspace"), or updates and undo break.
  Say it is built on Zorin OS and independent.
- The ISO (owner's wish, 2026-12-24; on Zorin OS's ISO instead of Ubuntu's since 2026-12-26; sharing it
  only on the owner's word (yes on 2026-12-27 for the beta): build.yml from main with iso=true and share=NAME, after its test: tools/share-iso.sh, page releases/iso-NAME.md, in parts under 2 GiB; everything in the ISO needs a licence that allows passing it on (the English voice is kristin, not amy, for that). The owner's decision of 2026-12-27: no Zorin trademark in it at all, our own ISO; their policy: zorin.com/press): `aiw iso` = app/iso/make-iso.sh, run on the owner's PC without sudo. Zorin's casper/filesystem.squashfs is written again
  by app/iso/rebuild.py without unpacking it (its list of files is edited: Zorin's signs, tour, handbook and paid stock photos out, our versions of files in; the first files of the live system too); casper puts every other casper/*.squashfs on top by name:
  zz-4lii (goes on the disk too: /opt/4lii-os with app, seed = voice, themes, fonts, copy = what may not be a link; the user service 4lii-first-login, before GNOME starts: app/setup.sh with
  AIW_FROM_ISO=1, no internet needed; Claude Code is NOT in the ISO, as it is not free software and Anthropic has conditions for preinstalling: `aiw get-claude` gets it right after, or when it is first needed; the boot theme and log-in logo) and zz-4lii-live (only the live system; app/iso/live). Zorin's installer is Ubiquity: it copies /rofs, which is only Zorin's, so
  4lii-layer.service puts zz-4lii on it; its hook 60-4lii copies the Browser's Flatpak folder at the end (Ubiquity writes hard links twice). Never patch the installer: slides (installer.py, one html file), the name in
  .disk/info and the package list are its own ways. Zorin's apps that ours replace: leave-out.txt goes into casper/filesystem.manifest-remove (Brave only when our Browser's Chromium is in the ISO); a new own
  app that replaces one of Zorin's = a line there and in ownapps.py. Copies onto files that may be links of the first log-in need `cp --remove-destination`. Updates are the usual ones. Zorin has no pactl, paplay or parecord: app/system/soundtools.py puts them in $DATA/sound/bin (end of PATH, also in the shell). Test: build.yml with
  input iso=true (tools/iso-test.py: live system, an install on a virtual disk, its first log-in; uploads pictures only).
- No Zorin brand in the ISO (owner's wish, 2026-12-27: "Remove all of their branding"): app/iso/names.py has every place (texts, pictures, GNOME Settings' program by equal length) and runs around each update (/etc/apt/apt.conf.d/90-4lii-os: `before`
  gives /etc files back so dpkg asks nothing, `after` writes ours again). A changed Zorin ISO prints what no longer fits. leave-out.txt also has Zorin's census, upgrader, appearance app, Zorin Connect and handbook. What stays on purpose: licences, NOTICE and About
  ("built on Zorin OS"), names of packages / themes / extensions / the session (`zorin`), update servers. GRUB_DISTRIBUTOR must be "Ubuntu" for grub-install and shim (the signed GRUB looks in EFI/ubuntu), 4lii OS only for the menu. ID=4lii needs
  python-apt's 4lii.info. The owner's own PC keeps its Zorin files. In our texts write "the system's own", not "Zorin's". Where we say what it is built on: also "Zorin and Zorin OS are registered trademarks of Zorin Technology Group Ltd." (test_iso_trademark).
- Licence: GPL-3.0 (the owner's choice, 2026-12-25). LICENSE is also in app/ (installed PCs and the ISO carry it; a test keeps them the same).
  Code or pictures from others only with a licence that fits GPL-3.0, noted in README › Licence.
- The website (docs/, plain HTML; GitHub Pages from main › /docs, https://aliihjt.github.io/ai-workspace/): nothing from other servers (no
  Google fonts). Its theme picker changes the picture and the page's colours together (site.js, style.css data-theme). Pictures are
  real screenshots; take them again when the desktop's look changes. Only claims that are true in the app: README and page say the same.
- Towards 1.0 (owner's wish, 2026-12-26; base in all texts: Zorin OS, not Ubuntu): app/VERSION is the version; when it is a plain number (no RC) for the first time, main also publishes
  the release v<number> with releases/<number>.md. Only on the owner's word. Stock apps: app/system/stockapps.py + app/home/apps.js (Flathub --user or a website; no office app, no
  Photoshop copy: the owner's link had a ready-made archive from strangers). Our own apps may have an icon in the app menu (the owner's wish): Player, Browser, Mail and the six in app/apps; their signs are in
  app/assets/apps (app_signs), icons.js puts them on a tile.
- Browser: app/browser (`aiw browse`): browser.py gets ungoogled Chromium (Flathub --user) and uBlock Origin Lite (pinned + sha256), starts it with --load-extension=extension/ (copied to $DATA/browser/app
  with the theme's colour; its "key" fixes the ID) and writes colour and search engine into the profile only while it is closed. The panel's question goes out of the sandbox by host.py (native messaging) › the socket
  aiworkspace-browser/claude.sock › quick.py page (`aibrowser`, no tools): never let anything else through it. The desktop entry has Chromium's own file name, so there is one icon.
- Mail: app/mail (`aiw mail`): mail.js (GTK) › mail.py, one process per account, JSON lines (imaplib, smtplib; TLS always checked) + keyring.js (org.freedesktop.secrets; the password only through the pipe) +
  letters.js (no screen, Node-tested). HTML messages: WebKitGTK when it is there, closed by CSP, no scripts, nothing fetched. `aimail` = quick.py mail; Claude never sends. Try it with Dovecot and SSL_CERT_FILE, not
  with switches in the code. In a gjs app never use top-level `await`: app.run() would then block every promise.
- Player: app/player (`aiw play`): library.py (tags read without other programs), player.js (Gtk.MediaFile, MPRIS as aiworkspace_player), subs.js (Node-tested), codecs.py (gstreamer1.0-libav by unpack.py
  after a click), spotify.js (only controls Spotify's own app over MPRIS). `aiplayer` = quick.py songs. MovieJavan (owner's wish) was left out: a free archive of films without a licence that could be found.
- The six everyday apps (owner's wish, 2026-12-26; instead of Zorin's): app/apps (`aiw photos|documents|notes|calculator|clock|camera`; kit.js = the shared parts), photolib.py (EXIF, small pictures), pdf.py (poppler
  and Ghostscript, marks saved in a copy), calc.js + clocklist.js (no screen, tests/apps.mjs in Node), alarms.py (`aiw alarm`, $DATA/clock.json, one systemd user timer each). Notes are .md files in ~/Documents/Notes. Claude: `aiphotos`,
  `aidocuments`, `ainotes`, `aicalc`, `airecordings`; quick.py photo / paper / sums. Contacts live in Mail (contacts.js, cards.js, $DATA/contacts.json, oldcards.py reads the system's). The action names are `gallery` (Photos; `photos` is the photo search).
  Camera: pictures through gdkpixbufsink and System.gc(), as big arrays per frame make GJS drop timers. Setting `ownapps` = app/system/ownapps.py (from Setup): hides Zorin's app only when ours is there (a NoDisplay copy with the mark
  X-4lii-Own), makes ours the default, changes the dock; `off` gives all back and runs first in `aiw undo`. The browser counts only once Chromium is installed.
- Fast mode for now (the owner's choice, 2026-12-24, while many options are added): each change the owner asks for is
  merged to main and published at once; the owner tests it on the PC. CI does only the quick check; the whole setup and
  desktop test (try-it) runs by hand (workflow_dispatch). Go back to testing first when the owner says so.
- CI can run the whole setup on ubuntu-24.04; only `main` publishes
  releases/download/linux-latest/AI-Workspace.tar.gz, which installed PCs update from daily.
- Checks: `python3 -m unittest discover -s tests`, `shellcheck -x Setup.sh app/setup.sh app/aiw app/common.sh app/boot/boot.sh app/face/face.sh app/iso/make-iso.sh app/iso/first-login.sh`,
  `dbus-run-session -- bash tools/desktop-test.sh shots` (needs gnome-shell).
- Earlier versions are in git history: Fedora Silverblue image (before 2026-12-04), Windows app (before 2026-12-14).
