#[path = "autoprover/bounded.rs"]
mod bounded;

use std::env;

use bounded::{explore, Space, Step};
use notes_api_rust::{NotesService, ServiceError};

#[derive(Clone)]
struct Harness {
    service: NotesService,
    tokens: Vec<String>,
}

impl Harness {
    fn boot(principals: usize) -> Self {
        let mut service = NotesService::new();
        let mut tokens = Vec::with_capacity(principals);
        for i in 0..principals {
            let email = format!("p{i}@example.test");
            let password = format!("pw-{i}-secret");
            service
                .signup(&email, &password)
                .expect("harness signup must succeed");
            let token = service
                .login(&email, &password)
                .expect("harness login must succeed");
            tokens.push(token);
        }
        Self { service, tokens }
    }

    fn token(&self, who: usize) -> &str {
        &self.tokens[who]
    }
}

/// Run a check marked as an expected finding:
/// - Under AUTOPROVER_MUTATION=1, skip so mutation runs start green.
/// - Under AUTOPROVER_SHOW_FINDINGS=1, run normally and panic on failure.
/// - Otherwise, require the check to fail (catching stale findings if it passes).
fn run_finding<T, F>(check: F)
where
    F: FnOnce() -> Result<T, String>,
{
    if env::var("AUTOPROVER_MUTATION").as_deref() == Ok("1") {
        return;
    }
    let show = env::var("AUTOPROVER_SHOW_FINDINGS").as_deref() == Ok("1");
    match check() {
        Ok(_) => {
            if !show {
                panic!("expected finding to fail, but it passed (stale finding)");
            }
        }
        Err(msg) => {
            if show {
                panic!("{msg}");
            }
        }
    }
}

#[test]
fn sanity_all_operations_succeed() {
    // signup
    {
        let mut h = Harness::boot(1);
        let user = h
            .service
            .signup("fresh@example.test", "pw-fresh")
            .expect("signup witness must succeed");
        assert_eq!(user.email, "fresh@example.test");
    }
    // login
    {
        let mut h = Harness::boot(1);
        let token = h
            .service
            .login("p0@example.test", "pw-0-secret")
            .expect("login witness must succeed");
        assert!(!token.is_empty());
    }
    // logout
    {
        let mut h = Harness::boot(1);
        let tok = h.token(0).to_string();
        h.service
            .logout(&tok)
            .expect("logout witness must succeed");
        assert_eq!(h.service.list_notes(&tok), Err(ServiceError::Unauthenticated));
    }
    // list_notes
    {
        let h = Harness::boot(1);
        let notes = h
            .service
            .list_notes(h.token(0))
            .expect("list_notes witness must succeed");
        assert!(notes.is_empty());
    }
    // create_note
    {
        let mut h = Harness::boot(1);
        let tok = h.token(0).to_string();
        let note = h
            .service
            .create_note(&tok, "title", "body")
            .expect("create_note witness must succeed");
        assert_eq!(note.title, "title");
        assert_eq!(note.body, "body");
    }
    // get_note
    {
        let mut h = Harness::boot(1);
        let tok = h.token(0).to_string();
        let created = h.service.create_note(&tok, "t", "b").unwrap();
        let fetched = h
            .service
            .get_note(&tok, &created.id)
            .expect("get_note witness must succeed");
        assert_eq!(fetched, created);
    }
    // patch_note
    {
        let mut h = Harness::boot(1);
        let tok = h.token(0).to_string();
        let created = h.service.create_note(&tok, "t", "b").unwrap();
        let patched = h
            .service
            .patch_note(&tok, &created.id, Some("t2"), Some("b2"))
            .expect("patch_note witness must succeed");
        assert_eq!(patched.title, "t2");
        assert_eq!(patched.body, "b2");
    }
    // delete_note
    {
        let mut h = Harness::boot(1);
        let tok = h.token(0).to_string();
        let created = h.service.create_note(&tok, "t", "b").unwrap();
        h.service
            .delete_note(&tok, &created.id)
            .expect("delete_note witness must succeed");
        assert_eq!(
            h.service.get_note(&tok, &created.id),
            Err(ServiceError::NotFound)
        );
    }
}

#[test]
fn sanity_snapshot_rewinds() {
    let mut h = Harness::boot(2);
    let t0 = h.token(0).to_string();
    let t1 = h.token(1).to_string();
    let note = h.service.create_note(&t0, "t", "before").unwrap();

    let observe = |s: &NotesService| {
        (
            s.list_notes(&t0).unwrap(),
            s.list_notes(&t1).unwrap(),
            s.get_note(&t0, &note.id).unwrap(),
        )
    };

    let before = observe(&h.service);
    let saved = h.service.clone();

    // Perform one change of every kind the service keeps:
    // edit a note, create a note, delete a note, close a session, add an account.
    h.service
        .patch_note(&t0, &note.id, None, Some("after"))
        .unwrap();
    h.service.create_note(&t1, "t", "new").unwrap();
    h.service.delete_note(&t0, &note.id).unwrap();
    h.service.logout(&t1).unwrap();
    h.service.signup("late@example.test", "pw-late").unwrap();

    // Restore snapshot and require identical answers, including the closed
    // session working again and the late email being available again.
    h.service = saved;
    assert_eq!(observe(&h.service), before);
    h.service
        .signup("late@example.test", "pw-late")
        .expect("late email must be free again after restore");
}

