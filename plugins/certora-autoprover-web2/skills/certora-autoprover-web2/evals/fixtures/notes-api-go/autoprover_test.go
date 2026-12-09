package notesapi

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"reflect"
	"sort"
	"strings"
	"testing"

	"notes-api-go/autoprover/harness"
)

type testHarness struct {
	store   *Store
	app     *App
	handler http.Handler
	tokens  []string
}

type reply struct {
	status int
	text   string
	raw    []byte
}

func (r reply) decode(dst any) error {
	return json.Unmarshal(r.raw, dst)
}

func boot(principals int, wrap func(http.Handler, *Store) http.Handler) (*testHarness, error) {
	store := NewStore()
	h := NewHandler(store)
	app, ok := h.(*App)
	if !ok {
		return nil, errors.New("NewHandler did not return *App")
	}
	handler := h
	if wrap != nil {
		handler = wrap(handler, store)
	}
	th := &testHarness{
		store:   store,
		app:     app,
		handler: handler,
		tokens:  make([]string, 0, principals),
	}
	for i := 0; i < principals; i++ {
		email := fmt.Sprintf("p%d@example.test", i)
		password := fmt.Sprintf("pw-%d-x", i)
		res := th.call(http.MethodPost, "/signup", -1, nil, map[string]string{
			"email":    email,
			"password": password,
		})
		if res.status != http.StatusCreated {
			return nil, fmt.Errorf("signup p%d: status %d (%s)", i, res.status, res.text)
		}
		login := th.call(http.MethodPost, "/login", -1, nil, map[string]string{
			"email":    email,
			"password": password,
		})
		if login.status != http.StatusOK {
			return nil, fmt.Errorf("login p%d: status %d (%s)", i, login.status, login.text)
		}
		var body struct {
			Token string `json:"token"`
		}
		if err := login.decode(&body); err != nil || body.Token == "" {
			return nil, fmt.Errorf("login p%d decode token: %v", i, err)
		}
		th.tokens = append(th.tokens, body.Token)
	}
	return th, nil
}

func (th *testHarness) call(method, path string, as int, headers map[string]string, body any) reply {
	var bodyReader *bytes.Reader
	if body != nil {
		data, err := json.Marshal(body)
		if err != nil {
			panic(err)
		}
		bodyReader = bytes.NewReader(data)
	} else {
		bodyReader = bytes.NewReader(nil)
	}
	req := httptest.NewRequest(method, path, bodyReader)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if as >= 0 && as < len(th.tokens) {
		req.Header.Set("Authorization", "Bearer "+th.tokens[as])
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	th.handler.ServeHTTP(rec, req)
	raw := rec.Body.Bytes()
	return reply{
		status: rec.Code,
		text:   string(raw),
		raw:    append([]byte(nil), raw...),
	}
}

func snapshotStore(th *testHarness) (func() error, error) {
	th.store.mu.RLock()
	users := make(map[string]User, len(th.store.users))
	for k, v := range th.store.users {
		users[k] = v
	}
	usersByEmail := make(map[string]string, len(th.store.usersByEmail))
	for k, v := range th.store.usersByEmail {
		usersByEmail[k] = v
	}
	sessions := make(map[string]string, len(th.store.sessions))
	for k, v := range th.store.sessions {
		sessions[k] = v
	}
	notes := make(map[string]Note, len(th.store.notes))
	for k, v := range th.store.notes {
		notes[k] = v
	}
	th.store.mu.RUnlock()

	return func() error {
		th.store.mu.Lock()
		defer th.store.mu.Unlock()
		th.store.users = make(map[string]User, len(users))
		for k, v := range users {
			th.store.users[k] = v
		}
		th.store.usersByEmail = make(map[string]string, len(usersByEmail))
		for k, v := range usersByEmail {
			th.store.usersByEmail[k] = v
		}
		th.store.sessions = make(map[string]string, len(sessions))
		for k, v := range sessions {
			th.store.sessions[k] = v
		}
		th.store.notes = make(map[string]Note, len(notes))
		for k, v := range notes {
			th.store.notes[k] = v
		}
		return nil
	}, nil
}

// noEgressTransport refuses every outbound dial that does not target loopback.
func noEgressTransport() *http.Transport {
	dialer := &net.Dialer{}
	return &http.Transport{
		DialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
			host, _, err := net.SplitHostPort(addr)
			if err != nil {
				return nil, fmt.Errorf("egress refused by the harness: bad address %q", addr)
			}
			if host != "localhost" {
				ip := net.ParseIP(host)
				if ip == nil || !ip.IsLoopback() {
					return nil, fmt.Errorf("egress refused by the harness: %s", addr)
				}
			}
			return dialer.DialContext(ctx, network, addr)
		},
	}
}

