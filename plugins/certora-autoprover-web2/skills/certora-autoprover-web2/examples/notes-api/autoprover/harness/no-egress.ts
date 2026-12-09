import net from "node:net";

// Loaded by the runner before every check file. Refuses any socket that is
// not loopback, before DNS and before a single byte leaves the machine, so a
// dependency the scene called absent fails loudly instead of calling out.
const LOOPBACK = new Set(["localhost", "127.0.0.1", "::1", "::ffff:127.0.0.1"]);

function target(args: unknown[]): { host?: string; port?: unknown; ipc: boolean } {
  let first = args[0];
  if (Array.isArray(first)) first = first[0]; // net.connect() hands over its normalized [options, cb]
  if (typeof first === "string") return { ipc: true };
  if (typeof first === "number") return { host: typeof args[1] === "string" ? args[1] : "localhost", port: first, ipc: false };
  const o = (first ?? {}) as { host?: string; port?: unknown; path?: string };
  if (o.path) return { ipc: true };
  return { host: o.host ?? "localhost", port: o.port, ipc: false };
}

const realConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (this: net.Socket, ...args: unknown[]) {
  const t = target(args);
  if (!t.ipc && !LOOPBACK.has(String(t.host).toLowerCase())) {
    throw new Error(`autoprover: outbound connection to ${t.host}:${t.port} refused by the harness`);
  }
  return (realConnect as (...a: unknown[]) => net.Socket).apply(this, args);
} as typeof net.Socket.prototype.connect;
