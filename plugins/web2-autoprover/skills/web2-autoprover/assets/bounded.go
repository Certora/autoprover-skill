// Bounded exhaustive exploration: EVERY sequence of steps up to a depth.
//
// Copy this file unchanged into autoprover/harness/bounded.go. A check hands
// Explore a finite alphabet of steps (offered by the reference model's current
// state), an invariant read back through the service, and a way to start from
// scratch. Explore runs every sequence of up to Depth steps and checks each
// step's assertions and the invariant after every step.
//
// What a pass means: no sequence over this alphabet, of up to this many steps,
// breaks the property inside the harness. That is a bounded proof over the
// alphabet, not a sample. What it does not cover: longer sequences, and any
// value the alphabet leaves out (other payloads, more principals, more
// objects). The report states the alphabet and the depth.
//
// Replay a reported violation with AUTOPROVER_SEQUENCE (printed with it).
// AUTOPROVER_DEPTH overrides the depth, for mutation runs.
package harness

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

// Step is one action in the bounded alphabet.
type Step[M, R any] struct {
	// Label must be unique among the steps offered from one state. It is
	// printed in counterexamples and used to replay them, so name the
	// request: "Patch(p1, #0)".
	Label string
	// Run sends the request, asserts on the response, and updates the model
	// from what was sent and what the design says, never from the service's
	// code.
	Run func(model *M, real R) error
}

// Space defines the finite state space Explore walks.
type Space[M, R any] struct {
	// Name is the property title, used in error messages and the log line.
	Name  string
	Depth int
	// Init constructs a fresh service and an empty model.
	Init func() (M, R, error)
	// Steps returns every step available in this model state. It must be
	// finite and deterministic for a given model state (sort map keys before
	// building the slice): this list IS the alphabet the result is about.
	Steps func(model M) []Step[M, R]
	// Invariant reads state back through the service and returns a non-nil
	// error when the property does not hold.
	Invariant func(model M, real R) error
	// Snapshot is an optional rewind hook: capture the service's whole state
	// and return a function that puts it back. With it, every sequence costs
	// one new step; without it, every sequence is replayed from Init. The
	// sanity suite must prove that a restore really rewinds before a check
	// relies on it.
	Snapshot func(real R) (func() error, error)
	// CloneModel returns an independent copy of model for snapshot branching.
	// Go copies structs shallowly by value, so provide CloneModel whenever M
	// contains slices, maps, or pointers.
	CloneModel func(model M) M
}

// Stats summarizes a passing bounded exploration run.
type Stats struct {
	Name      string `json:"name"`
	Depth     int    `json:"depth"`
	Sequences int    `json:"sequences"`
	ByLength  []int  `json:"byLength"`
	Mode      string `json:"mode"`
	MS        int64  `json:"ms"`
}

// BoundedViolation records the step sequence and underlying error of a failure.
type BoundedViolation struct {
	Sequence []string
	Cause    error
}

func (e *BoundedViolation) Error() string {
	return fmt.Sprintf("violated after %s", strings.Join(e.Sequence, sep))
}

func (e *BoundedViolation) Unwrap() error {
	return e.Cause
}

type exploreError struct {
	msg   string
	cause error
}

func (e *exploreError) Error() string { return e.msg }
func (e *exploreError) Unwrap() error { return e.cause }

const sep = " | "