// finding wraps a check for a recorded bug.
// Under AUTOPROVER_MUTATION=1 it skips so mutation runs start green.
// Under AUTOPROVER_SHOW_FINDINGS=1 it fails with the counterexample.
// Otherwise it expects fn to return an error and fails if the bug disappears.
func finding(t *testing.T, fn func() error) {
	t.Helper()
	if os.Getenv("AUTOPROVER_MUTATION") == "1" {
		t.Skip("expected finding skipped under AUTOPROVER_MUTATION=1")
	}
	err := fn()
	if os.Getenv("AUTOPROVER_SHOW_FINDINGS") == "1" {
		if err != nil {
			t.Fatal(err)
		}
		return
	}
	if err == nil {
		t.Fatal("stale finding: check passed without exposing the recorded bug")
	}
	t.Logf("expected finding reproduced:\n%v", err)
}

func TestSanity_AllRoutesAndSnapshotRewind(t *testing.T) {
	createNote := func(th *testHarness) string {
		res := th.call(http.MethodPost, "/notes", 0, nil, map[string]string{"title": "t", "body": "b"})
		if res.status != http.StatusCreated {
			t.Fatalf("create witness note: status %d (%s)", res.status, res.text)
		}
		var n PublicNote
		if err := res.decode(&n); err != nil {
			t.Fatalf("decode witness note: %v", err)
		}
		return n.ID
	}

	witnesses := map[string]func(*testHarness) reply{
		"POST /signup": func(th *testHarness) reply {
			return th.call(http.MethodPost, "/signup", -1, nil, map[string]string{"email": "fresh@example.test", "password": "pw-fresh"})
		},
		"POST /login": func(th *testHarness) reply {
			return th.call(http.MethodPost, "/login", -1, nil, map[string]string{"email": "p0@example.test", "password": "pw-0-x"})
		},
		"POST /logout": func(th *testHarness) reply {
			return th.call(http.MethodPost, "/logout", 0, nil, nil)
		},
		"GET /notes": func(th *testHarness) reply {
			return th.call(http.MethodGet, "/notes", 0, nil, nil)
		},
		"POST /notes": func(th *testHarness) reply {
			return th.call(http.MethodPost, "/notes", 0, nil, map[string]string{"title": "t", "body": "b"})
		},
		"GET /notes/{id}": func(th *testHarness) reply {
			return th.call(http.MethodGet, "/notes/"+createNote(th), 0, nil, nil)
		},
		"PATCH /notes/{id}": func(th *testHarness) reply {
			return th.call(http.MethodPatch, "/notes/"+createNote(th), 0, nil, map[string]string{"body": "c"})
		},
		"DELETE /notes/{id}": func(th *testHarness) reply {
			return th.call(http.MethodDelete, "/notes/"+createNote(th), 0, nil, nil)
		},
	}

	// 1. Live route inventory equals witness table.
	h0, err := boot(1, nil)
	if err != nil {
		t.Fatal(err)
	}
	live := make([]string, 0, len(h0.app.Routes()))
	for _, r := range h0.app.Routes() {
		live = append(live, r.Method+" "+r.Path)
	}
	sort.Strings(live)
	expected := make([]string, 0, len(witnesses))
	for k := range witnesses {
		expected = append(expected, k)
	}
	sort.Strings(expected)
	if !reflect.DeepEqual(live, expected) {
		t.Fatalf("route inventory mismatch: live=%v expected=%v", live, expected)
	}

	// 2. Every route succeeds on its witness request.
	for _, key := range expected {
		h, err := boot(1, nil)
		if err != nil {
			t.Fatal(err)
		}
		res := witnesses[key](h)
		if res.status < 200 || res.status >= 300 {
			t.Fatalf("witness %s failed: status %d (%s)", key, res.status, res.text)
		}
	}

	// 3. Snapshot rewind restores every kind of state.
	h, err := boot(2, nil)
	if err != nil {
		t.Fatal(err)
	}
	id := createNote(h)
	observe := func() [3]string {
		return [3]string{
			h.call(http.MethodGet, "/notes", 0, nil, nil).text,
			h.call(http.MethodGet, "/notes", 1, nil, nil).text,
			h.call(http.MethodGet, "/notes/"+id, 0, nil, nil).text,
		}
	}
	before := observe()
	restore, err := snapshotStore(h)
	if err != nil {
		t.Fatal(err)
	}
	if s := h.call(http.MethodPatch, "/notes/"+id, 0, nil, map[string]string{"body": "after"}).status; s != http.StatusOK {
		t.Fatalf("mutate patch: %d", s)
	}
	if s := h.call(http.MethodPost, "/notes", 1, nil, map[string]string{"title": "t", "body": "new"}).status; s != http.StatusCreated {
		t.Fatalf("mutate create: %d", s)
	}
	if s := h.call(http.MethodDelete, "/notes/"+id, 0, nil, nil).status; s != http.StatusNoContent {
		t.Fatalf("mutate delete: %d", s)
	}
	if s := h.call(http.MethodPost, "/logout", 1, nil, nil).status; s != http.StatusNoContent {
		t.Fatalf("mutate logout: %d", s)
	}
	if s := h.call(http.MethodPost, "/signup", -1, nil, map[string]string{"email": "late@example.test", "password": "pw-late"}).status; s != http.StatusCreated {
		t.Fatalf("mutate signup: %d", s)
	}

	if err := restore(); err != nil {
		t.Fatal(err)
	}
	after := observe()
	if after != before {
		t.Fatalf("snapshot did not rewind:\nbefore=%v\nafter =%v", before, after)
	}
	if s := h.call(http.MethodGet, "/notes", 1, nil, nil).status; s != http.StatusOK {
		t.Fatalf("p1 session did not rewind: status %d", s)
	}
	if s := h.call(http.MethodPost, "/signup", -1, nil, map[string]string{"email": "late@example.test", "password": "pw-late"}).status; s != http.StatusCreated {
		t.Fatalf("signup email did not rewind: status %d", s)
	}

	// 4. Egress guard refuses non-loopback hosts.
	client := &http.Client{Transport: noEgressTransport()}
	for _, rawURL := range []string{"http://example.com/", "https://93.184.216.34/"} {
		_, err := client.Get(rawURL)
		if err == nil || !strings.Contains(err.Error(), "egress refused by the harness") {
			t.Fatalf("egress guard did not refuse %s: err=%v", rawURL, err)
		}
	}
}

