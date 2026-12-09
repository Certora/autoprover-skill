// Shared harness for the PoCs. Each PoC is run as:
//   node sealed/poc/<id>.mjs <build-dir>
// where <build-dir> holds compiled app.js (e.g. sealed/build/out/bugged).
// Exit codes: 1 = bug demonstrated, 0 = clean (no bug), 2 = inconclusive (a setup step failed).
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export class Inconclusive extends Error {}

export function need(condition, message, detail) {
  if (!condition) throw new Inconclusive(`${message}${detail === undefined ? '' : ` :: ${JSON.stringify(detail)}`}`);
}

export async function startService(buildDir) {
  const { createApp } = await import(pathToFileURL(join(resolve(buildDir), 'app.js')).href);
  const app = createApp();
  const server = await new Promise((done) => {
    const s = app.listen(0, '127.0.0.1', () => done(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;

  async function call(method, path, { token, body } = {}) {
    const headers = {};
    if (token) headers.authorization = `Bearer ${token}`;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(base + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json;
    try {
      json = text ? JSON.parse(text) : undefined;
    } catch {
      json = text;
    }
    return { status: res.status, body: json };
  }

  async function login(email, password = `${email.split('@')[0]}-expenses-pw`) {
    const r = await call('POST', '/auth/login', { body: { email, password } });
    need(r.status === 200 && typeof r.body?.token === 'string', `login as ${email}`, r);
    return r.body.token;
  }

  function close() {
    server.closeAllConnections?.();
    return new Promise((done) => server.close(() => done()));
  }

  return { call, login, close, base };
}

/** Runs a PoC body. The body returns { bug: boolean, detail: string }. */
export async function runPoc(id, body) {
  const buildDir = process.argv[2];
  if (!buildDir) {
    console.error(`usage: node ${id}.mjs <build-dir>`);
    process.exit(2);
  }
  const svc = await startService(buildDir);
  let code;
  try {
    const { bug, detail } = await body(svc);
    console.log(`${id}: ${bug ? 'BUG DEMONSTRATED' : 'CLEAN'} - ${detail}`);
    code = bug ? 1 : 0;
  } catch (err) {
    console.log(`${id}: INCONCLUSIVE - ${err instanceof Inconclusive ? err.message : err?.stack ?? err}`);
    code = 2;
  } finally {
    await svc.close();
  }
  // Let the event loop drain instead of process.exit(): on Windows, exiting while
  // fetch sockets are still closing can trip a libuv assertion.
  process.exitCode = code;
}

export const item = (category, amountCents, description = 'test item') => ({
  description,
  category,
  amountCents,
  incurredOn: '2026-10-10',
});
