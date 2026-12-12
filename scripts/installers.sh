#!/usr/bin/env bash
# Omnie Project's installers and updates for a release, built on a Mac from a clean checkout:
#   mac      a universal .dmg (Apple silicon and Intel), signed with a Developer ID; notarized by Apple and stapled
#            when notary credentials are given, so it opens on any Mac without a warning. And the app's update, the
#            .app.tar.gz with its .sig, which the app installs in place.
#   windows  an NSIS setup .exe for x64, cross-built with cargo-xwin, with its .sig: the same file is the installer and
#            the update. Code-signed when OMNIE_WIN_SIGN_COMMAND is set (below); otherwise unsigned, and SmartScreen
#            warns until it is signed.
# Usage: scripts/installers.sh [mac|windows|all]   (all by default; a release is `all`)
#
# Signing (mac): OMNIE_MAC_IDENTITY, a "Developer ID Application: … (TEAMID)" identity in the keychain
#   (`security find-identity -v -p codesigning` lists them). macOS asks once to let codesign use it.
# Notarizing (mac, optional): an App Store Connect team key, as APPLE_API_KEY (its key ID), APPLE_API_ISSUER (the
#   issuer ID) and APPLE_API_KEY_PATH (the .p8 file, kept outside the repository and deleted afterwards). Tauri
#   notarizes and staples the app with it; this script then notarizes and staples the .dmg. Only a key: its secret stays
#   in a file, where an Apple ID's password would sit on notarytool's command line, visible to `ps`, for minutes.
# Updates (DESK-066): every update is signed with Omnie's updater key (minisign; the app holds its public key in
#   tauri.conf.json and installs nothing without a matching signature). The key: TAURI_SIGNING_PRIVATE_KEY_PATH, its
#   file (e.g. ~/.config/omnieproject/updater/omnie-updater.key; never in the repository), or TAURI_SIGNING_PRIVATE_KEY.
#   Its password, best typed: with neither OMNIE_UPDATER_PASSWORD_FILE nor TAURI_SIGNING_PRIVATE_KEY_PASSWORD set, the
#   script asks for it (unseen, `read -rs`, at a terminal, for up to two minutes) before anything is installed or
#   compiled, and keeps it in a variable of its own shell, never on disk. Without a terminal it asks nothing and stops,
#   unless OMNIE_UPDATER_PASSWORD_STDIN=1 says the password comes on standard input (from a password manager's command,
#   piped in: `op read … | OMNIE_UPDATER_PASSWORD_STDIN=1 scripts/installers.sh all`). Or OMNIE_UPDATER_PASSWORD_FILE, a file of its own (chmod 600): read once, as the script
#   starts. A file still on disk during the compile can be read by any of the build's dependencies, which run as you,
#   so remove it (or eject the disk image it is on) before the compile starts, once the script says it has read it; and
#   so with TAURI_SIGNING_PRIVATE_KEY_PASSWORD, which is in your shell's environment for every command you start. The
#   key file itself is on disk throughout, encrypted with that password. Never an argument: `ps` shows every
#   process's arguments.
#   Where they go: this script takes them out of the environment at once, so `bun install` and the compile never see
#   them in theirs. It compiles first (`tauri build --no-bundle`: every dependency's install script, build.rs and
#   proc-macro runs then), and only then sets TAURI_SIGNING_PRIVATE_KEY (the key or its path) and
#   TAURI_SIGNING_PRIVATE_KEY_PASSWORD, for one command: `tauri bundle`, which compiles nothing. While it runs they are
#   visible to it and to what it starts: codesign, notarization, the .dmg's script, and on Windows makensis and
#   OMNIE_WIN_SIGN_COMMAND. Tauri makes the update and signs it there (with the version it is for).
# Windows code signing (prepared; no certificate yet): OMNIE_WIN_SIGN_COMMAND, a command with %1 where the file goes,
#   run on this Mac for the app, the uninstaller and the setup .exe (Tauri's bundle.windows.signCommand), before the
#   update's signature is made, so the update carries the code signature too. Its secrets from the environment or a
#   file, never written into the command. Two forms, with jsign (https://ebourg.github.io/jsign/):
#     Azure Trusted Signing (an Azure token in AZURE_TOKEN, from `az account get-access-token --resource
#     https://codesigning.azure.net --query accessToken -o tsv`):
#       OMNIE_WIN_SIGN_COMMAND='jsign --storetype TRUSTEDSIGNING --keystore weu.codesigning.azure.net
#         --storepass env:AZURE_TOKEN --alias <account>/<certificate profile> --tsaurl http://timestamp.acs.microsoft.com
#         --tsmode RFC3161 %1'
#     An OV or EV certificate on a hardware token or cloud HSM (the token's PIN in TOKEN_PIN; YUBIKEY, or PKCS11 with a
#     provider config, or the HSM's own store type, such as DIGICERTONE or ESIGNER):
#       OMNIE_WIN_SIGN_COMMAND='jsign --storetype PKCS11 --keystore <provider.cfg> --storepass env:TOKEN_PIN
#         --alias <key alias> --tsaurl http://timestamp.digicert.com %1'
# Test builds: OMNIE_UNSIGNED=1 signs nothing (no Developer ID, no notarization, no updater key, no Windows signing),
#   to see that the installers, the updates and latest.json are made. Its latest.json has empty signatures and the
#   folder an UNSIGNED file, and scripts/publish-release.sh refuses it.
# Needs (windows): cargo-xwin (`cargo install --locked cargo-xwin`; it downloads Microsoft's CRT and Windows SDK under
#   Microsoft's licence), makensis (`brew install nsis`) and lld (`brew install llvm lld`). The Rust targets are added
#   here, to the toolchain rust-toolchain.toml pins.
# Out: dist/installers/<version>/, emptied first, then this run's files, named without spaces so they are the same on
#   GitHub: the installers, the updates and their .sig files, latest.json (the release feed the app reads: the version,
#   its CHANGELOG section as notes, the time, and per platform the update's address on WCKDai/omnie-releases and its
#   signature), and SHA256SUMS. Nothing is uploaded anywhere: scripts/publish-release.sh does that.
set -euo pipefail
# Nothing a caller set carries the updater password further: no tracing (it would print it), no exporting of every
# variable (an exported SHELLOPTS can turn both on), and this script's own names start unset, so none is already
# exported when the password is put in it (bash keeps an inherited variable exported when it is assigned). Nor are
# this script's own options passed on to what it runs, as an exported SHELLOPTS would.
set +x +a
export -n SHELLOPTS BASHOPTS
unset updater_key updater_key_path updater_password updater_password_set