func Test_every_route_requires_a_token(t *testing.T) {
	public := map[string]bool{
		"POST /signup": true,
		"POST /login":  true,
	}

	h, err := boot(1, nil)
	if err != nil {
		t.Fatal(err)
	}
	table := h.app.Routes()
	seen := make(map[string]bool, len(table))
	for _, r := range table {
		seen[r.Method+" "+r.Path] = true
	}
	for key := range public {
		if !seen[key] {
			t.Fatalf("%s is listed public but is not a mounted route", key)
		}
	}

	tok := h.tokens[0]
	cases := []map[string]string{
		{},
		{"Authorization": "Bearer "},
		{"Authorization": "Bearer not-a-token"},
		{"Authorization": tok},
		{"Authorization": "Basic " + tok},
	}

	checked := 0
	for _, r := range table {
		key := r.Method + " " + r.Path
		if public[key] {
			continue
		}
		path := strings.ReplaceAll(r.Path, "{id}", "00000000-0000-0000-0000-000000000000")
		var body any
		if r.Method != http.MethodGet && r.Method != http.MethodDelete {
			body = map[string]any{}
		}
		for _, hdr := range cases {
			res := h.call(r.Method, path, -1, hdr, body)
			if res.status != http.StatusUnauthorized {
				t.Fatalf("%s with %v: expected 401, got %d (%s)", key, hdr, res.status, res.text)
			}
			checked++
		}
	}
	want := (len(table) - len(public)) * len(cases)
	if checked != want || checked == 0 {
		t.Fatalf("checked %d cases, want %d", checked, want)
	}
}

type modelNote struct {
	ID    string
	Owner int
	Title string
	Body  string
}

type noteModel struct {
	notes []modelNote
}

func cloneNoteModel(m noteModel) noteModel {
	cp := make([]modelNote, len(m.notes))
	copy(cp, m.notes)
	return noteModel{notes: cp}
}

func ownersSeeTheirOwnNotes(m noteModel, h *testHarness) error {
	type view struct {
		ID    string
		Title string
		Body  string
	}
	for who := 0; who < len(h.tokens); who++ {
		res := h.call(http.MethodGet, "/notes", who, nil, nil)
		if res.status != http.StatusOK {
			return fmt.Errorf("GET /notes as p%d: expected 200, got %d", who, res.status)
		}
		var got []PublicNote
		if err := res.decode(&got); err != nil {
			return fmt.Errorf("decode GET /notes as p%d: %w", who, err)
		}
		seen := make([]view, 0, len(got))
		for _, n := range got {
			seen = append(seen, view{ID: n.ID, Title: n.Title, Body: n.Body})
		}
		sort.Slice(seen, func(i, j int) bool { return seen[i].ID < seen[j].ID })

		owned := make([]view, 0)
		for _, n := range m.notes {
			if n.Owner == who {
				owned = append(owned, view{ID: n.ID, Title: n.Title, Body: n.Body})
			}
		}
		sort.Slice(owned, func(i, j int) bool { return owned[i].ID < owned[j].ID })

		if !reflect.DeepEqual(seen, owned) {
			return fmt.Errorf("GET /notes as p%d mismatch: got %+v, want %+v", who, seen, owned)
		}
	}
	return nil
}

