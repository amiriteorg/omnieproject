// Applies the real migrations once, with wrangler's own `d1 migrations apply --local`, to a template directory. Each test file copies it.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  export interface ProvidedContext {
    templateDir: string;
  }
}

export default function setup(project: TestProject): () => void {
  const dir = mkdtempSync(join(tmpdir(), "omnie-portal-template-"));
  const run = spawnSync("bunx", ["--no-install", "wrangler", "d1", "migrations", "apply", "DB", "--local", "--persist-to", dir], {
    cwd: join(import.meta.dirname, ".."),
    encoding: "utf8",
  });
  if (run.status !== 0) throw new Error(`migrations did not apply:\n${run.stdout}\n${run.stderr}`);
  project.provide("templateDir", dir);
  return () => rmSync(dir, { recursive: true, force: true });
}
