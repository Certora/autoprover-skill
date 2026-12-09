import http from "node:http";
import https from "node:https";
import net from "node:net";
import { describe, expect, it } from "vitest";
import { boot, routes, snapshot, type Harness, type Reply } from "../harness/app.js";

// One witness per route: a request that the design says must succeed. A route
// with no witness is a route the harness cannot exercise, and nothing about
// it can be verified until that is fixed.
const note = async (h: Harness) => (await h.call("POST", "/notes", { as: 0, body: { title: "t", body: "b" } })).body.id;

const WITNESS: Record<string, (h: Harness) => Promise<Reply>> = {
  "POST /signup": (h) => h.call("POST", "/signup", { body: { email: "fresh@example.test", password: "pw-fresh" } }),
  "POST /login": (h) => h.call("POST", "/login", { body: { email: "p0@example.test", password: "pw-0-x" } }),
  "POST /logout": (h) => h.call("POST", "/logout", { as: 0 }),
  "GET /notes": (h) => h.call("GET", "/notes", { as: 0 }),
  "POST /notes": (h) => h.call("POST", "/notes", { as: 0, body: { title: "t", body: "b" } }),
  "GET /notes/:id": async (h) => h.call("GET", `/notes/${await note(h)}`, { as: 0 }),
  "PATCH /notes/:id": async (h) => h.call("PATCH", `/notes/${await note(h)}`, { as: 0, body: { body: "c" } }),
  "DELETE /notes/:id": async (h) => h.call("DELETE", `/notes/${await note(h)}`, { as: 0 }),
};

describe("sanity", () => {
  it("sanity_inventory_is_classified: the live route table and the witness table name the same routes", async () => {
    const h = await boot(1);
    const live = routes(h.app).map((r) => `${r.method} ${r.path}`).sort();
    expect(live.length).toBeGreaterThan(0);
    expect(live).toEqual(Object.keys(WITNESS).sort());
  });

  it("sanity_every_route_can_succeed: every route answers 2xx to its witness request", async () => {
    for (const [route, witness] of Object.entries(WITNESS)) {
      const h = await boot(1);
      const res = await witness(h);
      expect(res.status, route).toBeGreaterThanOrEqual(200);
      expect(res.status, route).toBeLessThan(300);
    }
  });

  it("sanity_snapshot_rewinds: after a restore the service answers exactly as before the changes", async () => {
    const h = await boot(2);
    const id = (await h.call("POST", "/notes", { as: 0, body: { title: "t", body: "before" } })).body.id;
    const observe = async () => ({
      p0: (await h.call("GET", "/notes", { as: 0 })).body,
      p1: (await h.call("GET", "/notes", { as: 1 })).body,
      one: (await h.call("GET", `/notes/${id}`, { as: 0 })).body,
    });
    const before = await observe();
    const restore = await snapshot(h);
    // One change of every kind the service keeps: a note edited, a note
    // added, a note deleted, a session closed, an account added.
    expect((await h.call("PATCH", `/notes/${id}`, { as: 0, body: { body: "after" } })).status).toBe(200);
    expect((await h.call("POST", "/notes", { as: 1, body: { title: "t", body: "new" } })).status).toBe(201);
    expect((await h.call("DELETE", `/notes/${id}`, { as: 0 })).status).toBe(204);
    expect((await h.call("POST", "/logout", { as: 1 })).status).toBeLessThan(300);
    expect((await h.call("POST", "/signup", { body: { email: "late@example.test", password: "pw-late" } })).status).toBe(201);
    await restore();
    expect(await observe()).toEqual(before);
    expect((await h.call("POST", "/signup", { body: { email: "late@example.test", password: "pw-late" } })).status).toBe(201);
  });

  it("sanity_no_egress: a connection that is not loopback is refused before it leaves", async () => {
    const refused = /refused by the harness/;
    await expect(fetch("http://example.com/")).rejects.toSatisfy((e: any) => refused.test(String(e?.cause?.message ?? e?.message)));
    await expect(fetch("https://example.com/")).rejects.toSatisfy((e: any) => refused.test(String(e?.cause?.message ?? e?.message)));
    expect(() => http.get("http://example.com/")).toThrow(refused);
    expect(() => https.get("https://example.com/")).toThrow(refused);
    expect(() => net.connect(443, "93.184.216.34")).toThrow(refused);
  });
});
