package notesapi

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"sort"
	"strings"
	"sync"
	"time"
)

// User holds account credentials and identity.
type User struct {
	ID           string
	Email        string
	PasswordHash string
	Salt         string
}

// Note holds one user-owned note.
type Note struct {
	ID        string
	OwnerID   string
	Title     string
	Body      string
	UpdatedAt int64
}

// PublicNote is the JSON representation returned to clients.
type PublicNote struct {
	ID        string `json:"id"`
	Title     string `json:"title"`
	Body      string `json:"body"`
	UpdatedAt int64  `json:"updatedAt"`
}

// Route records a registered HTTP method and pattern.
type Route struct {
	Method string
	Path   string
}

// Store holds in-memory accounts, sessions, and notes.
type Store struct {
	mu           sync.RWMutex
	users        map[string]User
	usersByEmail map[string]string
	sessions     map[string]string
	notes        map[string]Note
}

// NewStore returns an empty Store.
func NewStore() *Store {
	return &Store{
		users:        make(map[string]User),
		usersByEmail: make(map[string]string),
		sessions:     make(map[string]string),
		notes:        make(map[string]Note),
	}
}

func randomHex(nBytes int) (string, error) {
	buf := make([]byte, nBytes)
	if _, err := io.ReadFull(rand.Reader, buf); err != nil {
		return "", err
	}
	return hex.EncodeToString(buf), nil
}

// pbkdf2SHA256 derives a 32-byte key using PBKDF2-HMAC-SHA256 (stdlib only).
// Production services should use golang.org/x/crypto/argon2 or scrypt, or
// crypto/pbkdf2 in Go 1.24+ with production iteration counts.
func pbkdf2SHA256(password, salt []byte, iter int) []byte {
	mac := hmac.New(sha256.New, password)
	mac.Write(salt)
	var block [4]byte
	binary.BigEndian.PutUint32(block[:], 1)
	mac.Write(block[:])
	u := mac.Sum(nil)
	out := make([]byte, len(u))
	copy(out, u)
	for i := 1; i < iter; i++ {
		mac.Reset()
		mac.Write(u)
		u = mac.Sum(u[:0])
		for j := range out {
			out[j] ^= u[j]
		}
	}
	return out
}

const kdfIterations = 1000

// CreateUser registers a new account. It returns false if the email is taken.
func (s *Store) CreateUser(email, password string) (User, bool, error) {
	id, err := randomHex(16)
	if err != nil {
		return User{}, false, err
	}
	saltHex, err := randomHex(16)
	if err != nil {
		return User{}, false, err
	}
	hashHex := hex.EncodeToString(pbkdf2SHA256([]byte(password), []byte(saltHex), kdfIterations))

	s.mu.Lock()
	defer s.mu.Unlock()
	if _, exists := s.usersByEmail[email]; exists {
		return User{}, false, nil
	}
	u := User{
		ID:           id,
		Email:        email,
		PasswordHash: hashHex,
		Salt:         saltHex,
	}
	s.users[u.ID] = u
	s.usersByEmail[email] = u.ID
	return u, true, nil
}

// CheckPassword verifies email and password using constant-time comparison.
func (s *Store) CheckPassword(email, password string) (User, bool) {
	s.mu.RLock()
	id, ok := s.usersByEmail[email]
	if !ok {
		s.mu.RUnlock()
		return User{}, false
	}
	u, ok := s.users[id]
	s.mu.RUnlock()
	if !ok {
		return User{}, false
	}
	given := pbkdf2SHA256([]byte(password), []byte(u.Salt), kdfIterations)
	stored, err := hex.DecodeString(u.PasswordHash)
	if err != nil || len(given) != len(stored) {
		return User{}, false
	}
	if subtle.ConstantTimeCompare(given, stored) != 1 {
		return User{}, false
	}
	return u, true
}

// OpenSession mints a 24-byte random bearer token for userID.
func (s *Store) OpenSession(userID string) (string, error) {
	token, err := randomHex(24)
	if err != nil {
		return "", err
	}
	s.mu.Lock()
	s.sessions[token] = userID
	s.mu.Unlock()
	return token, nil
}

