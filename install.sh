#!/usr/bin/env bash
set -euo pipefail

UUID="shake-cursor@tylerlmelton"
SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEST_DIR="${HOME}/.local/share/cinnamon/extensions/${UUID}"

case "${1:-}" in
    --uninstall)
        if [ -L "${DEST_DIR}" ] || [ -e "${DEST_DIR}" ]; then
            rm -rf "${DEST_DIR}"
            echo "Removed ${DEST_DIR}"
            echo "Disable or reload Cinnamon (Alt+F2 -> r on X11) if the extension was active."
        else
            echo "${UUID} is not installed at ${DEST_DIR}"
        fi
        exit 0
        ;;
    --symlink)
        mkdir -p "$(dirname "${DEST_DIR}")"
        if [ -L "${DEST_DIR}" ] || [ -e "${DEST_DIR}" ]; then
            echo "Removing existing ${DEST_DIR}..."
            rm -rf "${DEST_DIR}"
        fi
        ln -s "${SRC_DIR}" "${DEST_DIR}"
        echo "Symlinked ${SRC_DIR} -> ${DEST_DIR}"
        ;;
    ""|--copy)
        mkdir -p "$(dirname "${DEST_DIR}")"
        if [ -L "${DEST_DIR}" ] || [ -e "${DEST_DIR}" ]; then
            echo "Removing existing ${DEST_DIR}..."
            rm -rf "${DEST_DIR}"
        fi
        mkdir -p "${DEST_DIR}"
        cp -f \
            "${SRC_DIR}/metadata.json" \
            "${SRC_DIR}/settings-schema.json" \
            "${SRC_DIR}/extension.js" \
            "${SRC_DIR}/shakeDetector.js" \
            "${SRC_DIR}/xcursorLoader.js" \
            "${DEST_DIR}/"
        echo "Installed ${UUID} to ${DEST_DIR}"
        ;;
    -h|--help)
        echo "Usage: $0 [--copy | --symlink | --uninstall]"
        exit 0
        ;;
    *)
        echo "Unknown option: $1" >&2
        echo "Usage: $0 [--copy | --symlink | --uninstall]" >&2
        exit 1
        ;;
esac

echo ""
echo "Next steps:"
echo "  1. Open System Settings -> Extensions (or run: cinnamon-settings extensions)"
echo "  2. Enable 'Shake Cursor' and click the gear icon to customize settings."
echo "  3. If Cinnamon was already running and you don't see it listed yet, reload Cinnamon:"
echo "     Press Alt+F2, type 'r', and press Enter (X11) or log out and back in."
