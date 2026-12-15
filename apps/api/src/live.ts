import { constants } from "node:fs";
import { mkdir, open, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { ConnectClient, type FetchLike } from "@omnie/connect-client";
import { z } from "zod";
import { type LiveLink, type LiveLinks, type LiveSource, PROJECT_NUMBER, sameLink } from "./workspace/live.ts";

// The organization's live e-conomic through Omnie Connect, configured on this machine only, never in the
// repository. Off unless OMNIE_CONNECT_LIVE=1 (`bun run demo -- <folder> --live`). The folder
// (OMNIE_CONNECT_DIR, an absolute path; default ~/.config/omnieproject) holds:
//   connect.json      {"url": "https://e-conomic.omnie.dk", "organizationId": "<uuid>"}
//   connect-token     Omnie Project's Connect service token; readable by its owner only (chmod 600)
//   live-links.<organization>.<data set>.json
//                     which workbook project is paired with which e-conomic project, written by the app;
//                     one file per organization and data set, so invented demo projects and real workbooks
//                     never share pairings
// Nothing read from e-conomic is written anywhere: the pairings hold project numbers only.

const Config = z.object({ url: z.string().min(1), organizationId: z.uuid() }).strict();

const Id = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const LinksFile = z
  .object({
    version: z.literal(1),
    links: z.record(
      z.string().regex(PROJECT_NUMBER),
      z.object({ connectionId: Id, sourceProjectId: Id, by: z.literal("number").optional() }).strict(),
    ),
    // Projects whose pairing a person removed: pairing by number leaves them alone.
    declined: z.array(z.string().regex(PROJECT_NUMBER)).optional(),
  })
  .strict();

export class LiveConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LiveConfigError";
  }
}

const code = (err: unknown) => (err as { code?: string }).code;

// The most each file is read to: far past what it holds (a URL and an ID; a token of at most 512 characters; a pairing of
// some 120 bytes for each project). A larger one is refused, never read into memory (the audit of #62).
const CONFIG_MAX_BYTES = 64 * 1024;
const TOKEN_MAX_BYTES = 4 * 1024;
const LINKS_MAX_BYTES = 4 * 1024 * 1024;
// The most a Connect answer is read to: a page of 1,000 entries is about 1 MB.
export const RESPONSE_MAX_BYTES = 8 * 1024 * 1024;

// A file's text, or null where there is none. Opened once, and what was opened is checked: a regular file (a FIFO or a
// device is refused, and opened without waiting for a writer), at most `max` bytes, and with `ownerOnly`, readable by its
// owner only, the same file that is read, so it can't be swapped between the check and the read.
async function readText(path: string, what: string, max: number, ownerOnly = false): Promise<string | null> {
  let file: Awaited<ReturnType<typeof open>>;
  try {
    file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
  } catch (err) {
    if (code(err) === "ENOENT") return null;
    throw new LiveConfigError(`Can't read ${path} (${what}): ${code(err) ?? "unknown error"}`);
  }
  try {
    const info = await file.stat();
    if (!info.isFile()) throw new LiveConfigError(`Can't read ${path} (${what}): not a regular file`);
    // Like an SSH key: a token others on this machine can read isn't used.
    if (ownerOnly && (info.mode & 0o077) !== 0) throw new LiveConfigError(`${path} must be readable by you only: chmod 600 ${path}`);
    const buffer = Buffer.alloc(max + 1);
    let length = 0;
    while (length <= max) {
      const { bytesRead } = await file.read(buffer, length, max + 1 - length, null);
      if (bytesRead === 0) break;
      length += bytesRead;
    }
    if (length > max) throw new LiveConfigError(`Can't read ${path} (${what}): larger than ${max} bytes`);
    return buffer.toString("utf8", 0, length);
  } catch (err) {
    if (err instanceof LiveConfigError) throw err;
    throw new LiveConfigError(`Can't read ${path} (${what}): ${code(err) ?? "unknown error"}`);
  } finally {
    await file.close();
  }
}

// Pairings in a JSON file, replaced whole on every change (written to a temporary file, then renamed), and
// readable by its owner only. One process owns the file: two servers on the same folder would overwrite
// each other's pairings.
export class FileLinks implements LiveLinks {
  readonly #path: string;
  #links: Map<string, LiveLink>;
  #declined: Set<string>;
  #writing: Promise<unknown> = Promise.resolve();

  private constructor(path: string, links: Map<string, LiveLink>, declined: Set<string>) {
    this.#path = path;
    this.#links = links;
    this.#declined = declined;
  }

  static async open(path: string): Promise<FileLinks> {
    const text = await readText(path, "pairings", LINKS_MAX_BYTES);
    if (text === null) return new FileLinks(path, new Map(), new Set());
    let parsed: z.infer<typeof LinksFile>;
    try {
      parsed = LinksFile.parse(JSON.parse(text));
    } catch {
      throw new LiveConfigError(`${path} isn't a pairing file this version reads; move it aside to start over`);
    }
    const links = Object.entries(parsed.links).map(([n, l]): [string, LiveLink] => [
      n,
      l.by
        ? { connectionId: l.connectionId, sourceProjectId: l.sourceProjectId, by: l.by }
        : { connectionId: l.connectionId, sourceProjectId: l.sourceProjectId },
    ]);
    return new FileLinks(path, new Map(links), new Set(parsed.declined ?? []));
  }

  all(): ReadonlyMap<string, LiveLink> {
    return this.#links;
  }

  declined(): ReadonlySet<string> {
    return this.#declined;
  }

