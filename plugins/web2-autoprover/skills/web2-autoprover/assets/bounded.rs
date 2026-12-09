// Bounded exhaustive exploration: every sequence of steps up to a depth.
//
// Copy this file unchanged into tests/autoprover/bounded.rs. A check hands
// explore() a finite alphabet of steps (offered by the reference model's
// current state), an invariant read back through the service, and a way to
// start from scratch. explore() runs every sequence of up to `depth` steps
// and checks each step's own assertions and the invariant after each one.
//
// What a pass means: no sequence over this alphabet, of up to this many
// steps, breaks the property inside the harness. That is a bounded proof
// over the alphabet, not a sample. What it does not cover: longer sequences,
// and any value the alphabet leaves out (other payloads, more principals,
// more objects). The report states the alphabet and the depth.
//
// Replay a reported violation with AUTOPROVER_SEQUENCE (printed with it).
// AUTOPROVER_DEPTH overrides the depth, for mutation runs.
//
// Return Err(message) from Step::run and Space::invariant rather than
// panicking so explore() can search shorter depths and report a shortest
// counterexample cleanly.

#![allow(dead_code)]

use std::collections::HashSet;
use std::env;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::time::{Instant, SystemTime, UNIX_EPOCH};

const SEP: &str = " | ";

/// A single step offered from a model state.
pub struct Step<M, R> {
    /// Unique among the steps offered from one state. Printed in counterexamples
    /// and used to replay them, so name the request: "Patch(p1, #0)".
    pub label: String,
    /// Send the request, assert on the response, and update the model: only
    /// from what was sent and what the design says, never from the service's code.
    pub run: Box<dyn FnMut(&mut M, &mut R) -> Result<(), String>>,
}

impl<M, R> Step<M, R> {
    pub fn new<F>(label: impl Into<String>, run: F) -> Self
    where
        F: FnMut(&mut M, &mut R) -> Result<(), String> + 'static,
    {
        Self {
            label: label.into(),
            run: Box::new(run),
        }
    }
}

/// Closure returned by `Space::snapshot` that rewinds `R` to the captured state.
pub type Restore<R> = Box<dyn FnOnce(&mut R) -> Result<(), String>>;

/// Exploration mode recorded in `Stats` and `autoprover/logs/bounded.jsonl`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mode {
    Snapshot,
    Replay,
}

impl Mode {
    pub fn as_str(self) -> &'static str {
        match self {
            Mode::Snapshot => "snapshot",
            Mode::Replay => "replay",
        }
    }
}

/// Definition of the bounded state space to explore.
pub struct Space<M, R> {
    /// Property title, printed in errors and logged to bounded.jsonl.
    pub name: String,
    pub depth: usize,
    /// Build a fresh service and an empty model.
    pub init: Box<dyn Fn() -> Result<(M, R), String>>,
    /// Every step available in this model state. Finite, and deterministic for
    /// the same state: this list is the alphabet the result is about.
    pub steps: Box<dyn Fn(&M) -> Vec<Step<M, R>>>,
    /// Read back through the service; return Err when the invariant breaks.
    pub invariant: Box<dyn Fn(&M, &mut R) -> Result<(), String>>,
    /// Optional rewind: capture the service's whole state and return a closure
    /// that puts it back. With it every sequence costs one new step; without it
    /// every sequence is replayed from init(). The sanity suite must prove that
    /// a restore really rewinds before a check relies on it.
    pub snapshot: Option<Box<dyn Fn(&mut R) -> Result<Restore<R>, String>>>,
    /// Clone the model when branching in snapshot mode.
    pub clone_model: Box<dyn Fn(&M) -> M>,
}

impl<M, R> Space<M, R> {
    /// Create a space for a `Clone` model without snapshot rewind (replay mode).
    pub fn new<Init, Steps, Inv>(
        name: impl Into<String>,
        depth: usize,
        init: Init,
        steps: Steps,
        invariant: Inv,
    ) -> Self
    where
        M: Clone + 'static,
        Init: Fn() -> Result<(M, R), String> + 'static,
        Steps: Fn(&M) -> Vec<Step<M, R>> + 'static,
        Inv: Fn(&M, &mut R) -> Result<(), String> + 'static,
    {
        Self {
            name: name.into(),
            depth,
            init: Box::new(init),
            steps: Box::new(steps),
            invariant: Box::new(invariant),
            snapshot: None,
            clone_model: Box::new(Clone::clone),
        }
    }

