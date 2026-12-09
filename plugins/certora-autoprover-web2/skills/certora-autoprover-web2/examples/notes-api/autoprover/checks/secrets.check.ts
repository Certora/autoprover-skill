import { describe, expect, it } from "vitest";
import { boot, plantInJson, type Harness } from "../harness/app.js";

// The stored secrets, read from the store: the only thing the check takes
// from it is what must never come out.
function secrets(h: Harness): string[] {
  const users = (h.store as any).users as Map<string, { passwordHash: string; salt: string }>;
  return [...users.values()].flatMap((u) => [u.passwordHash, u.salt]);
}

// A listed set of requests: the success path and the refusals of every route.
// It is a chosen sample of the responses the service can give, not all of them.
async function responses(h: Harness): Promise<string[]> {
  const out: string[] = [];
  const keep = async (p: Promise<{ text: string }>) => {
    out.push((await p).text);
  };
  await keep(h.call("POST", "/signup", { body: { email: "new@example.test", password: "pw-new" } }));
  await keep(h.call("POST", "/signup", { body: { email: "p0@example.test", password: "taken" } }));
  await keep(h.call("POST", "/signup", { body: {} }));
  await keep(h.call("POST", "/login", { body: { email: "p0@example.test", password: "pw-0-x" } }));
  await keep(h.call("POST", "/login", { body: { email: "p0@example.test", password: "wrong" } }));
  const made = await h.call("POST", "/notes", { as: 0, body: { title: "t", body: "b" } });
  out.push(made.text);
  const id = made.body.id;
  await keep(h.call("GET", "/notes", { as: 0 }));
  await keep(h.call("GET", `/notes/${id}`, { as: 0 }));
  await keep(h.call("GET", `/notes/${id}`, { as: 1 }));
  await keep(h.call("PATCH", `/notes/${id}`, { as: 0, body: { body: "c" } }));
  await keep(h.call("PATCH", `/notes/${id}`, { as: 0, body: { title: "" } }));
  await keep(h.call("DELETE", `/notes/${id}`, { as: 0 }));
  await keep(h.call("GET", "/notes"));
  await keep(h.call("POST", "/logout", { as: 1 }));
  return out;
}

async function noResponseCarriesASecret(h: Harness) {
  const texts = await responses(h);
  const stored = secrets(h);
  expect(stored.length).toBeGreaterThan(0);
  expect(texts.length).toBe(14);
  for (const text of texts) {
    for (const secret of stored) expect(text.includes(secret), "a response contains a stored secret").toBe(false);
  }
}

describe("secrets", () => {
  it("password_material_never_leaves_the_service: no response carries a stored password hash or salt", async () => {
    await noResponseCarriesASecret(await boot(2));
  });

  // The vacuity control. No mutant of the service can make it send a hash it
  // does not send, so the gate cannot show this check is able to fail. This
  // test plants one and requires the same check to fail on it.
  it("password_material_never_leaves_the_service [control]: the check fails when a hash is planted in the responses", async () => {
    let first = "";
    const h = await boot(2, {
      plant: (app, store) =>
        plantInJson(app, "planted", () => (first ||= [...((store as any).users as Map<string, { passwordHash: string }>).values()][0].passwordHash)),
    });
    await expect(noResponseCarriesASecret(h)).rejects.toThrow("a response contains a stored secret");
  });
});