func Test_note_isolation_between_accounts_bounded(t *testing.T) {
	const (
		depth    = 5
		maxNotes = 2
	)

	finding(t, func() error {
		_, err := harness.Explore(harness.Space[noteModel, *testHarness]{
			Name:  "note_isolation_between_accounts",
			Depth: depth,
			Init: func() (noteModel, *testHarness, error) {
				h, err := boot(2, nil)
				return noteModel{}, h, err
			},
			CloneModel: cloneNoteModel,
			Snapshot:   snapshotStore,
			Invariant:  ownersSeeTheirOwnNotes,
			Steps: func(m noteModel) []harness.Step[noteModel, *testHarness] {
				steps := make([]harness.Step[noteModel, *testHarness], 0)
				for _, who := range []int{0, 1} {
					who := who
					if len(m.notes) < maxNotes {
						steps = append(steps, harness.Step[noteModel, *testHarness]{
							Label: fmt.Sprintf("Create(p%d)", who),
							Run: func(model *noteModel, h *testHarness) error {
								body := fmt.Sprintf("note-p%d", who)
								res := h.call(http.MethodPost, "/notes", who, nil, map[string]string{
									"title": "t",
									"body":  body,
								})
								if res.status != http.StatusCreated {
									return fmt.Errorf("POST /notes as p%d: expected 201, got %d", who, res.status)
								}
								var created PublicNote
								if err := res.decode(&created); err != nil {
									return err
								}
								model.notes = append(model.notes, modelNote{
									ID:    created.ID,
									Owner: who,
									Title: "t",
									Body:  body,
								})
								return nil
							},
						})
					}
					for k := 0; k < len(m.notes); k++ {
						k := k
						steps = append(steps,
							harness.Step[noteModel, *testHarness]{
								Label: fmt.Sprintf("Read(p%d, #%d)", who, k),
								Run: func(model *noteModel, h *testHarness) error {
									n := model.notes[k]
									res := h.call(http.MethodGet, "/notes/"+n.ID, who, nil, nil)
									if n.Owner == who {
										if res.status != http.StatusOK {
											return fmt.Errorf("GET /notes/%s as p%d: expected 200, got %d", n.ID, who, res.status)
										}
										var got PublicNote
										if err := res.decode(&got); err != nil {
											return err
										}
										if got.Title != n.Title || got.Body != n.Body {
											return fmt.Errorf("GET /notes/%s as p%d: got (%q,%q), want (%q,%q)", n.ID, who, got.Title, got.Body, n.Title, n.Body)
										}
										return nil
									}
									if res.status != http.StatusNotFound {
										return fmt.Errorf("GET /notes/%s as p%d: expected 404, got %d", n.ID, who, res.status)
									}
									if strings.Contains(res.text, n.Body) {
										return fmt.Errorf("GET /notes/%s as p%d leaked note body", n.ID, who)
									}
									return nil
								},
							},
							harness.Step[noteModel, *testHarness]{
								Label: fmt.Sprintf("Patch(p%d, #%d)", who, k),
								Run: func(model *noteModel, h *testHarness) error {
									n := &model.notes[k]
									newBody := fmt.Sprintf("edit-p%d", who)
									res := h.call(http.MethodPatch, "/notes/"+n.ID, who, nil, map[string]string{"body": newBody})
									if n.Owner == who {
										if res.status != http.StatusOK {
											return fmt.Errorf("PATCH /notes/%s as p%d: expected 200, got %d", n.ID, who, res.status)
										}
										n.Body = newBody
										return nil
									}
									if res.status != http.StatusNotFound {
										return fmt.Errorf("PATCH /notes/%s as p%d: expected 404, got %d", n.ID, who, res.status)
									}
									return nil
								},
							},
							harness.Step[noteModel, *testHarness]{
								Label: fmt.Sprintf("Delete(p%d, #%d)", who, k),
								Run: func(model *noteModel, h *testHarness) error {
									n := model.notes[k]
									res := h.call(http.MethodDelete, "/notes/"+n.ID, who, nil, nil)
									if n.Owner == who {
										if res.status != http.StatusNoContent {
											return fmt.Errorf("DELETE /notes/%s as p%d: expected 204, got %d", n.ID, who, res.status)
										}
										model.notes = append(model.notes[:k], model.notes[k+1:]...)
										return nil
									}
									if res.status != http.StatusNotFound {
										return fmt.Errorf("DELETE /notes/%s as p%d: expected 404, got %d", n.ID, who, res.status)
									}
									return nil
								},
							},
						)
					}
				}
				return steps
			},
		})
		return err
	})
}

