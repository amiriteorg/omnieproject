// The web build's Content-Security-Policy, exactly as ADR-0009 decision 7 writes it. The portal (W3) sends it on every
// response it serves; until then `vite preview` sends it (vite.config.ts), so the browser checks run under it.
// `'wasm-unsafe-eval'` lets WebAssembly compile and nothing else: there is no `'unsafe-eval'`, so no `eval`, no
// `new Function` and no string timers.
export const WEB_CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self'",
  "style-src 'self'",
  "font-src 'self'",
  "connect-src 'self'",
  "img-src 'self' data:",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "upgrade-insecure-requests",
].join("; ");