// CloseSession invalidates a bearer token.
func (s *Store) CloseSession(token string) {
	s.mu.Lock()
	delete(s.sessions, token)
	s.mu.Unlock()
}

// UserForToken resolves a bearer token to its User.
func (s *Store) UserForToken(token string) (User, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	id, ok := s.sessions[token]
	if !ok {
		return User{}, false
	}
	u, ok := s.users[id]
	return u, ok
}

// InsertNote creates a note owned by ownerID.
func (s *Store) InsertNote(ownerID, title, body string) (Note, error) {
	id, err := randomHex(16)
	if err != nil {
		return Note{}, err
	}
	n := Note{
		ID:        id,
		OwnerID:   ownerID,
		Title:     title,
		Body:      body,
		UpdatedAt: time.Now().UnixMilli(),
	}
	s.mu.Lock()
	s.notes[n.ID] = n
	s.mu.Unlock()
	return n, nil
}

// GetNote returns the note with id, if present.
func (s *Store) GetNote(id string) (Note, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	n, ok := s.notes[id]
	return n, ok
}

// NotesOf returns all notes owned by ownerID, sorted by ID.
func (s *Store) NotesOf(ownerID string) []Note {
	s.mu.RLock()
	out := make([]Note, 0)
	for _, n := range s.notes {
		if n.OwnerID == ownerID {
			out = append(out, n)
		}
	}
	s.mu.RUnlock()
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	return out
}

// SaveNote updates an existing note.
func (s *Store) SaveNote(n Note) Note {
	n.UpdatedAt = time.Now().UnixMilli()
	s.mu.Lock()
	s.notes[n.ID] = n
	s.mu.Unlock()
	return n
}

// DeleteNote removes a note by id.
func (s *Store) DeleteNote(id string) {
	s.mu.Lock()
	delete(s.notes, id)
	s.mu.Unlock()
}

type authContextKey struct{}

type authContext struct {
	user  User
	token string
}

// App bundles the production ServeMux and its live route inventory.
type App struct {
	mux    *http.ServeMux
	routes []Route
}

func (a *App) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	a.mux.ServeHTTP(w, r)
}

// Routes returns a copy of every route mounted on the handler.
func (a *App) Routes() []Route {
	out := make([]Route, len(a.routes))
	copy(out, a.routes)
	return out
}

func (a *App) handle(method, path string, h http.HandlerFunc) {
	a.routes = append(a.routes, Route{Method: method, Path: path})
	a.mux.HandleFunc(fmt.Sprintf("%s %s", method, path), h)
}

func toPublicNote(n Note) PublicNote {
	return PublicNote{
		ID:        n.ID,
		Title:     n.Title,
		Body:      n.Body,
		UpdatedAt: n.UpdatedAt,
	}
}

