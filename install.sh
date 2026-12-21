#!/usr/bin/env bash
#
# goldtrack — установщик для Arch Linux (systemd + niri)
#
# Устанавливает goldtrack в ~/.local/share/goldtrack,
# создаёт systemd-user сервис с автозапуском при входе,
# создаёт пункт меню goldtrack (файл .desktop),
# после чего приложение запускается в браузере при входе в сессию.
#
set -euo pipefail

BOLD=$'\033[1m'
GREEN=$'\033[32m'
YELLOW=$'\033[33m'
RED=$'\033[31m'
RESET=$'\033[0m'

if [ -n "${BASH_SOURCE[0]:-}" ] && [ -f "${BASH_SOURCE[0]}" ]; then
  SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
  LOCAL_RUN=true
else
  # Запуск через `curl | bash` — файлов рядом с скриптом нет.
  # Скачиваем нужные файлы прямо из репозитория на время установки.
  LOCAL_RUN=false
  SRC_DIR="$(mktemp -d)"
  trap 'rm -rf "$SRC_DIR"' EXIT
  RAW="https://raw.githubusercontent.com/Ashymist/goldtrack/main"
  for f in server.js public/index.html public/style.css public/app.js public/favicon.svg; do
    mkdir -p "$SRC_DIR/$(dirname "$f")"
    curl -fsSL "$RAW/$f" -o "$SRC_DIR/$f" \
      || { echo "  Не удалось скачать $f из $RAW" >&2; exit 1; }
  done
fi

INSTALL_DIR="${GOLDTRACK_INSTALL_DIR:-$HOME/.local/share/goldtrack}"
DATA_DIR="${GOLDTRACK_DATA_DIR:-${XDG_DATA_HOME:-$HOME/.local/share}/goldtrack}"
SERVICE_NAME="goldtrack.service"
PORT="${GOLDTRACK_PORT:-4587}"

log()  { printf '%s\n' "$*"; }
ok()   { printf '%s%s%s\n' "$GREEN" "✓ $*" "$RESET"; }
warn() { printf '%s%s%s\n' "$YELLOW" "! $*" "$RESET"; }
die()  { printf '%s%s%s\n' "$RED" "✗ $*" "$RESET" >&2; exit 1; }

echo
echo "${BOLD}goldtrack — установка${RESET}"

# ---------- Зависимости ----------
need_node=false
if ! command -v node >/dev/null 2>&1; then
  need_node=true
  log "  Обнаружен пропущенный пакет: nodejs"
fi
if ! command -v npm >/dev/null 2>&1; then
  # npm идёт вместе с nodejs, но проверим отдельно
  true
fi

if [ "$need_node" = true ]; then
  log "${BOLD}Установка nodejs (sudo)…${RESET}"
  if command -v pacman >/dev/null 2>&1; then
    sudo pacman -S --needed --noconfirm nodejs npm || die "Не удалось установить nodejs"
  elif command -v paru >/dev/null 2>&1; then
    paru -S --needed --noconfirm nodejs npm || die "Не удалось установить nodejs"
  elif command -v yay >/dev/null 2>&1; then
    yay -S --needed --noconfirm nodejs npm || die "Не удалось установить nodejs"
  else
    die "Не найден ни pacman, ни AUR-хелпер (paru/yay). Установите nodejs вручную."
  fi
  ok "Установлены nodejs и npm"
else
  ok "nodejs найден ($(node --version 2>/dev/null))"
fi

# ---------- Копирование файлов ----------
mkdir -p "$INSTALL_DIR" "$DATA_DIR"
log "Копирование файлов в $INSTALL_DIR"

cp -f "$SRC_DIR/server.js" "$INSTALL_DIR/server.js" 2>/dev/null \
  || die "server.js не найден рядом со скриптом: $SRC_DIR/server.js"
