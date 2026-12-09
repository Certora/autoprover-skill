// Bounded exhaustive exploration: EVERY sequence of steps up to a depth.
//
// Copy this file unchanged into autoprover/harness/bounded.ts. A check hands
// explore() a finite alphabet of steps (offered by the reference model's
// current state), an invariant read back through the service, and a way to
// start from scratch; explore() runs every sequence of up to `depth` steps
// and checks the step's own assertions and the invariant after each one.
//
// What a pass means: no sequence over this alphabet, of up to this many
// steps, breaks the property, inside the harness. That is a bounded proof
// over the alphabet, not a sample. What it does not cover: longer sequences,
// and any value the alphabet leaves out (other payloads, more principals,
// more objects). The report states the alphabet and the depth.
//
// Replay a reported violation with AUTOPROVER_SEQUENCE (printed with it).
// AUTOPROVER_DEPTH overrides the depth, for mutation runs.

import { appendFileSync, mkdirSync } from "node:fs";

export interface Step<M, R> {
  // Unique among the steps offered from one state. Printed in counterexamples
  // and used to replay them, so make it name the request: "Update(p1, #0)".
  label: string;
  // Send the request, assert on the response, and update the model: only
  // from what was sent and what the design says, never from the service's code.
  run(model: M, real: R): Promise<void>;
}

export interface Space<M, R> {
  // The property title, for the log line.
  name: string;
  depth: number;
  // A fresh service and an empty model.
  init(): Promise<{ model: M; real: R }>;
  // Every step available in this model state. Finite, and the same for the
  // same state: this list IS the alphabet the result is about.
  steps(model: Readonly<M>): Step<M, R>[];
  // Read back through the service; throw (expect) when it does not hold.
  invariant(model: Readonly<M>, real: R): Promise<void>;
  // Optional rewind: capture the service's whole state, return a function
  // that puts it back. With it every sequence costs one new step; without it
  // every sequence is replayed from init(). The sanity suite must prove that
  // a restore really rewinds before a check relies on it.
  snapshot?(real: R): Promise<() => Promise<void>>;
  cloneModel?(model: M): M;
}

export interface Stats {
  name: string;
  depth: number;
  // Distinct sequences checked, of every length from 1 to depth.
  sequences: number;
  byLength: number[];
  mode: "snapshot" | "replay";
  ms: number;
}

export class BoundedViolation extends Error {
  constructor(readonly sequence: string[], readonly cause: unknown) {
    super(`violated after ${sequence.join(" | ")}`);
  }
}

const SEP = " | ";

export async function explore<M, R>(space: Space<M, R>): Promise<Stats> {
  const replay = process.env.AUTOPROVER_SEQUENCE;
  if (replay !== undefined) {
    const labels = replay.split("|").map((s) => s.trim()).filter(Boolean);
    try {
      await follow(space, labels);
    } catch (e) {
      if (!(e instanceof BoundedViolation)) throw e;
      const err = new Error(`bounded replay: violated at step ${e.sequence.length}, "${e.sequence.at(-1)}"\ncause: ${message(e.cause)}`);
      (err as any).cause = e.cause;
      throw err;
    }
    return { name: space.name, depth: labels.length, sequences: 1, byLength: [], mode: "replay", ms: 0 };
  }
  const depth = Number(process.env.AUTOPROVER_DEPTH ?? space.depth);
  if (!Number.isInteger(depth) || depth < 1) throw new Error(`bounded: bad depth ${depth}`);

  const first = await search(space, depth);
  if (!first.violation) {
    log(first.stats);
    return first.stats;
  }
  // A violation of length L was found. Search every shorter sequence, so the
  // one reported is a shortest.
  let found = first.violation;
  while (found.sequence.length > 1) {
    const again = await search(space, found.sequence.length - 1);
    if (!again.violation) break;
    found = again.violation;
  }
  const steps = found.sequence.map((s, i) => `  ${i + 1}. ${s}`).join("\n");
  const err = new Error(
    `bounded: "${space.name}" is violated by a sequence of ${found.sequence.length} step(s), ` +
      `a shortest one (every shorter sequence was checked):\n${steps}\n` +
      `cause: ${message(found.cause)}\n` +
      `replay: AUTOPROVER_SEQUENCE=${shellQuote(found.sequence.join(SEP))}`,
  );
  (err as any).cause = found.cause;
  throw err;
}

