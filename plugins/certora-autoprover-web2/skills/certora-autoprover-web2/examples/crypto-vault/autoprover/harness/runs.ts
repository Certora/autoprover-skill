import { it } from "vitest";

export function runParams(numRuns: number) {
  const path = process.env.AUTOPROVER_PATH;
  return {
    numRuns: Number(process.env.AUTOPROVER_RUNS ?? numRuns),
    seed: Number(process.env.AUTOPROVER_SEED ?? 1),
    ...(path ? { path, endOnFailure: true } : {}),
  };
}

export const replayPath = process.env.AUTOPROVER_REPLAY_PATH;

export const finding =
  process.env.AUTOPROVER_MUTATION === "1" ? it.skip : process.env.AUTOPROVER_SHOW_FINDINGS === "1" ? it : it.fails;