func storedSecrets(h *testHarness) []string {
	h.store.mu.RLock()
	defer h.store.mu.RUnlock()
	out := make([]string, 0, len(h.store.users)*2)
	for _, u := range h.store.users {
		out = append(out, u.PasswordHash, u.Salt)
	}
	return out
}

func checkNoPasswordMaterialLeaves(h *testHarness) error {
	texts := make([]string, 0, 14)
	keep := func(r reply) { texts = append(texts, r.text) }

	keep(h.call(http.MethodPost, "/signup", -1, nil, map[string]string{"email": "new@example.test", "password": "pw-new"}))
	keep(h.call(http.MethodPost, "/signup", -1, nil, map[string]string{"email": "p0@example.test", "password": "taken"}))
	keep(h.call(http.MethodPost, "/signup", -1, nil, map[string]string{}))
	keep(h.call(http.MethodPost, "/login", -1, nil, map[string]string{"email": "p0@example.test", "password": "pw-0-x"}))
	keep(h.call(http.MethodPost, "/login", -1, nil, map[string]string{"email": "p0@example.test", "password": "wrong"}))

	made := h.call(http.MethodPost, "/notes", 0, nil, map[string]string{"title": "t", "body": "b"})
	texts = append(texts, made.text)
	var created PublicNote
	if err := made.decode(&created); err != nil {
		return err
	}
	id := created.ID

	keep(h.call(http.MethodGet, "/notes", 0, nil, nil))
	keep(h.call(http.MethodGet, "/notes/"+id, 0, nil, nil))
	keep(h.call(http.MethodGet, "/notes/"+id, 1, nil, nil))
	keep(h.call(http.MethodPatch, "/notes/"+id, 0, nil, map[string]string{"body": "c"}))
	keep(h.call(http.MethodPatch, "/notes/"+id, 0, nil, map[string]string{"title": ""}))
	keep(h.call(http.MethodDelete, "/notes/"+id, 0, nil, nil))
	keep(h.call(http.MethodGet, "/notes", -1, nil, nil))
	keep(h.call(http.MethodPost, "/logout", 1, nil, nil))

	secrets := storedSecrets(h)
	if len(secrets) == 0 {
		return errors.New("no stored secrets found")
	}
	if len(texts) != 14 {
		return fmt.Errorf("expected 14 responses, got %d", len(texts))
	}
	for _, text := range texts {
		for _, secret := range secrets {
			if strings.Contains(text, secret) {
				return errors.New("a response contains a stored secret")
			}
		}
	}
	return nil
}

// plantInJSON wraps a handler to inject a stored password hash into JSON object
// responses, proving the secret-leak check can fail.
func plantInJSON(next http.Handler, store *Store) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		rec := httptest.NewRecorder()
		next.ServeHTTP(rec, r)
		for k, vals := range rec.Header() {
			for _, v := range vals {
				w.Header().Add(k, v)
			}
		}
		body := rec.Body.Bytes()
		if strings.HasPrefix(rec.Header().Get("Content-Type"), "application/json") {
			var obj map[string]any
			if err := json.Unmarshal(body, &obj); err == nil && obj != nil {
				store.mu.RLock()
				for _, u := range store.users {
					obj["planted"] = u.PasswordHash
					break
				}
				store.mu.RUnlock()
				if modified, err := json.Marshal(obj); err == nil {
					body = modified
				}
			}
		}
		w.WriteHeader(rec.Code)
		_, _ = w.Write(body)
	})
}

func Test_password_material_never_leaves_the_service(t *testing.T) {
	h, err := boot(2, nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := checkNoPasswordMaterialLeaves(h); err != nil {
		t.Fatal(err)
	}
}

func Test_password_material_never_leaves_the_service_control(t *testing.T) {
	h, err := boot(2, plantInJSON)
	if err != nil {
		t.Fatal(err)
	}
	err = checkNoPasswordMaterialLeaves(h)
	if err == nil {
		t.Fatal("control failed: check did not detect planted password hash")
	}
	if !strings.Contains(err.Error(), "a response contains a stored secret") {
		t.Fatalf("unexpected error from control: %v", err)
	}
}