what="${1:-all}"
case "$what" in mac | windows | all) ;; *)
  echo "usage: $0 [mac|windows|all]" >&2
  exit 2
  ;;
esac

# The updater key and its password, out of the environment before any command runs, into variables of this shell
# that no command it starts can see; back only for `tauri bundle` (with_updater_key).
updater_key="${TAURI_SIGNING_PRIVATE_KEY:-}"
updater_key_path="${TAURI_SIGNING_PRIVATE_KEY_PATH:-}"
updater_password_set="${TAURI_SIGNING_PRIVATE_KEY_PASSWORD+set}"
updater_password="${TAURI_SIGNING_PRIVATE_KEY_PASSWORD:-}"
unset TAURI_SIGNING_PRIVATE_KEY TAURI_SIGNING_PRIVATE_KEY_PATH TAURI_SIGNING_PRIVATE_KEY_PASSWORD

root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"
if [[ -n "$(git status --porcelain)" ]]; then
  echo "The checkout isn't clean: installers are built from a committed state only." >&2
  exit 1
fi
unsigned=no
case "${OMNIE_UNSIGNED:-}" in
"" | 0) ;;
1)
  unsigned=yes
  echo "OMNIE_UNSIGNED=1: a test build. Nothing is signed or notarized, and the updates carry no signature: not for release." >&2
  ;;
*)
  echo "OMNIE_UNSIGNED is 1 for a test build, or unset." >&2
  exit 2
  ;;
