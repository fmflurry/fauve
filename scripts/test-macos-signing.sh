#!/bin/bash
set -euo pipefail

tmp=$(mktemp -d)
chain="$tmp/item.keychain-db"
security create-keychain -p test "$chain"
trap 'security delete-keychain "$chain"; rm -rf "$tmp"' EXIT
unset APPLE_SIGNING_IDENTITY APPLE_CERTIFICATE APPLE_CERTIFICATE_PASSWORD
before=$(security list-keychains -d user)

cat > "$tmp/probe.c" <<'C'
#include <Security/Security.h>
#include <stdio.h>

int main(int argc, char **argv) {
  SecKeychainRef chain;
  UInt32 size = 0;
  void *data = NULL;
  if (SecKeychainSetUserInteractionAllowed(false)) return 1;
  OSStatus status = SecKeychainOpen(argv[1], &chain);
  if (!status) status = SecKeychainUnlock(chain, 4, "test", true);
  if (!status && CREATE) {
    status = SecKeychainAddGenericPassword(chain, 5, "fauve", 4, "test", 4, "fake", NULL);
  }
  if (!status) {
    status = SecKeychainFindGenericPassword(chain, 5, "fauve", 4, "test", &size, &data, NULL);
  }
  printf("create=%d status=%d bytes=%u\n", CREATE, status, size);
  return status || size != 4;
}
C

for create in 1 0; do
  clang -DCREATE=$create -framework Security "$tmp/probe.c" -o "$tmp/Fauve"
  bash scripts/with-macos-signing.sh "$tmp/store" bash -ec '
    codesign -f -i app.fauve.desktop -s "$APPLE_SIGNING_IDENTITY" "$1"
  ' _ "$tmp/Fauve"
  "$tmp/Fauve" "$chain"
done
[[ "$before" = "$(security list-keychains -d user)" ]]
APPLE_SIGNING_IDENTITY='Developer ID Application: Example' bash scripts/with-macos-signing.sh "$tmp/store" \
  bash -c '[[ "$APPLE_SIGNING_IDENTITY" = "Developer ID Application: Example" ]]'
mv "$tmp/store/key.pem" "$tmp/missing"
if bash scripts/with-macos-signing.sh "$tmp/store" true; then exit 1; fi
