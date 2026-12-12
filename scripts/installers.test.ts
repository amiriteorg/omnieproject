import { spawnSync } from "node:child_process";
import { chmodSync, closeSync, copyFileSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// scripts/installers.sh's handling of the updater key (DESK-066), run in a folder of its own with stand-ins for bun,
// git, rustup, lipo, codesign and shasum: each records its arguments, the key and password it was given in Tauri's
// variables, and how many of its environment's variables hold the password or the key's contents under any name.
// The key and the password are invented; nothing is built or signed.

const PASSWORD = "invented-password-7f3a";
/** A key given as its contents, not its path (TAURI_SIGNING_PRIVATE_KEY); invented. */
const KEY_CONTENTS = "invented-key-contents-not-a-real-key";

function sandbox() {
  const root = mkdtempSync(join(tmpdir(), "omnie-installers-"));
  mkdirSync(join(root, "scripts"));
  copyFileSync(join(import.meta.dirname, "installers.sh"), join(root, "scripts/installers.sh"));
  mkdirSync(join(root, "apps/desktop/src-tauri"), { recursive: true });
  writeFileSync(join(root, "apps/desktop/src-tauri/tauri.conf.json"), JSON.stringify({ version: "9.9.9" }));
  writeFileSync(join(root, "CHANGELOG.md"), "# Changelog\n\n## 9.9.9 (2026-12-20)\n\n- Invented notes.\n");
  mkdirSync(join(root, "home"));
  writeFileSync(join(root, "updater.key"), "invented key, not a real one\n");
  writeFileSync(join(root, "password"), `${PASSWORD}\n`);
  const bin = join(root, "bin");
  mkdirSync(bin);
  const tool = (name: string, body: string) => {
    writeFileSync(join(bin, name), `#!/usr/bin/env bash\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  // Every stand-in logs: its name and arguments, the key and password it was given (or "-"), and how many variables
  // in its whole environment hold the password or the key's contents, whatever they are called.
  const log = `printf '%s\\t%s\\t%s\\t%s\\t%s\\n' "$(basename "$0") $*" "\${TAURI_SIGNING_PRIVATE_KEY:--}" "\${TAURI_SIGNING_PRIVATE_KEY_PASSWORD:--}" "\${TAURI_SIGNING_PRIVATE_KEY_PATH:--}" "$(env | grep -cF -e '${PASSWORD}' -e '${KEY_CONTENTS}' || true)" >>"${root}/calls.log"`;
  tool("git", `${log}\ncase "$1" in rev-parse) echo abc1234 ;; esac`);
  tool("rustup", log);
  tool("codesign", log);
  tool("lipo", `${log}\necho "x86_64 arm64"`);
  tool("shasum", `${log}\nfor f in "\${@:4}"; do echo "0000  $f"; done`);
  // `bun run tauri bundle` makes what Tauri would, signing the update when it has a key.
  tool(
    "bun",
    `${log}
if [[ "$1" == install && -n "\${OMNIE_TEST_REMOVE_ON_INSTALL:-}" ]]; then rm -f "$OMNIE_TEST_REMOVE_ON_INSTALL"; fi
if [[ "$1 $2 $3" == "run tauri bundle" ]]; then
  b="../../target/universal-apple-darwin/release/bundle"
  mkdir -p "$b/macos/Omnie Project.app/Contents/MacOS" "$b/dmg"
  : >"$b/macos/Omnie Project.app/Contents/MacOS/omnie-desktop"
  : >"$b/dmg/Omnie Project_9.9.9_universal.dmg"
  : >"$b/macos/Omnie Project.app.tar.gz"
  if [[ -n "\${TAURI_SIGNING_PRIVATE_KEY:-}" ]]; then echo invented-signature >"$b/macos/Omnie Project.app.tar.gz.sig"; fi
fi`,
  );
  return { root, bin };
}

/** Runs the script; `stdin` is what it reads (a string), or a file descriptor it is given as its standard input. */
function run(make: (root: string) => Record<string, string>, stdin: string | number = "") {
  const { root, bin } = sandbox();
  const result = spawnSync("bash", [join(root, "scripts/installers.sh"), "mac"], {
    cwd: root,
    encoding: "utf8",
    ...(typeof stdin === "number" ? { stdio: [stdin, "pipe", "pipe"] as const } : { input: stdin }),
    // A script that waits for input that never comes is stopped, and fails.
    timeout: 20_000,
    env: {
      PATH: `${bin}:${process.env.PATH ?? "/usr/bin:/bin"}`,
      HOME: join(root, "home"),
      OMNIE_MAC_IDENTITY: "Developer ID Application: Invented (TEAM)",
      ...make(root),
    },
  });
  const calls = (() => {
    try {
      return readFileSync(join(root, "calls.log"), "utf8");
    } catch {
      return "";
    }
  })()
    .trim()
    .split("\n")
    .map((line) => {
      const [command, key, password, keyPath, secrets] = line.split("\t");
      return { command, key, password, keyPath, secrets };
    });
  const latest = (() => {
    try {
      return JSON.parse(readFileSync(join(root, "dist/installers/9.9.9/latest.json"), "utf8"));
    } catch {
      return null;
    }
  })();
  rmSync(root, { recursive: true, force: true });
  return { status: result.status, output: `${result.stdout}${result.stderr}`, calls, latest, keyFile: join(root, "updater.key") };
}

describe("installers.sh and the updater key", () => {
  it.each([
    [
      "the key's path and a password file",
      (root: string) => ({
        TAURI_SIGNING_PRIVATE_KEY_PATH: join(root, "updater.key"),
        OMNIE_UPDATER_PASSWORD_FILE: join(root, "password"),
      }),
    ],
    [
      "the key's path and the password in the environment",
      (root: string) => ({ TAURI_SIGNING_PRIVATE_KEY_PATH: join(root, "updater.key"), TAURI_SIGNING_PRIVATE_KEY_PASSWORD: PASSWORD }),
    ],
    [
      "the key's path and the password on standard input",
      (root: string) => ({ TAURI_SIGNING_PRIVATE_KEY_PATH: join(root, "updater.key"), OMNIE_UPDATER_PASSWORD_STDIN: "1" }),
      `${PASSWORD}\n`,
    ],
    [
      "the key's contents and the password on standard input",
      () => ({ TAURI_SIGNING_PRIVATE_KEY: KEY_CONTENTS, OMNIE_UPDATER_PASSWORD_STDIN: "1" }),
      `${PASSWORD}\n`,
    ],
    [
      "the key's contents and a password without a newline",
      () => ({ TAURI_SIGNING_PRIVATE_KEY: KEY_CONTENTS, OMNIE_UPDATER_PASSWORD_STDIN: "1" }),
      PASSWORD,
    ],
    // A caller's exported variables of the script's own names: bash would keep them exported when assigned.
    [
      "standard input, with the script's own variable names already exported",
      (root: string) => ({
        TAURI_SIGNING_PRIVATE_KEY_PATH: join(root, "updater.key"),
        OMNIE_UPDATER_PASSWORD_STDIN: "1",
        updater_password: "junk",
        updater_key: "junk",
        updater_key_path: "junk",
        updater_password_set: "junk",
      }),
      `${PASSWORD}\n`,
    ],
    // A caller's SHELLOPTS: allexport would export every variable, xtrace would print the password.
    [
      "standard input, with allexport in SHELLOPTS",
      () => ({ TAURI_SIGNING_PRIVATE_KEY: KEY_CONTENTS, OMNIE_UPDATER_PASSWORD_STDIN: "1", SHELLOPTS: "allexport" }),
      `${PASSWORD}\n`,
    ],
    [
      "standard input, with xtrace in SHELLOPTS",
      () => ({ TAURI_SIGNING_PRIVATE_KEY: KEY_CONTENTS, OMNIE_UPDATER_PASSWORD_STDIN: "1", SHELLOPTS: "xtrace" }),
      `${PASSWORD}\n`,
    ],
  ] as const)("gives them, from %s, to `tauri bundle` alone, after everything is compiled", (_, make, typed = "") => {
    const { status, output, calls, latest, keyFile } = run(make, typed);
    expect(status, output).toBe(0);
    const bunCalls = calls.filter((c) => c.command?.startsWith("bun "));
    expect(bunCalls.map((c) => c.command)).toEqual([
      "bun install --frozen-lockfile",
      "bun run tauri build --target universal-apple-darwin --no-bundle",
      "bun run tauri bundle --target universal-apple-darwin --bundles app,dmg",
    ]);
    // Nothing before `tauri bundle` sees the key or the password: not bun install, not the compile, not git.
    // Nor under any other name: no variable in their environments holds the password or the key's contents.
    for (const c of calls.filter((c) => c.command !== bunCalls[2]?.command)) {
      expect(c, c.command).toMatchObject({ key: "-", password: "-", keyPath: "-", secrets: "0" });
    }
    expect(bunCalls[2]?.key).toBe("TAURI_SIGNING_PRIVATE_KEY" in make("/x") ? KEY_CONTENTS : keyFile);
    // Nothing the script prints holds the password: no trace, no echo.
    expect(output.includes(PASSWORD)).toBe(false);
    expect(bunCalls[2]?.password).toBe(PASSWORD);
    // And the password is never an argument.
    expect(calls.some((c) => c.command?.includes(PASSWORD))).toBe(false);
    expect(latest.platforms["darwin-aarch64"].signature).toBe("invented-signature");
  });

  it("reads a password file before anything is installed or compiled, so it can be gone by then", () => {
    // The stand-in for `bun install` removes the file, as the owner may once the script has read it.
    const { status, output, calls } = run((root) => ({
      TAURI_SIGNING_PRIVATE_KEY_PATH: join(root, "updater.key"),
      OMNIE_UPDATER_PASSWORD_FILE: join(root, "password"),
      OMNIE_TEST_REMOVE_ON_INSTALL: join(root, "password"),
    }));
    expect(status, output).toBe(0);
    expect(calls.find((c) => c.command?.startsWith("bun run tauri bundle"))?.password).toBe(PASSWORD);
  });

  it("refuses to start without a password, before anything runs", () => {
    // Not a terminal, and nothing said the password comes on standard input.
    const { status, output, calls } = run((root) => ({ TAURI_SIGNING_PRIVATE_KEY_PATH: join(root, "updater.key") }));
    expect(status).toBe(2);
    expect(output).toContain("The updater key's password is missing: no terminal to ask at.");
    expect(calls.some((c) => c.command?.startsWith("bun "))).toBe(false);
    // Standard input named as its source, but empty.
    const empty = run((root) => ({ TAURI_SIGNING_PRIVATE_KEY_PATH: join(root, "updater.key"), OMNIE_UPDATER_PASSWORD_STDIN: "1" }));
    expect(empty.status).toBe(2);
    expect(empty.output).toContain("nothing was typed or given in time");
  });

  it("never waits on a standard input that stays open and silent", () => {
    // A pipe that is open and never written to (a FIFO opened for reading and writing, so it never ends).
    const dir = mkdtempSync(join(tmpdir(), "omnie-installers-fifo-"));
    const fifo = join(dir, "silent");
    spawnSync("mkfifo", [fifo]);
    const fd = openSync(fifo, "r+");
    try {
      const started = Date.now();
      const { status, output } = run((root) => ({ TAURI_SIGNING_PRIVATE_KEY_PATH: join(root, "updater.key") }), fd);
      expect(status, output).toBe(2);
      expect(output).toContain("no terminal to ask at");
      expect(Date.now() - started).toBeLessThan(15_000);
    } finally {
      closeSync(fd);
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
