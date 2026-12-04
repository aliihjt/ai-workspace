# AI Workspace: your own Linux for the laptop, built by GitHub every night.
# Fedora Silverblue (GNOME, image-based like ChromeOS: updates itself, one-step rollback)
# + Claude at the centre + Fedora Pad + Persian + the macOS look. Guide: README.md
# Build:  podman build -t ai-workspace .
ARG FEDORA=44
FROM quay.io/fedora/fedora-silverblue:${FEDORA}
ARG FEDORA
ARG COMMIT=local
# Fedora Pad comes from its own repo, so its updates reach the laptop with the nightly build
ARG FEDORA_PAD_REPO=https://github.com/aliihjt/Android-as-ubuntu-keyboard.git
ARG FEDORA_PAD_REF=main

# Fedora Pad (host/setup.sh), the macOS look (host/macos-look.sh), Claude (Chromium window,
# Claude Code), "Restart to Windows" (efibootmgr)
RUN dnf -y install \
      android-tools python3-evdev openssl gnome-remote-desktop brightnessctl wl-clipboard playerctl \
      pipewire-gstreamer gstreamer1-plugins-good python3-gobject \
      gnome-shell-extension-dash-to-dock gnome-shell-extension-blur-my-shell \
      gnome-shell-extension-user-theme gnome-shell-extension-appindicator sushi gnome-tweaks git \
      rsms-inter-vf-fonts chromium nodejs npm efibootmgr unzip \
 && (dnf -y install vazirmatn-vf-fonts || dnf -y install vazirmatn-fonts || { \
      tag=$(curl -fsSIL -o /dev/null -w '%{url_effective}' https://github.com/rastikerdar/vazirmatn/releases/latest | sed 's#.*/##') \
      && curl -fsSL -o /tmp/vazirmatn.zip "https://github.com/rastikerdar/vazirmatn/releases/download/$tag/vazirmatn-$tag.zip" \
      && mkdir -p /usr/share/fonts/vazirmatn && unzip -qo /tmp/vazirmatn.zip -d /tmp/vazirmatn \
      && find /tmp/vazirmatn -path '*fonts/ttf/*.ttf' -exec cp {} /usr/share/fonts/vazirmatn/ \; \
      && ls /usr/share/fonts/vazirmatn/*.ttf >/dev/null; }) \
 && dnf clean all

# Claude Code (the "Ask Claude" app). It updates with the system image, not by itself.
RUN npm_config_cache=/tmp/npm npm install -g --prefix /usr @anthropic-ai/claude-code \
 && claude --version

COPY files/ /
COPY README.md /usr/share/ai-workspace/README.md
RUN git clone -q --depth 1 --branch "$FEDORA_PAD_REF" "$FEDORA_PAD_REPO" /tmp/fedora-pad \
 && mkdir -p /usr/share/ai-workspace/fedora-pad \
 && cp -a /tmp/fedora-pad/host /tmp/fedora-pad/README.md /usr/share/ai-workspace/fedora-pad/ \
 && git -C /tmp/fedora-pad rev-parse --short HEAD > /usr/share/ai-workspace/fedora-pad/commit \
 && rm -rf /tmp/fedora-pad

RUN sed -i "s/^PRETTY_NAME=.*/PRETTY_NAME=\"AI Workspace (Fedora ${FEDORA})\"/" /usr/lib/os-release \
 && printf 'name=AI Workspace\nfedora=%s\ncommit=%s\nfedora_pad=%s\nbuilt=%s\n' "$FEDORA" "$COMMIT" \
      "$(cat /usr/share/ai-workspace/fedora-pad/commit)" "$(date -u +%Y-%m-%d)" \
      > /usr/share/ai-workspace/image-info \
 && chmod 0755 /usr/bin/ai-workspace /usr/libexec/ai-workspace/* \
 && { gtk-update-icon-cache -qf /usr/share/icons/hicolor || true; }
RUN dconf update \
 && systemctl enable ai-workspace-groups.service ai-workspace-update.timer \
 && rm -rf /tmp/* /var/tmp/* /var/cache/* /var/log/* /run/dnf /var/lib/dnf/repos \
 && if command -v bootc >/dev/null; then bootc container lint; fi