    /// Create a space with an explicit model-cloning function.
    pub fn with_custom_clone<Init, Steps, Inv, CloneFn>(
        name: impl Into<String>,
        depth: usize,
        init: Init,
        steps: Steps,
        invariant: Inv,
        clone_model: CloneFn,
    ) -> Self
    where
        Init: Fn() -> Result<(M, R), String> + 'static,
        Steps: Fn(&M) -> Vec<Step<M, R>> + 'static,
        Inv: Fn(&M, &mut R) -> Result<(), String> + 'static,
        CloneFn: Fn(&M) -> M + 'static,
    {
        Self {
            name: name.into(),
            depth,
            init: Box::new(init),
            steps: Box::new(steps),
            invariant: Box::new(invariant),
            snapshot: None,
            clone_model: Box::new(clone_model),
        }
    }

    /// Attach a snapshot/restore closure so exploration rewinds in place.
    pub fn with_snapshot<Snap>(mut self, snapshot: Snap) -> Self
    where
        Snap: Fn(&mut R) -> Result<Restore<R>, String> + 'static,
    {
        self.snapshot = Some(Box::new(snapshot));
        self
    }

    /// Replace the model-cloning function.
    pub fn with_clone_model<CloneFn>(mut self, clone_model: CloneFn) -> Self
    where
        CloneFn: Fn(&M) -> M + 'static,
    {
        self.clone_model = Box::new(clone_model);
        self
    }
}

/// Summary statistics from a passing bounded exploration run.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Stats {
    pub name: String,
    pub depth: usize,
    /// Distinct sequences checked, of every length from 1 to depth.
    pub sequences: usize,
    pub by_length: Vec<usize>,
    pub mode: Mode,
    pub ms: u64,
}

struct Violation {
    sequence: Vec<String>,
    cause: String,
}

enum SearchError {
    Violation(Violation),
    Fatal(String),
}

/// Explore every sequence up to `space.depth` (or `AUTOPROVER_DEPTH`), or replay
/// `AUTOPROVER_SEQUENCE` when set.
pub fn explore<M, R>(space: &Space<M, R>) -> Result<Stats, String> {
    if let Ok(replay) = env::var("AUTOPROVER_SEQUENCE") {
        let labels: Vec<String> = replay
            .split('|')
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect();
        match follow(space, &labels) {
            Ok(_) => {
                return Ok(Stats {
                    name: space.name.clone(),
                    depth: labels.len(),
                    sequences: 1,
                    by_length: Vec::new(),
                    mode: Mode::Replay,
                    ms: 0,
                });
            }
            Err(SearchError::Violation(v)) => {
                let last = v.sequence.last().map(String::as_str).unwrap_or("");
                return Err(format!(
                    "bounded replay: violated at step {}, \"{}\"\ncause: {}",
                    v.sequence.len(),
                    last,
                    v.cause
                ));
            }
            Err(SearchError::Fatal(msg)) => return Err(msg),
        }
    }

    let depth = match env::var("AUTOPROVER_DEPTH") {
        Ok(raw) => match raw.trim().parse::<usize>() {
            Ok(n) if n >= 1 => n,
            _ => return Err(format!("bounded: bad depth {raw}")),
        },
        Err(_) => {
            if space.depth < 1 {
                return Err(format!("bounded: bad depth {}", space.depth));
            }
            space.depth
        }
    };

    let (stats, first_violation) = search(space, depth)?;
    let Some(mut found) = first_violation else {
        log(&stats);
        return Ok(stats);
    };

    // A violation of length L was found. Search every shorter sequence so the
    // reported counterexample is a shortest one.
    while found.sequence.len() > 1 {
        let shorter_limit = found.sequence.len() - 1;
        let (_, again) = search(space, shorter_limit)?;
        match again {
            Some(v) => found = v,
            None => break,
        }
    }

    let steps = found
        .sequence
        .iter()
        .enumerate()
        .map(|(i, s)| format!("  {}. {}", i + 1, s))
        .collect::<Vec<_>>()
        .join("\n");
    let joined = found.sequence.join(SEP);
    Err(format!(
        "bounded: \"{}\" is violated by a sequence of {} step(s), a shortest one (every shorter sequence was checked):\n{}\ncause: {}\nreplay: AUTOPROVER_SEQUENCE={}",
        space.name,
        found.sequence.len(),
        steps,
        found.cause,
        shell_quote(&joined),
    ))
}

