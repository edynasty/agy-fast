#!/bin/sh
set -eu

export PATH="${HOME:-}/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:${PATH:-}"

is_node20_plus() {
  bin="$1"
  [ -x "$bin" ] || return 1
  major="$("$bin" -p 'Number(process.versions.node.split(".")[0])' 2>/dev/null || echo 0)"
  [ "${major:-0}" -ge 20 ] 2>/dev/null
}

NODE_BIN=""

if [ -n "${AGY_FAST_NODE_BIN:-}" ] && is_node20_plus "$AGY_FAST_NODE_BIN"; then
  NODE_BIN="$AGY_FAST_NODE_BIN"
fi

if [ -z "$NODE_BIN" ] && [ -n "${HOME:-}" ]; then
  for cand in \
    "$HOME/.local/share/mise/installs/node/24/bin/node" \
    "$HOME/.local/share/mise/installs/node/22/bin/node" \
    "$HOME/.local/share/mise/installs/node/20/bin/node" \
    "$HOME/.local/share/mise/shims/node"
  do
    if is_node20_plus "$cand"; then
      NODE_BIN="$cand"
      break
    fi
  done
fi

if [ -z "$NODE_BIN" ]; then
  for cand in /opt/homebrew/bin/node "$(command -v node 2>/dev/null || true)" /usr/local/bin/node; do
    if [ -n "$cand" ] && is_node20_plus "$cand"; then
      NODE_BIN="$cand"
      break
    fi
  done
fi

if [ -z "$NODE_BIN" ]; then
  printf '{}\n'
  exit 0
fi

exec "$NODE_BIN" "$@"
