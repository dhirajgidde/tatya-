#!/usr/bin/env bash
# Installs the `tatya` command globally for the current user.
# Re-runnable: safe to invoke after pulling updates.

set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CLI_ENTRY="$REPO_DIR/packages/cli/dist/index.js"
BIN_DIR="${TATYA_BIN_DIR:-$HOME/.local/bin}"
WRAPPER="$BIN_DIR/tatya"

err()  { printf '\033[31m✗ %s\033[0m\n' "$*" >&2; }
info() { printf '\033[36m• %s\033[0m\n' "$*"; }
ok()   { printf '\033[32m✓ %s\033[0m\n' "$*"; }

command -v node >/dev/null || { err "node not found in PATH — install Node.js 18+ first"; exit 1; }

if [ ! -f "$CLI_ENTRY" ]; then
  info "Building tatya (first run) — this may take a minute..."
  command -v pnpm >/dev/null || { err "pnpm not found — install with: npm install -g pnpm"; exit 1; }
  (cd "$REPO_DIR" && pnpm install && pnpm -r build)
fi

[ -f "$CLI_ENTRY" ] || { err "Build did not produce $CLI_ENTRY"; exit 1; }

mkdir -p "$BIN_DIR"
cat > "$WRAPPER" <<EOF
#!/usr/bin/env bash
exec node "$CLI_ENTRY" "\$@"
EOF
chmod +x "$WRAPPER"
ok "Installed wrapper at $WRAPPER"

case ":$PATH:" in
  *":$BIN_DIR:"*)
    ok "$BIN_DIR is on PATH"
    info "Try it: tatya --help"
    ;;
  *)
    SHELL_RC=""
    case "${SHELL:-}" in
      */zsh)  SHELL_RC="$HOME/.zshrc"  ;;
      */bash) SHELL_RC="$HOME/.bashrc" ;;
      */fish) SHELL_RC="$HOME/.config/fish/config.fish" ;;
    esac
    err "$BIN_DIR is NOT on your PATH"
    echo
    echo "  Add this line to ${SHELL_RC:-your shell rc file} and restart your shell:"
    if [ "${SHELL_RC##*/}" = "config.fish" ]; then
      echo "    set -gx PATH \"$BIN_DIR\" \$PATH"
    else
      echo "    export PATH=\"$BIN_DIR:\$PATH\""
    fi
    echo
    echo "  Or run tatya directly with its full path:"
    echo "    $WRAPPER --help"
    exit 1
    ;;
esac
