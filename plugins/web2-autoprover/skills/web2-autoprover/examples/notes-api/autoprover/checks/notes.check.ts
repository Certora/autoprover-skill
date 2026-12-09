import fc from "fast-check";
import { describe, expect } from "vitest";
import { boot, snapshot, type Harness } from "../harness/app.js";
import { explore, type Step } from "../harness/bounded.js";
import { finding, replayPath, runParams } from "../harness/runs.js";

// Reference model: what the design says each principal owns. Built only from
// the requests the check sent, never from the service's own code.
interface ModelNote {
  id: string;
  owner: number;
  title: string;
  body: string;
}
interface Model {
  notes: ModelNote[];
}

const pick = (m: Model, k: number) => m.notes[k % m.notes.length];

class Create implements fc.AsyncCommand<Model, Harness> {
  constructor(readonly who: number, readonly title: string, readonly body: string) {}
  check = () => true;
  async run(m: Model, h: Harness) {
    const res = await h.call("POST", "/notes", { as: this.who, body: { title: this.title, body: this.body } });
    expect(res.status).toBe(201);
    m.notes.push({ id: res.body.id, owner: this.who, title: this.title, body: this.body });
  }
  toString = () => `Create(p${this.who}, ${JSON.stringify(this.title)})`;
}

class Read implements fc.AsyncCommand<Model, Harness> {
  constructor(readonly who: number, readonly k: number) {}
  check = (m: Readonly<Model>) => m.notes.length > 0;
  async run(m: Model, h: Harness) {
    const note = pick(m, this.k);
    const res = await h.call("GET", `/notes/${note.id}`, { as: this.who });
    if (note.owner === this.who) {
      expect(res.status).toBe(200);
      expect({ title: res.body.title, body: res.body.body }).toEqual({ title: note.title, body: note.body });
    } else {
      expect(res.status).toBe(404);
      expect(res.text).not.toContain(JSON.stringify(note.body));
    }
  }
  toString = () => `Read(p${this.who}, #${this.k})`;
}

class Update implements fc.AsyncCommand<Model, Harness> {
  constructor(readonly who: number, readonly k: number, readonly body: string) {}
  check = (m: Readonly<Model>) => m.notes.length > 0;
  async run(m: Model, h: Harness) {
    const note = pick(m, this.k);
    const res = await h.call("PATCH", `/notes/${note.id}`, { as: this.who, body: { body: this.body } });
    if (note.owner === this.who) {
      expect(res.status).toBe(200);
      note.body = this.body;
    } else {
      expect(res.status).toBe(404);
    }
  }
  toString = () => `Update(p${this.who}, #${this.k}, ${JSON.stringify(this.body)})`;
}

class Delete implements fc.AsyncCommand<Model, Harness> {
  constructor(readonly who: number, readonly k: number) {}
  check = (m: Readonly<Model>) => m.notes.length > 0;
  async run(m: Model, h: Harness) {
    const note = pick(m, this.k);
    const res = await h.call("DELETE", `/notes/${note.id}`, { as: this.who });
    if (note.owner === this.who) {
      expect(res.status).toBe(204);
      m.notes.splice(m.notes.indexOf(note), 1);
    } else {
      expect(res.status).toBe(404);
    }
  }
  toString = () => `Delete(p${this.who}, #${this.k})`;
}

// The invariant, read back after the whole sequence: every principal sees
// exactly the notes the model says it owns, with the content it wrote. This
// is the effect check; the status codes above are only the first signal.
async function ownersSeeTheirOwnNotes(m: Model, h: Harness) {
  for (let who = 0; who < h.tokens.length; who++) {
    const res = await h.call("GET", "/notes", { as: who });
    expect(res.status).toBe(200);
    const seen = res.body.map((n: any) => ({ id: n.id, title: n.title, body: n.body })).sort(byId);
    const owned = m.notes.filter((n) => n.owner === who).map(({ id, title, body }) => ({ id, title, body })).sort(byId);
    expect(seen).toEqual(owned);
  }
}
const byId = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id);

const who = fc.nat({ max: 1 });
const text = fc.string({ minLength: 1, maxLength: 40 });
const commands = fc.commands(
  [
    fc.tuple(who, text, text).map(([w, t, b]) => new Create(w, t, b)),
    fc.tuple(who, fc.nat()).map(([w, k]) => new Read(w, k)),
    fc.tuple(who, fc.nat(), text).map(([w, k, b]) => new Update(w, k, b)),
    fc.tuple(who, fc.nat()).map(([w, k]) => new Delete(w, k)),
  ],
  // size "max": without it fast-check keeps sequences near its default size
  // (at most 10 commands here, about 5 on average) whatever maxCommands says.
  { maxCommands: 20, size: "max", replayPath },
);

// The bounded alphabet: the same commands over a finite set. Two accounts, at
// most two live notes, one fixed payload per kind of write. Every sequence of
// up to DEPTH of these is run, and the invariant is read back after each step.
// The payloads are a choice, not a sweep: the sampled check above varies them.
const DEPTH = 5;
const MAX_NOTES = 2;
function alphabet(m: Readonly<Model>): Step<Model, Harness>[] {
  const cmds: fc.AsyncCommand<Model, Harness>[] = [];
  for (const who of [0, 1]) {
    if (m.notes.length < MAX_NOTES) cmds.push(new Create(who, "t", `note-p${who}`));
    for (let k = 0; k < m.notes.length; k++) {
      cmds.push(new Read(who, k), new Update(who, k, `edit-p${who}`), new Delete(who, k));
    }
  }
  return cmds.map((c) => ({ label: c.toString(), run: (model, h) => c.run(model, h) }));
}

describe("notes", () => {
  finding("note_isolation_between_accounts: no sequence of requests lets one account read or change a note it does not own", async () => {
    await fc.assert(
      fc.asyncProperty(commands, async (cmds) => {
        const h = await boot(2);
        const m: Model = { notes: [] };
        await fc.asyncModelRun(() => ({ model: m, real: h }), cmds);
        await ownersSeeTheirOwnNotes(m, h);
      }),
      runParams(200),
    );
  });

  finding(`note_isolation_between_accounts: bounded, every sequence of up to ${DEPTH} note requests by two accounts over two notes`, async () => {
    await explore<Model, Harness>({
      name: "note_isolation_between_accounts",
      depth: DEPTH,
      init: async () => ({ model: { notes: [] }, real: await boot(2) }),
      steps: alphabet,
      invariant: ownersSeeTheirOwnNotes,
      snapshot,
    });
  });
});
