// The Connect API contract is vendored verbatim from omnieconnect (packages/connect-client/src/contract.ts),
// with its source commit and SHA-256 in packages/connect-client/contract.source.json.
//
//   bun scripts/sync-connect-contract.ts --check
//       The copy matches its recorded SHA-256. Catches accidental edits only: someone who edits the copy
//       and its hash together passes this. CI runs this form.
//   bun scripts/sync-connect-contract.ts --check ../omnieconnect
//       Also: the recorded commit is on omnieconnect's origin/main, and the copy is exactly that commit's
//       contracts/v1.ts. This is the real check; run it before merging a contract change.
//   bun scripts/sync-connect-contract.ts ../omnieconnect
//       Copies contracts/v1.ts from the checkout's HEAD, as committed, not the working tree. HEAD must be on
//       origin/main, so an unpushed or unmerged commit can't be recorded.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const COPY = "packages/connect-client/src/contract.ts";
const SOURCE = "packages/connect-client/contract.source.json";
const REPOSITORY = "https://sovware.io/amiriteorg/omnieconnect";
const PATH = "contracts/v1.ts";

interface Record {
  repository: string;
  path: string;
  commit: string;
  sha256: string;
}

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
const fail = (message: string): never => {
  console.error(message);
  process.exit(1);
};
const git = (checkout: string, ...args: string[]) => execFileSync("git", ["-C", checkout, ...args], { encoding: "utf8" });
const onMain = (checkout: string, commit: string) => {
  try {
    execFileSync("git", ["-C", checkout, "merge-base", "--is-ancestor", commit, "origin/main"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
};

const [mode, maybeCheckout] = process.argv.slice(2);

if (mode === "--check") {
  const recorded = JSON.parse(readFileSync(SOURCE, "utf8")) as Record;
  const copy = readFileSync(COPY, "utf8");
  if (!/^[0-9a-f]{40}$/.test(recorded.commit)) fail(`${SOURCE} must record the full 40-character commit`);
  if (sha256(copy) !== recorded.sha256) fail(`${COPY} doesn't match its recorded SHA-256. Re-sync it; don't edit it here.`);
  if (maybeCheckout) {
    if (!onMain(maybeCheckout, recorded.commit))
      fail(`omnieconnect ${recorded.commit} isn't on origin/main in ${maybeCheckout} (fetch first?)`);
    const source = git(maybeCheckout, "show", `${recorded.commit}:${PATH}`);
    if (source !== copy) fail(`${COPY} differs from omnieconnect ${recorded.commit}:${PATH}`);
    console.log(`${COPY} is omnieconnect ${recorded.commit}:${PATH}, on origin/main`);
  } else {
    console.log(`${COPY} matches its recorded hash (omnieconnect ${recorded.commit.slice(0, 7)}); pass a checkout to verify the source`);
  }
} else if (mode && mode !== "--check") {
  const checkout = mode;
  const commit = git(checkout, "rev-parse", "HEAD").trim();
  if (!onMain(checkout, commit)) fail(`HEAD ${commit} of ${checkout} isn't on origin/main; sync from a merged commit`);
  const text = git(checkout, "show", `${commit}:${PATH}`);
  writeFileSync(COPY, text);
  const record: Record = { repository: REPOSITORY, path: PATH, commit, sha256: sha256(text) };
  writeFileSync(SOURCE, `${JSON.stringify(record, null, 2)}\n`);
  console.log(`synced ${COPY} from omnieconnect ${commit}`);
} else {
  console.error("usage: bun scripts/sync-connect-contract.ts --check [<omnieconnect checkout>] | <omnieconnect checkout>");
  process.exit(2);
}
