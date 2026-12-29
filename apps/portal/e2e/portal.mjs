// The portal on this machine, as the browser checks use it (portal-e2e.mjs, company-e2e.mjs): a throw-away local D1, an
// organization made by the bootstrap script, and `wrangler dev --local` over https with a self-signed certificate made here. Nothing leaves this
// machine: the database is a temporary directory, the addresses are invented, nothing is deployed.
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** apps/portal. */
export const portal = fileURLToPath(new URL("..", import.meta.url));
const root = fileURLToPath(new URL("../../..", import.meta.url));
export const CHROME = process.env.OMNIE_E2E_CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

/** A passkey made by the browser itself: Chromium alone has one, over CDP. */
export const AUTHENTICATOR = {
  protocol: "ctap2",
  transport: "internal",
  hasResidentKey: true,
  hasUserVerification: true,
  isUserVerified: true,
  automaticPresenceSimulation: true,
};

const freePort = () =>
  new Promise((resolve, reject) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
    server.on("error", reject);
  });

/** Builds the portal's files (unless --no-build), makes `organization` with `email` invited as its administrator, and starts the portal: its
 * address, that one-time link, and `stop`, which also runs when the process ends. With `connect` it is set up for Connect, at an address that
 * is nowhere, as the live one is: an organization with no token yet is then "not connected", not "couldn't be reached". */
export async function startPortal({ organization, email, connect = false }) {
  const dir = mkdtempSync(join(tmpdir(), "omnie-portal-e2e-"));
  let wrangler;
  const stop = () => {
    if (wrangler && !wrangler.killed) wrangler.kill("SIGTERM");
    rmSync(dir, { recursive: true, force: true });
  };
  process.on("exit", stop);
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => process.exit(130));

  if (!process.argv.includes("--no-build")) {
    console.log("building the portal's files (bun run portal:build)");
    const built = spawnSync("bun", ["run", "portal:build"], {
      cwd: root,
      stdio: "inherit",
      env: { ...process.env, PATH: `${join(homedir(), ".cargo", "bin")}:${process.env.PATH}` },
    });
    if (built.status !== 0) throw new Error("portal:build failed");
  }

  const port = await freePort();
  const origin = `https://localhost:${port}`;
  const state = join(dir, "state");
  mkdirSync(state);
  // A self-signed certificate for localhost, made here: the browser is told to accept it (ignoreHTTPSErrors); nothing else ever does.
  const key = join(dir, "key.pem");
  const cert = join(dir, "cert.pem");
  const made = spawnSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "ec",
      "-pkeyopt",
      "ec_paramgen_curve:P-256",
      "-nodes",
      "-days",
      "2",
      "-subj",
      "/CN=localhost",
      "-addext",
      "subjectAltName=DNS:localhost",
      "-keyout",
      key,
      "-out",
      cert,
    ],
    { encoding: "utf8" },
  );
  if (made.status !== 0) throw new Error(`openssl failed: ${made.stderr}`);

  // The first organization and its administrator's one-time invitation, by the bootstrap script, into this run's local database.
  const boot = spawnSync(
    "bun",
    ["apps/portal/scripts/bootstrap.ts", "--org", organization, "--email", email, "--origin", origin, "--persist-to", state],
    { cwd: root, encoding: "utf8" },
  );
  if (boot.status !== 0) throw new Error(`bootstrap failed: ${boot.stderr}`);
  const link = boot.stdout.split("\n").find((l) => l.startsWith(`${origin}/invite#`));
  if (!link) throw new Error(`the bootstrap script printed no invitation link:\n${boot.stdout}`);

  // wrangler dev, local mode, https. Its own state, logs and config stay in the temporary directory.
  const logs = [];
  wrangler = spawn(
    "bunx",
    [
      "--no-install",
      "wrangler",
      "dev",
      "e2e/worker.ts",
      "--local",
      "--local-protocol",
      "https",
      "--https-key-path",
      key,
      "--https-cert-path",
      cert,
      "--port",
      String(port),
      "--persist-to",
      state,
      "--var",
      `PORTAL_ORIGIN:${origin}`,
      ...(connect
        ? ["--var", "CONNECT_ORIGIN:https://connect.invalid", "--var", `CONNECT_TOKEN_KEY:e2e:${randomBytes(32).toString("base64url")}`]
        : []),
      "--show-interactive-dev-session=false",
    ],
    {
      cwd: portal,
      env: {
        ...process.env,
        WRANGLER_SEND_METRICS: "false",
        WRANGLER_LOG_PATH: join(dir, "logs"),
        XDG_CONFIG_HOME: join(dir, "config"),
        CI: "1",
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  for (const stream of [wrangler.stdout, wrangler.stderr]) stream.on("data", (chunk) => logs.push(String(chunk)));
  const ready = Date.now();
  for (;;) {
    if (logs.join("").includes("Ready on")) break;
    if (wrangler.exitCode !== null) throw new Error(`wrangler exited:\n${logs.join("")}`);
    if (Date.now() - ready > 90_000) throw new Error(`wrangler didn't start:\n${logs.join("")}`);
    await new Promise((r) => setTimeout(r, 250));
  }
  return { origin, link, stop };
}
