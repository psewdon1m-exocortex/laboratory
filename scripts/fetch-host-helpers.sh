#!/usr/bin/env bash
set -euo pipefail

# The release workflow verifies and extracts the exact Servitor host installer first.
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
bundle="${UPDATER_BUNDLE_DIR:-$root/.release-inputs/updater}"
destination="${HOST_HELPER_BUNDLE_DIR:-$root/.release-inputs/helpers}/servitor-backup"
repository="${SERVITOR_REPOSITORY:-psewdon1m-exocortex/servitor}"
version="$(tr -d '[:space:]' < "$root/.release/servitor.version")"
tag="$(tr -d '[:space:]' < "$root/.release/servitor.tag")"
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ && "$tag" == "servitor-v$version" ]]
mkdir -p "$destination"
gh release view "$tag" --repo "$repository" \
  --json isDraft,isPrerelease,tagName --jq 'select(.isDraft == false and .isPrerelease == false) | .tagName' | grep -Fx "$tag"
gh release download "$tag" --repo "$repository" --dir "$destination" \
  --pattern "servitor-$version-linux-amd64.tar.gz" \
  --pattern 'servitor-release-linux-amd64.json' \
  --pattern 'servitor-release-linux-amd64.json.sig.json'
"$bundle/updater-linux-amd64" host capabilities | jq -e '.signed_servitor_backup_payload == true'
EXOCORTEX_RELEASE_TRUST_DIR="$bundle/release-trust" \
  "$bundle/updater-linux-amd64" verify-release "$destination" --platform linux-amd64 | \
  jq -e --arg version "$version" '.version == $version'