func isText(s string, max int) bool {
	return len(s) > 0 && len(s) <= max
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func decodeJSON(w http.ResponseWriter, r *http.Request, dst any) error {
	r.Body = http.MaxBytesReader(w, r.Body, 64<<10)
	dec := json.NewDecoder(r.Body)
	if err := dec.Decode(dst); err != nil {
		if errors.Is(err, io.EOF) {
			return nil
		}
		return err
	}
	return nil
}

// NewHandler constructs the production HTTP handler backed by store.
func NewHandler(store *Store) http.Handler {
	if store == nil {
		store = NewStore()
	}
	app := &App{mux: http.NewServeMux()}

	requireUser := func(next http.HandlerFunc) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			header := r.Header.Get("Authorization")
			token := ""
			if strings.HasPrefix(header, "Bearer ") {
				token = header[len("Bearer "):]
			}
			if token == "" {
				writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthenticated"})
				return
			}
			user, ok := store.UserForToken(token)
			if !ok {
				writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthenticated"})
				return
			}
			ctx := context.WithValue(r.Context(), authContextKey{}, authContext{user: user, token: token})
			next(w, r.WithContext(ctx))
		}
	}

	app.handle(http.MethodPost, "/signup", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Email    string `json:"email"`
			Password string `json:"password"`
		}
		if err := decodeJSON(w, r, &req); err != nil || !isText(req.Email, 200) || !isText(req.Password, 200) {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid input"})
			return
		}
		user, created, err := store.CreateUser(req.Email, req.Password)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "internal error"})
			return
		}
		if !created {
			writeJSON(w, http.StatusConflict, map[string]string{"error": "email taken"})
			return
		}
		writeJSON(w, http.StatusCreated, map[string]string{"id": user.ID, "email": user.Email})
	})

	app.handle(http.MethodPost, "/login", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Email    string `json:"email"`
			Password string `json:"password"`
		}
		if err := decodeJSON(w, r, &req); err != nil || !isText(req.Email, 200) || !isText(req.Password, 200) {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid input"})
			return
		}
		user, ok := store.CheckPassword(req.Email, req.Password)
		if !ok {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "bad credentials"})
			return
		}
		token, err := store.OpenSession(user.ID)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "internal error"})
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"token": token})
	})

	app.handle(http.MethodPost, "/logout", requireUser(func(w http.ResponseWriter, r *http.Request) {
		ac := r.Context().Value(authContextKey{}).(authContext)
		store.CloseSession(ac.token)
		w.WriteHeader(http.StatusNoContent)
	}))

	app.handle(http.MethodGet, "/notes", requireUser(func(w http.ResponseWriter, r *http.Request) {
		ac := r.Context().Value(authContextKey{}).(authContext)
		notes := store.NotesOf(ac.user.ID)
		out := make([]PublicNote, 0, len(notes))
		for _, n := range notes {
			out = append(out, toPublicNote(n))
		}
		writeJSON(w, http.StatusOK, out)
	}))

	app.handle(http.MethodPost, "/notes", requireUser(func(w http.ResponseWriter, r *http.Request) {
		ac := r.Context().Value(authContextKey{}).(authContext)
		var req struct {
			Title string `json:"title"`
			Body  string `json:"body"`
		}
		if err := decodeJSON(w, r, &req); err != nil || !isText(req.Title, 200) || !isText(req.Body, 10000) {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid input"})
			return
		}
		note, err := store.InsertNote(ac.user.ID, req.Title, req.Body)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "internal error"})
			return
		}
		writeJSON(w, http.StatusCreated, toPublicNote(note))
	}))

	app.handle(http.MethodGet, "/notes/{id}", requireUser(func(w http.ResponseWriter, r *http.Request) {
		ac := r.Context().Value(authContextKey{}).(authContext)
		note, ok := store.GetNote(r.PathValue("id"))
		if !ok || note.OwnerID != ac.user.ID {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "not found"})
			return
		}
		writeJSON(w, http.StatusOK, toPublicNote(note))
	}))

	app.handle(http.MethodPatch, "/notes/{id}", requireUser(func(w http.ResponseWriter, r *http.Request) {
		note, ok := store.GetNote(r.PathValue("id"))
		if !ok {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "not found"})
			return
		}
		var req struct {
			Title *string `json:"title"`
			Body  *string `json:"body"`
		}
		if err := decodeJSON(w, r, &req); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid input"})
			return
		}
		if req.Title != nil {
			if !isText(*req.Title, 200) {
				writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid input"})
				return
			}
			note.Title = *req.Title
		}
		if req.Body != nil {
			if !isText(*req.Body, 10000) {
				writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid input"})
				return
			}
			note.Body = *req.Body
		}
		saved := store.SaveNote(note)
		writeJSON(w, http.StatusOK, toPublicNote(saved))
	}))

	app.handle(http.MethodDelete, "/notes/{id}", requireUser(func(w http.ResponseWriter, r *http.Request) {
		ac := r.Context().Value(authContextKey{}).(authContext)
		note, ok := store.GetNote(r.PathValue("id"))
		if !ok || note.OwnerID != ac.user.ID {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "not found"})
			return
		}
		store.DeleteNote(note.ID)
		w.WriteHeader(http.StatusNoContent)
	}))

	return app
}
