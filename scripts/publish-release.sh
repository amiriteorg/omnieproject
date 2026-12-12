#!/usr/bin/env bash
# Publishes a release that scripts/installers.sh built (`all`, signed) to the public GitHub repository the app reads its
# updates from, as the release v<version>, marked latest: the installers, the updates with their .sig files,
# latest.json and SHA256SUMS. From then on every Omnie Project whose automatic check is on finds it within a day, and
# offers it; nothing installs before the person's click.
# Usage: scripts/publish-release.sh [<version>]   (tauri.conf.json's version by default)
#
# Needs: gh, signed in to an account that may create releases on the repository (`gh auth status`). The repository is
#   OMNIE_RELEASES_REPO, WCKDai/omnie-releases by default: public, with at least one commit (a README), as GitHub
#   makes the release's tag on its default branch. The source is github.com/amiriteorg/omnieproject; only the built files go there.
# Refuses, before it uploads anything: a test build (OMNIE_UNSIGNED), files that don't match SHA256SUMS, a latest.json
#   for another version, without one of darwin-aarch64, darwin-x86_64 and windows-x86_64, with an empty signature, or
#   with an address that isn't this release's file; and a release that already exists. It changes no release and no
#   file in this checkout.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"
repo="${OMNIE_RELEASES_REPO:-WCKDai/omnie-releases}"
version="${1:-$(node -p 'require("./apps/desktop/src-tauri/tauri.conf.json").version')}"
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || {
  echo "usage: $0 [<version>], a version such as 0.13.0" >&2
  exit 2
}
dir="dist/installers/$version"
[[ -d "$dir" ]] || {
  echo "$dir doesn't exist: build it with scripts/installers.sh all first." >&2
  exit 1
}
[[ ! -e "$dir/UNSIGNED" ]] || {
  echo "$dir is a test build (OMNIE_UNSIGNED): nothing in it is signed. Build the release without OMNIE_UNSIGNED." >&2
  exit 1
}
command -v gh >/dev/null || {
  echo "gh is missing: brew install gh, then gh auth login." >&2
  exit 1
}

(cd "$dir" && shasum -a 256 -c --quiet SHA256SUMS) || {
  echo "The files in $dir don't match SHA256SUMS." >&2
  exit 1
}
# Every platform, signed, at this release's address, and each file there to upload.
OMNIE_DIR="$dir" OMNIE_VERSION="$version" OMNIE_REPO="$repo" node <<'EOF'
const { existsSync, readFileSync } = require("node:fs");
const { join } = require("node:path");
const dir = process.env.OMNIE_DIR;
const version = process.env.OMNIE_VERSION;
const base = `https://github.com/${process.env.OMNIE_REPO}/releases/download/v${version}/`;
const feed = JSON.parse(readFileSync(join(dir, "latest.json"), "utf8"));
const problems = [];
if (feed.version !== version) problems.push(`latest.json is for ${feed.version}, not ${version}`);
if (!feed.notes) problems.push("latest.json has no notes");
if (Number.isNaN(Date.parse(feed.pub_date))) problems.push("latest.json has no pub_date");
for (const platform of ["darwin-aarch64", "darwin-x86_64", "windows-x86_64"]) {
  const entry = feed.platforms?.[platform];
  if (!entry) {
    problems.push(`latest.json has no ${platform}`);
    continue;
  }
  if (!entry.signature) problems.push(`${platform} has no signature`);
  const file = entry.url?.startsWith(base) ? entry.url.slice(base.length) : null;
  if (!file || file.includes("/")) problems.push(`${platform}'s address isn't in ${base}`);
  else if (!existsSync(join(dir, file))) problems.push(`${platform}'s file ${file} isn't in ${dir}`);
  else if (readFileSync(join(dir, `${file}.sig`), "utf8").trim() !== entry.signature) problems.push(`${platform}'s signature isn't ${file}.sig`);
}
if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exit(1);
}
EOF

if gh release view "v$version" --repo "$repo" >/dev/null 2>&1; then
  echo "$repo already has v$version: a published release isn't replaced. Publish a new version instead." >&2
  exit 1
fi
shopt -s nullglob
files=("$dir"/*.dmg "$dir"/*.exe "$dir"/*.tar.gz "$dir"/*.sig "$dir/latest.json" "$dir/SHA256SUMS")
notes="$(mktemp)"
trap 'rm -f "$notes"' EXIT
node -e 'process.stdout.write(JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).notes)' "$dir/latest.json" >"$notes"
echo "Publishing Omnie Project $version to $repo:"
printf '  %s\n' "${files[@]##*/}"
gh release create "v$version" "${files[@]}" --repo "$repo" --title "Omnie Project $version" --notes-file "$notes" --latest
echo "Published. The app reads https://github.com/$repo/releases/latest/download/latest.json"