// Explore walks every sequence of steps up to space.Depth (or AUTOPROVER_DEPTH),
// or replays a single sequence when AUTOPROVER_SEQUENCE is set. On violation it
// searches all shorter depths and returns a shortest violating sequence.
func Explore[M, R any](space Space[M, R]) (Stats, error) {
	if space.Init == nil || space.Steps == nil || space.Invariant == nil {
		return Stats{}, errors.New("bounded: Init, Steps, and Invariant must all be non-nil")
	}

	if replay, ok := os.LookupEnv("AUTOPROVER_SEQUENCE"); ok && strings.TrimSpace(replay) != "" {
		raw := strings.Split(replay, "|")
		labels := make([]string, 0, len(raw))
		for _, part := range raw {
			trimmed := strings.TrimSpace(part)
			if trimmed != "" {
				labels = append(labels, trimmed)
			}
		}
		if _, err := follow(space, labels); err != nil {
			var v *BoundedViolation
			if errors.As(err, &v) {
				last := ""
				if len(v.Sequence) > 0 {
					last = v.Sequence[len(v.Sequence)-1]
				}
				return Stats{}, &exploreError{
					msg:   fmt.Sprintf("bounded replay: violated at step %d, %q\ncause: %v", len(v.Sequence), last, v.Cause),
					cause: v.Cause,
				}
			}
			return Stats{}, err
		}
		return Stats{
			Name:      space.Name,
			Depth:     len(labels),
			Sequences: 1,
			ByLength:  []int{},
			Mode:      "replay",
			MS:        0,
		}, nil
	}

	depth := space.Depth
	if raw := os.Getenv("AUTOPROVER_DEPTH"); raw != "" {
		d, err := strconv.Atoi(raw)
		if err != nil {
			return Stats{}, fmt.Errorf("bounded: bad depth %q", raw)
		}
		depth = d
	}
	if depth < 1 {
		return Stats{}, fmt.Errorf("bounded: bad depth %d", depth)
	}

	firstStats, violation, err := search(space, depth)
	if err != nil {
		return Stats{}, err
	}
	if violation == nil {
		logStats(firstStats)
		return firstStats, nil
	}

	// A violation of length L was found. Search every shorter sequence so the
	// one reported is a shortest.
	found := violation
	for len(found.Sequence) > 1 {
		_, again, err := search(space, len(found.Sequence)-1)
		if err != nil {
			return Stats{}, err
		}
		if again == nil {
			break
		}
		found = again
	}

	var stepsBuf strings.Builder
	for i, s := range found.Sequence {
		if i > 0 {
			stepsBuf.WriteByte('\n')
		}
		fmt.Fprintf(&stepsBuf, "  %d. %s", i+1, s)
	}
	msg := fmt.Sprintf(
		"bounded: %q is violated by a sequence of %d step(s), a shortest one (every shorter sequence was checked):\n%s\ncause: %v\nreplay: AUTOPROVER_SEQUENCE=%s",
		space.Name,
		len(found.Sequence),
		stepsBuf.String(),
		found.Cause,
		shellQuote(strings.Join(found.Sequence, sep)),
	)
	return Stats{}, &exploreError{msg: msg, cause: found.Cause}
}

func search[M, R any](space Space[M, R], limit int) (Stats, *BoundedViolation, error) {
	clone := space.CloneModel
	if clone == nil {
		clone = func(m M) M { return m }
	}
	byLength := make([]int, limit)
	t0 := time.Now()
	mode := "replay"
	if space.Snapshot != nil {
		mode = "snapshot"
	}

	makeStats := func() Stats {
		total := 0
		for _, n := range byLength {
			total += n
		}
		return Stats{
			Name:      space.Name,
			Depth:     limit,
			Sequences: total,
			ByLength:  byLength,
			Mode:      mode,
			MS:        time.Since(t0).Milliseconds(),
		}
	}

	startModel, startReal, err := space.Init()
	if err != nil {
		return Stats{}, nil, err
	}
	if err := space.Invariant(startModel, startReal); err != nil {
		return Stats{}, nil, err
	}

	var viaSnapshot func(model M, real R, prefix []string) (*BoundedViolation, error)
	viaSnapshot = func(model M, real R, prefix []string) (*BoundedViolation, error) {
		if len(prefix) == limit {
			return nil, nil
		}
		steps, err := offered(space, model, prefix)
		if err != nil {
			return nil, err
		}
		for _, step := range steps {
			restore, err := space.Snapshot(real)
			if err != nil {
				return nil, err
			}
			m := clone(model)
			seq := make([]string, len(prefix)+1)
			copy(seq, prefix)
			seq[len(prefix)] = step.Label

			if err := step.Run(&m, real); err != nil {
				return &BoundedViolation{Sequence: seq, Cause: err}, nil
			}
			if err := space.Invariant(m, real); err != nil {
				return &BoundedViolation{Sequence: seq, Cause: err}, nil
			}
			byLength[len(prefix)]++
			v, err := viaSnapshot(m, real, seq)
			if err != nil || v != nil {
				return v, err
			}
			if err := restore(); err != nil {
				return nil, err
			}
		}
		return nil, nil
	}

	var viaReplay func(model M, prefix []string) (*BoundedViolation, error)
	viaReplay = func(model M, prefix []string) (*BoundedViolation, error) {
		if len(prefix) == limit {
			return nil, nil
		}
		steps, err := offered(space, model, prefix)
		if err != nil {
			return nil, err
		}
		labels := make([]string, len(steps))
		for i, s := range steps {
			labels[i] = s.Label
		}
		for _, label := range labels {
			seq := make([]string, len(prefix)+1)
			copy(seq, prefix)
			seq[len(prefix)] = label

			m, err := follow(space, seq)
			if err != nil {
				var v *BoundedViolation
				if errors.As(err, &v) {
					if len(v.Sequence) < len(seq) {
						return nil, &exploreError{
							msg:   fmt.Sprintf("bounded: %q is not deterministic: %s passed once and failed on replay\ncause: %v", space.Name, strings.Join(v.Sequence, sep), v.Cause),
							cause: v.Cause,
						}
					}
					return v, nil
				}
				return nil, err
			}
			byLength[len(prefix)]++
			v, err := viaReplay(m, seq)
			if err != nil || v != nil {
				return v, err
			}
		}
		return nil, nil
	}

	var violation *BoundedViolation
	if space.Snapshot != nil {
		violation, err = viaSnapshot(startModel, startReal, nil)
	} else {
		violation, err = viaReplay(startModel, nil)
	}
	if err != nil {
		return Stats{}, nil, err
	}
	return makeStats(), violation, nil
}