mkdir -p "$INSTALL_DIR/public"
cp -f "$SRC_DIR"/public/* "$INSTALL_DIR/public/" 2>/dev/null \
  || log "  (public фазу копируем ниже)"
# Убедимся, что все файлы скопированы
for f in index.html style.css app.js favicon.svg; do
  if [ -f "$SRC_DIR/public/$f" ]; then
    cp -f "$SRC_DIR/public/$f" "$INSTALL_DIR/public/$f"
  fi
done

chmod +x "$INSTALL_DIR/server.js" 2>/dev/null || true

ok "Файлы скопированы"

# ---------- systemd user service ----------
SYSTEMD_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
mkdir -p "$SYSTEMD_DIR"

SERVICE_FILE="$SYSTEMD_DIR/$SERVICE_NAME"
cat > "$SERVICE_FILE" <<EOF
[Unit]
Description=goldtrack — декомпозиция проблем и трекинг прогресса
After=network.target

[Service]
Type=simple
ExecStart=/usr/bin/env node "$INSTALL_DIR/server.js"
Environment=GOLDTRACK_DIR="$INSTALL_DIR"
Environment=GOLDTRACK_DATA_DIR="$DATA_DIR"
Environment=GOLDTRACK_PORT=$PORT
Restart=on-failure
RestartSec=2
WorkingDirectory=$INSTALL_DIR

[Install]
WantedBy=default.target
EOF

systemctl --user daemon-reload
ok "Создан systemd-user сервис: $SERVICE_FILE"

# ---------- Автозапуск при входе ----------
if systemctl --user enable --now "$SERVICE_NAME" 2>/dev/null; then
  ok "Сервис включён в автозапуск и запущен"
else
  systemctl --user enable "$SERVICE_NAME" 2>/dev/null \
    && warn "Сервис включён, но не удалось запустить сразу (проверьте: systemctl --user start $SERVICE_NAME)"
fi

# ---------- .desktop пункт меню ----------
APP_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
mkdir -p "$APP_DIR"
DESKTOP_FILE="$APP_DIR/goldtrack.desktop"

ICON_SVG="$DATA_DIR/goldtrack.svg"
cat > "$ICON_SVG" <<'ICONEOF'
<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">
  <rect width="256" height="256" rx="56" fill="#1c2128"/>
  <rect width="256" height="256" rx="56" fill="#2a3037"/>
  <circle cx="128" cy="128" r="66" fill="none" stroke="#f5c542" stroke-width="18"/>
  <circle cx="128" cy="128" r="14" fill="#f5c542"/>
</svg>
ICONEOF

cat > "$DESKTOP_FILE" <<EOF
[Desktop Entry]
Type=Application
Name=goldtrack
Comment=Декомпозиция проблем и трекинг прогресса
Exec=/usr/bin/env xdg-open http://${HOSTNAME_127:-127.0.0.1}:${PORT}
Icon=$ICON_SVG
Terminal=false
Categories=Utility;
StartupNotify=true
EOF

chmod +x "$DESKTOP_FILE"

if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "$APP_DIR" 2>/dev/null || true
fi

ok "Создан пункт меню: $DESKTOP_FILE"

# ---------- Итог ----------
URL="http://127.0.0.1:$PORT"
cat <<EOF

${BOLD}Установка завершена!${RESET}
  • Приложение:        $INSTALL_DIR
  • Данные хранятся в: $DATA_DIR
  • Сервис:            systemctl --user status $SERVICE_NAME
  • Открыть сейчас:    ${BOLD}$URL${RESET}

Приложение автоматически запускается при входе в сессию
(niri). Найти его можно в меню приложений как ${BOLD}goldtrack${RESET}.
EOF

if command -v xdg-open >/dev/null 2>&1 && [ -t 0 ]; then
  read -r -p "Открыть goldtrack сейчас? [y/N] " -n 1 ans || true
  echo
  if [[ "$ans" =~ ^[Yy]$ ]]; then
    xdg-open "$URL"
  fi
fi