esac
# Notary credentials are all there or none are, checked before a build that takes minutes.
notarize=no
if [[ "$what" != windows && "$unsigned" == no ]]; then
  : "${OMNIE_MAC_IDENTITY:?set OMNIE_MAC_IDENTITY to a Developer ID Application identity, or OMNIE_UNSIGNED=1 for a test build}"
  if [[ -n "${APPLE_ID:-}${APPLE_PASSWORD:-}" ]]; then
    echo "Notarize with an App Store Connect key (APPLE_API_KEY, APPLE_API_ISSUER, APPLE_API_KEY_PATH), not an Apple ID; unset APPLE_ID and APPLE_PASSWORD." >&2
    exit 2
  fi
  if [[ -n "${APPLE_API_KEY:-}${APPLE_API_ISSUER:-}${APPLE_API_KEY_PATH:-}" ]]; then
    for var in APPLE_API_KEY APPLE_API_ISSUER APPLE_API_KEY_PATH; do
      [[ -n "${!var:-}" ]] || {
        echo "$var is missing: notarizing needs APPLE_API_KEY, APPLE_API_ISSUER and APPLE_API_KEY_PATH together." >&2
        exit 2
      }
    done
    [[ -f "$APPLE_API_KEY_PATH" ]] || {
      echo "APPLE_API_KEY_PATH isn't a file." >&2
      exit 2
    }
    notarize=yes
  fi
fi
# The updater key, checked before the build too: Tauri signs each update as it makes it, and fails at the end without.
no_sign=()
if [[ "$unsigned" == yes ]]; then
  # --no-sign: no code signing, and no updater signature (Tauri says "Updater signing is skipped").
  no_sign=(--no-sign)
  updater_key="" updater_key_path="" updater_password_set="" updater_password=""
else
  if [[ -z "$updater_key" ]]; then
    [[ -n "$updater_key_path" ]] || {
      echo "Updates are signed with Omnie's updater key: set TAURI_SIGNING_PRIVATE_KEY_PATH to its file (see the top of $0)," >&2
      echo "or OMNIE_UNSIGNED=1 for a test build that signs nothing." >&2
      exit 2
    }
    [[ -f "$updater_key_path" ]] || {
      echo "TAURI_SIGNING_PRIVATE_KEY_PATH isn't a file." >&2
      exit 2
    }
    # `tauri bundle` takes the key's path in TAURI_SIGNING_PRIVATE_KEY.
    updater_key="$updater_key_path"
  fi
  # The password, into this shell's own variable before anything is installed or compiled.
  if [[ -n "${OMNIE_UPDATER_PASSWORD_FILE:-}" ]]; then
    [[ -f "$OMNIE_UPDATER_PASSWORD_FILE" && -r "$OMNIE_UPDATER_PASSWORD_FILE" ]] || {
      echo "OMNIE_UPDATER_PASSWORD_FILE isn't a file this script can read." >&2
      exit 2
    }
    updater_password="$(<"$OMNIE_UPDATER_PASSWORD_FILE")"
    echo "Read the updater key's password from OMNIE_UPDATER_PASSWORD_FILE: remove that file before the compile reaches your dependencies." >&2
  elif [[ "$updater_password_set" != set ]]; then
    # Asked only where someone can answer: a terminal, or standard input named as the password's source. Never a wait
    # on input that may never come.
    if [[ -t 0 ]]; then
      printf "The updater key's password (not shown): " >&2
    elif [[ "${OMNIE_UPDATER_PASSWORD_STDIN:-}" != 1 ]]; then
      echo "The updater key's password is missing: no terminal to ask at. Use OMNIE_UPDATER_PASSWORD_STDIN=1 with it on standard input, or see the top of $0." >&2
      exit 2
    fi
    updater_password=""
    read_status=0
    IFS= read -rs -t 120 updater_password || read_status=$?
    # 1 is the end of the input after a password without a newline; more is the time running out.
    if ((read_status > 1)) || [[ -z "$updater_password" ]]; then
      updater_password=""
      echo >&2
      echo "The updater key's password is missing: nothing was typed or given in time; see the top of $0." >&2
      exit 2
    fi
    [[ ! -t 0 ]] || echo >&2
  fi
