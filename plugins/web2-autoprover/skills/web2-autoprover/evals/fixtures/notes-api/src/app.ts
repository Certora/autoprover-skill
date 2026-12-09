import express, { type NextFunction, type Request, type Response } from "express";
import { Store, type Note, type User } from "./store.js";

interface Authed extends Request {
  user?: User;
  token?: string;
}

function publicNote(note: Note) {
  return { id: note.id, title: note.title, body: note.body, updatedAt: note.updatedAt };
}

function isText(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= max;
}

export function createApp(store: Store = new Store()) {
  const app = express();
  app.use(express.json({ limit: "64kb" }));

  const requireUser = (req: Authed, res: Response, next: NextFunction) => {
    const header = req.header("authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    const user = token ? store.userForToken(token) : undefined;
    if (!user) {
      res.status(401).json({ error: "unauthenticated" });
      return;
    }
    req.user = user;
    req.token = token;
    next();
  };

  app.post("/signup", (req, res) => {
    const { email, password } = req.body ?? {};
    if (!isText(email, 200) || !isText(password, 200)) {
      res.status(400).json({ error: "invalid input" });
      return;
    }
    const user = store.createUser(email, password);
    if (!user) {
      res.status(409).json({ error: "email taken" });
      return;
    }
    res.status(201).json({ id: user.id, email: user.email });
  });

  app.post("/login", (req, res) => {
    const { email, password } = req.body ?? {};
    if (!isText(email, 200) || !isText(password, 200)) {
      res.status(400).json({ error: "invalid input" });
      return;
    }
    const user = store.checkPassword(email, password);
    if (!user) {
      res.status(401).json({ error: "bad credentials" });
      return;
    }
    res.json({ token: store.openSession(user.id) });
  });

  app.post("/logout", requireUser, (req: Authed, res) => {
    store.closeSession(req.token!);
    res.status(204).end();
  });

  app.get("/notes", requireUser, (req: Authed, res) => {
    res.json(store.notesOf(req.user!.id).map(publicNote));
  });

  app.post("/notes", requireUser, (req: Authed, res) => {
    const { title, body } = req.body ?? {};
    if (!isText(title, 200) || !isText(body, 10_000)) {
      res.status(400).json({ error: "invalid input" });
      return;
    }
    res.status(201).json(publicNote(store.insertNote(req.user!.id, title, body)));
  });

  app.get("/notes/:id", requireUser, (req: Authed, res) => {
    const note = store.getNote(String(req.params.id));
    if (!note || note.ownerId !== req.user!.id) {
      res.status(404).json({ error: "not found" });
      return;
    }
    res.json(publicNote(note));
  });

  app.patch("/notes/:id", requireUser, (req: Authed, res) => {
    const note = store.getNote(String(req.params.id));
    if (!note) {
      res.status(404).json({ error: "not found" });
      return;
    }
    const { title, body } = req.body ?? {};
    if (title !== undefined && !isText(title, 200)) {
      res.status(400).json({ error: "invalid input" });
      return;
    }
    if (body !== undefined && !isText(body, 10_000)) {
      res.status(400).json({ error: "invalid input" });
      return;
    }
    store.saveNote({ ...note, title: title ?? note.title, body: body ?? note.body });
    res.json(publicNote(store.getNote(note.id)!));
  });

  app.delete("/notes/:id", requireUser, (req: Authed, res) => {
    const note = store.getNote(String(req.params.id));
    if (!note || note.ownerId !== req.user!.id) {
      res.status(404).json({ error: "not found" });
      return;
    }
    store.deleteNote(note.id);
    res.status(204).end();
  });

  return app;
}