  // Changes are applied one at a time, each to the pairings as the one before left them.
  set(
    projectNumber: string,
    link: LiveLink | null,
    options: { readonly replaces?: string | null; readonly byNumber?: boolean; readonly decline?: boolean } = {},
  ): Promise<boolean> {
    if (!PROJECT_NUMBER.test(projectNumber)) return Promise.reject(new Error(`not a project number: ${projectNumber}`));
    const write = this.#writing.then(async () => {
      const holders = link ? [...this.#links].filter(([n, other]) => n !== projectNumber && sameLink(other, link)).map(([n]) => n) : [];
      if (options.byNumber) {
        // Checked here, in the queue: a pairing a person is saving right now wins.
        if (!link || this.#links.has(projectNumber) || this.#declined.has(projectNumber) || holders.length > 0) return false;
      } else if (holders.length > 0 && (options.replaces === undefined || holders.some((n) => n !== options.replaces))) {
        // A held e-conomic project moves only from the project the caller expects to hold it.
        return false;
      }
      const next = new Map(this.#links);
      const declined = new Set(this.#declined);
      // A project a person took the e-conomic project away from stays unpaired: pairing by number leaves it.
      for (const n of holders) {
        next.delete(n);
        declined.add(n);
      }
      if (link) {
        next.set(projectNumber, {
          connectionId: link.connectionId,
          sourceProjectId: link.sourceProjectId,
          ...(options.byNumber ? { by: "number" as const } : {}),
        });
        if (!options.byNumber) declined.delete(projectNumber);
      } else {
        next.delete(projectNumber);
        if (options.decline !== false) declined.add(projectNumber);
      }
      const body: z.infer<typeof LinksFile> = {
        version: 1,
        links: Object.fromEntries([...next].sort(([a], [b]) => a.localeCompare(b))),
        ...(declined.size > 0 ? { declined: [...declined].sort() } : {}),
      };
      await mkdir(dirname(this.#path), { recursive: true, mode: 0o700 });
      const tmp = `${this.#path}.${process.pid}.tmp`;
      // Whatever an earlier run left at the temporary path goes first, and the file is made new ("wx"): `mode` applies
      // only to a file created, so a leftover with looser permissions, or a link, is never written through.
      await rm(tmp, { force: true });
      await writeFile(tmp, `${JSON.stringify(body, null, 2)}\n`, { mode: 0o600, flag: "wx" });
      await rename(tmp, this.#path);
      this.#links = next;
      this.#declined = declined;
      return true;
    });
    this.#writing = write.catch(() => undefined);
    return write;
  }
}

// A Connect answer's JSON, read to at most `max` bytes: a longer one is refused (the client reads it as an answer it can't
// read), never held whole. Its Content-Length is believed only to refuse early.
export async function boundedJson(res: Response, max = RESPONSE_MAX_BYTES): Promise<unknown> {
  const declared = Number(res.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > max) {
    await res.body?.cancel();
    throw new Error("response too large");
  }
  const chunks: Uint8Array[] = [];
  let length = 0;
  if (res.body) {
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > max) {
        await reader.cancel();
        throw new Error("response too large");
      }
      chunks.push(value);
    }
  }
  return JSON.parse(Buffer.concat(chunks, length).toString("utf8"));
}

const fetchAdapter: FetchLike = async (url, init) => {
  const res = await fetch(url, init as RequestInit);
  return { status: res.status, headers: res.headers, json: () => boundedJson(res) };
};

export async function liveFromEnvironment(
  env: Record<string, string | undefined>,
  // The data set the pairings belong to, e.g. "synthetic" or "workbooks".
  dataSet: string,
  fetchLike: FetchLike = fetchAdapter,
): Promise<{ source: LiveSource; url: string; organizationId: string } | null> {
  if (env.OMNIE_CONNECT_LIVE !== "1") return null;
  const dir = env.OMNIE_CONNECT_DIR ?? join(homedir(), ".config", "omnieproject");
  // A relative folder would resolve inside wherever the server runs, which is the repository.
  if (!isAbsolute(dir)) throw new LiveConfigError(`OMNIE_CONNECT_DIR must be an absolute path outside the repository, not ${dir}`);
  if (!/^[a-z0-9-]{1,32}$/.test(dataSet)) throw new LiveConfigError(`Not a data set name: ${dataSet}`);
  const configPath = join(dir, "connect.json");
  const tokenPath = join(dir, "connect-token");

  const configText = await readText(configPath, "configuration", CONFIG_MAX_BYTES);
  if (configText === null) throw new LiveConfigError(`No ${configPath}: live e-conomic needs its Connect URL and organization ID there`);
  let config: z.infer<typeof Config>;
  try {
    config = Config.parse(JSON.parse(configText));
  } catch {
    throw new LiveConfigError(`${configPath} needs exactly "url" and "organizationId" (a UUID)`);
  }

  const tokenText = await readText(tokenPath, "token", TOKEN_MAX_BYTES, true);
  if (tokenText === null) throw new LiveConfigError(`No ${tokenPath}: live e-conomic needs Omnie Project's Connect token there`);
  const token = tokenText.trim();
  if (!/^[A-Za-z0-9._~+/=-]{32,512}$/.test(token)) throw new LiveConfigError(`${tokenPath} doesn't hold a token`);

  let client: ConnectClient;
  try {
    client = new ConnectClient({ baseUrl: config.url, token, organizationId: config.organizationId, fetch: fetchLike, timeoutMs: 30_000 });
  } catch (err) {
    throw new LiveConfigError(`${configPath}: ${(err as Error).message}`);
  }
  const links = await FileLinks.open(join(dir, `live-links.${config.organizationId}.${dataSet}.json`));
  return { source: { client, links }, url: config.url, organizationId: config.organizationId };
}
