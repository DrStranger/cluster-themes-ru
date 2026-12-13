#!/usr/bin/env bash
# Push edited layouts to the car over SSH, without reinstalling the app.
#
#   ./scripts/deploy.sh root@<car-ip-or-hostname> [layout.json ...]        (the cluster: TARGET=panel, the default)
#   TARGET=hud ./scripts/deploy.sh root@<car> my-hud.json                   (the HUD)
#
# Cat Clusters runs two engines, one per target, and each has its own layouts: panel (the 1920x720 cluster)
# and hud (the 800x480 HUD). TARGET picks the engine. With no files it pushes that engine's built-in layouts
# from apps/<app>/<target>/layouts/.
# They land in the engine's data folder, <app>/data/<target>/layouts/, where a file overrides the
# built-in layout of the same name (layouts.js). The running engine watches that folder and
# redraws by itself. Delete a file there to go back to the built-in layout.
#
# The app's folder is found on the car, not assumed: OAP installs each app under
# /var/opt/public/oap/oap_<uid>/, and its source/package.json names the app.
# UNVERIFIED until the first install: that path pattern (it comes from
# cauliflowermossgrape/idrive7-apps' docs) and SSH access as root.
set -euo pipefail

APP_ID="${APP:-cat_clusters}"
TARGET="${TARGET:-panel}"
OAP_ROOT="/var/opt/public/oap"

usage() {
    echo "Usage: [TARGET=panel|hud] $(basename "$0") <car-ssh-host> [layout.json ...]" >&2
    echo "  e.g.: $(basename "$0") root@10.0.0.42 my-track.json            (the cluster)" >&2
    echo "        TARGET=hud $(basename "$0") root@10.0.0.42 my-daily.json (the HUD)" >&2
    exit 1
}

[ $# -ge 1 ] || usage
case "$TARGET" in
    panel|hud) ;;
    *) echo "TARGET must be panel (the cluster) or hud (the HUD), not '${TARGET}'" >&2; usage ;;
esac
CAR_HOST="$1"; shift

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LAYOUT_DIR="$(dirname "$SCRIPT_DIR")/apps/${APP_ID}/${TARGET}/layouts"
if [ $# -eq 0 ]; then set -- "$LAYOUT_DIR"/*.json; fi

# Check each file locally first: valid JSON, so the car never gets a file it would refuse.
for f in "$@"; do
    python3 -c 'import json,sys; json.load(open(sys.argv[1]))' "$f" || { echo "Not valid JSON: $f" >&2; exit 1; }
done

APP_DIR="$(ssh "$CAR_HOST" "grep -l '\"name\": \"${APP_ID}\"' ${OAP_ROOT}/oap_*/source/package.json 2>/dev/null | head -1 | sed 's#/source/package.json##'")"
if [ -z "$APP_DIR" ]; then
    echo "Could not find ${APP_ID} under ${OAP_ROOT} on ${CAR_HOST}. Is the app installed?" >&2
    exit 1
fi
ENGINE_DIR="${APP_DIR}/data/${TARGET}"
DEST="${ENGINE_DIR}/layouts"
echo "App folder on the car: ${APP_DIR}"

# The data folder belongs to the app's own user: create the engine's folder and its layouts/ as that user's files
# (the app makes data/<target>/ itself on its first start, but this may run before that).
OWNER="$(ssh "$CAR_HOST" "stat -c '%u:%g' '${APP_DIR}/data'")"
ssh "$CAR_HOST" "mkdir -p '${DEST}' && chown '${OWNER}' '${ENGINE_DIR}' '${DEST}'"
scp "$@" "${CAR_HOST}:${DEST}/"
ssh "$CAR_HOST" "chown '${OWNER}' '${DEST}'/*.json"

echo "Pushed $# layout file(s) to ${DEST}. The ${TARGET} engine reloads them by itself; the app's"
echo "page on the center screen says if a layout was refused and why."