fi
# Runs one command with the updater key and its password in its environment, and in nothing else's: for
# `tauri bundle`, after everything is compiled. A test build has neither.
with_updater_key() {
  if [[ "$unsigned" == yes ]]; then
    "$@"
    return
  fi
  (
    export TAURI_SIGNING_PRIVATE_KEY="$updater_key" TAURI_SIGNING_PRIVATE_KEY_PASSWORD="$updater_password"
    "$@"
  )
}
win_config=()
if [[ "$what" != mac ]]; then
  if [[ -n "${OMNIE_WIN_SIGN_COMMAND:-}" && "$unsigned" == no ]]; then
    [[ "$OMNIE_WIN_SIGN_COMMAND" == *%1* ]] || {
      echo "OMNIE_WIN_SIGN_COMMAND needs %1 where the file to sign goes." >&2
      exit 2
    }
    # As JSON, so the command's quotes and spaces reach Tauri as written.
    win_config=(--config "$(node -e 'process.stdout.write(JSON.stringify({ bundle: { windows: { signCommand: process.env.OMNIE_WIN_SIGN_COMMAND } } }))')")
  fi
fi
version="$(node -p 'require("./apps/desktop/src-tauri/tauri.conf.json").version')"
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || {
  echo "No version in tauri.conf.json." >&2
  exit 1
}
commit="$(git rev-parse --short HEAD)"
out="dist/installers/$version"
rm -rf "$out"
mkdir -p "$out"
export PATH="$HOME/.cargo/bin:$PATH"
echo "Omnie Project $version from $commit → $out"
# The webview is built from exactly what bun.lock says, never from whatever node_modules last held.
bun install --frozen-lockfile

# The update and its signature beside the installers. A test build has no signature to copy.
take_update() {
  local from="$1" to="$2"
  cp "$from" "$out/$to"
  if [[ "$unsigned" == yes ]]; then
    [[ ! -e "$from.sig" ]] || {
      echo "A test build made a signature: $from.sig" >&2
      exit 1
    }
  else
    [[ -s "$from.sig" ]] || {
      echo "The update has no signature: $from.sig" >&2
      exit 1
    }
    cp "$from.sig" "$out/$to.sig"
  fi
}

mac() {
  rustup target add aarch64-apple-darwin x86_64-apple-darwin >/dev/null
  local identity=()
  [[ "$unsigned" == yes ]] || identity=(APPLE_SIGNING_IDENTITY="$OMNIE_MAC_IDENTITY")
  # Compiled first, with no secret in the environment; then bundled, signed and notarized, with the updater key.
  # CI=true: the .dmg's window isn't laid out through Finder, which needs a logged-in desktop session to script.
  # bundle.createUpdaterArtifacts (tauri.conf.json) makes the update, "Omnie Project.app.tar.gz", beside the app.
  (cd apps/desktop && env CI=true bun run tauri build --target universal-apple-darwin --no-bundle)
  (cd apps/desktop && with_updater_key env CI=true ${identity[@]+"${identity[@]}"} bun run tauri bundle \
    --target universal-apple-darwin --bundles app,dmg ${no_sign[@]+"${no_sign[@]}"})
  local bundle="target/universal-apple-darwin/release/bundle"
  local app="$bundle/macos/Omnie Project.app"
  local dmg="$bundle/dmg/Omnie Project_${version}_universal.dmg"
  if [[ "$unsigned" == no ]]; then
    codesign --verify --deep --strict "$app"
  fi
  local archs
  archs=" $(lipo -archs "$app/Contents/MacOS/omnie-desktop") "
  [[ "$archs" == *" x86_64 "* && "$archs" == *" arm64 "* ]] || {
    echo "The app isn't universal:$archs" >&2
    exit 1
  }
  if [[ "$notarize" == yes ]]; then
    xcrun notarytool submit "$dmg" --key "$APPLE_API_KEY_PATH" --key-id "$APPLE_API_KEY" --issuer "$APPLE_API_ISSUER" --wait
    xcrun stapler staple "$dmg"
    xcrun stapler validate "$dmg"
    spctl --assess --type open --context context:primary-signature --verbose "$dmg"
    spctl --assess --type exec --verbose "$app"
  elif [[ "$unsigned" == no ]]; then
    echo "No notary credentials: the .dmg is signed, not notarized, so Gatekeeper warns on other Macs." >&2
  fi
  cp "$dmg" "$out/Omnie-Project_${version}_universal.dmg"
  # One update for both: the app is universal.
  take_update "$bundle/macos/Omnie Project.app.tar.gz" "Omnie-Project_${version}_universal.app.tar.gz"
}

