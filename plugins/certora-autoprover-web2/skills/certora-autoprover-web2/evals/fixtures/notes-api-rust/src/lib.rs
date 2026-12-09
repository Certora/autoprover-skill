use std::collections::BTreeMap;
use std::fmt;
use std::hint::black_box;

const MAX_CREDENTIAL_LEN: usize = 200;
const MAX_TITLE_LEN: usize = 200;
const MAX_BODY_LEN: usize = 10_000;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ServiceError {
    InvalidInput,
    Conflict,
    Unauthenticated,
    NotFound,
}

impl fmt::Display for ServiceError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            ServiceError::InvalidInput => write!(f, "invalid input"),
            ServiceError::Conflict => write!(f, "email taken"),
            ServiceError::Unauthenticated => write!(f, "unauthenticated"),
            ServiceError::NotFound => write!(f, "not found"),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PublicUser {
    pub id: String,
    pub email: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PublicNote {
    pub id: String,
    pub title: String,
    pub body: String,
    pub updated_at: u64,
}

#[derive(Clone)]
struct User {
    id: String,
    email: String,
    password_hash: String,
    salt: String,
}

impl fmt::Debug for User {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("User")
            .field("id", &self.id)
            .field("email", &self.email)
            .field("password_hash", &"[redacted]")
            .field("salt", &"[redacted]")
            .finish()
    }
}

#[derive(Debug, Clone)]
struct Note {
    id: String,
    owner_id: String,
    title: String,
    body: String,
    updated_at: u64,
}

impl Note {
    fn to_public(&self) -> PublicNote {
        PublicNote {
            id: self.id.clone(),
            title: self.title.clone(),
            body: self.body.clone(),
            updated_at: self.updated_at,
        }
    }
}

/// Constant-time byte slice equality for tokens and password digests.
pub fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    black_box(diff) == 0
}

fn is_valid_text(s: &str, max_chars: usize) -> bool {
    let count = s.chars().count();
    count > 0 && count <= max_chars
}

/// Self-contained in-memory multi-user notes service.
///
/// Uses std-only SHA-256 derivation so this eval fixture compiles offline
/// without crates.io dependencies. Production services should use `argon2` or
/// `scrypt` with `getrandom` / `OsRng`.
#[derive(Clone, Default)]
pub struct NotesService {
    users: BTreeMap<String, User>,
    users_by_email: BTreeMap<String, String>,
    sessions: Vec<(String, String)>,
    notes: BTreeMap<String, Note>,
    next_id: u64,
    clock: u64,
}

impl NotesService {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn signup(&mut self, email: &str, password: &str) -> Result<PublicUser, ServiceError> {
        if !is_valid_text(email, MAX_CREDENTIAL_LEN) || !is_valid_text(password, MAX_CREDENTIAL_LEN) {
            return Err(ServiceError::InvalidInput);
        }
        if self.users_by_email.contains_key(email) {
            return Err(ServiceError::Conflict);
        }

        let user_id = self.next_token_id("usr");
        let salt = self.derive_material("salt", email);
        let password_hash = hash_password(password, &salt);
        let user = User {
            id: user_id.clone(),
            email: email.to_string(),
            password_hash,
            salt,
        };
        self.users.insert(user_id.clone(), user);
        self.users_by_email.insert(email.to_string(), user_id.clone());

        Ok(PublicUser {
            id: user_id,
            email: email.to_string(),
        })
    }

    pub fn login(&mut self, email: &str, password: &str) -> Result<String, ServiceError> {
        if !is_valid_text(email, MAX_CREDENTIAL_LEN) || !is_valid_text(password, MAX_CREDENTIAL_LEN) {
            return Err(ServiceError::InvalidInput);
        }
        let Some(user_id) = self.users_by_email.get(email).cloned() else {
            return Err(ServiceError::Unauthenticated);
        };
        let Some(user) = self.users.get(&user_id) else {
            return Err(ServiceError::Unauthenticated);
        };
        let given = hash_password(password, &user.salt);
        if !constant_time_eq(given.as_bytes(), user.password_hash.as_bytes()) {
            return Err(ServiceError::Unauthenticated);
        }

        let token = self.derive_material("tok", &user_id);
        self.sessions.push((token.clone(), user_id));
        Ok(token)
    }

    pub fn logout(&mut self, token: &str) -> Result<(), ServiceError> {
        let idx = self.session_index(token).ok_or(ServiceError::Unauthenticated)?;
        self.sessions.swap_remove(idx);
        Ok(())
    }

    pub fn list_notes(&self, token: &str) -> Result<Vec<PublicNote>, ServiceError> {
        let user_id = self.require_user_id(token)?;
        let out = self
            .notes
            .values()
            .filter(|n| n.owner_id == user_id)
            .map(Note::to_public)
            .collect();
        Ok(out)
    }

    pub fn create_note(
        &mut self,
        token: &str,
        title: &str,
        body: &str,
    ) -> Result<PublicNote, ServiceError> {
        let user_id = self.require_user_id(token)?;
        if !is_valid_text(title, MAX_TITLE_LEN) || !is_valid_text(body, MAX_BODY_LEN) {
            return Err(ServiceError::InvalidInput);
        }
        let id = self.next_token_id("note");
        let now = self.tick();
        let note = Note {
            id: id.clone(),
            owner_id: user_id,
            title: title.to_string(),
            body: body.to_string(),
            updated_at: now,
        };
        let public = note.to_public();
        self.notes.insert(id, note);
        Ok(public)
    }