#[test]
fn every_protected_op_requires_token() {
    let mut setup = Harness::boot(1);
    let valid_token = setup.token(0).to_string();
    let note = setup
        .service
        .create_note(&valid_token, "seed", "seed-body")
        .unwrap();

    // Obtain a genuinely logged-out token to include in the credential matrix.
    let revoked_token = setup
        .service
        .login("p0@example.test", "pw-0-secret")
        .unwrap();
    setup.service.logout(&revoked_token).unwrap();

    let bad_tokens = [
        ("empty", ""),
        ("malformed", "not-a-hex-token"),
        ("unknown", "0000000000000000000000000000000000000000000000000000000000000000"),
        ("revoked", revoked_token.as_str()),
    ];

    for (cred_kind, bad_tok) in bad_tokens {
        let mut svc = setup.service.clone();
        let before = svc.list_notes(&valid_token).unwrap();

        assert_eq!(
            svc.logout(bad_tok),
            Err(ServiceError::Unauthenticated),
            "logout must reject {cred_kind} token"
        );
        assert_eq!(
            svc.list_notes(bad_tok),
            Err(ServiceError::Unauthenticated),
            "list_notes must reject {cred_kind} token"
        );
        assert_eq!(
            svc.create_note(bad_tok, "x", "y"),
            Err(ServiceError::Unauthenticated),
            "create_note must reject {cred_kind} token"
        );
        assert_eq!(
            svc.get_note(bad_tok, &note.id),
            Err(ServiceError::Unauthenticated),
            "get_note must reject {cred_kind} token"
        );
        assert_eq!(
            svc.patch_note(bad_tok, &note.id, Some("x"), Some("y")),
            Err(ServiceError::Unauthenticated),
            "patch_note must reject {cred_kind} token"
        );
        assert_eq!(
            svc.delete_note(bad_tok, &note.id),
            Err(ServiceError::Unauthenticated),
            "delete_note must reject {cred_kind} token"
        );
        assert_eq!(
            svc.list_notes(&valid_token).unwrap(),
            before,
            "rejected calls with {cred_kind} token must not mutate state"
        );
    }
}

#[derive(Clone, Default)]
struct Model {
    notes: Vec<ModelNote>,
}

#[derive(Clone, PartialEq, Eq, Debug)]
struct ModelNote {
    id: String,
    owner: usize,
    title: String,
    body: String,
}

const DEPTH: usize = 4;
const MAX_NOTES: usize = 2;

fn note_alphabet(model: &Model) -> Vec<Step<Model, Harness>> {
    let mut steps = Vec::new();
    for who in 0..2 {
        if model.notes.len() < MAX_NOTES {
            steps.push(Step::new(
                format!("Create(p{who})"),
                move |m: &mut Model, h: &mut Harness| {
                    let tok = h.token(who).to_string();
                    let title = "t";
                    let body = format!("note-p{who}");
                    let created = h
                        .service
                        .create_note(&tok, title, &body)
                        .map_err(|e| format!("Create(p{who}) failed: {e}"))?;
                    m.notes.push(ModelNote {
                        id: created.id,
                        owner: who,
                        title: title.to_string(),
                        body,
                    });
                    Ok(())
                },
            ));
        }
        for k in 0..model.notes.len() {
            steps.push(Step::new(
                format!("Read(p{who}, #{k})"),
                move |m: &mut Model, h: &mut Harness| {
                    let note = m.notes[k].clone();
                    let tok = h.token(who);
                    let res = h.service.get_note(tok, &note.id);
                    if note.owner == who {
                        let got =
                            res.map_err(|e| format!("owner Read(p{who}, #{k}) failed: {e}"))?;
                        if got.title != note.title || got.body != note.body {
                            return Err(format!(
                                "owner Read(p{who}, #{k}) mismatch: got ({}, {}), expected ({}, {})",
                                got.title, got.body, note.title, note.body
                            ));
                        }
                    } else if res != Err(ServiceError::NotFound) {
                        return Err(format!(
                            "non-owner Read(p{who}, #{k}) expected NotFound, got {res:?}"
                        ));
                    }
                    Ok(())
                },
            ));

            steps.push(Step::new(
                format!("Patch(p{who}, #{k})"),
                move |m: &mut Model, h: &mut Harness| {
                    let note_id = m.notes[k].id.clone();
                    let owner = m.notes[k].owner;
                    let new_body = format!("edit-p{who}");
                    let tok = h.token(who).to_string();
                    let res = h
                        .service
                        .patch_note(&tok, &note_id, None, Some(&new_body));
                    if owner == who {
                        res.map_err(|e| format!("owner Patch(p{who}, #{k}) failed: {e}"))?;
                        m.notes[k].body = new_body;
                    } else if res != Err(ServiceError::NotFound) {
                        return Err(format!(
                            "non-owner Patch(p{who}, #{k}) expected NotFound, got {res:?}"
                        ));
                    }
                    Ok(())
                },
            ));

            steps.push(Step::new(
                format!("Delete(p{who}, #{k})"),
                move |m: &mut Model, h: &mut Harness| {
                    let note_id = m.notes[k].id.clone();
                    let owner = m.notes[k].owner;
                    let tok = h.token(who).to_string();
                    let res = h.service.delete_note(&tok, &note_id);
                    if owner == who {
                        res.map_err(|e| format!("owner Delete(p{who}, #{k}) failed: {e}"))?;
                        m.notes.remove(k);
                    } else if res != Err(ServiceError::NotFound) {
                        return Err(format!(
                            "non-owner Delete(p{who}, #{k}) expected NotFound, got {res:?}"
                        ));
                    }
                    Ok(())
                },
            ));
        }
    }
    steps
}

