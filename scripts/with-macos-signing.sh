#!/bin/bash
set -euo pipefail

store=$1
shift
if [[ -n "${APPLE_CERTIFICATE:-}" || ( -n "${APPLE_SIGNING_IDENTITY:-}" && "$APPLE_SIGNING_IDENTITY" != - ) ]]; then
  exec "$@"
fi

mask=$(umask)
umask 077
mkdir -p "$(dirname "$store")"
openssl=/usr/bin/openssl
if mkdir "$store" 2>/dev/null; then
  "$openssl" req -new -x509 -newkey rsa:3072 -nodes -days 3650 \
    -subj '/CN=Fauve macOS Publisher' -keyout "$store/key.pem" -out "$store/cert.pem" \
    -config <(printf '%s\n' '[req]' 'distinguished_name=dn' 'x509_extensions=ext' '[dn]' \
      '[ext]' 'basicConstraints=critical,CA:FALSE' 'keyUsage=critical,digitalSignature' \
      'extendedKeyUsage=critical,codeSigning')
elif [[ ! -s "$store/cert.pem" || ! -s "$store/key.pem" ]]; then
  echo "Incomplete macOS signing identity. Restore $store from backup." >&2
  exit 1
fi

tmp=$(mktemp -d)
chain="$tmp/signing.keychain-db"
cleanup() {
  if [[ -f "$chain" ]]; then security delete-keychain "$chain"; fi
  rm -rf "$tmp"
}
trap cleanup EXIT
password=$("$openssl" rand -hex 32)
"$openssl" pkcs12 -export -in "$store/cert.pem" -inkey "$store/key.pem" \
  -out "$tmp/signing.p12" -passout "pass:$password"
security create-keychain -p "$password" "$chain"
security set-keychain-settings -lut 7200 "$chain"
security import "$tmp/signing.p12" -k "$chain" -P "$password" -T /usr/bin/codesign
rm "$tmp/signing.p12"
security set-key-partition-list -S apple-tool: -s -k "$password" "$chain" >/dev/null
# Tauri invokes codesign by identity and searches the user's keychain list.
existing=$(security list-keychains -d user)
[[ -n "$existing" ]] || { echo "No publisher keychains found" >&2; exit 1; }
printf '%s\n' "$existing" | xargs security list-keychains -d user -s "$chain"
fingerprint=$("$openssl" x509 -in "$store/cert.pem" -noout -fingerprint -sha1)
fingerprint=${fingerprint#*=}
export APPLE_SIGNING_IDENTITY=${fingerprint//:/}
umask "$mask"
"$@"
