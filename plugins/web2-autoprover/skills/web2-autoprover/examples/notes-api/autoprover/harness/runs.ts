import { it } from "vitest";

// One place for the fast-check run parameters, so every check records and
// replays the same way. To replay a reported counterexample, set
// AUTOPROVER_SEED and AUTOPROVER_PATH from the failure message, and for a
// fc.commands property also AUTOPROVER_REPLAY_PATH (the replayPath printed
// inside the counterexample): without it the path does not resolve.
export function runParams(numRuns: number) {
  const path = process.env.AUTOPROVER_PATH;
  return {
    numRuns: Number(process.env.AUTOPROVER_RUNS ?? numRuns),
    seed: Number(process.env.AUTOPROVER_SEED ?? 1),
    ...(path ? { path, endOnFailure: true } : {}),
  };
}

export const replayPath = process.env.AUTOPROVER_REPLAY_PATH;

// A check marked expected-to-fail. In a normal run it passes only while it
// still fails, so a full run is green when every failure is a recorded one,
// and it turns red the day the service is fixed and the record is stale.
// Under a mutation run it is skipped: Stryker needs a green first run, and a
// check that already fails cannot tell one mutant from another.
// AUTOPROVER_SHOW_FINDINGS=1 runs it as an ordinary test, so a replay prints
// the counterexample instead of the words "expected fail".
export const finding =
  process.env.AUTOPROVER_MUTATION === "1" ? it.skip : process.env.AUTOPROVER_SHOW_FINDINGS === "1" ? it : it.fails;