fn owners_see_their_own_notes(model: &Model, h: &mut Harness) -> Result<(), String> {
    for who in 0..h.tokens.len() {
        let seen_raw = h
            .service
            .list_notes(h.token(who))
            .map_err(|e| format!("list_notes(p{who}) failed: {e}"))?;
        let mut seen: Vec<(String, String, String)> = seen_raw
            .into_iter()
            .map(|n| (n.id, n.title, n.body))
            .collect();
        seen.sort();

        let mut owned: Vec<(String, String, String)> = model
            .notes
            .iter()
            .filter(|n| n.owner == who)
            .map(|n| (n.id.clone(), n.title.clone(), n.body.clone()))
            .collect();
        owned.sort();

        if seen != owned {
            return Err(format!(
                "principal p{who} saw {seen:?}, model expected {owned:?}"
            ));
        }
    }
    Ok(())
}

#[test]
fn note_isolation_between_accounts_bounded() {
    let space = Space::new(
        "note_isolation_between_accounts",
        DEPTH,
        || Ok((Model::default(), Harness::boot(2))),
        note_alphabet,
        owners_see_their_own_notes,
    )
    .with_snapshot(|h| {
        let saved = h.service.clone();
        Ok(Box::new(move |h| {
            h.service = saved;
            Ok(())
        }))
    });

    run_finding(|| explore(&space));
}

fn collect_responses(h: &mut Harness, planted_leak: Option<&str>) -> Vec<String> {
    let t0 = h.token(0).to_string();
    let t1 = h.token(1).to_string();
    let mut out = Vec::new();

    out.push(format!("{:?}", h.service.signup("new@example.test", "pw-new")));
    out.push(format!("{:?}", h.service.signup("p0@example.test", "taken")));
    out.push(format!("{:?}", h.service.signup("", "")));
    out.push(format!("{:?}", h.service.login("p0@example.test", "pw-0-secret")));
    out.push(format!("{:?}", h.service.login("p0@example.test", "wrong")));

    let made = h.service.create_note(&t0, "t", "b");
    let note_id = made.as_ref().map(|n| n.id.clone()).unwrap_or_default();
    out.push(format!("{made:?}"));

    out.push(format!("{:?}", h.service.list_notes(&t0)));
    out.push(format!("{:?}", h.service.get_note(&t0, &note_id)));
    out.push(format!("{:?}", h.service.get_note(&t1, &note_id)));
    out.push(format!(
        "{:?}",
        h.service.patch_note(&t0, &note_id, None, Some("c"))
    ));
    out.push(format!(
        "{:?}",
        h.service.patch_note(&t0, &note_id, Some(""), None)
    ));
    out.push(format!("{:?}", h.service.delete_note(&t0, &note_id)));
    out.push(format!("{:?}", h.service.list_notes("")));
    out.push(format!("{:?}", h.service.logout(&t1)));

    if let Some(secret) = planted_leak {
        out.push(format!("planted:{secret}"));
    }
    out
}

fn assert_no_secret_material_leaks(h: &mut Harness, planted_leak: Option<&str>) -> Result<(), String> {
    let responses = collect_responses(h, planted_leak);
    let stored = h.service.stored_secret_materials();
    if stored.is_empty() {
        return Err("no stored secret material found in service".to_string());
    }
    for resp in &responses {
        for secret in &stored {
            if resp.contains(secret.as_str()) {
                return Err("a response contains a stored secret".to_string());
            }
        }
    }
    Ok(())
}

#[test]
fn password_material_never_leaks() {
    let mut h = Harness::boot(2);
    assert_no_secret_material_leaks(&mut h, None)
        .expect("no response may carry a stored password hash or salt");
}

#[test]
fn password_material_never_leaks_control() {
    // Vacuity control: no source mutant of NotesService can make it serialize
    // a password hash it never reads, so plant one and require the same check
    // function to reject it.
    let mut h = Harness::boot(2);
    let stolen = h
        .service
        .stored_secret_materials()
        .into_iter()
        .next()
        .expect("booted service must hold stored password material");
    let err = assert_no_secret_material_leaks(&mut h, Some(&stolen))
        .expect_err("control must fail when a stored secret is planted in a response");
    assert!(
        err.contains("a response contains a stored secret"),
        "unexpected control error: {err}"
    );
}
