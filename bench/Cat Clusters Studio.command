#!/bin/zsh -l
cd "$(dirname "$0")/.." || exit 1
if ! command -v node >/dev/null; then echo "Не найден Node.js (node). Установите его и запустите снова."; read -r; exit 1; fi
exec node bench/server.js
