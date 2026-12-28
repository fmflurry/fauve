#!/bin/bash
# Called in an isolated checkout. No GitHub writes here.
set -euo pipefail
out=${1:?Pass an empty output directory}
mkdir "$out"
out=$(cd "$out" && pwd)
version=$(node scripts/version.mjs current)
: "${TAURI_SIGNING_PRIVATE_KEY:?Set the path to the Tauri signing key}"
export CI=true
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$PWD/apps/desktop/src-tauri/target}"
for arch in aarch64 x86_64; do
  target="$arch-apple-darwin"
  cpu=arm64
  if [[ "$arch" = x86_64 ]]; then cpu=x64; fi
  node scripts/stage-gateway.mjs --target "darwin-$cpu"
  stage=apps/desktop/src-tauri/gateway-bundle
  for binary in node/bin/node app/dist/live-desktop app/dist/plugin-calendar; do
    lipo "$stage/$binary" -verify_arch "${arch/aarch64/arm64}"
  done
  test -d "$stage/app/node_modules/sherpa-onnx-darwin-$cpu"
  bundle="$CARGO_TARGET_DIR/$target/release/bundle"
  # A previous build must never supply a missing package or signature.
  rm -rf "$bundle/macos" "$bundle/dmg"
  bash scripts/with-macos-signing.sh "$HOME/.tauri/fauve-macos" \
    pnpm --filter @fauve/desktop tauri build --ci --target "$target" --bundles app,dmg \
    --config src-tauri/tauri.bundle.conf.json --config src-tauri/tauri.update.conf.json \
    --config '{"build":{"beforeBuildCommand":""}}'
  app="$bundle/macos/Fauve.app"
  codesign --verify --strict "$app"
  requirement=$(codesign -dr - "$app" 2>&1 | sed -n 's/^designated => //p')
  [[ "$requirement" = *certificate* ]] || { echo "Missing certificate requirement" >&2; exit 1; }
  if [[ "$arch" = aarch64 ]]; then
    first_requirement=$requirement
  else
    codesign --verify -R="$first_requirement" "$app"
  fi
  for suffix in app.tar.gz app.tar.gz.sig; do
    cp "$bundle/macos/Fauve.$suffix" "$out/Fauve-$arch.$suffix"
  done
  cp "$bundle/dmg/Fauve_${version}_${arch/x86_64/x64}.dmg" "$out/"
done
cargo run --locked --manifest-path apps/desktop/src-tauri/Cargo.toml --example update_manifest -- "$out"
(cd "$out" && shasum -a 256 ./* > SHA256SUMS.txt)
