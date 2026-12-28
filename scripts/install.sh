#!/bin/sh
set -eu

repo_url="${FAUVE_REPO_URL:-}"
node_min_major=22
node_min_minor=16

say() { printf '  %s\n' "$*"; }
fail() {
  printf '\n  \342\234\227 %s\n' "$1" >&2
  shift
  for line in "$@"; do printf '    %s\n' "$line" >&2; done
  exit 1
}

dir=""
help=0
dry_run=0
expect_dir=0
for arg in "$@"; do
  if [ "$expect_dir" = 1 ]; then
    dir="$arg"
    expect_dir=0
    continue
  fi
  case "$arg" in
    --dir) expect_dir=1 ;;
    --dir=*) dir="${arg#--dir=}" ;;
    --help | -h) help=1 ;;
    --dry-run) dry_run=1 ;;
  esac
done

os="$(uname -s)"
case "$os" in
  Darwin) node_hint="Install Node.js 22 LTS from https://nodejs.org (or: brew install node@22)" ;;
  *) node_hint="Install Node.js 22 LTS from https://nodejs.org or your package manager (e.g. nvm install 22)" ;;
esac

if ! command -v node >/dev/null 2>&1; then
  fail "Node.js is missing." "$node_hint" "Then run this command again."
fi
node_version="$(node -p 'process.versions.node' 2>/dev/null || echo 0.0.0)"
node_major="${node_version%%.*}"
node_rest="${node_version#*.}"
node_minor="${node_rest%%.*}"
if [ "$node_major" -lt "$node_min_major" ] || {
  [ "$node_major" -eq "$node_min_major" ] && [ "$node_minor" -lt "$node_min_minor" ]
}; then
  fail "Node.js $node_version is too old: Fauve needs $node_min_major.$node_min_minor or newer (node:sqlite)." "$node_hint"
fi

self_dir=""
case "$0" in
  install.sh | */install.sh) self_dir="$(cd "$(dirname "$0")/.." 2>/dev/null && pwd || true)" ;;
esac
if [ -z "$dir" ] && [ -n "$self_dir" ] && [ -f "$self_dir/scripts/install.mjs" ]; then
  dir="$self_dir"
fi
if [ -z "$dir" ]; then
  dir="${FAUVE_DIR:-$HOME/fauve}"
fi

if [ "$help" = 0 ] && [ ! -f "$dir/scripts/install.mjs" ]; then
  if ! command -v git >/dev/null 2>&1; then
    case "$os" in
      Darwin) fail "git is missing." "Install it with: xcode-select --install" ;;
      *) fail "git is missing." "Install it with your package manager, e.g. sudo apt install git" ;;
    esac
  fi
  if [ -e "$dir" ] && [ -n "$(ls -A "$dir" 2>/dev/null)" ]; then
    fail "$dir exists and is not a Fauve checkout." "Pass --dir <empty folder>, or set FAUVE_DIR."
  fi
  say "Cloning Fauve into $dir"
  if [ "$dry_run" = 1 ]; then
    say "\$ git clone $repo_url $dir"
    say "(dry run: the wizard runs once the clone exists)"
    exit 0
  fi
  [ -n "$repo_url" ] || fail "Set FAUVE_REPO_URL to clone Fauve or run the installer in your local checkout."
  git clone -- "$repo_url" "$dir"
fi

if [ "$help" = 1 ] && [ ! -f "$dir/scripts/install.mjs" ]; then
  say "Usage: install.sh [--gateway-only | --with-client] [--yes] [--pair] [--dir <path>] [--dry-run]"
  say "Clone Fauve, then run: sh scripts/install.sh --help for every option."
  exit 0
fi

cd "$dir"
if [ ! -t 0 ] && (: </dev/tty) 2>/dev/null; then
  exec node scripts/install.mjs "$@" </dev/tty
fi
exec node scripts/install.mjs "$@"
