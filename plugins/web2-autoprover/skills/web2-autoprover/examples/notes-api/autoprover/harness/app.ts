import http from "node:http";
import type { AddressInfo } from "node:net";
import { createApp } from "../../src/app.js";
import { Store } from "../../src/store.js";

export interface Reply {
  status: number;
  body: any;
  text: string;
}

type App = ReturnType<typeof createApp>;

export interface Harness {
  app: App;
  // The store the app was built with. Checks read it only to learn what must
  // never come out (stored secrets); state is reached through requests.
  store: Store;
  tokens: string[];
  // `as` is an index into the principal pool; leave it out for an anonymous request.
  call(method: string, path: string, opts?: { as?: number; body?: unknown; headers?: Record<string, string> }): Promise<Reply>;
}

// One listener per test worker, reused by every boot. The service behind it
// is replaced on each boot, so state never leaks between property runs, and
// the client keeps its connections alive. A server or a connection per
// request runs the machine out of ephemeral ports under load.
let current: http.RequestListener | undefined;
let base: string | undefined;

async function listen(): Promise<string> {
  if (base) return base;
  const server = http.createServer((req, res) => current!(req, res));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  server.unref();
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return base;
}

// A fresh service per call, assembled by the production factory, with
// principals minted through the real signup and login routes. Production
// calls createApp() and gets a new Store as the default argument; the harness
// passes its own new Store so checks can see what is stored.
//
// `plant` is for vacuity controls only: it installs a deliberate fault in
// this one app before it serves a request.
export async function boot(principals = 2, opts: { plant?: (app: App, store: Store) => void } = {}): Promise<Harness> {
  const store = new Store();
  const app = createApp(store);
  opts.plant?.(app, store);
  current = app;
  const origin = await listen();
  const tokens: string[] = [];

  const call: Harness["call"] = async (method, path, opts = {}) => {
    const headers: Record<string, string> = { ...opts.headers };
    if (opts.as !== undefined) headers.authorization = `Bearer ${tokens[opts.as]}`;
    if (opts.body !== undefined) headers["content-type"] = "application/json";
    const res = await fetch(origin + path, {
      method,
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    });
    const text = await res.text();
    let body: any;
    try {
      body = text ? JSON.parse(text) : undefined;
    } catch {
      body = undefined;
    }
    return { status: res.status, body, text };
  };

  for (let i = 0; i < principals; i++) {
    const creds = { email: `p${i}@example.test`, password: `pw-${i}-x` };
    const made = await call("POST", "/signup", { body: creds });
    if (made.status !== 201) throw new Error(`harness: signup returned ${made.status}`);
    const login = await call("POST", "/login", { body: creds });
    if (login.status !== 200) throw new Error(`harness: login returned ${login.status}`);
    tokens.push(login.body.token);
  }
  return { app, store, tokens, call };
}

// Rewind support for bounded exploration (harness/bounded.ts). This Store
// keeps all of its state (users, sessions, notes) in its own fields, as Maps
// of plain records, so a deep copy of those fields is the whole state.
// sanity.check.ts proves that a restore really rewinds. A store with
// #private fields, a database, or state kept at module level needs its own
// rewind (a transaction savepoint, for a database) or none at all.
export async function snapshot(h: Harness): Promise<() => Promise<void>> {
  const saved = structuredClone({ ...h.store });
  if (Object.keys(saved).length === 0) throw new Error("harness: the store has no own fields to snapshot");
  return async () => {
    Object.assign(h.store, structuredClone(saved));
  };
}

// A planted fault for vacuity controls: every JSON object this app sends
// gains one extra field. Express gives each app its own response prototype,
// so other apps are untouched.
export function plantInJson(app: App, field: string, value: () => unknown): void {
  const proto = (app as any).response;
  const real = proto.json;
  proto.json = function (this: unknown, body: unknown) {
    const planted = body && typeof body === "object" && !Array.isArray(body) ? { ...body, [field]: value() } : body;
    return real.call(this, planted);
  };
}

export interface RouteEntry {
  method: string;
  path: string;
}

// Read the route table from the live router, so a route added later is
// in the inventory without anyone listing it by hand.
export function routes(app: Harness["app"]): RouteEntry[] {
  const out: RouteEntry[] = [];
  const stack = (app as any).router?.stack ?? (app as any)._router?.stack ?? [];
  for (const layer of stack) {
    if (!layer.route) continue;
    for (const method of Object.keys(layer.route.methods)) {
      out.push({ method: method.toUpperCase(), path: layer.route.path });
    }
  }
  return out;
}
