#!/bin/sh
set -eu

repo_url="${FAUVE_REPO_URL:-https://github.com/fmflurry/fauve.git}"
tools="$HOME/.fauve/tools"

say() { printf '  %s\n' "$*"; }
fail() {
  printf '\n  \342\234\227 %s\n' "$1" >&2
  shift
  for line in "$@"; do printf '    %s\n' "$line" >&2; done
  exit 1
}

get_source() {
  if [ -e "$dir" ] && { [ ! -d "$dir" ] || [ -n "$(ls -A "$dir")" ]; }; then
    fail "$dir exists and is not a Fauve checkout." "Pass --dir <empty folder>, or set FAUVE_DIR."
  fi
  if command -v git >/dev/null 2>&1; then
    say "Cloning Fauve into $dir"
    if [ "$dry_run" = 1 ]; then
      say "\$ git clone $repo_url $dir"
      exit 0
    fi
    git clone -- "$repo_url" "$dir"
  else
    [ -z "${FAUVE_REPO_URL:-}" ] || fail "Install Git to clone FAUVE_REPO_URL."
    say "Downloading Fauve into $dir without Git"
    [ "$dry_run" = 0 ] || exit 0
    (
      tmp="$(mktemp -d)"
      trap 'rm -rf "$tmp"' EXIT
      curl -fsSL https://codeload.github.com/fmflurry/fauve/tar.gz/refs/heads/master -o "$tmp/fauve.tar.gz"
      mkdir -p "$dir"
      tar -xzf "$tmp/fauve.tar.gz" -C "$dir" --strip-components=1
    )
  fi
}

# Use a private, checksum-verified runtime when the system Node cannot build the web app.
use_node() {
  if command -v node >/dev/null 2>&1 && node -e "process.exit(require('./scripts/install-lib.mjs').supportsBuildNode(process.version) ? 0 : 1)" 2>/dev/null; then
    return
  fi
  if [ ! -f scripts/node-shasums.txt ]; then
    fail "This folder predates the one-line installer." "Update your checkout or set FAUVE_DIR to an empty folder."
  fi
  case "$(uname -s)" in
    Darwin) platform=darwin ;;
    Linux) platform=linux ;;
    *) fail "Install a supported Node.js LTS from https://nodejs.org and try again." ;;
  esac
  case "$(uname -m)" in
    x86_64 | amd64) arch=x64 ;;
    arm64 | aarch64) arch=arm64 ;;
    *) fail "Install a supported Node.js LTS from https://nodejs.org and try again." ;;
  esac
  entry="$(grep -- "-$platform-$arch\.tar\.gz$" scripts/node-shasums.txt)" ||
    fail "No verified Node.js download for $platform-$arch. Install Node.js from https://nodejs.org."
  archive="${entry##* }"
  version="${archive#node-}"
  bin="$tools/${archive%.tar.gz}/bin"
  if [ ! -x "$bin/node" ]; then
    if [ "$dry_run" = 1 ]; then
      say "Would install $archive in $tools and start the wizard."
      exit 0
    fi
    say "Installing $archive in $tools"
    (
      umask 077
      mkdir -p "$tools"
      tmp="$(mktemp -d "$tools/.node.XXXXXXXX")"
      trap 'rm -rf "$tmp"' EXIT
      cd "$tmp"
      curl -fsSL "https://nodejs.org/dist/${version%%-*}/$archive" -o "$archive"
      if [ "$platform" = darwin ]; then
        printf '%s\n' "$entry" | shasum -a 256 -c -
      else
        printf '%s\n' "$entry" | sha256sum -c -
      fi
      tar -xzf "$archive"
      mv "${archive%.tar.gz}" "$tools/"
    )
  fi
  export PATH="$bin:$PATH"
}

main() {
  dir=""
  help=0
  yes=0
  dry_run=0
  expect_dir=0
  for arg in "$@"; do
    if [ "$expect_dir" = 1 ]; then
      case "$arg" in '' | --*) fail "--dir needs a folder" ;; esac
      dir="$arg"
      expect_dir=0
      continue
    fi
    case "$arg" in
      --dir) expect_dir=1 ;;
      --dir=) fail "--dir needs a folder" ;;
      --dir=*) dir="${arg#--dir=}" ;;
      --help | -h) help=1 ;;
      --yes | -y) yes=1 ;;
      --dry-run) dry_run=1 ;;
    esac
  done
  [ "$expect_dir" = 0 ] || fail "--dir needs a folder"

  case "$0" in
    install.sh | */install.sh)
      self_dir="$(cd "$(dirname "$0")/.." && pwd)"
      if [ -z "$dir" ] && [ -f "$self_dir/scripts/install.mjs" ]; then dir="$self_dir"; fi ;;
  esac
  dir="${dir:-${FAUVE_DIR:-$HOME/fauve}}"

  if [ "$help" = 1 ] && { [ ! -f "$dir/scripts/install.mjs" ] || ! command -v node >/dev/null 2>&1; }; then
    say "Usage: install.sh [--gateway-only | --with-client | --client-only] [--cli] [--yes] [--pair] [--dir <path>] [--dry-run]"
    exit 0
  fi
  if [ "$help" = 0 ] && [ "$dry_run" = 0 ] && [ "$(uname -s)" = Darwin ] && ! xcode-select -p >/dev/null 2>&1; then
    if [ "$yes" = 0 ] && [ -t 0 ]; then
      say "Fauve needs Apple's Command Line Tools. Choose Install in the macOS dialog."
      xcode-select --install
      say "Press Enter when the installation has finished."
      read -r answer
    fi
    xcode-select -p >/dev/null 2>&1 || fail "Run xcode-select --install, then try again."
  fi
  if [ ! -f "$dir/scripts/install.mjs" ] || [ ! -f "$dir/scripts/install-lib.mjs" ]; then get_source; fi
  cd "$dir"
  if [ "$help" = 0 ]; then use_node; fi
  exec node scripts/install.mjs "$@"
}

# Read the entire script before doing any work when piped from curl.
if [ ! -t 0 ] && (: </dev/tty) 2>/dev/null; then
  main "$@" </dev/tty
else
  main "$@"
fi