windows() {
  for tool in cargo-xwin makensis lld-link; do
    command -v "$tool" >/dev/null || {
      echo "$tool is missing; see the top of $0." >&2
      exit 1
    }
  done
  rustup target add x86_64-pc-windows-msvc >/dev/null
  (cd apps/desktop && bun run tauri build --runner cargo-xwin --target x86_64-pc-windows-msvc --no-bundle)
  (cd apps/desktop && with_updater_key bun run tauri bundle --target x86_64-pc-windows-msvc --bundles nsis \
    ${win_config[@]+"${win_config[@]}"} ${no_sign[@]+"${no_sign[@]}"})
  if [[ ${#win_config[@]} -gt 0 ]]; then
    echo "The Windows app, uninstaller and setup .exe were signed with OMNIE_WIN_SIGN_COMMAND."
  else
    echo "Windows: unsigned (no OMNIE_WIN_SIGN_COMMAND), so SmartScreen warns." >&2
  fi
  # The setup .exe is the installer and the update (bundle.createUpdaterArtifacts): the same file twice over.
  take_update "target/x86_64-pc-windows-msvc/release/bundle/nsis/Omnie Project_${version}_x64-setup.exe" \
    "Omnie-Project_${version}_x64-setup.exe"
}

case "$what" in
mac) mac ;;
windows) windows ;;
all)
  mac
  windows
  ;;
esac

shopt -s nullglob
built=("$out"/*.dmg "$out"/*.exe)
[[ ${#built[@]} -gt 0 ]] || {
  echo "Nothing was built." >&2
  exit 1
}
# The release feed, in Tauri's format. Its notes are this version's CHANGELOG section; a release has one.
OMNIE_VERSION="$version" OMNIE_OUT="$out" OMNIE_UNSIGNED="$unsigned" node <<'EOF'
const { existsSync, readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const version = process.env.OMNIE_VERSION;
const out = process.env.OMNIE_OUT;
const unsigned = process.env.OMNIE_UNSIGNED === "yes";
const lines = readFileSync("CHANGELOG.md", "utf8").split("\n");
const start = lines.findIndex((l) => l.startsWith(`## ${version} `) || l === `## ${version}`);
let notes = "";
if (start === -1) {
  if (!unsigned) {
    console.error(`CHANGELOG.md has no section for ${version}: a release's notes come from it.`);
    process.exit(1);
  }
  console.error(`CHANGELOG.md has no section for ${version}: this test build's latest.json has no notes.`);
} else {
  const end = lines.findIndex((l, i) => i > start && l.startsWith("## "));
  notes = lines.slice(start + 1, end === -1 ? undefined : end).join("\n").trim();
}
const base = `https://github.com/WCKDai/omnie-releases/releases/download/v${version}`;
const entry = (file) => {
  const sig = join(out, `${file}.sig`);
  return { signature: existsSync(sig) ? readFileSync(sig, "utf8").trim() : "", url: `${base}/${file}` };
};
const platforms = {};
const mac = `Omnie-Project_${version}_universal.app.tar.gz`;
if (existsSync(join(out, mac))) {
  platforms["darwin-aarch64"] = entry(mac);
  platforms["darwin-x86_64"] = entry(mac);
}
const win = `Omnie-Project_${version}_x64-setup.exe`;
if (existsSync(join(out, win))) platforms["windows-x86_64"] = entry(win);
const pubDate = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
writeFileSync(join(out, "latest.json"), `${JSON.stringify({ version, notes, pub_date: pubDate, platforms }, null, 2)}\n`);
const missing = ["darwin-aarch64", "darwin-x86_64", "windows-x86_64"].filter((p) => !platforms[p]);
if (missing.length > 0) console.error(`latest.json has no ${missing.join(", ")}: a release is built with \`all\`.`);
EOF
if [[ "$unsigned" == yes ]]; then
  echo "A test build: nothing here is signed. scripts/publish-release.sh refuses this folder." >"$out/UNSIGNED"
  echo "Test build: no updater signatures; latest.json's signatures are empty, and $out/UNSIGNED says so." >&2
fi
files=("$out"/*)
(cd "$out" && shasum -a 256 -- "${files[@]##*/}" >SHA256SUMS)
echo "Done:"
ls -l "$out"