    pub fn get_note(&self, token: &str, note_id: &str) -> Result<PublicNote, ServiceError> {
        let user_id = self.require_user_id(token)?;
        let note = self.notes.get(note_id).ok_or(ServiceError::NotFound)?;
        if note.owner_id != user_id {
            return Err(ServiceError::NotFound);
        }
        Ok(note.to_public())
    }

    pub fn patch_note(
        &mut self,
        token: &str,
        note_id: &str,
        title: Option<&str>,
        body: Option<&str>,
    ) -> Result<PublicNote, ServiceError> {
        let _user_id = self.require_user_id(token)?;
        if let Some(t) = title {
            if !is_valid_text(t, MAX_TITLE_LEN) {
                return Err(ServiceError::InvalidInput);
            }
        }
        if let Some(b) = body {
            if !is_valid_text(b, MAX_BODY_LEN) {
                return Err(ServiceError::InvalidInput);
            }
        }
        if !self.notes.contains_key(note_id) {
            return Err(ServiceError::NotFound);
        }
        let now = self.tick();
        let note = self.notes.get_mut(note_id).ok_or(ServiceError::NotFound)?;
        if let Some(t) = title {
            note.title = t.to_string();
        }
        if let Some(b) = body {
            note.body = b.to_string();
        }
        note.updated_at = now;
        Ok(note.to_public())
    }

    pub fn delete_note(&mut self, token: &str, note_id: &str) -> Result<(), ServiceError> {
        let user_id = self.require_user_id(token)?;
        let note = self.notes.get(note_id).ok_or(ServiceError::NotFound)?;
        if note.owner_id != user_id {
            return Err(ServiceError::NotFound);
        }
        self.notes.remove(note_id);
        Ok(())
    }

    /// Audit helper for secret-leak verification checks: returns every stored
    /// password hash and salt so checks can confirm none appear in responses.
    pub fn stored_secret_materials(&self) -> Vec<String> {
        let mut out = Vec::with_capacity(self.users.len() * 2);
        for user in self.users.values() {
            out.push(user.password_hash.clone());
            out.push(user.salt.clone());
        }
        out
    }

    fn session_index(&self, token: &str) -> Option<usize> {
        if token.is_empty() {
            return None;
        }
        let mut found: Option<usize> = None;
        for (i, (stored, _)) in self.sessions.iter().enumerate() {
            if constant_time_eq(stored.as_bytes(), token.as_bytes()) {
                found = Some(i);
            }
        }
        found
    }

    fn require_user_id(&self, token: &str) -> Result<String, ServiceError> {
        let idx = self.session_index(token).ok_or(ServiceError::Unauthenticated)?;
        let user_id = &self.sessions[idx].1;
        if !self.users.contains_key(user_id) {
            return Err(ServiceError::Unauthenticated);
        }
        Ok(user_id.clone())
    }

    fn tick(&mut self) -> u64 {
        self.clock += 1;
        self.clock
    }

    fn next_token_id(&mut self, prefix: &str) -> String {
        self.next_id += 1;
        format!("{prefix}-{:08x}", self.next_id)
    }

    fn derive_material(&mut self, domain: &str, context: &str) -> String {
        self.next_id += 1;
        let seed = format!("{domain}:{}:{context}", self.next_id);
        to_hex(&sha256(seed.as_bytes()))
    }
}

fn hash_password(password: &str, salt: &str) -> String {
    let mut state = sha256(format!("{salt}:{password}").as_bytes());
    for _ in 0..64 {
        let mut buf = Vec::with_capacity(state.len() + salt.len());
        buf.extend_from_slice(&state);
        buf.extend_from_slice(salt.as_bytes());
        state = sha256(&buf);
    }
    to_hex(&state)
}

fn to_hex(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0f) as usize] as char);
    }
    out
}

/// Minimal FIPS 180-4 SHA-256 over `std` only.
fn sha256(input: &[u8]) -> [u8; 32] {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4,
        0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe,
        0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f,
        0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7,
        0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc,
        0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
        0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116,
        0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
        0xc67178f2,
    ];

    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab,
        0x5be0cd19,
    ];

    let bit_len = (input.len() as u64).wrapping_mul(8);
    let mut padded = input.to_vec();
    padded.push(0x80);
    while (padded.len() % 64) != 56 {
        padded.push(0);
    }
    padded.extend_from_slice(&bit_len.to_be_bytes());

    for chunk in padded.chunks_exact(64) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                chunk[4 * i],
                chunk[4 * i + 1],
                chunk[4 * i + 2],
                chunk[4 * i + 3],
            ]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }

        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = h;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = hh
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);

            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }

        h[0] = h[0].wrapping_add(a);
        h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c);
        h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e);
        h[5] = h[5].wrapping_add(f);
        h[6] = h[6].wrapping_add(g);
        h[7] = h[7].wrapping_add(hh);
    }

    let mut out = [0u8; 32];
    for (i, word) in h.iter().enumerate() {
        out[4 * i..4 * (i + 1)].copy_from_slice(&word.to_be_bytes());
    }
    out
}