fn search<M, R>(space: &Space<M, R>, limit: usize) -> Result<(Stats, Option<Violation>), String> {
    let mut by_length = vec![0usize; limit];
    let t0 = Instant::now();
    let mode = if space.snapshot.is_some() {
        Mode::Snapshot
    } else {
        Mode::Replay
    };

    let (start_model, mut start_real) = (space.init)()?;
    (space.invariant)(&start_model, &mut start_real)?;

    let mut prefix = Vec::with_capacity(limit);
    let outcome = if let Some(snapshot_fn) = space.snapshot.as_deref() {
        via_snapshot(
            space,
            snapshot_fn,
            &start_model,
            &mut start_real,
            &mut prefix,
            limit,
            &mut by_length,
        )
    } else {
        via_replay(space, &start_model, &mut prefix, limit, &mut by_length)
    };

    let stats = Stats {
        name: space.name.clone(),
        depth: limit,
        sequences: by_length.iter().sum(),
        by_length,
        mode,
        ms: t0.elapsed().as_millis() as u64,
    };

    match outcome {
        Ok(()) => Ok((stats, None)),
        Err(SearchError::Violation(v)) => Ok((stats, Some(v))),
        Err(SearchError::Fatal(msg)) => Err(msg),
    }
}

fn via_snapshot<M, R>(
    space: &Space<M, R>,
    snapshot_fn: &dyn Fn(&mut R) -> Result<Restore<R>, String>,
    model: &M,
    real: &mut R,
    prefix: &mut Vec<String>,
    limit: usize,
    by_length: &mut [usize],
) -> Result<(), SearchError> {
    if prefix.len() == limit {
        return Ok(());
    }
    let steps = offered(space, model, prefix).map_err(SearchError::Fatal)?;
    for mut step in steps {
        let restore = snapshot_fn(real).map_err(SearchError::Fatal)?;
        let mut next_model = (space.clone_model)(model);
        prefix.push(step.label.clone());

        let step_result = (step.run)(&mut next_model, real)
            .and_then(|()| (space.invariant)(&next_model, real));

        if let Err(cause) = step_result {
            let sequence = prefix.clone();
            prefix.pop();
            let _ = restore(real);
            return Err(SearchError::Violation(Violation { sequence, cause }));
        }

        by_length[prefix.len() - 1] += 1;
        let child_result = via_snapshot(
            space,
            snapshot_fn,
            &next_model,
            real,
            prefix,
            limit,
            by_length,
        );
        prefix.pop();
        restore(real).map_err(SearchError::Fatal)?;
        child_result?;
    }
    Ok(())
}

fn via_replay<M, R>(
    space: &Space<M, R>,
    model: &M,
    prefix: &mut Vec<String>,
    limit: usize,
    by_length: &mut [usize],
) -> Result<(), SearchError> {
    if prefix.len() == limit {
        return Ok(());
    }
    let labels: Vec<String> = offered(space, model, prefix)
        .map_err(SearchError::Fatal)?
        .into_iter()
        .map(|s| s.label)
        .collect();

    for label in labels {
        prefix.push(label);
        let next_model = match follow(space, prefix) {
            Ok(m) => m,
            Err(SearchError::Violation(v)) if v.sequence.len() < prefix.len() => {
                let err = format!(
                    "bounded: \"{}\" is not deterministic: {} passed once and failed on replay\ncause: {}",
                    space.name,
                    v.sequence.join(SEP),
                    v.cause
                );
                prefix.pop();
                return Err(SearchError::Fatal(err));
            }
            Err(e) => {
                prefix.pop();
                return Err(e);
            }
        };
        by_length[prefix.len() - 1] += 1;
        let child_result = via_replay(space, &next_model, prefix, limit, by_length);
        prefix.pop();
        child_result?;
    }
    Ok(())
}