async function search<M, R>(space: Space<M, R>, limit: number): Promise<{ stats: Stats; violation?: BoundedViolation }> {
  const clone = space.cloneModel ?? ((m: M) => structuredClone(m));
  const byLength = new Array<number>(limit).fill(0);
  const t0 = Date.now();
  const mode = space.snapshot ? "snapshot" : "replay";

  const start = await space.init();
  await space.invariant(start.model, start.real);

  const viaSnapshot = async (model: M, real: R, prefix: string[]): Promise<void> => {
    if (prefix.length === limit) return;
    for (const step of offered(space, model, prefix)) {
      const restore = await space.snapshot!(real);
      const m = clone(model);
      const seq = [...prefix, step.label];
      try {
        await step.run(m, real);
        await space.invariant(m, real);
      } catch (e) {
        throw new BoundedViolation(seq, e);
      }
      byLength[prefix.length]++;
      await viaSnapshot(m, real, seq);
      await restore();
    }
  };

  const viaReplay = async (model: M, prefix: string[]): Promise<void> => {
    if (prefix.length === limit) return;
    for (const label of offered(space, model, prefix).map((s) => s.label)) {
      const seq = [...prefix, label];
      let m: M;
      try {
        m = await follow(space, seq);
      } catch (e) {
        if (e instanceof BoundedViolation && e.sequence.length < seq.length) {
          const err = new Error(`bounded: "${space.name}" is not deterministic: ${e.sequence.join(SEP)} passed once and failed on replay\ncause: ${message(e.cause)}`);
          (err as any).cause = e.cause;
          throw err;
        }
        throw e;
      }
      byLength[prefix.length]++;
      await viaReplay(m, seq);
    }
  };

  try {
    if (space.snapshot) await viaSnapshot(start.model, start.real, []);
    else await viaReplay(start.model, []);
  } catch (e) {
    if (e instanceof BoundedViolation) return { stats: stats(), violation: e };
    throw e;
  }
  return { stats: stats() };

  function stats(): Stats {
    return { name: space.name, depth: limit, sequences: byLength.reduce((a, b) => a + b, 0), byLength, mode, ms: Date.now() - t0 };
  }
}

// Run one sequence of labels from a fresh service, checking as it goes.
async function follow<M, R>(space: Space<M, R>, labels: string[]): Promise<M> {
  const { model, real } = await space.init();
  for (let i = 0; i < labels.length; i++) {
    const seq = labels.slice(0, i + 1);
    const step = offered(space, model, labels.slice(0, i)).find((s) => s.label === labels[i]);
    if (!step) {
      const offer = space.steps(model).map((s) => s.label).join(SEP);
      throw new Error(`bounded: step ${i + 1} "${labels[i]}" is not offered in that state; offered: ${offer || "(none)"}`);
    }
    try {
      await step.run(model, real);
      await space.invariant(model, real);
    } catch (e) {
      throw new BoundedViolation(seq, e);
    }
  }
  return model;
}

function offered<M, R>(space: Space<M, R>, model: M, prefix: string[]): Step<M, R>[] {
  const steps = space.steps(model);
  const seen = new Set<string>();
  for (const s of steps) {
    if (seen.has(s.label)) throw new Error(`bounded: two steps share the label "${s.label}" after ${prefix.join(SEP) || "(start)"}`);
    seen.add(s.label);
  }
  return steps;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

// POSIX single quotes, so a label may hold double quotes and spaces.
const shellQuote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

function log(stats: Stats): void {
  if (process.env.AUTOPROVER_MUTATION === "1") return;
  try {
    mkdirSync("autoprover/logs", { recursive: true });
    appendFileSync("autoprover/logs/bounded.jsonl", JSON.stringify({ at: new Date().toISOString(), ...stats }) + "\n");
  } catch {
    // The log is for the report; a read-only sandbox must not fail the check.
  }
}