// follow runs one sequence of labels from a fresh service, checking assertions
// and the invariant after each step.
func follow[M, R any](space Space[M, R], labels []string) (M, error) {
	var zero M
	model, real, err := space.Init()
	if err != nil {
		return zero, err
	}
	for i, label := range labels {
		steps, err := offered(space, model, labels[:i])
		if err != nil {
			return zero, err
		}
		var chosen *Step[M, R]
		for j := range steps {
			if steps[j].Label == label {
				chosen = &steps[j]
				break
			}
		}
		if chosen == nil {
			names := make([]string, len(steps))
			for j, s := range steps {
				names[j] = s.Label
			}
			offer := strings.Join(names, sep)
			if offer == "" {
				offer = "(none)"
			}
			return zero, fmt.Errorf("bounded: step %d %q is not offered in that state; offered: %s", i+1, label, offer)
		}
		seq := make([]string, i+1)
		copy(seq, labels[:i+1])
		if err := chosen.Run(&model, real); err != nil {
			return zero, &BoundedViolation{Sequence: seq, Cause: err}
		}
		if err := space.Invariant(model, real); err != nil {
			return zero, &BoundedViolation{Sequence: seq, Cause: err}
		}
	}
	return model, nil
}

func offered[M, R any](space Space[M, R], model M, prefix []string) ([]Step[M, R], error) {
	steps := space.Steps(model)
	seen := make(map[string]struct{}, len(steps))
	for _, s := range steps {
		if _, dup := seen[s.Label]; dup {
			after := strings.Join(prefix, sep)
			if after == "" {
				after = "(start)"
			}
			return nil, fmt.Errorf("bounded: two steps share the label %q after %s", s.Label, after)
		}
		seen[s.Label] = struct{}{}
	}
	return steps, nil
}

// shellQuote wraps s in POSIX single quotes so labels may hold double quotes and spaces.
func shellQuote(s string) string {
	return "'" + strings.ReplaceAll(s, "'", `'\''`) + "'"
}

type logEntry struct {
	At string `json:"at"`
	Stats
}

func logStats(stats Stats) {
	if os.Getenv("AUTOPROVER_MUTATION") == "1" {
		return
	}
	dir := filepath.Join("autoprover", "logs")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return
	}
	line, err := json.Marshal(logEntry{
		At:    time.Now().UTC().Format("2006-01-02T15:04:05.000Z"),
		Stats: stats,
	})
	if err != nil {
		return
	}
	f, err := os.OpenFile(filepath.Join(dir, "bounded.jsonl"), os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o644)
	if err != nil {
		return
	}
	defer f.Close()
	_, _ = f.Write(append(line, '\n'))
}
