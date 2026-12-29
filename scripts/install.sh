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

# This path runs before any source checkout, developer tools or Node checks.
install_client() (
  release=https://github.com/fmflurry/fauve/releases/download/client-v0.235.0
  platform="$(uname -s)"
  case "$platform-$(uname -m)" in
    Darwin-arm64 | Darwin-x86_64)
      file=Fauve-Client-macos-universal.zip
      parent="$HOME/Applications"
      app="$parent/Fauve Client.app"
      ;;
    Linux-x86_64 | Linux-amd64)
      file=Fauve-Client-linux-x64.AppImage
      parent="${XDG_DATA_HOME:-$HOME/.local/share}"
      app="$parent/fauve-client"
      ;;
    *) fail "No prebuilt client for $platform $(uname -m)." "Use --source --client-only to build locally." ;;
  esac
  say "Downloading $release/$file to install Fauve Client in $app"
  [ "$dry_run" = 0 ] || exit 0
  mkdir -p "$parent"
  tmp="$(mktemp -d "$parent/.fauve-install.XXXXXXXX")"
  trap 'rm -rf "$tmp"' EXIT
  curl -fsSL --retry 3 "$release/SHA256SUMS" -o "$tmp/SHA256SUMS"
  expected="$(awk -v file="$file" '$2 == file { print $1 }' "$tmp/SHA256SUMS")"
  [ "${#expected}" = 64 ] || fail "Missing or invalid checksum for $file."
  curl -fsSL --retry 3 "$release/$file" -o "$tmp/$file"
  if [ "$platform" = Darwin ]; then
    actual="$(shasum -a 256 < "$tmp/$file")"
  else
    actual="$(sha256sum < "$tmp/$file")"
  fi
  [ "${actual%% *}" = "$expected" ] || fail "Fauve Client checksum mismatch."

  if [ "$platform" = Darwin ]; then
    incoming="$tmp/Fauve Client.app"
    ditto -x -k "$tmp/$file" "$tmp"
    codesign --verify --strict "$incoming"
    is_client() {
      [ "$(plutil -extract CFBundleIdentifier raw "$1/Contents/Info.plist")" = app.fauve.client ]
    }
    is_client "$incoming" || fail "Invalid Fauve Client bundle."
  else
    # Extract the AppImage once so neither launch nor installation requires FUSE.
    chmod +x "$tmp/$file"
    (cd "$tmp" && "./$file" --appimage-extract >/dev/null)
    incoming="$tmp/squashfs-root"
    [ -x "$incoming/AppRun" ] || fail "Invalid Fauve Client AppImage."
    touch "$incoming/.fauve-client"
    is_client() { [ -f "$1/.fauve-client" ]; }
  fi

  if [ -e "$app" ] || [ -L "$app" ]; then
    [ ! -L "$app" ] && is_client "$app" || fail "Already in use: $app"
    mv "$app" "$tmp/previous"
  fi
  if ! mv "$incoming" "$app"; then
    if [ -d "$tmp/previous" ]; then mv "$tmp/previous" "$app"; fi
    fail "Could not install Fauve Client."
  fi
  say "Installed Fauve Client in $app"
  if [ "$platform" = Darwin ]; then
    if [ "$yes" = 0 ]; then open "$app"; fi
  else
    mkdir -p "$parent/applications"
    executable="$(printf '%s' "$app/AppRun" | sed 's/%/%%/g; s/["`$\\]/\\&/g; s/\\/\\\\/g')"
    cat > "$parent/applications/app.fauve.client.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Fauve Client
Exec="$executable"
Icon=$app/.DirIcon
Terminal=false
Categories=Network;
EOF
    if [ "$yes" = 0 ] && [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]; then
      # Report missing desktop libraries instead of silently losing the launch error.
      umask 077
      log="${XDG_STATE_HOME:-$HOME/.local/state}/fauve-client/launch.log"
      mkdir -p "$(dirname "$log")"
      nohup "$app/AppRun" </dev/null >"$log" 2>&1 &
      pid=$!
      sleep 1
      if ! kill -0 "$pid" 2>/dev/null && ! wait "$pid"; then
        tail -n 8 "$log" >&2
        fail "Fauve Client could not start. Check $log."
      fi
    fi
  fi
)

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
  source_install=0
  if [ "${1:-}" = --source ]; then
    source_install=1
    shift
  fi
  client=0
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
      --client-only) client=1 ;;
      *) source_install=1 ;;
    esac
  done
  [ "$expect_dir" = 0 ] || fail "--dir needs a folder"
  if [ "$help" = 1 ]; then
    say "Usage: install.sh [--client-only] [--yes] [--dry-run]"
    say "Download and open Fauve Client. Use --yes to install without opening it."
    say "Source wizard: install.sh --source [--gateway-only | --with-client | --client-only] [--cli] [--yes] [--pair] [--dir <path>] [--dry-run]"
    exit 0
  fi
  if [ "$source_install" = 0 ] && { [ "$client" = 1 ] || [ -z "$dir" ]; }; then
    install_client
    exit 0
  fi

  case "$0" in
    install.sh | */install.sh)
      self_dir="$(cd "$(dirname "$0")/.." && pwd)"
      if [ -z "$dir" ] && [ -f "$self_dir/scripts/install.mjs" ]; then dir="$self_dir"; fi ;;
  esac
  dir="${dir:-${FAUVE_DIR:-$HOME/fauve}}"

  if [ "$dry_run" = 0 ] && [ "$(uname -s)" = Darwin ] && ! xcode-select -p >/dev/null 2>&1; then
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
  use_node
  exec node scripts/install.mjs "$@"
}

# Read the entire script before doing any work when piped from curl.
if [ ! -t 0 ] && (: </dev/tty) 2>/dev/null; then
  main "$@" </dev/tty
else
  main "$@"
fi