/// Run one sequence of labels from a fresh service, checking as it goes.
fn follow<M, R>(space: &Space<M, R>, labels: &[String]) -> Result<M, SearchError> {
    let (mut model, mut real) = (space.init)().map_err(SearchError::Fatal)?;
    for (i, label) in labels.iter().enumerate() {
        let steps = offered(space, &model, &labels[..i]).map_err(SearchError::Fatal)?;
        let Some(mut step) = steps.into_iter().find(|s| s.label == *label) else {
            let offer = (space.steps)(&model)
                .into_iter()
                .map(|s| s.label)
                .collect::<Vec<_>>()
                .join(SEP);
            let shown = if offer.is_empty() {
                "(none)".to_string()
            } else {
                offer
            };
            return Err(SearchError::Fatal(format!(
                "bounded: step {} \"{}\" is not offered in that state; offered: {}",
                i + 1,
                label,
                shown
            )));
        };

        let result = (step.run)(&mut model, &mut real)
            .and_then(|()| (space.invariant)(&model, &mut real));
        if let Err(cause) = result {
            return Err(SearchError::Violation(Violation {
                sequence: labels[..=i].to_vec(),
                cause,
            }));
        }
    }
    Ok(model)
}

fn offered<M, R>(space: &Space<M, R>, model: &M, prefix: &[String]) -> Result<Vec<Step<M, R>>, String> {
    let steps = (space.steps)(model);
    let mut seen = HashSet::with_capacity(steps.len());
    for s in &steps {
        if !seen.insert(s.label.as_str()) {
            let where_at = if prefix.is_empty() {
                "(start)".to_string()
            } else {
                prefix.join(SEP)
            };
            return Err(format!(
                "bounded: two steps share the label \"{}\" after {}",
                s.label, where_at
            ));
        }
    }
    Ok(steps)
}

// POSIX single quotes, so a label may hold double quotes and spaces.
fn shell_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', "'\\''"))
}

fn log(stats: &Stats) {
    if env::var("AUTOPROVER_MUTATION").as_deref() == Ok("1") {
        return;
    }
    let _ = (|| -> std::io::Result<()> {
        fs::create_dir_all("autoprover/logs")?;
        let mut file = OpenOptions::new()
            .create(true)
            .append(true)
            .open("autoprover/logs/bounded.jsonl")?;
        let by_length = stats
            .by_length
            .iter()
            .map(|n| n.to_string())
            .collect::<Vec<_>>()
            .join(",");
        writeln!(
            file,
            "{{\"at\":\"{}\",\"name\":{},\"depth\":{},\"sequences\":{},\"byLength\":[{}],\"mode\":\"{}\",\"ms\":{}}}",
            iso_utc_now(),
            json_string(&stats.name),
            stats.depth,
            stats.sequences,
            by_length,
            stats.mode.as_str(),
            stats.ms
        )
    })();
    // The log is for the report; a read-only sandbox must not fail the check.
}

fn json_string(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    out.push('"');
    for ch in s.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\u{08}' => out.push_str("\\b"),
            '\u{0C}' => out.push_str("\\f"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

fn iso_utc_now() -> String {
    let dur = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default();
    let total_secs = dur.as_secs();
    let millis = dur.subsec_millis();
    let days = (total_secs / 86_400) as i64;
    let sod = total_secs % 86_400;
    let hour = sod / 3_600;
    let minute = (sod % 3_600) / 60;
    let second = sod % 60;

    // Howard Hinnant's civil_from_days algorithm (UTC Gregorian calendar).
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if month <= 2 { y + 1 } else { y };

    format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}.{:03}Z",
        year, month, day, hour, minute, second, millis
    )
}
