// Until sign-in exists (ID-001) the server answers only requests addressed to it by one of its own names.
// A web page that points its own domain at this machine (DNS rebinding) sends its domain as Host and gets
// nothing, so a site visited while the demo runs can't read the figures.

type Fetch = (request: Request) => Response | Promise<Response>;

export function localHosts(hostname: string, port: number): string[] {
  return [...new Set([`${hostname}:${port}`, `127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`])];
}

export function hostGuard(allowed: readonly string[], fetch: Fetch): Fetch {
  const hosts = new Set(allowed.map((h) => h.toLowerCase()));
  return (request) => {
    const host = (request.headers.get("Host") ?? "").toLowerCase();
    return hosts.has(host)
      ? fetch(request)
      : new Response("Misdirected request", { status: 421, headers: { "Content-Type": "text/plain" } });
  };
}
