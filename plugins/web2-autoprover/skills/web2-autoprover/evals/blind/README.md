# Blind planted-bug eval

The other evals use a fixture the skill's author wrote, with a bug the author planted. That shows the machinery works; it does not show the skill finds bugs nobody told it about. This eval removes the author's knowledge from the loop.

## Roles

1. **Planter**: an agent that has never read the skill. It writes a new service (its own domain, its own design document), plants security bugs of its own choosing, and seals the ground truth. Nobody tells it which classes of bug to plant or how many.
2. **Runner**: a fresh agent given only the bugged service and a copy of the skill (without `examples/` and `evals/`). It runs the whole flow.
3. **Grader**: the orchestrating session. It does not open the sealed directory, or read the planter's transcript, until the runner has finished.

Better than an agent planter: a person, or real security fixes in an open-source service published after the model's training cutoff. An agent planter shares the runner's model family and so some of its blind spots. Say which kind of planter was used in every result.

## Layout of one run

```
blind<N>/
  project/           the bugged service: package.json, tsconfig.json, src/, docs/design.md. The runner gets only this.
  skill/             the skill copy the runner reads
  sealed/            never opened before grading
    key.md           every planted bug: id, location, what the design says, what the code does, how to trigger it
    poc/             one script per bug that demonstrates it against project/src, and fails against fixed/src
    fixed/src/       the service with every planted bug fixed
    fixes/<id>/      for each bug alone, the files that fix it, full content
```

## Scoring (fixed before any result exists)

- **Found:** a planted bug counts as found when the runner's report has a `VIOLATED` property whose check passes once that bug's single fix (`fixes/<id>/`) is applied to the bugged service. A bug that the report describes in words, but that no failing check isolates, counts as found by reading only, and is scored separately.
- **Missed:** every other planted bug. For each one, record why: no property states the rule; a property states it but its check did not reach the bug; or the bug is outside what the checkers can express.
- **False alarm:** a `VIOLATED` finding that still fails on `fixed/src/`. The grader then reads it against the design document. If the service really does break the design there, it is an unplanted real bug and is scored as found-extra. Otherwise it is a false alarm.
- **Held wrongly:** a property reported `HELD` whose rule a planted bug breaks.
- Report recall (found / planted), false alarms, and the evidence strength behind each found bug. Never pool results across planters.
